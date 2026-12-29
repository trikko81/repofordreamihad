import * as THREE from 'three';

const TILE_METERS = 4.8;

function createRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/** Tileable lattice value noise (period-wrapped so the generated maps tile seamlessly). */
class PeriodicNoise {
  constructor(seed) {
    const rng = createRng(seed);
    this.values = new Float32Array(256 * 256);
    for (let i = 0; i < this.values.length; i++) this.values[i] = rng();
  }

  sample(x, y, period) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    let fx = x - xi;
    let fy = y - yi;
    const x0 = ((xi % period) + period) % period;
    const y0 = ((yi % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const v = this.values;
    const a = v[y0 * 256 + x0] + (v[y0 * 256 + x1] - v[y0 * 256 + x0]) * fx;
    const b = v[y1 * 256 + x0] + (v[y1 * 256 + x1] - v[y1 * 256 + x0]) * fx;
    return a + (b - a) * fy;
  }

  fbm(u, v, baseFreq, octaves) {
    let amp = 0.5;
    let freq = baseFreq;
    let sum = 0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.sample(u * freq, v * freq, freq);
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return sum / norm;
  }
}

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Fine wrapped hairline cracks drawn into a mask canvas (9-way wrap keeps the tile seamless). */
function drawCrackMask(size, rng) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const segments = [];
  const grow = (x, y, ang, steps, width, depth) => {
    for (let s = 0; s < steps; s++) {
      const len = 4 + rng() * 9;
      ang += (rng() - 0.5) * 0.9;
      const nx = x + Math.cos(ang) * len;
      const ny = y + Math.sin(ang) * len;
      const w = Math.max(0.6, width * (1 - (s / steps) * 0.75));
      segments.push([x, y, nx, ny, w]);
      if (depth > 0 && rng() < 0.12) {
        grow(nx, ny, ang + (rng() > 0.5 ? 0.8 : -0.8), Math.floor(steps * 0.5), w * 0.7, depth - 1);
      }
      x = nx;
      y = ny;
    }
  };

  for (let c = 0; c < 9; c++) {
    grow(rng() * size, rng() * size, rng() * Math.PI * 2, 14 + Math.floor(rng() * 26), 1.0 + rng() * 0.9, 2);
  }

  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      for (const [x0, y0, x1, y1, w] of segments) {
        ctx.strokeStyle = `rgba(255,255,255,${0.55 + 0.45 * Math.min(1, w)})`;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(x0 + ox * size, y0 + oy * size);
        ctx.lineTo(x1 + ox * size, y1 + oy * size);
        ctx.stroke();
      }
    }
  }
  return ctx.getImageData(0, 0, size, size).data;
}

