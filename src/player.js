import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const DEATH_TIME_SECONDS = 38 * 60; // 38:00
export const WATER_LEVEL = 0.0;
export const MAX_PLAYER_Y = -0.02;  // Skims right in the waterline — never rises above the water surface
export const MIN_PLAYER_Y = -19.9;  // Deepest floor of Level 2 labyrinth

/**
 * Third-person floating/swimming player leaf loaded from Blender PBR GLB.
 * Manages leaf-led swimming physics, water bobbing, and progressive crumbling
 * of the 24 individual rear leaves up to 38:00.
 */
export class LeafPlayer {
  constructor(scene, onLeafCrumble = null) {
    this.scene = scene;
    this.onLeafCrumble = onLeafCrumble;

    this.root = new THREE.Group();
    scene.add(this.root);

    this.modelPivot = new THREE.Group();
    this.modelPivot.rotation.order = 'YXZ';
    this.root.add(this.modelPivot);

    this.position = this.root.position;
    this.velocity = new THREE.Vector3();
    // Leaf-led steering orientation (yaw & pitch)
    this.targetYaw = 0;      // 0 faces -Z
    this.targetPitch = 0.0;  // > 0 = steering UP, < 0 = steering DOWN
    this.yaw = 0;
    this.pitch = 0.0;
    this.bodyYaw = 0;
    this.bodyPitch = 0;
    this.bankAngle = 0;
    this.swimPhase = 0;
    this.smoothSpeed = 0;
    this.thrustBlend = 0;

    this.rearLeaves = [];
    this.detachedLeaves = [];
    this.crumbledCount = 0;
    this.totalRearLeaves = 24;
    this.isLoaded = false;

    // Dark leaf crumble particles when a leaf detaches
    this.crumbleParticles = [];
    this._forward3D = new THREE.Vector3();

    // Focused local lights traveling with the leaf so PBR veins & twine read cleanly
    // above and below water without blowing out the water surface beneath it
    this.airKeyColor = new THREE.Color(0x9ec0b4);
    this.underwaterKeyColor = new THREE.Color(0x7bc0b5);
    this.playerKeyLight = new THREE.PointLight(0x9ec0b4, 2.5, 5.4, 2.0);
    this.playerKeyLight.position.set(0.28, 1.05, -0.82);
    this.root.add(this.playerKeyLight);

    this.playerRimLight = new THREE.PointLight(0x7ea097, 1.35, 4.4, 2.0);
    this.playerRimLight.position.set(-0.55, 0.76, 0.96);
    this.root.add(this.playerRimLight);
  }

