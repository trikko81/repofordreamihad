import * as THREE from 'three';
import { generateConcreteMaps, createDeformedConcreteBox, createConcreteMaterial } from './concrete.js';

/**
 * Custom GLSL water surface shader: dark murky flooded pool water
 * with multi-octave ripples, Fresnel doorway-light specular reflections,
 * subtle underwater depth, and dynamic wake rings around the swimming player.
 */
function createWaterMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPlayerPos: { value: new THREE.Vector3(0, 0, 0) },
      uPlayerSpeed: { value: 0 },
      uFogColor: { value: new THREE.Color(0x0e1917) },
      uFogDensity: { value: 0.020 },
      uLightColor: { value: new THREE.Color(0x88a89d) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPlayerPos;
      uniform float uPlayerSpeed;
      varying vec3 vWorldPos;
      varying float vWaveH;

      float wave(vec2 p, float t) {
        float w = 0.0;
        w += sin(p.x * 1.15 + t * 0.95) * 0.022;
        w += sin(p.y * 1.45 - t * 0.80) * 0.020;
        w += sin((p.x + p.y) * 2.1 + t * 1.35) * 0.012;
        w += sin((p.x * 0.7 - p.y * 1.8) * 2.8 - t * 1.55) * 0.008;
        return w;
      }

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        float h = wave(worldPos.xz, uTime);

        float distP = length(worldPos.xz - uPlayerPos.xz);
        float surfaceMask = smoothstep(-2.0, -0.05, uPlayerPos.y);
        float wake = sin(distP * 7.5 - uTime * 6.5) * exp(-distP * 0.75) * (0.012 + uPlayerSpeed * 0.015) * surfaceMask;
        h += wake;

        worldPos.y += h;
        vWorldPos = worldPos.xyz;
        vWaveH = h;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uPlayerPos;
      uniform float uPlayerSpeed;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uLightColor;

      varying vec3 vWorldPos;
      varying float vWaveH;

      float rippleHeight(vec2 p, float t) {
        float h = 0.0;
        h += sin(p.x * 1.4 + t * 0.95 + sin(p.y * 0.85 + t * 0.4)) * 0.42;
        h += cos(p.y * 2.1 - t * 0.82 + cos(p.x * 1.25 - t * 0.5)) * 0.36;
        h += sin((p.x * 3.6 - p.y * 2.8) + t * 1.65) * 0.24;
        h += cos((p.x * 5.8 + p.y * 4.9) - t * 1.95) * 0.16;
        h += sin((p.x * 10.5 - p.y * 8.8) + t * 2.6) * 0.09;

        float distP = length(p - uPlayerPos.xz);
        float surfaceMask = smoothstep(-2.0, -0.05, uPlayerPos.y);
        h += sin(distP * 8.0 - t * 6.0) * exp(-distP * 1.25) * (0.04 + uPlayerSpeed * 0.08) * surfaceMask;
        return h;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float eps = 0.055;
        float hL = rippleHeight(p - vec2(eps, 0.0), uTime);
        float hR = rippleHeight(p + vec2(eps, 0.0), uTime);
        float hD = rippleHeight(p - vec2(0.0, eps), uTime);
        float hU = rippleHeight(p + vec2(0.0, eps), uTime);

        vec3 N = normalize(vec3((hL - hR) * 0.52, 1.0, (hD - hU) * 0.52));
        vec3 V = normalize(cameraPosition - vWorldPos);

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.0);

        vec3 deepCol = vec3(0.010, 0.018, 0.016);
        vec3 shallowTint = vec3(0.024, 0.038, 0.034);

        vec3 L1 = normalize(vec3(0.05, 0.26, -0.96));
        vec3 L2 = normalize(vec3(-0.38, 0.28, -0.88));
        vec3 L3 = normalize(vec3(0.42, 0.28, -0.86));
        float spec1 = pow(max(dot(N, normalize(L1 + V)), 0.0), 90.0) * 0.55;
        float spec2 = pow(max(dot(N, normalize(L2 + V)), 0.0), 80.0) * 0.28;
        float spec3 = pow(max(dot(N, normalize(L3 + V)), 0.0), 80.0) * 0.28;

        float causticGlint = smoothstep(0.45, 0.9, sin(p.x * 2.2 + N.x * 6.0 + uTime * 0.75) * cos(p.y * 2.2 + N.z * 6.0 - uTime * 0.6));
        vec3 reflCol = mix(shallowTint, vec3(0.05, 0.068, 0.063), fresnel);

        vec3 col = mix(deepCol, reflCol, 0.25 + 0.75 * fresnel);
        col += uLightColor * (spec1 + spec2 + spec3);
        col += uLightColor * causticGlint * fresnel * 0.06;

        if (!gl_FrontFacing) {
          col = mix(vec3(0.06, 0.14, 0.13), uLightColor * 0.85, fresnel * 0.55 + spec1 * 0.6);
        }

        float distCam = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * distCam * distCam);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        float waterAlpha = gl_FrontFacing ? mix(0.46, 0.90, fresnel) : 0.52;
        gl_FragColor = vec4(col, waterAlpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

/**
 * Deterministic-capable PRNG for fresh procedural labyrinths on each run.
 */
function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

/**
 * Generates a braided procedural maze (1 = wall, 0 = open corridor) on an odd-sized grid.
 * Sealed outer perimeter guarantees zero exits.
 */
function generateBraidedMaze(size, rng, braidRatio = 0.42, openCenter = false) {
  const grid = Array.from({ length: size }, () => Array(size).fill(1));

  // Recursive backtracker on odd interior coordinates
  const startX = Math.floor(size / 2) | 1;
  const startZ = Math.floor(size / 2) | 1;
  const stack = [[startX, startZ]];
  grid[startZ][startX] = 0;

  const dirs = [
    [0, -2],
    [2, 0],
    [0, 2],
    [-2, 0],
  ];

  while (stack.length > 0) {
    const [cx, cz] = stack[stack.length - 1];
    // Collect unvisited neighbors 2 cells away
    const nexts = [];
    for (const [dx, dz] of dirs) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx > 0 && nx < size - 1 && nz > 0 && nz < size - 1 && grid[nz][nx] === 1) {
        nexts.push([nx, nz, cx + dx / 2, cz + dz / 2]);
      }
    }
    if (nexts.length === 0) {
      stack.pop();
    } else {
      const pick = nexts[Math.floor(rng() * nexts.length)];
      grid[pick[3]][pick[2]] = 0;
      grid[pick[1]][pick[0]] = 0;
      stack.push([pick[0], pick[1]]);
    }
  }

  // Braid maze: knock down a controlled fraction of interior walls to create eerie loops & grand halls
  for (let z = 1; z < size - 1; z++) {
    for (let x = 1; x < size - 1; x++) {
      if (grid[z][x] !== 1) continue;
      // Avoid carving walls right on the perimeter
      const openNeighbors =
        (grid[z - 1][x] === 0 ? 1 : 0) +
        (grid[z + 1][x] === 0 ? 1 : 0) +
        (grid[z][x - 1] === 0 ? 1 : 0) +
        (grid[z][x + 1] === 0 ? 1 : 0);
      if (openNeighbors >= 2 && rng() < braidRatio) {
        grid[z][x] = 0;
      }
    }
  }

  // Optional open starting atrium on Level 0 for dramatic sightlines on spawn
  if (openCenter) {
    const mid = Math.floor(size / 2);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        grid[mid + dz][mid + dx] = 0;
      }
    }
    // Keep a long sightline corridor ahead (-Z) of spawn
    if (mid - 2 >= 1) grid[mid - 2][mid] = 0;
    if (mid - 3 >= 1) grid[mid - 3][mid] = 0;
  }

  // Enforce 100% sealed outer boundary (ZERO exits)
  for (let i = 0; i < size; i++) {
    grid[0][i] = 1;
    grid[size - 1][i] = 1;
    grid[i][0] = 1;
    grid[i][size - 1] = 1;
  }

  return grid;
}