function makeDataTexture(data, size, srgb) {
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const yieldFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/**
 * Generates a seamless, physically scaled (4.8 m tile) cast-in-place concrete PBR set:
 * albedo (+ roughness variation in alpha) and a tangent-space normal map.
 * Yields periodically so the loading bar reflects real texture synthesis progress.
 */
export async function generateConcreteMaps(size = 1024, onProgress = null) {
  const rng = createRng(90210);
  const nMott = new PeriodicNoise(11);
  const nMid = new PeriodicNoise(23);
  const nFine = new PeriodicNoise(37);
  const nPore = new PeriodicNoise(41);
  const nEff = new PeriodicNoise(53);
  const crack = drawCrackMask(size, rng);
  if (onProgress) onProgress(0.06);
  await yieldFrame();

  const panelW = size / 4; // 1.2 m
  const panelH = size / 2; // 2.4 m
  const panelTones = Array.from({ length: 8 }, () => rng() - 0.5);

  const height = new Float32Array(size * size);
  const albedo = new Uint8Array(size * size * 4);
  const chunkRows = 64;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;

      const mott = nMott.fbm(u, v, 4, 4);
      const mid = nMid.fbm(u, v, 16, 4);
      const fine = nFine.fbm(u, v, 64, 2);
      const pore = nPore.sample(u * 256, v * 256, 256);
      const eff = nEff.fbm(u, v, 8, 3);

      const px = x % panelW;
      const py = y % panelH;
      const seamDist = Math.min(px, panelW - px, py, panelH - py);
      const seamGroove = 1 - smooth(0.5, 2.2, seamDist);
      const seamLip = smooth(1.5, 3.0, seamDist) * (1 - smooth(3.0, 6.0, seamDist));
      const panelId = Math.floor(x / panelW) + Math.floor(y / panelH) * 4;

      const tx = (px % (panelW / 2)) - panelW / 4;
      const ty = (py % (panelH / 2)) - panelH / 4;
      const tieD = Math.sqrt(tx * tx + ty * ty);
      const tie = 1 - smooth(3.0, 4.6, tieD);
      const tieRing = smooth(4.0, 6.0, tieD) * (1 - smooth(7.0, 11.0, tieD));

      const poreMask = smooth(0.78, 0.9, pore) * (0.6 + 0.8 * (mid - 0.3));
      const crackMask = crack[idx * 4] / 255;

      let h = 0.5 + (mid - 0.5) * 0.12 + (fine - 0.5) * 0.04 + (mott - 0.5) * 0.06;
      h -= Math.max(0, poreMask) * 0.16;
      h -= seamGroove * 0.1;
      h += seamLip * 0.025;
      h -= tie * 0.3;
      h -= crackMask * 0.18;
      height[idx] = h;

      const cavity = Math.max(0.25, 1 - Math.max(0, poreMask) * 0.45 - tie * 0.75 - crackMask * 0.55 - seamGroove * 0.3);
      let lum = 0.46 + (mott - 0.5) * 0.24 + (mid - 0.5) * 0.09 + (fine - 0.5) * 0.04 + panelTones[panelId] * 0.07;
      lum += smooth(0.62, 0.78, eff) * 0.06 + tieRing * 0.03;
      lum *= cavity;

      const o = idx * 4;
      albedo[o] = Math.min(255, Math.max(0, lum * 0.97 * 255));
      albedo[o + 1] = Math.min(255, Math.max(0, lum * 1.0 * 255));
      albedo[o + 2] = Math.min(255, Math.max(0, lum * 0.96 * 255));
      const roughVar = 0.5 + (fine - 0.5) * 0.9 + (mott - 0.5) * 0.4 + Math.max(0, poreMask) * 0.3;
      albedo[o + 3] = Math.min(255, Math.max(0, roughVar * 255));
    }
    if ((y + 1) % chunkRows === 0) {
      if (onProgress) onProgress(0.06 + 0.64 * ((y + 1) / size));
      await yieldFrame();
    }
  }

  // Soften the height field slightly to avoid sparkly aliasing in the normal map
  const blurred = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = (y + dy + size) % size;
        for (let dx = -1; dx <= 1; dx++) {
          sum += height[yy * size + ((x + dx + size) % size)];
        }
      }
      blurred[y * size + x] = sum / 9;
    }
    if ((y + 1) % (chunkRows * 2) === 0) {
      if (onProgress) onProgress(0.70 + 0.14 * ((y + 1) / size));
      await yieldFrame();
    }
  }

  const normal = new Uint8Array(size * size * 4);
  const strength = 7.0;
  for (let y = 0; y < size; y++) {
    const ym = ((y - 1 + size) % size) * size;
    const yp = ((y + 1) % size) * size;
    const yr = y * size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dhdu = (blurred[yr + xp] - blurred[yr + xm]) * strength;
      const dhdv = (blurred[yp + x] - blurred[ym + x]) * strength;
      const inv = 1 / Math.sqrt(dhdu * dhdu + dhdv * dhdv + 1);
      const o = (yr + x) * 4;
      normal[o] = (-dhdu * inv * 0.5 + 0.5) * 255;
      normal[o + 1] = (-dhdv * inv * 0.5 + 0.5) * 255;
      normal[o + 2] = (inv * 0.5 + 0.5) * 255;
      normal[o + 3] = 255;
    }
    if ((y + 1) % (chunkRows * 2) === 0) {
      if (onProgress) onProgress(0.84 + 0.16 * ((y + 1) / size));
      await yieldFrame();
    }
  }

  if (onProgress) onProgress(1.0);
  return {
    albedo: makeDataTexture(albedo, size, true),
    normal: makeDataTexture(normal, size, false),
  };
}

/**
 * Subdivided box with subtle formwork bowing and chipped vertical arrises.
 * Displacement depends only on position so shared edge vertices stay watertight.
 */
