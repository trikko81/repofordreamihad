import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const MAX_VOL_LIGHTS = 12;

/**
 * Creates the volumetric raymarch shader tuned for desktop (20 steps) or mobile (14 steps)
 * with 2-octave turbulent FBM mist and IGN dithering for high FPS on both PC & mobile GPUs.
 */
function createVolumetricRaymarchShader(steps = 20) {
  return {
    uniforms: {
      tDiffuse: { value: null },
      tScene: { value: null },
      tDepth: { value: null },
      uInvProjection: { value: new THREE.Matrix4() },
      uInvView: { value: new THREE.Matrix4() },
      uCameraPos: { value: new THREE.Vector3() },
      uCameraNear: { value: 0.08 },
      uCameraFar: { value: 180.0 },
      uTime: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uLightPositions: { value: Array.from({ length: MAX_VOL_LIGHTS }, () => new THREE.Vector3()) },
      uLightDirections: { value: Array.from({ length: MAX_VOL_LIGHTS }, () => new THREE.Vector3(0, -1, 0)) },
      uLightColors: { value: Array.from({ length: MAX_VOL_LIGHTS }, () => new THREE.Vector3(0.6, 0.8, 0.75)) },
      uLightIntensities: { value: new Float32Array(MAX_VOL_LIGHTS) },
      uLightCount: { value: 0 },
      uShadowMap: { value: null },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uHasShadowMap: { value: 0.0 },
      uSunDir: { value: new THREE.Vector3(0.25, 0.85, -0.45).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform sampler2D tScene;
      uniform sampler2D tDepth;
      uniform mat4 uInvProjection;
      uniform mat4 uInvView;
      uniform vec3 uCameraPos;
      uniform float uTime;
      uniform vec2 uResolution;

      uniform vec3 uLightPositions[${MAX_VOL_LIGHTS}];
      uniform vec3 uLightDirections[${MAX_VOL_LIGHTS}];
      uniform vec3 uLightColors[${MAX_VOL_LIGHTS}];
      uniform float uLightIntensities[${MAX_VOL_LIGHTS}];
      uniform int uLightCount;

      uniform sampler2D uShadowMap;
      uniform mat4 uShadowMatrix;
      uniform float uHasShadowMap;
      uniform vec3 uSunDir;

      varying vec2 vUv;

      float ign(vec2 pixel) {
        vec3 magic = vec3(0.06711056, 0.00583715, 52.9829189);
        return fract(magic.z * fract(dot(pixel, magic.xy)));
      }

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3D(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);

        float n000 = hash31(i + vec3(0,0,0));
        float n100 = hash31(i + vec3(1,0,0));
        float n010 = hash31(i + vec3(0,1,0));
        float n110 = hash31(i + vec3(1,1,0));
        float n001 = hash31(i + vec3(0,0,1));
        float n101 = hash31(i + vec3(1,0,1));
        float n011 = hash31(i + vec3(0,1,1));
        float n111 = hash31(i + vec3(1,1,1));

        float nx00 = mix(n000, n100, f.x);
        float nx10 = mix(n010, n110, f.x);
        float nx01 = mix(n001, n101, f.x);
        float nx11 = mix(n011, n111, f.x);
        float nxy0 = mix(nx00, nx10, f.y);
        float nxy1 = mix(nx01, nx11, f.y);
        return mix(nxy0, nxy1, f.z);
      }

      // 2-octave FBM mist (33% faster per step with identical soft volumetric look)
      float fbmMist(vec3 p) {
        float v = 0.62 * noise3D(p);
        v += 0.38 * noise3D(p * 2.05 + vec3(0.3, -0.18, 0.25));
        return v;
      }

      float hgPhase(float cosTheta, float g) {
        float g2 = g * g;
        float denom = max(0.001, 1.0 + g2 - 2.0 * g * cosTheta);
        return (1.0 - g2) / (4.0 * 3.14159265 * pow(denom, 1.5));
      }

      float sampleDirShadow(vec3 worldPos) {
        if (uHasShadowMap < 0.5) return 1.0;
        vec4 sc = uShadowMatrix * vec4(worldPos, 1.0);
        vec3 proj = sc.xyz / sc.w;
        if (proj.x < 0.0 || proj.x > 1.0 || proj.y < 0.0 || proj.y > 1.0 || proj.z > 1.0) {
          return 1.0;
        }
        float depth = texture2D(uShadowMap, proj.xy).r;
        return (proj.z - 0.0025 <= depth) ? 1.0 : 0.12;
      }

      vec3 reconstructWorldPos(vec2 uv, float depth) {
        vec4 clip = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        vec4 viewPos = uInvProjection * clip;
        viewPos /= viewPos.w;
        vec4 worldPos = uInvView * viewPos;
        return worldPos.xyz;
      }

      void main() {
        vec4 baseColor = texture2D(tScene, vUv);
        float depth = texture2D(tDepth, vUv).r;

        vec3 worldPos = reconstructWorldPos(vUv, depth);
        vec3 rayVec = worldPos - uCameraPos;
        float rayLen = length(rayVec);
        vec3 rayDir = rayVec / max(rayLen, 0.0001);

        float marchDist = min(rayLen, 62.0);
        const int STEPS = ${steps};
        float stepLen = marchDist / float(STEPS);

        float jitter = ign(gl_FragCoord.xy + fract(uTime * 7.13) * 100.0);
        float t = jitter * stepLen;

        vec3 accumLight = vec3(0.0);
        float transmittance = 1.0;

        for (int i = 0; i < STEPS; i++) {
          vec3 p = uCameraPos + rayDir * t;

          vec3 mistCoord = p * 0.17 + vec3(uTime * 0.04, -uTime * 0.025, uTime * 0.03);
          float mist = fbmMist(mistCoord);
          float heightDensity = exp(-abs(p.y - 2.0) * 0.18);
          float localDensity = (0.007 + 0.018 * mist) * (0.65 + 0.65 * heightDensity);

          float shadow = sampleDirShadow(p);
          float sunPhase = hgPhase(dot(rayDir, uSunDir), 0.62);
          vec3 stepInscatter = vec3(0.32, 0.46, 0.42) * shadow * (0.004 + 0.03 * sunPhase) * mist;

          for (int j = 0; j < ${MAX_VOL_LIGHTS}; j++) {
            if (j >= uLightCount) break;
            vec3 toLight = uLightPositions[j] - p;
            float d2 = dot(toLight, toLight);
            if (d2 > 520.0) continue; // Early distance cull skips distant emitters cheaply
            float dist = sqrt(d2) + 0.001;
            vec3 L = toLight / dist;

            float spotCos = dot(-L, uLightDirections[j]);
            float spotMask = smoothstep(0.42, 0.90, spotCos);
            if (spotMask <= 0.001) continue;

            float phase = 0.18 + 1.45 * hgPhase(dot(rayDir, L), 0.68);
            float atten = 1.0 / (1.0 + 0.085 * d2);

            stepInscatter += uLightColors[j] * uLightIntensities[j] * spotMask * phase * atten * (0.45 + 0.95 * mist);
          }

          if (p.y < 0.0) {
            float uwCaustic = pow(max(0.0, sin(p.x * 0.85 + uTime * 0.65) * cos(p.z * 0.85 - uTime * 0.50)), 2.0);
            float uwFade = exp(p.y * 0.68);
            stepInscatter += vec3(0.10, 0.22, 0.20) * (0.04 + uwCaustic * 0.10) * uwFade;
          }

          accumLight += transmittance * stepInscatter * localDensity * stepLen;
          transmittance *= exp(-localDensity * stepLen * 0.32);

          t += stepLen;
        }

        accumLight = accumLight / (vec3(1.0) + accumLight * 0.65);

        vec3 finalCol = baseColor.rgb * mix(1.0, transmittance, 0.18) + accumLight * 0.85;
        gl_FragColor = vec4(finalCol, baseColor.a);
      }
    `,
  };
}

/**
 * AAA Filmic Grading Pass: subtle chromatic aberration, micro film grain,
 * moody teal-slate shadow depth, and subtle underwater caustic tint.
 */
const FilmicGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uUnderwater: { value: 0 },
    uDepthDarkness: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uUnderwater;
    uniform float uDepthDarkness;
    varying vec2 vUv;

    float rand(vec2 co) {
      return fract(sin(dot(co.xy, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float r2 = dot(centered, centered);

      // Subtle lens chromatic aberration toward screen corners
      vec2 caOffset = centered * (0.0028 + uUnderwater * 0.003) * r2;
      float r = texture2D(tDiffuse, vUv + caOffset).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - caOffset).b;
      vec3 col = vec3(r, g, b);

      // Moody underwater darkening that clamps at 0.78 so the leaf & deep corridors stay clearly navigable
      if (uUnderwater > 0.001) {
        float depthDim = mix(0.92, 0.78, uDepthDarkness);
        vec3 uwTint = vec3(0.82, 0.98, 0.95) * depthDim;
        col = mix(col, col * uwTint, uUnderwater);
      }

      // Filmic contrast S-curve + cool dark shadows
      col = pow(max(col, vec3(0.0)), vec3(1.04));
      col += vec3(-0.004, 0.002, 0.001) * (1.0 - smoothstep(0.0, 0.35, dot(col, vec3(0.333))));

      // Fine organic film grain
      float grain = (rand(vUv * 800.0 + fract(uTime)) - 0.5) * 0.022;
      col += grain;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/**
 * Manages the HDR Depth-Backed RenderTarget + Raymarched Volumetric Lighting +
 * UnrealBloom + Filmic Color Grading post-processing pipeline.
 */
export class AAAPostFX {
  constructor(renderer, scene, camera, { isMobile = false } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.isMobile = isMobile;

    const dpr = renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(window.innerWidth * dpr));
    const h = Math.max(1, Math.floor(window.innerHeight * dpr));

    // Scene render target with real WebGL2 DepthTexture for world-space volumetric raymarching
    this.sceneTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.sceneTarget.depthTexture = new THREE.DepthTexture(w, h);
    this.sceneTarget.depthTexture.format = THREE.DepthFormat;
    this.sceneTarget.depthTexture.type = THREE.UnsignedIntType;

    // EffectComposer running in HDR HalfFloat
    const composerTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.composer = new EffectComposer(renderer, composerTarget);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(window.innerWidth, window.innerHeight);

    // Pass 1: Adaptive Raymarched Volumetric Fog & God-Rays (14 steps mobile, 20 steps desktop)
    this.volumetricPass = new ShaderPass(createVolumetricRaymarchShader(isMobile ? 14 : 20));
    this.volumetricPass.uniforms.tDepth.value = this.sceneTarget.depthTexture;
    this.volumetricPass.uniforms.uResolution.value.set(w, h);
    this.composer.addPass(this.volumetricPass);

    // Pass 2: Cinema-grade UnrealBloom (half-resolution on mobile for big GPU fillrate savings)
    const bloomScale = isMobile ? 0.5 : 1.0;
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.floor(window.innerWidth * bloomScale), Math.floor(window.innerHeight * bloomScale)),
      0.24, // strength
      0.5,  // radius
      0.85  // threshold
    );
    this.composer.addPass(this.bloomPass);

    // Pass 3: ACES Filmic Tone Mapping + Output Color Space
    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    // Pass 4: Filmic Lens Grading (subtle CA, grain, underwater grading)
    this.gradePass = new ShaderPass(FilmicGradeShader);
    this.composer.addPass(this.gradePass);

    this._invProj = new THREE.Matrix4();
    this._invView = new THREE.Matrix4();
  }

  setVolumetricLights(lights) {
    const count = Math.min(lights.length, MAX_VOL_LIGHTS);
    const u = this.volumetricPass.uniforms;
    u.uLightCount.value = count;
    for (let i = 0; i < count; i++) {
      u.uLightPositions.value[i].copy(lights[i].position);
      u.uLightDirections.value[i].copy(lights[i].direction).normalize();
      u.uLightColors.value[i].set(lights[i].color.r, lights[i].color.g, lights[i].color.b);
      u.uLightIntensities.value[i] = lights[i].intensity;
    }
  }

  setSize(width, height) {
    const dpr = this.renderer.getPixelRatio();
    const w = Math.max(1, Math.floor(width * dpr));
    const h = Math.max(1, Math.floor(height * dpr));
    this.sceneTarget.setSize(w, h);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(width, height);
    const bloomScale = this.isMobile ? 0.5 : 1.0;
    this.bloomPass.resolution.set(Math.floor(width * bloomScale), Math.floor(height * bloomScale));
    this.volumetricPass.uniforms.uResolution.value.set(w, h);
  }

  render(elapsed, dirLight, underwaterBlend, depthDarkness = 0) {
    // 1. Render 3D scene into depth-backed HDR target
    this.renderer.setRenderTarget(this.sceneTarget);
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.renderer.setRenderTarget(null);

    // 2. Update volumetric raymarch uniforms (bind tScene so EffectComposer never overwrites it)
    const u = this.volumetricPass.uniforms;
    u.tScene.value = this.sceneTarget.texture;
    u.tDepth.value = this.sceneTarget.depthTexture;
    this._invProj.copy(this.camera.projectionMatrixInverse);
    this._invView.copy(this.camera.matrixWorld);
    u.uInvProjection.value.copy(this._invProj);
    u.uInvView.value.copy(this._invView);
    u.uCameraPos.value.copy(this.camera.position);
    u.uTime.value = elapsed;

    if (dirLight && dirLight.shadow && dirLight.shadow.map) {
      u.uShadowMap.value = dirLight.shadow.map.texture;
      u.uShadowMatrix.value.copy(dirLight.shadow.matrix);
      u.uHasShadowMap.value = 1.0;
    } else {
      u.uHasShadowMap.value = 0.0;
    }

    this.gradePass.uniforms.uTime.value = elapsed;
    this.gradePass.uniforms.uUnderwater.value = underwaterBlend;
    this.gradePass.uniforms.uDepthDarkness.value = depthDarkness;

    // 3. Execute volumetric -> bloom -> tone-map -> filmic grade composer
    this.composer.render();
  }
}