/**
 * Multi-level procedurally generated flooded brutalist labyrinth.
 * 3 stacked vertical levels connected by open submerged drop-shafts,
 * with zero exits anywhere. Uses InstancedMesh for 60fps rendering.
 */
export class PoolLabyrinth {
  constructor(scene, { seed = Date.now(), isMobile = false } = {}) {
    this.scene = scene;
    this.seed = seed;
    this.isMobile = isMobile;
    this.group = new THREE.Group();
    scene.add(this.group);

    this.gridSize = 11; // 11x11 per level (~105m x 105m x 27m)
    this.cellSize = 9.6;
    this.slabThickness = 0.85;

    // 3 vertical levels from surface down into the flooded depths:
    // Level 0: Surface hall (water at y = 0.0, floor slab at y = -5.6, ceiling at y = +6.2)
    // Level 1: Mid submerged labyrinth (floor slab at y = -13.2, ceiling underside at y = -6.025)
    // Level 2: Deep abyssal labyrinth (solid floor at y = -20.8, ceiling underside at y = -13.625)
    this.levels = [
      { id: 0, floorY: -5.6, ceilY: 6.2 },
      { id: 1, floorY: -13.2, ceilY: -5.6 },
      { id: 2, floorY: -20.8, ceilY: -13.2 },
    ];
    this.bottomFloorY = -20.8;

    this.wallColliders = [[], [], []]; // Per-level horizontal AABBs
    this.slabColliders = []; // Horizontal slab AABBs with Y bounds: { minX, maxX, minZ, maxZ, minY, maxY }

    this.startPos = new THREE.Vector3(0, 0, 0);
    this.waterMat = createWaterMaterial();
    this.concreteUniforms = { uTime: { value: 0 }, uWaterLevel: { value: 0 } };
    this.volumetricLights = [];
    this.airMotes = null;

    // Pre-allocated scratch vectors for zero-GC collision & camera clamping
    this._camDir = new THREE.Vector3();
    this._camProbe = new THREE.Vector3();
    this._camOut = new THREE.Vector3();
  }