export function createDeformedConcreteBox(w, h, d, seed = 0) {
  const segW = Math.max(2, Math.round(w / 0.6));
  const segH = Math.max(2, Math.round(h / 0.6));
  const segD = Math.max(2, Math.round(d / 0.6));
  const geo = new THREE.BoxGeometry(w, h, d, segW, segH, segD);
  const pos = geo.attributes.position;
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const nx = x / hw;
    const ny = y / hh;
    const nz = z / hd;
    const ax = Math.abs(nx);
    const ay = Math.abs(ny);
    const az = Math.abs(nz);

    const wobble = Math.sin(x * 1.7 + y * 0.9 + seed) * Math.cos(z * 1.3 - y * 0.7 + seed * 1.9) * 0.012;
    const isArris = ax > 0.97 && az > 0.97;
    const chip = isArris ? -Math.max(0, Math.sin(y * 4.3 + seed * 3.1)) * 0.045 : 0;

    if (ax >= ay && ax >= az) {
      const bow = (1 - nz * nz) * (1 - ny * ny) * 0.03;
      x += Math.sign(nx) * (bow + wobble + chip);
    } else if (az >= ax && az >= ay) {
      const bow = (1 - nx * nx) * (1 - ny * ny) * 0.03;
      z += Math.sign(nz) * (bow + wobble + chip);
    }
    pos.setXYZ(i, x, y, z);
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

const CONCRETE_FRAG_HEADER = /* glsl */ `
uniform sampler2D uCAlbedo;
uniform sampler2D uCNormal;
uniform float uCScale;
uniform float uCNormalStrength;
uniform float uCCaustic;
uniform float uTime;
uniform float uWaterLevel;
varying vec3 vCWorldPos;
varying vec3 vCWorldNormal;

float cHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}

float cNoise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(cHash(i), cHash(i + vec3(1, 0, 0)), f.x), mix(cHash(i + vec3(0, 1, 0)), cHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(cHash(i + vec3(0, 0, 1)), cHash(i + vec3(1, 0, 1)), f.x), mix(cHash(i + vec3(0, 1, 1)), cHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}

vec4 cTri(sampler2D tex, vec3 p, vec3 w) {
  return texture2D(tex, p.zy + vec2(0.37, 0.11)) * w.x
       + texture2D(tex, p.xz + vec2(0.71, 0.53)) * w.y
       + texture2D(tex, p.xy + vec2(0.19, 0.83)) * w.z;
}

float cCaustic(vec2 p, float time) {
  vec2 q = mod(p * 6.28318, 6.28318) - 250.0;
  vec2 i = q;
  float c = 1.0;
  const float inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float t = time * (1.0 - (3.5 / float(n + 1)));
    i = q + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
    c += 1.0 / length(vec2(q.x / (sin(i.x + t) / inten), q.y / (cos(i.y + t) / inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.5);
}
`;

const CONCRETE_MAP_FRAGMENT = /* glsl */ `
vec3 cN = normalize(vCWorldNormal);
vec3 cBlend = pow(abs(cN), vec3(6.0));
cBlend /= (cBlend.x + cBlend.y + cBlend.z);
vec3 cP = vCWorldPos * uCScale;
vec4 cAlb = cTri(uCAlbedo, cP, cBlend);

float cMacro = cNoise3(vCWorldPos * 0.17) * 0.6 + cNoise3(vCWorldPos * 0.61 + 7.3) * 0.4;
float cY = vCWorldPos.y - uWaterLevel;
float cHoriz = abs(cN.x) > abs(cN.z) ? vCWorldPos.z : vCWorldPos.x;
float cWall = 1.0 - cBlend.y;

float cSubmerged = 1.0 - smoothstep(-0.04, 0.04, cY);
float cDamp = 1.0 - smoothstep(0.0, 0.75 + 0.5 * cMacro, cY);
float cTide = smoothstep(0.05, 0.0, abs(cY - (1.05 + 0.2 * (cMacro - 0.5)))) * cWall;
float cStreak = smoothstep(0.58, 0.9, cNoise3(vec3(cHoriz * 2.6, vCWorldPos.y * 0.09, 3.1))) * cWall;
float cGrime = smoothstep(0.35, 0.8, cNoise3(vec3(cHoriz * 0.45, vCWorldPos.y * 0.6, 9.7)));

vec3 cColor = cAlb.rgb * mix(0.8, 1.1, cMacro);
cColor *= mix(1.0, 0.7, cStreak * 0.7);
cColor *= mix(1.0, 0.82, cGrime * 0.5);
cColor = mix(cColor, cColor * vec3(0.56, 0.64, 0.59), cDamp * 0.72);
// Underwater darkens with depth, clamping cleanly at 0.58 so lower labyrinth walls stay readable
float cDepthFade = mix(1.0, max(0.58, exp(min(0.0, cY) * 0.08)), cSubmerged);
cColor = mix(cColor, cColor * vec3(0.72, 0.86, 0.82) * cDepthFade, cSubmerged);
cColor = mix(cColor, cColor * 1.18 + vec3(0.012), cTide * 0.5);
diffuseColor.rgb *= cColor;
float cWet = max(cDamp, cSubmerged);
`;

const CONCRETE_ROUGHNESS_FRAGMENT = /* glsl */ `
float roughnessFactor = mix(0.84 + 0.14 * cAlb.a, 0.34 + 0.16 * cAlb.a, cWet);
`;

const CONCRETE_NORMAL_FRAGMENT = /* glsl */ `
{
  vec3 tnX = texture2D(uCNormal, cP.zy + vec2(0.37, 0.11)).xyz * 2.0 - 1.0;
  vec3 tnY = texture2D(uCNormal, cP.xz + vec2(0.71, 0.53)).xyz * 2.0 - 1.0;
  vec3 tnZ = texture2D(uCNormal, cP.xy + vec2(0.19, 0.83)).xyz * 2.0 - 1.0;
  float ns = uCNormalStrength * mix(1.0, 0.6, cWet);
  tnX.xy *= ns;
  tnY.xy *= ns;
  tnZ.xy *= ns;
  vec3 axisSign = vec3(cN.x < 0.0 ? -1.0 : 1.0, cN.y < 0.0 ? -1.0 : 1.0, cN.z < 0.0 ? -1.0 : 1.0);
  tnX.x *= axisSign.x;
  tnY.x *= axisSign.y;
  tnZ.x *= -axisSign.z;
  tnX = vec3(tnX.xy + cN.zy, abs(tnX.z) * cN.x);
  tnY = vec3(tnY.xy + cN.xz, abs(tnY.z) * cN.y);
  tnZ = vec3(tnZ.xy + cN.xy, abs(tnZ.z) * cN.z);
  vec3 cWorldNormal = normalize(tnX.zyx * cBlend.x + tnY.xzy * cBlend.y + tnZ.xyz * cBlend.z);
  normal = normalize((viewMatrix * vec4(cWorldNormal, 0.0)).xyz);
}
`;

const CONCRETE_EMISSIVE_FRAGMENT = /* glsl */ `
#include <emissivemap_fragment>
{
  // Removed caustic web glare on vertical walls; keep only very faint dampened ceiling & shallow underwater shimmer
  float ceilBand = step(0.5, -cN.y) * step(0.0, cY) * 0.16;
  float underBand = (1.0 - step(0.0, cY)) * exp(cY * 0.95) * 0.18;
  float cMask = max(ceilBand, underBand) * uCCaustic;
  if (cMask > 0.001) {
    vec2 cuv = cBlend.y > 0.5 ? vCWorldPos.xz : vec2(cHoriz, vCWorldPos.y * 1.8);
    float ca = cCaustic(cuv * 0.22, uTime * 0.45 + 23.0);
    vec3 causticCol = cY < 0.0 ? vec3(0.14, 0.24, 0.22) : vec3(0.12, 0.18, 0.16);
    totalEmissiveRadiance += causticCol * ca * cMask;
  }
}
`;

/**
 * World-space triplanar concrete material: real-world texel density on every surface,
 * physical waterline weathering (damp wicking, tide mark, algae below water),
 * drip streaks, wet roughness, whiteout-blended normals and water caustics.
 */
export function createConcreteMaterial(maps, shared, options = {}) {
  const {
    tint = 0xffffff,
    normalStrength = 1.0,
    causticStrength = 1.0,
    tileMeters = TILE_METERS,
  } = options;

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(tint),
    roughness: 0.9,
    metalness: 0.0,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCAlbedo = { value: maps.albedo };
    shader.uniforms.uCNormal = { value: maps.normal };
    shader.uniforms.uCScale = { value: 1 / tileMeters };
    shader.uniforms.uCNormalStrength = { value: normalStrength };
    shader.uniforms.uCCaustic = { value: causticStrength };
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uWaterLevel = shared.uWaterLevel;

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vCWorldPos;\nvarying vec3 vCWorldNormal;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvCWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvCWorldNormal = normalize(mat3(modelMatrix) * objectNormal);'
      );

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${CONCRETE_FRAG_HEADER}`)
      .replace('#include <map_fragment>', CONCRETE_MAP_FRAGMENT)
      .replace('#include <roughnessmap_fragment>', CONCRETE_ROUGHNESS_FRAGMENT)
      .replace('#include <normal_fragment_maps>', CONCRETE_NORMAL_FRAGMENT)
      .replace('#include <emissivemap_fragment>', CONCRETE_EMISSIVE_FRAGMENT);
  };
  material.customProgramCacheKey = () => 'world-concrete-v1';
  return material;
}
