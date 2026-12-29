import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PoolLabyrinth } from './labyrinth.js';
import { LeafPlayer, DEATH_TIME_SECONDS, MAX_PLAYER_Y, WATER_LEVEL } from './player.js';
import { DreamAudioEngine } from './audio.js';
import { AAAPostFX } from './postfx.js';

const canvas = document.getElementById('game-canvas');
const timerDisplay = document.getElementById('timer-display');
const loadingScreen = document.getElementById('loading-screen');
const loadingBar = document.getElementById('loading-bar');
const blackout = document.getElementById('blackout');
const mobileSwimBtn = document.getElementById('mobile-swim-btn');
const mobileMuteBtn = document.getElementById('mobile-mute-btn');
const mobileLookHint = document.getElementById('mobile-look-hint');

let currentLoadProgress = 0;
function setLoadProgress(fraction) {
  currentLoadProgress = Math.max(currentLoadProgress, Math.min(1, fraction));
  if (loadingBar) {
    loadingBar.style.transform = `scaleX(${currentLoadProgress.toFixed(4)})`;
  }
}
setLoadProgress(0.04);

// Detect touch/mobile devices for adaptive GPU quality & touch controls
const isTouchDevice = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
const isMobile = isTouchDevice && Math.min(window.innerWidth, window.innerHeight) < 950;
if (isTouchDevice) {
  document.body.classList.add('is-touch');
}
const maxDPR = isMobile ? 1.25 : 1.75;

// High-resolution WebGL2 renderer with adaptive PC/mobile DPR & shadows
const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: false, // Handled cleanly in HDR post-processing pipeline
  powerPreference: 'high-performance',
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDPR));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.10;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = isMobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

const airFogColor = new THREE.Color(0x0e1917);
const shallowUnderwaterFogColor = new THREE.Color(0x0b1f1e);
const deepUnderwaterFogColor = new THREE.Color(0x071615);
const blendedUnderwaterFog = new THREE.Color();

const scene = new THREE.Scene();
scene.background = airFogColor.clone();
scene.fog = new THREE.FogExp2(0x0e1917, 0.015);

// Physical IBL Environment Map (PMREM) for realistic wet concrete & PBR leaf speculars
const pmrem = new THREE.PMREMGenerator(renderer);
const envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
scene.environment = envRT.texture;
scene.environmentIntensity = 0.13;
pmrem.dispose();

const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.08, 180);

// Crisp, moody poolroom lighting with shadow-casting overhead skylight
const airHemiGround = new THREE.Color(0x162925);
const shallowHemiGround = new THREE.Color(0x183e3a);
const deepHemiGround = new THREE.Color(0x112d2a);
const blendedUwHemiGround = new THREE.Color();
const hemiLight = new THREE.HemisphereLight(0x8ab3a7, 0x162925, 0.56);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xc2e6da, 1.05);
dirLight.position.set(16, 32, -24);
dirLight.castShadow = true;
const shadowRes = isMobile ? 1024 : 2048;
dirLight.shadow.mapSize.set(shadowRes, shadowRes);
dirLight.shadow.camera.near = 2;
dirLight.shadow.camera.far = 95;
dirLight.shadow.camera.left = -45;
dirLight.shadow.camera.right = 45;
dirLight.shadow.camera.top = 45;
dirLight.shadow.camera.bottom = -45;
dirLight.shadow.bias = -0.0005;
scene.add(dirLight);

// Soft wide-reach navigation fill when submerged so deep corridors & drop-shafts stay clearly readable far ahead
const underwaterFill = new THREE.PointLight(0x64bfb2, 0.0, 52, 0.95);
scene.add(underwaterFill);

const audio = new DreamAudioEngine();
const labyrinth = new PoolLabyrinth(scene, { isMobile });
const postFX = new AAAPostFX(renderer, scene, camera, { isMobile });
const player = new LeafPlayer(scene, () => {
  audio.playLeafCrumble();
});

let gameState = 'loading'; // 'loading' | 'playing' | 'ended'
let gameElapsed = 0;
let renderElapsed = 0;
const input = { w: false };
let isDragging = false;
let lastMouseX = 0;
let lastMouseY = 0;