  async init(onProgress = null) {
    await this._build(onProgress);
  }

  _gridToWorld(gx, gz) {
    const half = (this.gridSize - 1) * 0.5;
    return new THREE.Vector3((gx - half) * this.cellSize, 0, (gz - half) * this.cellSize);
  }

  async _build(onProgress = null) {
    const rng = makeRng(this.seed);
    const n = this.gridSize;
    const cs = this.cellSize;
    const half = cs * 0.5;
    const mid = Math.floor(n / 2);

    // 1. Procedurally generate 3 distinct braided labyrinth levels (zero exits)
    const grids = [
      generateBraidedMaze(n, rng, 0.44, true),  // Level 0: open flooded halls + corridors
      generateBraidedMaze(n, rng, 0.34, false), // Level 1: tighter submerged maze
      generateBraidedMaze(n, rng, 0.26, false), // Level 2: deep claustrophobic labyrinth
    ];

    // 2. Carve guaranteed vertical drop-shafts connecting Level 0 <-> Level 1 and Level 1 <-> Level 2
    // Place one shaft right near the spawn atrium (-Z ahead of player) so player immediately discovers lower levels!
    const shafts01 = new Set();
    const shafts12 = new Set();
    const key = (x, z) => `${x},${z}`;

    const ensureShaft = (shaftSet, gx, gz, upperGrid, lowerGrid) => {
      upperGrid[gz][gx] = 0;
      lowerGrid[gz][gx] = 0;
      // Guarantee at least one open neighbor in lowerGrid so a shaft never lands in an isolated pocket
      const neigh = [[0, -1], [0, 1], [-1, 0], [1, 0]];
      const hasOpen = neigh.some(([dx, dz]) => lowerGrid[gz + dz]?.[gx + dx] === 0);
      if (!hasOpen) {
        const [dx, dz] = neigh[Math.floor(rng() * neigh.length)];
        if (gx + dx > 0 && gx + dx < n - 1 && gz + dz > 0 && gz + dz < n - 1) {
          lowerGrid[gz + dz][gx + dx] = 0;
        }
      }
      shaftSet.add(key(gx, gz));
    };

    // One guaranteed dramatic drop-shaft 2 cells ahead of spawn in Level 0 -> Level 1
    ensureShaft(shafts01, mid, mid - 2, grids[0], grids[1]);

    // Additional random drop-shafts across Level 0 -> Level 1 (6 more)
    let attempts = 0;
    while (shafts01.size < 7 && attempts < 200) {
      attempts++;
      const gx = 1 + Math.floor(rng() * (n - 2));
      const gz = 1 + Math.floor(rng() * (n - 2));
      if (gx === mid && gz === mid) continue; // Don't drop player immediately on spawn
      if (grids[0][gz][gx] === 0 && grids[1][gz][gx] === 0 && !shafts01.has(key(gx, gz))) {
        shafts01.add(key(gx, gz));
      }
    }
    // Fallback if random overlap was sparse
    for (let z = 1; z < n - 1 && shafts01.size < 5; z += 2) {
      for (let x = 1; x < n - 1 && shafts01.size < 5; x += 2) {
        if ((x !== mid || z !== mid) && !shafts01.has(key(x, z))) {
          ensureShaft(shafts01, x, z, grids[0], grids[1]);
        }
      }
    }

    // Offset drop-shafts from Level 1 -> Level 2 (5–6 shafts, not directly under Level 0 shafts so you explore Level 1!)
    attempts = 0;
    while (shafts12.size < 6 && attempts < 250) {
      attempts++;
      const gx = 1 + Math.floor(rng() * (n - 2));
      const gz = 1 + Math.floor(rng() * (n - 2));
      if (shafts01.has(key(gx, gz))) continue;
      if (grids[1][gz][gx] === 0 && grids[2][gz][gx] === 0 && !shafts12.has(key(gx, gz))) {
        shafts12.add(key(gx, gz));
      }
    }
    for (let z = 2; z < n - 1 && shafts12.size < 5; z += 2) {
      for (let x = 2; x < n - 1 && shafts12.size < 5; x += 2) {
        if (!shafts01.has(key(x, z)) && !shafts12.has(key(x, z))) {
          ensureShaft(shafts12, x, z, grids[1], grids[2]);
        }
      }
    }

    this.startPos.copy(this._gridToWorld(mid, mid));

    // 3. Create Concrete Materials (512 on mobile for 4x faster startup & lower VRAM, 1024 on desktop)
    const maps = await generateConcreteMaps(this.isMobile ? 512 : 1024, (p) => {
      if (onProgress) onProgress(p * 0.78);
    });
    const shared = this.concreteUniforms;

    const concreteMat = createConcreteMaterial(maps, shared, { tint: 0xd0dad4, normalStrength: 1.0, causticStrength: 0.22 });
    const darkConcreteMat = createConcreteMaterial(maps, shared, { tint: 0xa4b2ac, normalStrength: 1.1, causticStrength: 0.18 });
    const floorMat = createConcreteMaterial(maps, shared, { tint: 0x7b8d88, normalStrength: 0.9, causticStrength: 0.15 });
    const ceilingMat = createConcreteMaterial(maps, shared, { tint: 0x86928d, normalStrength: 0.9, causticStrength: 0.22 });

    const mistGlowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0xb4d6c9),
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      fog: true,
    });

    const totalSize = n * cs;

    // 4. Water Surface Plane (adaptive subdivision: 96x96 on mobile, 150x150 on desktop)
    const waterSegs = this.isMobile ? 96 : 150;
    const waterGeo = new THREE.PlaneGeometry(totalSize + 16, totalSize + 16, waterSegs, waterSegs);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMesh = new THREE.Mesh(waterGeo, this.waterMat);
    waterMesh.position.y = 0.0;
    this.group.add(waterMesh);

    // 5. Deepest Solid Floor (y = -20.8) & Top Ceiling (y = +6.2)
    const bottomGeo = new THREE.PlaneGeometry(totalSize + 16, totalSize + 16);
    bottomGeo.rotateX(-Math.PI / 2);
    const bottomMesh = new THREE.Mesh(bottomGeo, floorMat);
    bottomMesh.position.y = this.bottomFloorY;
    bottomMesh.receiveShadow = true;
    this.group.add(bottomMesh);

    const ceilGeo = new THREE.PlaneGeometry(totalSize + 10, totalSize + 10);
    ceilGeo.rotateX(Math.PI / 2);
    const ceilMesh = new THREE.Mesh(ceilGeo, ceilingMat);
    ceilMesh.position.y = this.levels[0].ceilY;
    this.group.add(ceilMesh);

    // 6. Collect Instanced Transforms for High-Performance 60fps Multi-Level Concrete Geometry
    const dummy = new THREE.Object3D();
    const wallMatsPerLevel = [[], [], []];
    const slabMats = [];
    const lintelMats = [];
    const pierMats = [];
    const crossBeamMats = [];
    const shaftRimMats = [];
    const maxPointLights = this.isMobile ? 6 : 10;
    let pointLightCount = 0;
    const maxVolLights = this.isMobile ? 6 : 10;

    for (let lv = 0; lv < 3; lv++) {
      const level = this.levels[lv];
      const grid = grids[lv];
      const h = level.ceilY - level.floorY;
      const centerY = (level.ceilY + level.floorY) * 0.5;

      for (let gz = 0; gz < n; gz++) {
        for (let gx = 0; gx < n; gx++) {
          const pos = this._gridToWorld(gx, gz);
          const isWall = grid[gz][gx] === 1;

          if (isWall) {
            dummy.position.set(pos.x, centerY, pos.z);
            dummy.rotation.set(0, ((gx * 3 + gz * 7 + lv) % 4) * (Math.PI * 0.5), 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            wallMatsPerLevel[lv].push(dummy.matrix.clone());

            this.wallColliders[lv].push({
              minX: pos.x - half,
              maxX: pos.x + half,
              minZ: pos.z - half,
              maxZ: pos.z + half,
            });
          } else {
            // Floor divider slab beneath Level 0 (at y = -5.6) and Level 1 (at y = -13.2)
            // Omitted ONLY on open vertical drop-shaft cells so player can dive between levels!
            if (lv < 2) {
              const shaftSet = lv === 0 ? shafts01 : shafts12;
              const isShaft = shaftSet.has(key(gx, gz));

              if (!isShaft) {
                const slabY = level.floorY;
                dummy.position.set(pos.x, slabY, pos.z);
                dummy.rotation.set(0, 0, 0);
                dummy.scale.set(1, 1, 1);
                dummy.updateMatrix();
                slabMats.push(dummy.matrix.clone());

                this.slabColliders.push({
                  minX: pos.x - half,
                  maxX: pos.x + half,
                  minZ: pos.z - half,
                  maxZ: pos.z + half,
                  minY: slabY - this.slabThickness * 0.5,
                  maxY: slabY + this.slabThickness * 0.5,
                });
              } else {
                // Architectural curb/frame beams lining the vertical drop-shaft cutout so openings read clearly
                const rimOffsets = [
                  [0, -half + 0.35, 0],
                  [0, half - 0.35, 0],
                  [-half + 0.35, 0, Math.PI * 0.5],
                  [half - 0.35, 0, Math.PI * 0.5],
                ];
                for (const [rx, rz, ry] of rimOffsets) {
                  dummy.position.set(pos.x + rx, level.floorY, pos.z + rz);
                  dummy.rotation.set(0, ry, 0);
                  dummy.scale.set(1, 1, 1);
                  dummy.updateMatrix();
                  shaftRimMats.push(dummy.matrix.clone());
                }
              }
            }

            // Level 0 above-water brutalist lintels, upper glowing window cutouts & volumetric lights
            if (lv === 0) {
              const isSpawn = gx === mid && gz === mid;
              const hasNorthOpen = gz > 1 && grids[0][gz - 1][gx] === 0;
              if (!isSpawn && hasNorthOpen && (gx + gz) % 2 === 0) {
                dummy.position.set(pos.x, 3.05, pos.z - cs * 0.44);
                dummy.rotation.set(0, 0, 0);
                dummy.scale.set(1, 1, 1);
                dummy.updateMatrix();
                lintelMats.push(dummy.matrix.clone());

                dummy.position.set(pos.x - cs * 0.33, 4.95, pos.z - cs * 0.44);
                dummy.updateMatrix();
                pierMats.push(dummy.matrix.clone());

                dummy.position.set(pos.x + cs * 0.33, 4.95, pos.z - cs * 0.44);
                dummy.updateMatrix();
                pierMats.push(dummy.matrix.clone());

                const glowPlane = new THREE.Mesh(new THREE.PlaneGeometry(cs * 0.32, 2.2), mistGlowMat);
                glowPlane.position.set(pos.x, 4.85, pos.z - cs * 0.44);
                this.group.add(glowPlane);

                // Spill light below select glowing upper openings (capped for GPU shader efficiency)
                if (pointLightCount < maxPointLights && Math.abs(gx - mid) <= 3 && Math.abs(gz - mid) <= 3 && (gx + gz) % 4 === 0) {
                  const openingLight = new THREE.PointLight(0xaad4c6, 15, 22, 1.55);
                  openingLight.position.set(pos.x, 4.4, pos.z - cs * 0.22);
                  this.group.add(openingLight);
                  pointLightCount++;
                }

                if (this.volumetricLights.length < maxVolLights) {
                  this.volumetricLights.push({
                    position: new THREE.Vector3(pos.x, 5.05, pos.z - cs * 0.38),
                    direction: new THREE.Vector3(0.0, -0.76, 0.65).normalize(),
                    color: new THREE.Color(0x9ad8c8),
                    intensity: 2.4,
                  });
                }
              }

              if ((gx * 3 + gz) % 3 === 0) {
                dummy.position.set(pos.x + cs * 0.44, 3.25, pos.z);
                dummy.rotation.set(0, 0, 0);
                dummy.scale.set(1, 1, 1);
                dummy.updateMatrix();
                crossBeamMats.push(dummy.matrix.clone());
              }

              // Subtle above-water corridor bounce lights (capped for optimal mobile/PC PBR shader speed)
              if (pointLightCount < maxPointLights && (gx + gz) % 4 === 1 && gx > 0 && gx < n - 1 && gz > 0 && gz < n - 1) {
                const pLight = new THREE.PointLight(0x90b8ae, 12, 26, 1.55);
                pLight.position.set(pos.x, 3.3, pos.z);
                this.group.add(pLight);
                pointLightCount++;
              }
            } else {
              // Submerged structural crossbeams on Level 1 & Level 2 for architectural depth
              if ((gx * 5 + gz * 3 + lv) % 4 === 0) {
                dummy.position.set(pos.x, level.ceilY - 0.95, pos.z);
                dummy.rotation.set(0, (gx + gz) % 2 === 0 ? 0 : Math.PI * 0.5, 0);
                dummy.scale.set(1, 0.85, 1);
                dummy.updateMatrix();
                lintelMats.push(dummy.matrix.clone());
              }
            }
          }
        }
      }
    }

    // 7. Build InstancedMeshes (massive 3-level procedural labyrinth in just a few GPU draw calls!)
    const addInstanced = (geo, mat, matrices, castShadow = true) => {
      if (matrices.length === 0) return;
      const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
      for (let i = 0; i < matrices.length; i++) {
        inst.setMatrixAt(i, matrices[i]);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.castShadow = castShadow;
      inst.receiveShadow = true;
      this.group.add(inst);
    };

    for (let lv = 0; lv < 3; lv++) {
      const h = this.levels[lv].ceilY - this.levels[lv].floorY;
      const wallGeo = createDeformedConcreteBox(cs, h, cs, 1.7 + lv * 3.1);
      addInstanced(wallGeo, concreteMat, wallMatsPerLevel[lv], lv === 0);
    }

    const slabGeo = createDeformedConcreteBox(cs, this.slabThickness, cs, 4.4);
    addInstanced(slabGeo, darkConcreteMat, slabMats, false);

    const lintelGeo = createDeformedConcreteBox(cs, 1.35, 1.85, 2.5);
    addInstanced(lintelGeo, darkConcreteMat, lintelMats, true);

    const pierGeo = createDeformedConcreteBox(cs * 0.34, 2.5, 1.65, 6.2);
    addInstanced(pierGeo, concreteMat, pierMats, true);

    const crossBeamGeo = createDeformedConcreteBox(1.85, 1.35, cs, 8.4);
    addInstanced(crossBeamGeo, darkConcreteMat, crossBeamMats, true);

    const rimGeo = createDeformedConcreteBox(cs, this.slabThickness + 0.25, 0.72, 9.1);
    addInstanced(rimGeo, darkConcreteMat, shaftRimMats, false);

    // 8. Soft circular bokeh dust/silt motes distributed across all 3 vertical levels
    const moteCanvas = document.createElement('canvas');
    moteCanvas.width = 64;
    moteCanvas.height = 64;
    const mCtx = moteCanvas.getContext('2d');
    const mGrad = mCtx.createRadialGradient(32, 32, 0, 32, 32, 32);
    mGrad.addColorStop(0.0, 'rgba(215, 240, 234, 1.0)');
    mGrad.addColorStop(0.35, 'rgba(170, 212, 204, 0.5)');
    mGrad.addColorStop(1.0, 'rgba(140, 190, 182, 0.0)');
    mCtx.fillStyle = mGrad;
    mCtx.fillRect(0, 0, 64, 64);
    const moteTex = new THREE.CanvasTexture(moteCanvas);

    const airCount = this.isMobile ? 240 : 480;
    const airPos = new Float32Array(airCount * 3);
    for (let i = 0; i < airCount; i++) {
      airPos[i * 3] = (rng() - 0.5) * totalSize * 0.88;
      airPos[i * 3 + 1] = this.bottomFloorY + 0.6 + rng() * (this.levels[0].ceilY - this.bottomFloorY - 1.0);
      airPos[i * 3 + 2] = (rng() - 0.5) * totalSize * 0.88;
    }
    const airGeo = new THREE.BufferGeometry();
    airGeo.setAttribute('position', new THREE.BufferAttribute(airPos, 3));
    const airMat = new THREE.PointsMaterial({
      color: 0x98bbb2,
      map: moteTex,
      size: 0.14,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.airMotes = new THREE.Points(airGeo, airMat);
    this.group.add(this.airMotes);
    if (onProgress) onProgress(1.0);
  }

  /**
   * Resolves full 3D collisions against the active level's maze walls AND
   * the horizontal concrete divider slabs (allowing passage through open drop-shafts).
   */
  resolveCollision(pos, velocity = null, radius = 0.92, halfHeight = 0.34) {
    // 1. Vertical & edge collision against horizontal floor/ceiling divider slabs
    for (const slab of this.slabColliders) {
      if (
        pos.x + radius > slab.minX &&
        pos.x - radius < slab.maxX &&
        pos.z + radius > slab.minZ &&
        pos.z - radius < slab.maxZ &&
        pos.y + halfHeight > slab.minY &&
        pos.y - halfHeight < slab.maxY
      ) {
        const penTop = slab.maxY - (pos.y - halfHeight);
        const penBottom = pos.y + halfHeight - slab.minY;
        const penLeft = pos.x + radius - slab.minX;
        const penRight = slab.maxX - (pos.x - radius);
        const penFront = pos.z + radius - slab.minZ;
        const penBack = slab.maxZ - (pos.z - radius);

        const minPen = Math.min(penTop, penBottom, penLeft, penRight, penFront, penBack);
        if (minPen === penTop) {
          pos.y = slab.maxY + halfHeight;
          if (velocity && velocity.y < 0) velocity.y *= 0.2;
        } else if (minPen === penBottom) {
          pos.y = slab.minY - halfHeight;
          if (velocity && velocity.y > 0) velocity.y *= 0.2;
        } else if (minPen === penLeft) {
          pos.x = slab.minX - radius;
          if (velocity && velocity.x > 0) velocity.x *= 0.2;
        } else if (minPen === penRight) {
          pos.x = slab.maxX + radius;
          if (velocity && velocity.x < 0) velocity.x *= 0.2;
        } else if (minPen === penFront) {
          pos.z = slab.minZ - radius;
          if (velocity && velocity.z > 0) velocity.z *= 0.2;
        } else {
          pos.z = slab.maxZ + radius;
          if (velocity && velocity.z < 0) velocity.z *= 0.2;
        }
      }
    }

    // 2. Horizontal circle-vs-AABB collision against walls on whichever vertical level(s) the player spans
    for (let lv = 0; lv < this.levels.length; lv++) {
      const level = this.levels[lv];
      if (pos.y + halfHeight <= level.floorY || pos.y - halfHeight >= level.ceilY) continue;

      for (const box of this.wallColliders[lv]) {
        const closestX = Math.max(box.minX, Math.min(pos.x, box.maxX));
        const closestZ = Math.max(box.minZ, Math.min(pos.z, box.maxZ));
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = radius - dist;
            pos.x += (dx / dist) * push;
            pos.z += (dz / dist) * push;
          } else {
            pos.z += radius;
          }
        }
      }
    }
  }

  /**
   * 3D camera collision ray-march against current-level walls and divider slabs
   * so the chase camera never clips inside concrete walls or floors when diving between levels.
   */
  clampCameraPosition(target, desiredPos) {
    const dir = this._camDir.subVectors(desiredPos, target);
    const maxDist = dir.length();
    if (maxDist < 0.01) return desiredPos;
    dir.multiplyScalar(1 / maxDist);

    const steps = this.isMobile ? 12 : 16;
    const probe = this._camProbe;
    for (let i = 1; i <= steps; i++) {
      const t = (i / steps) * maxDist;
      probe.copy(target).addScaledVector(dir, t);

      // Check divider slabs
      for (const slab of this.slabColliders) {
        if (
          probe.x > slab.minX - 0.25 &&
          probe.x < slab.maxX + 0.25 &&
          probe.z > slab.minZ - 0.25 &&
          probe.z < slab.maxZ + 0.25 &&
          probe.y > slab.minY - 0.28 &&
          probe.y < slab.maxY + 0.28
        ) {
          return this._camOut.copy(target).addScaledVector(dir, Math.max(0.65, t - 0.42));
        }
      }

      // Check walls of the level containing the probe
      for (let lv = 0; lv < this.levels.length; lv++) {
        const level = this.levels[lv];
        if (probe.y < level.floorY || probe.y > level.ceilY) continue;
        for (const box of this.wallColliders[lv]) {
          if (
            probe.x > box.minX - 0.35 &&
            probe.x < box.maxX + 0.35 &&
            probe.z > box.minZ - 0.35 &&
            probe.z < box.maxZ + 0.35
          ) {
            return this._camOut.copy(target).addScaledVector(dir, Math.max(0.65, t - 0.45));
          }
        }
      }
    }
    return desiredPos;
  }

  update(elapsed, playerPos, playerSpeed) {
    this.waterMat.uniforms.uTime.value = elapsed;
    this.waterMat.uniforms.uPlayerPos.value.copy(playerPos);
    this.waterMat.uniforms.uPlayerSpeed.value = playerSpeed;
    this.concreteUniforms.uTime.value = elapsed;

    if (this.airMotes) {
      this.airMotes.position.y = Math.sin(elapsed * 0.25) * 0.18;
    }
  }
}