  async load(url = './assets/player_leaves.glb', onProgress = null) {
    const loader = new GLTFLoader();
    const gltf = await new Promise((resolve, reject) => {
      loader.load(
        url,
        (result) => {
          if (onProgress) onProgress(1.0);
          resolve(result);
        },
        (xhr) => {
          if (onProgress && xhr.lengthComputable && xhr.total > 0) {
            onProgress(Math.min(0.96, xhr.loaded / xhr.total));
          }
        },
        reject
      );
    });
    const model = gltf.scene;

    // Scale nicely for the flooded concrete hall scale
    model.scale.setScalar(1.32);

    // Collect individual rear leaves in outer-to-inner crumbling order (T3 -> T2 -> T1)
    const tier3 = [];
    const tier2 = [];
    const tier1 = [];

    model.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = false;
        child.receiveShadow = true;

        if (child.material) {
          child.material.side = THREE.DoubleSide;
          // Ensure PBR textures use maximum anisotropy for crisp high-res detail
          if (child.material.map) child.material.map.anisotropy = 8;
          if (child.material.normalMap) child.material.normalMap.anisotropy = 8;
          if (child.material.roughnessMap) child.material.roughnessMap.anisotropy = 8;
        }

        if (child.name.startsWith('RearLeaf_T3')) {
          tier3.push(child);
        } else if (child.name.startsWith('RearLeaf_T2')) {
          tier2.push(child);
        } else if (child.name.startsWith('RearLeaf_T1')) {
          tier1.push(child);
        }
      }
    });

    // Store initial transforms for clean game restart
    this.rearLeaves = [...tier3, ...tier2, ...tier1].map((mesh) => ({
      mesh,
      origPos: mesh.position.clone(),
      origRot: mesh.rotation.clone(),
      origScale: mesh.scale.clone(),
      origParent: mesh.parent,
      crumbled: false,
    }));
    this.totalRearLeaves = this.rearLeaves.length;

    // In Blender +Y was forward; glTF Y-up export maps +Y -> -Z (already facing forward -Z!)
    this.modelPivot.add(model);
    this.modelPivot.position.y = 0.0;
    this.isLoaded = true;
  }

  _spawnCrumbleBurst(worldPos) {
    const geo = new THREE.PlaneGeometry(0.055, 0.042);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x26160d,
      roughness: 0.85,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
    });

    for (let i = 0; i < 14; i++) {
      const flake = new THREE.Mesh(geo, mat.clone());
      flake.position.copy(worldPos).add(
        new THREE.Vector3(
          (Math.random() - 0.5) * 0.25,
          (Math.random() - 0.5) * 0.12,
          (Math.random() - 0.5) * 0.25
        )
      );
      flake.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.scene.add(flake);
      this.crumbleParticles.push({
        mesh: flake,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 0.45,
          -0.08 - Math.random() * 0.18,
          (Math.random() - 0.5) * 0.45
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 3.5,
          (Math.random() - 0.5) * 3.5,
          (Math.random() - 0.5) * 3.5
        ),
        age: 0,
        life: 2.2 + Math.random() * 1.4,
      });
    }
  }

  reset(startPos) {
    this.position.set(startPos.x, MAX_PLAYER_Y, startPos.z);
    this.velocity.set(0, 0, 0);
    this.targetYaw = 0;
    this.targetPitch = 0.0;
    this.yaw = 0;
    this.pitch = 0.0;
    this.bodyYaw = 0;
    this.bodyPitch = 0;
    this.bankAngle = 0;
    this.swimPhase = 0;
    this.smoothSpeed = 0;
    this.thrustBlend = 0;
    this.crumbledCount = 0;
    this.root.rotation.y = 0;
    this.modelPivot.position.y = 0.0;
    this.modelPivot.rotation.set(0, 0, 0);
    this.playerKeyLight.intensity = 2.5;
    this.playerKeyLight.position.y = 1.05;
    this.playerKeyLight.color.copy(this.airKeyColor);
    this.playerRimLight.intensity = 1.35;

    // Reattach all crumbled rear leaves
    for (const entry of this.rearLeaves) {
      entry.crumbled = false;
      if (entry.mesh.parent !== entry.origParent) {
        entry.origParent.add(entry.mesh);
      }
      entry.mesh.position.copy(entry.origPos);
      entry.mesh.rotation.copy(entry.origRot);
      entry.mesh.scale.copy(entry.origScale);
      entry.mesh.visible = true;
    }
    this.detachedLeaves = [];

    for (const p of this.crumbleParticles) {
      this.scene.remove(p.mesh);
    }
    this.crumbleParticles = [];
  }

  /**
   * Crumble rear leaves progressively according to elapsed time out of 38:00.
   */
  _updateCrumble(gameElapsed, dt) {
    if (!this.isLoaded || this.totalRearLeaves === 0) return;

    const progress = Math.min(1.0, gameElapsed / DEATH_TIME_SECONDS);
    const targetCrumbled = Math.floor(progress * this.totalRearLeaves);

    while (this.crumbledCount < targetCrumbled && this.crumbledCount < this.totalRearLeaves) {
      const entry = this.rearLeaves[this.crumbledCount];
      entry.crumbled = true;
      this.crumbledCount++;

      // Detach into world space so it drifts & sinks behind the player
      const worldPos = new THREE.Vector3();
      const worldQuat = new THREE.Quaternion();
      const worldScale = new THREE.Vector3();
      entry.mesh.matrixWorld.decompose(worldPos, worldQuat, worldScale);

      this.scene.add(entry.mesh);
      entry.mesh.position.copy(worldPos);
      entry.mesh.quaternion.copy(worldQuat);
      entry.mesh.scale.copy(worldScale);

      this._spawnCrumbleBurst(worldPos);
      this.detachedLeaves.push({
        mesh: entry.mesh,
        age: 0,
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.25, -0.06, (Math.random() - 0.5) * 0.25),
        spin: new THREE.Vector3((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8),
      });

      if (this.onLeafCrumble) {
        this.onLeafCrumble(this.totalRearLeaves - this.crumbledCount, this.totalRearLeaves);
      }
    }

    // Animate sinking detached leaves
    for (let i = this.detachedLeaves.length - 1; i >= 0; i--) {
      const dl = this.detachedLeaves[i];
      dl.age += dt;
      dl.mesh.position.addScaledVector(dl.vel, dt);
      dl.mesh.rotation.x += dl.spin.x * dt;
      dl.mesh.rotation.y += dl.spin.y * dt;
      dl.mesh.scale.multiplyScalar(Math.max(0.0, 1.0 - dt * 0.28));
      if (dl.age > 4.5) {
        dl.mesh.visible = false;
        this.detachedLeaves.splice(i, 1);
      }
    }

    // Animate dark crumbling flake particles
    for (let i = this.crumbleParticles.length - 1; i >= 0; i--) {
      const p = this.crumbleParticles[i];
      p.age += dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += p.rotVel.x * dt;
      p.mesh.rotation.y += p.rotVel.y * dt;
      p.mesh.material.opacity = Math.max(0, 1.0 - p.age / p.life);
      if (p.age >= p.life) {
        this.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.crumbleParticles.splice(i, 1);
      }
    }
  }

  update(dt, elapsed, gameElapsed, input, labyrinth, camYaw = null) {
    // Velvet leaf-led steering: smooth, responsive turn & pitch that stays ahead of the trailing camera
    const steerSmooth = 1.0 - Math.exp(-10.5 * dt);
    this.yaw += (this.targetYaw - this.yaw) * steerSmooth;
    this.pitch += (this.targetPitch - this.pitch) * steerSmooth;

    // 3D forward vector aligned with the tip of the leaf
    // pitch > 0 = steering UP (swims up), pitch < 0 = steering DOWN (dives deeper)
    const cosP = Math.cos(this.pitch);
    const sinP = Math.sin(this.pitch);
    const forward3D = this._forward3D
      .set(-Math.sin(this.yaw) * cosP, sinP, -Math.cos(this.yaw) * cosP)
      .normalize();

    // Smoothly ramp thrust in & out so starting and stopping W feels completely fluid
    const targetThrust = input.w ? 1.0 : 0.0;
    this.thrustBlend += (targetThrust - this.thrustBlend) * (1.0 - Math.exp(-5.5 * dt));

    if (this.thrustBlend > 0.001) {
      const swimAccel = 7.8 * this.thrustBlend;
      this.velocity.addScaledVector(forward3D, swimAccel * dt);
    }

    // Gentle upward buoyancy only near the surface; neutral buoyancy in lower labyrinth levels
    if (this.position.y < MAX_PLAYER_Y - 0.02 && this.position.y > -2.5) {
      this.velocity.y += 0.12 * dt;
    }

    // Smooth fluid water drag (silky gliding momentum & gradual coasting)
    const drag = Math.exp(-1.55 * dt);
    this.velocity.multiplyScalar(drag);

    // Clamp max swim speed smoothly
    const maxSpeed = 5.2;
    const rawSpeed = this.velocity.length();
    if (rawSpeed > maxSpeed) {
      this.velocity.multiplyScalar(maxSpeed / rawSpeed);
    }

    this.position.addScaledVector(this.velocity, dt);
    labyrinth.resolveCollision(this.position, this.velocity, 0.90, 0.34);

    // Enforce water surface ceiling smoothly: leaf can NEVER truly rise above the water level
    if (this.position.y >= MAX_PLAYER_Y) {
      this.position.y = MAX_PLAYER_Y;
      if (this.velocity.y > 0) {
        this.velocity.y = 0;
      }
    } else if (this.position.y < MIN_PLAYER_Y) {
      this.position.y = MIN_PLAYER_Y;
      if (this.velocity.y < 0) {
        this.velocity.y = 0;
      }
    }

    // Leaf body leads directly with steered yaw & silky damped pitch (camera trails behind)
    this.bodyYaw = this.yaw;

    const speed = this.velocity.length();
    this.smoothSpeed += (speed - this.smoothSpeed) * (1.0 - Math.exp(-4.5 * dt));

    const depthBelowSurface = Math.max(0, MAX_PLAYER_Y - this.position.y);
    const surfaceFactor = THREE.MathUtils.clamp(depthBelowSurface * 2.5, 0.0, 1.0);
    const targetBodyPitch = this.pitch < 0
      ? THREE.MathUtils.clamp(this.pitch * 0.82, -0.68, 0.0)
      : THREE.MathUtils.clamp(
          this.pitch * THREE.MathUtils.lerp(0.28, 0.78, surfaceFactor),
          0.0,
          0.56
        );
    this.bodyPitch += (targetBodyPitch - this.bodyPitch) * (1.0 - Math.exp(-9.5 * dt));

    // Subtle fluid banking into turns driven by instantaneous steer rate and lead ahead of trailing camera
    const steerDelta = this.targetYaw - this.yaw;
    let trailDelta = 0;
    if (camYaw !== null) {
      trailDelta = this.yaw - camYaw;
      while (trailDelta > Math.PI) trailDelta -= Math.PI * 2;
      while (trailDelta < -Math.PI) trailDelta += Math.PI * 2;
    }
    const targetBank = THREE.MathUtils.clamp(steerDelta * 1.15 + trailDelta * 0.36, -0.26, 0.26);
    this.bankAngle += (targetBank - this.bankAngle) * (1.0 - Math.exp(-5.5 * dt));

    this.root.rotation.y = this.bodyYaw;

    // Continuous phase accumulator prevents any phase-jump shaking when speed changes
    this.swimPhase += dt * (1.8 + this.smoothSpeed * 0.55);
    const bob = Math.sin(elapsed * 1.55) * 0.016 + Math.cos(elapsed * 2.3) * 0.007;
    this.modelPivot.position.y = Math.min(0.015, bob);

    const swimYawSway = Math.sin(this.swimPhase) * (0.010 + this.smoothSpeed * 0.005);
    this.modelPivot.rotation.set(this.bodyPitch, swimYawSway, this.bankAngle);

    // Modulate local leaf lights softly when diving so the leaf character stays clearly visible on deep levels
    const submergeBlend = THREE.MathUtils.clamp(depthBelowSurface * 1.2, 0.0, 1.0);
    this.playerKeyLight.intensity = THREE.MathUtils.lerp(2.5, 5.2, submergeBlend);
    this.playerKeyLight.position.y = THREE.MathUtils.lerp(1.05, 0.95, submergeBlend);
    this.playerKeyLight.color.lerpColors(this.airKeyColor, this.underwaterKeyColor, submergeBlend);
    this.playerRimLight.intensity = THREE.MathUtils.lerp(1.35, 3.0, submergeBlend);

    this._updateCrumble(gameElapsed, dt);

    return speed;
  }

  getRemainingLeaves() {
    return Math.max(0, this.totalRearLeaves - this.crumbledCount);
  }
}
