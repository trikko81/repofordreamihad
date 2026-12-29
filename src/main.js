import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import '@babylonjs/core/Collisions/collisionCoordinator';
import { buildRoom } from './room.js';
import './style.css';

const canvas = document.querySelector('#room');
const entrance = document.querySelector('#entrance');
const enter = document.querySelector('#enter');
const task = document.querySelector('#task');
const reticle = document.querySelector('#reticle');
const prompt = document.querySelector('#interact');
const phoneShortcut = document.querySelector('#phone-shortcut');
const touch = document.querySelector('#touch');
const coarse = matchMedia('(pointer: coarse)').matches;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const laptopDialog = document.querySelector('#chromebook');
const phoneDialog = document.querySelector('#phone');

if (coarse) document.querySelector('.intro small').textContent = 'Drag to look. Use the arrow buttons to walk.';

function start() {
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: false, adaptToDeviceRatio: false });
  const scene = new Scene(engine);
  scene.clearColor = new Color4(.72,.78,.76,1);
  scene.ambientColor = new Color3(.62,.68,.66);
  scene.fogMode = Scene.FOGMODE_LINEAR;
  scene.fogColor = Color3.FromHexString('#ccc5a8');
  scene.fogStart = 7.4;
  scene.fogEnd = 26;
  scene.collisionsEnabled = true;
  const light = new HemisphericLight('classroom daylight', new Vector3(.4,1,-.31), scene);
  light.intensity = .94;
  light.groundColor = new Color3(.47,.49,.43);
  const fill = new HemisphericLight('room bounce', new Vector3(-.3,-1,-.15), scene);
  fill.intensity = .43;
  fill.groundColor = new Color3(.3,.31,.29);
  const camera = new UniversalCamera('student view', new Vector3(-3.52,1.61,-6.94), scene);
  camera.inputs.clear();
  camera.rotation.set(.105, .23, 0);
  camera.minZ = .05;
  camera.maxZ = 50;
  camera.fov = 1.12;
  camera.inertia = 0;
  camera.ellipsoid = new Vector3(.26,.74,.26);
  camera.ellipsoidOffset = new Vector3(0,-.55,0);
  camera.checkCollisions = true;
  const { friendsReady, hinge, devices } = buildRoom(scene, reducedMotion);
  enter.disabled = true;
  friendsReady.then(() => { enter.disabled = false; }).catch((error) => {
    console.error(error);
    entrance.querySelector('p:not(.eyebrow)').textContent = 'Could not load the two character models. Reload the page to try again.';
  });

  function resize() {
    const height = Math.max(1,canvas.clientHeight);
    const width = Math.max(1,canvas.clientWidth);
    const scale = Math.max(width/904,height/566,1);
    engine.setSize(Math.round(width/scale), Math.round(height/scale), true);
  }
  resize();
  window.addEventListener('resize',resize);

  const keys = new Set();
  const inputKeys = new Set(['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight']);
  const labels = { chromebook:'Open Chromebook', phone:'Check phone' };
  let active=false, dialog=null, current=null, opening=false, opened=false, drag=null;
  let time=0, lidStart=0;

  function setPrompt(device) {
    if (device===current) return;
    current=device;
    prompt.hidden=!device;
    if (device) prompt.textContent=(coarse?'':'E · ')+(device==='chromebook'&&opened?'Look at Chromebook':labels[device]);
  }
  function look(x,y) {
    camera.rotation.y+=x*.0034;
    camera.rotation.x=Math.max(-1.36,Math.min(1.36,camera.rotation.x+y*.0034));
  }
  function releaseMouse() {
    if (document.pointerLockElement===canvas) document.exitPointerLock();
  }
  function captureMouse() {
    if (!coarse && canvas.requestPointerLock && document.pointerLockElement!==canvas) {
      try { canvas.requestPointerLock()?.catch(()=>{}); } catch { /* Drag controls still work. */ }
    }
  }

  function showDevice(which) {
    if (which==='chromebook') {
      task.querySelector('span').textContent='CHROMEBOOK';
      task.querySelector('p').textContent='Check the phone beside it.';
    } else {
      task.querySelector('span').textContent='PHONE';
      task.querySelector('p').textContent='The messages are still a placeholder.';
    }
    dialog=which==='chromebook'?laptopDialog:phoneDialog;
    keys.clear();
    releaseMouse();
    setPrompt(null);
    touch.hidden=true;
    phoneShortcut.hidden=true;
    reticle.hidden=true;
    dialog.showModal();
  }
  function interact() {
    if (!active || dialog || opening || !current) return;
    if (current==='phone' || opened || reducedMotion) {
      if (current==='chromebook') { opened=true;hinge.rotation.x=.22; }
      showDevice(current);
    } else {
      opening=true;
      lidStart=time;
      keys.clear();
      setPrompt(null);
    }
  }

  enter.addEventListener('click',()=>{
    active=true;
    entrance.hidden=true;
    task.hidden=false;
    reticle.hidden=false;
    touch.hidden=!coarse;
    canvas.focus();
    captureMouse();
  });
  window.addEventListener('keydown',(event)=>{
    if(!active||dialog||event.altKey||event.ctrlKey||event.metaKey)return;
    if(inputKeys.has(event.code)){event.preventDefault();keys.add(event.code);}
    if(event.code==='KeyE'&&!event.repeat)interact();
    if(event.code==='KeyP'&&!event.repeat&&!phoneShortcut.hidden)showDevice('phone');
  });
  window.addEventListener('keyup',(event)=>keys.delete(event.code));
  window.addEventListener('blur',()=>keys.clear());
  document.addEventListener('pointerlockchange',()=>keys.clear());
  document.addEventListener('pointerlockerror',()=>{});
  document.addEventListener('mousemove',(event)=>{
    if(active&&!dialog&&!opening&&document.pointerLockElement===canvas)look(event.movementX,event.movementY);
  });
  canvas.tabIndex=0;
  canvas.addEventListener('pointerdown',(event)=>{
    if (!active||dialog||opening) return;
    if (document.pointerLockElement===canvas) { interact();return; }
    canvas.setPointerCapture(event.pointerId);
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
  });
  canvas.addEventListener('pointermove',(event)=>{
    if(drag?.id!==event.pointerId||dialog||opening)return;
    const x=event.clientX-drag.x,y=event.clientY-drag.y;
    if(Math.abs(x)+Math.abs(y)>0){look(x,y);drag={id:drag.id,x:event.clientX,y:event.clientY,moved:true};}
  });
  canvas.addEventListener('pointerup',(event)=>{
    if(drag?.id!==event.pointerId)return;
    if(!drag.moved){if(current)interact();else captureMouse();}
    drag=null;
  });
  canvas.addEventListener('pointercancel',()=>{ drag=null; });
  prompt.addEventListener('click',interact);
  phoneShortcut.addEventListener('click',()=>showDevice('phone'));
  for(const button of touch.querySelectorAll('button')){
    const key=button.dataset.key;
    button.addEventListener('pointerdown',(event)=>{event.preventDefault();button.setPointerCapture(event.pointerId);keys.add(key);});
    for(const type of ['pointerup','pointercancel','lostpointercapture']) button.addEventListener(type,()=>keys.delete(key));
  }
  for(const panel of [laptopDialog,phoneDialog]){
    panel.querySelector('[data-close]').addEventListener('click',()=>panel.close());
    panel.addEventListener('close',()=>{
      dialog=null;canvas.focus();reticle.hidden=false;touch.hidden=!coarse;keys.clear();
    });
  }

  engine.runRenderLoop(()=>{
    const dt=Math.min(.045,engine.getDeltaTime()/1000);time+=dt;
    if(opening){
      const f=Math.min(1,(time-lidStart)/.68);
      hinge.rotation.x=-1.56+1.78*(f*f*(3-2*f));
      if(f===1){opening=false;opened=true;showDevice('chromebook');}
    }
    if(active&&!dialog&&!opening){
      phoneShortcut.hidden=!opened||Math.min(Vector3.Distance(camera.position,devices.phone),Vector3.Distance(camera.position,devices.chromebook))>2.45;
      const forward=Number(keys.has('KeyW')||keys.has('ArrowUp'))-Number(keys.has('KeyS')||keys.has('ArrowDown'));
      const strafe=Number(keys.has('KeyD'))-Number(keys.has('KeyA'));
      camera.rotation.y+=(Number(keys.has('ArrowRight'))-Number(keys.has('ArrowLeft')))*dt*1.7;
      const a=camera.rotation.y, step=dt*2.65/Math.max(1,Math.hypot(forward,strafe));
      camera.cameraDirection.set((Math.sin(a)*forward+Math.cos(a)*strafe)*step,0,(Math.cos(a)*forward-Math.sin(a)*strafe)*step);
      const heading=camera.getDirection(Vector3.Forward());
      let best=null, score=.68;
      for(const [device,position] of Object.entries(devices)){
        if(device==='phone'&&!opened)continue;
        const delta=position.subtract(camera.position), distance=delta.length();
        const alignment=Vector3.Dot(heading,delta.scale(1/Math.max(distance,.001)));
        if(distance<2.1&&alignment>score){score=alignment;best=device;}
      }
      setPrompt(best);
    } else camera.cameraDirection.setAll(0);
    scene.render();
  });
}

try { start(); } catch(error) {
  console.error(error);
  entrance.querySelector('p:not(.eyebrow)').textContent='Could not start the 3D classroom. Check that this browser supports WebGL.';
  enter.disabled=true;
}