function formatCountdown(remainingSeconds) {
  const clamped = Math.max(0, Math.ceil(remainingSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function triggerBlackoutLoss() {
  gameState = 'ended';
  input.w = false;
  if (document.pointerLockElement === canvas) {
    document.exitPointerLock();
  }
  audio.fadeOut();
  blackout.classList.add('active');
}

function requestSafePointerLock() {
  if (isTouchDevice || !canvas.requestPointerLock) return;
  try {
    const res = canvas.requestPointerLock();
    if (res && typeof res.catch === 'function') {
      res.catch(() => {});
    }
  } catch (_) {}
}

function unlockAudioOnFirstGesture() {
  if (gameState !== 'ended') {
    audio.start();
  }
}

// Controls: Keyboard (W only to swim forward along camera direction)
window.addEventListener('keydown', (e) => {
  unlockAudioOnFirstGesture();
  const k = e.key.toLowerCase();
  if (k === 'w' || k === 'arrowup') input.w = true;
  if (k === 'm') audio.toggleMute();
});

window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'w' || k === 'arrowup') input.w = false;
});

// Controls: Mouse look (clamped against single-frame pointer-lock spikes for velvet steering)
window.addEventListener('mousemove', (e) => {
  if (gameState !== 'playing') return;
  if (document.pointerLockElement === canvas) {
    const mx = THREE.MathUtils.clamp(e.movementX, -60, 60);
    const my = THREE.MathUtils.clamp(e.movementY, -60, 60);
    player.targetYaw -= mx * 0.0020;
    player.targetPitch = THREE.MathUtils.clamp(player.targetPitch - my * 0.0018, -0.82, 0.82);
  } else if (isDragging) {
    const dx = THREE.MathUtils.clamp(e.clientX - lastMouseX, -60, 60);
    const dy = THREE.MathUtils.clamp(e.clientY - lastMouseY, -60, 60);
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    player.targetYaw -= dx * 0.0032;
    player.targetPitch = THREE.MathUtils.clamp(player.targetPitch - dy * 0.0025, -0.82, 0.82);
  }
});

canvas.addEventListener('mousedown', (e) => {
  if (gameState !== 'playing') return;
  unlockAudioOnFirstGesture();
  isDragging = true;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  if (document.pointerLockElement !== canvas) {
    requestSafePointerLock();
  }
});

window.addEventListener('mouseup', () => {
  isDragging = false;
});

// Controls: Mobile Multi-Touch (simultaneous Hold-to-Swim + Drag-to-Steer)
let lookTouchId = null;
let lastTouchX = 0;
let lastTouchY = 0;
let hasSteeredTouch = false;

canvas.addEventListener('touchstart', (e) => {
  if (gameState !== 'playing') return;
  unlockAudioOnFirstGesture();
  e.preventDefault();
  for (const touch of e.changedTouches) {
    if (lookTouchId === null) {
      lookTouchId = touch.identifier;
      lastTouchX = touch.clientX;
      lastTouchY = touch.clientY;
    }
  }
}, { passive: false });

canvas.addEventListener('touchmove', (e) => {
  if (gameState !== 'playing' || lookTouchId === null) return;
  e.preventDefault();
  for (const touch of e.changedTouches) {
    if (touch.identifier === lookTouchId) {
      const dx = THREE.MathUtils.clamp(touch.clientX - lastTouchX, -60, 60);
      const dy = THREE.MathUtils.clamp(touch.clientY - lastTouchY, -60, 60);
      lastTouchX = touch.clientX;
      lastTouchY = touch.clientY;
      player.targetYaw -= dx * 0.0046;
      player.targetPitch = THREE.MathUtils.clamp(player.targetPitch - dy * 0.0038, -0.82, 0.82);
      if (!hasSteeredTouch && mobileLookHint) {
        hasSteeredTouch = true;
        mobileLookHint.style.opacity = '0';
      }
      break;
    }
  }
}, { passive: false });

const clearLookTouch = (e) => {
  for (const touch of e.changedTouches) {
    if (touch.identifier === lookTouchId) {
      lookTouchId = null;
      break;
    }
  }
};
canvas.addEventListener('touchend', clearLookTouch, { passive: true });
canvas.addEventListener('touchcancel', clearLookTouch, { passive: true });

if (mobileSwimBtn) {
  const startSwim = (e) => {
    e.preventDefault();
    if (gameState !== 'playing') return;
    unlockAudioOnFirstGesture();
    input.w = true;
    mobileSwimBtn.classList.add('pressed');
  };
  const stopSwim = (e) => {
    if (e) e.preventDefault();
    input.w = false;
    mobileSwimBtn.classList.remove('pressed');
  };
  mobileSwimBtn.addEventListener('touchstart', startSwim, { passive: false });
  mobileSwimBtn.addEventListener('touchend', stopSwim, { passive: false });
  mobileSwimBtn.addEventListener('touchcancel', stopSwim, { passive: false });
  mobileSwimBtn.addEventListener('pointerdown', startSwim);
  mobileSwimBtn.addEventListener('pointerup', stopSwim);
  mobileSwimBtn.addEventListener('pointercancel', stopSwim);
}

if (mobileMuteBtn) {
  mobileMuteBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const muted = audio.toggleMute();
    mobileMuteBtn.classList.toggle('muted', muted);
  });
}

// Pause clock smoothly when tab is hidden to save battery/GPU on mobile & laptops
let isPageHidden = false;
document.addEventListener('visibilitychange', () => {
  isPageHidden = document.hidden;
  if (isPageHidden) {
    input.w = false;
    if (mobileSwimBtn) mobileSwimBtn.classList.remove('pressed');
  } else {
    clock.getDelta(); // Flush accumulated background time
  }
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDPR));
  renderer.setSize(window.innerWidth, window.innerHeight);
  postFX.setSize(window.innerWidth, window.innerHeight);
});

// Trailing third-person chase camera: lags smoothly behind the leaf's yaw/pitch
// so the tip of the leaf turns & pitches first and leads the camera into every turn.
const desiredCamPos = new THREE.Vector3();
const currentCamPos = new THREE.Vector3();
const desiredCamTarget = new THREE.Vector3();
const currentCamTarget = new THREE.Vector3();
let camYaw = 0;
let camPitch = 0;
let camInitialized = false;

let underwaterBlend = 0;
let depthDarkness = 0;

function wrapAngle(angle) {
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function updateCamera(dt) {
  if (!camInitialized) {
    camYaw = player.yaw;
    camPitch = player.pitch;
  } else {
    const yawAlpha = 1.0 - Math.exp(-3.5 * dt);
    const pitchAlpha = 1.0 - Math.exp(-3.8 * dt);
    camYaw += wrapAngle(player.yaw - camYaw) * yawAlpha;
    camPitch += (player.pitch - camPitch) * pitchAlpha;
  }

  const dist = 3.15;
  const lookAhead = 2.8;
  const sinY = Math.sin(camYaw);
  const cosY = Math.cos(camYaw);
  const cosP = Math.cos(camPitch);
  const sinP = Math.sin(camPitch);

  // Camera trailing forward vector (lags smoothly behind the leaf's steered direction)
  const fwdX = -sinY * cosP;
  const fwdY = sinP;
  const fwdZ = -cosY * cosP;

  // Camera trails behind the leaf and can remain above the water surface or dive down all 3 levels
  desiredCamPos.set(
    player.position.x - fwdX * dist,
    THREE.MathUtils.clamp(player.position.y - fwdY * dist + 0.78, -20.1, 5.2),
    player.position.z - fwdZ * dist
  );

  desiredCamTarget.set(
    player.position.x + fwdX * lookAhead,
    player.position.y + fwdY * lookAhead + 0.36,
    player.position.z + fwdZ * lookAhead
  );

  const clampedPos = labyrinth.clampCameraPosition(player.position, desiredCamPos);

  if (!camInitialized) {
    currentCamPos.copy(clampedPos);
    currentCamTarget.copy(desiredCamTarget);
    camInitialized = true;
  } else {
    // Silky damped positional follow matching the smooth chase arc
    const posAlpha = 1.0 - Math.exp(-6.5 * dt);
    const targetAlpha = 1.0 - Math.exp(-7.5 * dt);
    currentCamPos.lerp(clampedPos, posAlpha);
    currentCamTarget.lerp(desiredCamTarget, targetAlpha);
  }

  camera.position.copy(currentCamPos);
  camera.lookAt(currentCamTarget);

  // Smoothly darken as you descend through the lower levels, with extended vision further down shafts & corridors
  const isCamUnderwater = camera.position.y < WATER_LEVEL;
  const rawCamDepth = THREE.MathUtils.clamp((WATER_LEVEL - camera.position.y) / 14.0, 0.0, 1.0);
  const rawPlayerDepth = THREE.MathUtils.clamp((WATER_LEVEL - player.position.y) / 14.0, 0.0, 1.0);
  const targetDepth = isCamUnderwater ? Math.max(rawCamDepth, rawPlayerDepth * 0.85) : rawPlayerDepth * 0.2;

  const envLerp = 1.0 - Math.exp(-4.5 * dt);
  underwaterBlend += ((isCamUnderwater ? 1.0 : 0.0) - underwaterBlend) * envLerp;
  depthDarkness += (targetDepth - depthDarkness) * envLerp;

  blendedUnderwaterFog.lerpColors(shallowUnderwaterFogColor, deepUnderwaterFogColor, depthDarkness);
  const targetFogCol = isCamUnderwater ? blendedUnderwaterFog : airFogColor;
  const targetUwDensity = THREE.MathUtils.lerp(0.016, 0.021, depthDarkness);
  const targetFogDensity = isCamUnderwater ? targetUwDensity : 0.015;

  scene.fog.color.lerp(targetFogCol, envLerp);
  scene.background.lerp(targetFogCol, envLerp);
  scene.fog.density += (targetFogDensity - scene.fog.density) * envLerp;

  // Clamped dark plateau: gets noticeably darker going down, while keeping clear long-range sightlines
  const uwHemiTarget = THREE.MathUtils.lerp(0.62, 0.48, depthDarkness);
  hemiLight.intensity = THREE.MathUtils.lerp(0.56, uwHemiTarget, underwaterBlend);
  blendedUwHemiGround.lerpColors(shallowHemiGround, deepHemiGround, depthDarkness);
  hemiLight.groundColor.lerpColors(airHemiGround, blendedUwHemiGround, underwaterBlend);

  const uwDirTarget = THREE.MathUtils.lerp(0.68, 0.36, depthDarkness);
  dirLight.intensity = THREE.MathUtils.lerp(1.05, uwDirTarget, underwaterBlend);

  const uwEnvTarget = THREE.MathUtils.lerp(0.11, 0.075, depthDarkness);
  scene.environmentIntensity = THREE.MathUtils.lerp(0.13, uwEnvTarget, underwaterBlend);

  // Extended navigation aura ahead & slightly down/above the player underwater for deep visibility
  underwaterFill.intensity = THREE.MathUtils.lerp(12.0, 24.0, depthDarkness) * underwaterBlend;
  underwaterFill.position.set(
    player.position.x + fwdX * 3.0,
    Math.min(-0.35, player.position.y + 1.6),
    player.position.z + fwdZ * 3.0
  );

  labyrinth.waterMat.uniforms.uFogColor.value.copy(scene.fog.color);
  labyrinth.waterMat.uniforms.uFogDensity.value = scene.fog.density;
}

// Initialize player & start animation loop
const clock = new THREE.Clock();

async function init() {
  timerDisplay.textContent = formatCountdown(DEATH_TIME_SECONDS);
  setLoadProgress(0.08);

  // Stage 1 (0.08 -> 0.62): Actual procedural PBR concrete synthesis + 3-level labyrinth build
  await labyrinth.init((p) => {
    setLoadProgress(0.08 + p * 0.54);
  });

  postFX.setVolumetricLights(labyrinth.volumetricLights);
  player.position.set(labyrinth.startPos.x, MAX_PLAYER_Y, labyrinth.startPos.z);
  updateCamera(1);
  setLoadProgress(0.65);

  // Stage 2 (0.65 -> 0.96): Actual GLB download & decode progress of player_leaves.glb
  try {
    await player.load('./assets/player_leaves.glb', (p) => {
      setLoadProgress(0.65 + p * 0.31);
    });
  } catch (err) {
    console.error('Failed to load player_leaves.glb:', err);
  }

  // Stage 3 (0.96 -> 1.00): Warm up initial GPU shader compile & first frame render
  labyrinth.update(0, player.position, 0);
  postFX.render(0, dirLight, underwaterBlend, depthDarkness);
  setLoadProgress(1.0);

  // Brief beat at 100% then fade the red loading line directly into the live game
  await new Promise((resolve) => window.setTimeout(resolve, 180));
  clock.getDelta();
  gameState = 'playing';
  if (loadingScreen) {
    loadingScreen.classList.remove('visible');
  }
  animate();
}

let endFadeTimer = 0;

function animate() {
  requestAnimationFrame(animate);
  if (isPageHidden) return;

  const dt = Math.min(clock.getDelta(), 0.05);
  renderElapsed += dt;

  // Stop GPU rendering once blackout loss fade is fully complete
  if (gameState === 'ended') {
    endFadeTimer += dt;
    if (endFadeTimer > 1.5) return;
  }

  let speed = 0;
  if (gameState === 'playing') {
    gameElapsed += dt;
    const remaining = Math.max(0, DEATH_TIME_SECONDS - gameElapsed);
    timerDisplay.textContent = formatCountdown(remaining);
    speed = player.update(dt, renderElapsed, gameElapsed, input, labyrinth, camYaw);
    audio.updateSwimSound(speed);

    if (remaining <= 0) {
      timerDisplay.textContent = '00:00';
      triggerBlackoutLoss();
    }
  } else if (gameState === 'menu') {
    // Gentle idle bobbing right at the waterline on start screen
    player.modelPivot.position.y = Math.min(0.02, Math.sin(renderElapsed * 1.6) * 0.02);
  }

  labyrinth.update(renderElapsed, player.position, speed);
  updateCamera(dt);
  audio.updateDepth(camera.position.y, player.position.y);
  postFX.render(renderElapsed, dirLight, underwaterBlend, depthDarkness);
}

init();
