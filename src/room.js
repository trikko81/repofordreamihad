import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';

export function buildRoom(scene) {
  function material(name, color, emission = 0) {
    const item = new StandardMaterial(name, scene);
    item.diffuseColor = Color3.FromHexString(color);
    item.emissiveColor = item.diffuseColor.scale(emission);
    item.specularColor = Color3.Black();
    return item;
  }
  const m = {
    cream: material('paint', '#eee5ca', .07), blue: material('wainscot', '#88a7a7', .055), trim: material('trim', '#fff3d9'),
    roof: material('ceiling', '#d4d7c7'), wood: material('maple laminate', '#c89560'), edge: material('desk edges', '#7d583f'),
    metal: material('powder coated frames', '#39484b'), blueChair: material('chairs', '#538483'), gold: material('empty chair', '#d9a93f', .22),
    chalk: material('chalkboard', '#30594b'), chalkMark: material('chalk', '#b3c9a0'),
    glass: material('gold daylight', '#ffdc83', .42), glassEdge: material('warm window glare', '#ffe2a2', .25),
    lime: material('plant', '#638758'), red: material('brick red', '#ad6151'), paper: material('paper', '#f0dfb7'),
    charcoal: material('device shells', '#3d474d'), keys: material('keyboard', '#1f2c37'),
    screen: material('screen glass', '#91dadc', .38), carpet: material('welcome mat', '#425957'),
  };
  function box(name, x, y, z, width, height, depth, mat, { parent = null, collide = false } = {}) {
    const mesh = CreateBox(name, { width, height, depth }, scene);
    mesh.parent = parent;
    mesh.position.set(x, y, z);
    mesh.material = mat;
    mesh.checkCollisions = collide;
    mesh.isPickable = false;
    return mesh;
  }
  function oval(name, x, y, z, width, height, depth, mat, parent) {
    const mesh = CreateSphere(name,{diameter:1,segments:10},scene);
    mesh.parent=parent;
    mesh.position.set(x,y,z);
    mesh.scaling.set(width,height,depth);
    mesh.material=mat;
    mesh.isPickable=false;
    return mesh;
  }
  const floorMat = material('speckled classroom tile', '#ffffff');
  const tiles = new DynamicTexture('tile atlas', 128, scene, false, 1);
  const ctx = tiles.getContext();
  let seed = 7;
  function random() { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; }
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    ctx.fillStyle = '#a59e89'; ctx.fillRect(x*32, y*32, 32, 32);
    ctx.fillStyle = ['#cec9b4', '#bbb7a0', '#d4cfb9', '#c4bfac'][(x+y*3)%4]; ctx.fillRect(x*32+2, y*32+2, 30, 30);
    for (let i = 0; i < 70; i++) {
      ctx.fillStyle = random() > .5 ? '#aca994' : '#d8d5c2';
      ctx.fillRect(x*32+2+Math.floor(random()*28), y*32+2+Math.floor(random()*28), 1, 1);
    }
  }
  tiles.update();
  tiles.uScale = 5; tiles.vScale = 6;
  floorMat.diffuseTexture = tiles;
  const floor = CreateGround('floor', { width: 12, height: 15 }, scene);
  floor.material = floorMat; floor.isPickable = false;
  const grout = material('tile seams', '#918c78', .08);
  const seams = [];
  for (let x = -5.25; x < 6; x += .75) seams.push(box('tile seam', x,.006,0,.012,.012,14.8,grout));
  for (let z = -6.75; z < 7.5; z += .75) seams.push(box('tile seam', 0,.006,z,11.8,.012,.012,grout));
  Mesh.MergeMeshes(seams, true).isPickable = false;

  box('acoustic ceiling', 0, 3.37, 0, 12, .13, 15, m.roof);
  for (const x of [-5.95, 5.95]) {
    box('side wall', x, 1.68, 0, .2, 3.36, 15, m.cream, { collide: true });
    box('painted side panel', x*.979, .49, 0, .08, .98, 15, m.blue);
    box('side rail', x*.974, 1, 0, .09, .06, 15, m.trim);
  }
  box('front wall', 0, 1.68, 7.4, 12, 3.36, .2, m.cream, { collide: true });
  box('rear wall left', -4.99, 1.68, -7.42, 2.02, 3.36, .19, m.cream, { collide: true });
  box('rear wall right', 1.8, 1.68, -7.42, 8.4, 3.36, .19, m.cream, { collide: true });
  box('door header', -3.53, 2.83, -7.4, .91, 1.06, .19, m.cream);
  // Solid corridor limit keeps the player on the classroom side of the open doorway.
  const limit = box('corridor limit', -3.52, 1.4, -7.58, 1.2, 2.8, .12, m.cream, { collide: true });
  limit.visibility = 0;
  for (const x of [-4.04,-3.03]) box('doorframe', x, 1.13, -7.27, .1, 2.28, .17, m.wood);
  box('threshold', -3.53,.012,-6.94, 1.4,.024,.79,m.carpet);
  const door = box('open classroom door', -4.25, 1.07, -7.02, .09, 2.13, .87, m.wood);
  door.rotation.y = -.25;

  box('blackboard frame', .25, 1.99, 7.24, 6.58, 1.59, .13, m.wood);
  box('green chalkboard', .25, 2.01, 7.15, 6.42, 1.44, .07, m.chalk);
  box('chalk tray', .25, 1.258, 7.05, 6.48, .07, .18, m.trim);
  box('chalk stick', -.75, 1.306, 7.07, .16, .024, .026, m.paper);
  for (const [x,y,w] of [[-2,2.39,1.1],[-2.18,2.11,.73],[-2.24,1.94,.61],[1.72,2.28,.62],[1.57,2.13,.92]]) {
    box('faint chalk strokes', x,y,7.108,w,.019,.005,m.chalkMark);
  }
  box('lectern', 3.87,.49,6.18,.56,.98,.49,m.wood,{collide:true});
  const lectern = box('lectern top',3.87,1.03,6.15,.72,.09,.63,m.edge); lectern.rotation.x = -.13;
  const wash = material('soft window spill', '#ffe098', .25);
  wash.alpha=.31;
  for (const z of [-4.83,-1.02,2.79]) {
    box('window casing', 5.8,2.09,z,.17,2.13,3.32,m.trim);
    box('frosted yellow window', 5.695,2.11,z,.035,1.94,3.09,m.glass);
    for(const dx of [-.51,.51])box('window sash', 5.664,2.11,z+dx,.046,1.94,.056,m.glassEdge);
    box('window rail', 5.659,1.94,z,.054,.063,3.09,m.trim);
    box('deep sill', 5.68,1.055,z,.37,.09,3.41,m.trim);
    const patch = box('light on tile',3.93,.014,z+.37,2.94,.016,2.35,wash);
    patch.rotation.y = -.19;
  }
  for (const z of [-4.6, 0, 4.6]) for (const x of [-2.8, 2.8]) box('ceiling fixture',x,3.256,z,1.6,.055,.42,m.glassEdge);
  const clock = CreateCylinder('classroom clock',{diameter:.45,height:.08,tessellation:18},scene);
  clock.rotation.x = Math.PI/2; clock.position.set(-3.62,2.63,7.22); clock.material=m.paper; clock.isPickable=false;
  box('clock minute hand',-3.62,2.68,7.17,.022,.13,.02,m.metal);
  const hand=box('clock hour hand',-3.66,2.61,7.164,.12,.02,.018,m.metal);hand.rotation.z=.45;
  for (const [z,color] of [[-3.7,m.red],[-2.65,m.blueChair],[1.65,m.lime],[2.65,m.paper]]) {
    box('classroom poster',-5.79,1.88,z,.055,.65,.69,color);
    for (let i=0;i<3;i++) box('poster markings',-5.754,1.86-i*.075,z,.006,.019,.4-i*.07,m.trim);
  }
  box('bookcase',-5.25,.61,4.97,1.02,1.21,2.26,m.edge,{collide:true});
  for(const y of [.18,.55,.92,1.22]) box('bookcase shelf',-4.95,y,4.97,.71,.05,2.3,m.wood);
  for(let i=0;i<17;i++){
    const y=i<9?.69:1.02;
    box('book',-4.76,y,4.14+(i%9)*.195,.3,.18+(i%3)*.032,.135,[m.red,m.lime,m.blueChair,m.paper][i%4]);
  }
  box('plant pot',-4.96,1.35,5.58,.25,.23,.25,m.red);
  for (let i=0;i<5;i++) { const leaf=box('plant leaf',-4.96+(i-2)*.045,1.54+(i%2)*.07,5.58,.08,.25,.14,m.lime); leaf.rotation.z=(2-i)*.31; }

  function tabletop(x,z,angle) {
    const root=new TransformNode('trapezoid desk',scene);root.position.set(x,0,z);root.rotation.y=angle;
    const outline=[[-.74,-.31],[.74,-.31],[.824,-.255],[1.018,.24],[.998,.31],[-.998,.31],[-1.018,.24],[-.824,-.255]];
    const positions=outline.flatMap(([u,v])=>[u,.76,v]).concat(outline.flatMap(([u,v])=>[u,.82,v]));
    const n=outline.length;
    const indices=[];
    for(let i=1;i<n-1;i++) indices.push(n,n+i,n+i+1,0,i+1,i);
    for(let i=0;i<n;i++) {const j=(i+1)%n;indices.push(i,n+j,n+i,i,j,n+j);}
    const normals=[];VertexData.ComputeNormals(positions,indices,normals);
    const mesh=new Mesh('trapezoid laminate top',scene);
    const data=new VertexData();Object.assign(data,{positions,indices,normals});data.applyToMesh(mesh);
    mesh.convertToFlatShadedMesh();mesh.material=m.wood;mesh.material.backFaceCulling=false;mesh.parent=root;mesh.isPickable=false;mesh.checkCollisions=true;
    for(const dx of [-.68,.68])for(const dz of [-.23,.23]) box('desk leg',dx,.38,dz,.055,.76,.06,m.metal,{parent:root});
  }
  function group(x,z){tabletop(x,z-.325,0);tabletop(x,z+.325,Math.PI);}
  function chair(x,z,angle=0,highlight=false){
    const root=new TransformNode('chair', scene);root.position.set(x,0,z);root.rotation.y=angle;
    const shell=highlight?m.gold:m.blueChair;
    const seat=oval('rounded seat',0,.45,0,.56,.09,.51,shell,root);seat.checkCollisions=true;
    const back=oval('molded chair back',0,.75,-.202,.55,.47,.088,shell,root);
    back.rotation.x=.08;back.checkCollisions=true;
    for(const dx of [-.2,.2])for(const dz of [-.17,.17]) box('chair frame',dx,.22,dz,.047,.44,.047,m.metal,{parent:root});
    return root;
  }
  for (const [x,z] of [[-2.65,-.6],[.65,.6],[3.5,2.1],[-2.55,2.91],[.75,4.28]]) {
    group(x,z);
    chair(x-.45,z-.91);chair(x+.45,z+.91,Math.PI);
    if(x<0) chair(x+.48,z-.91);
  }
  group(-1.42,-3.66);chair(-1.86,-4.59);chair(-.95,-2.75,Math.PI);
  group(4.03,4.96);chair(3.58,4.05);chair(4.48,5.88,Math.PI);
  chair(-1.99,3.84,Math.PI);chair(.3,3.36);chair(3.05,1.17);
  group(3.23,-4.02);
  const targetChair=chair(3.03,-4.98,0,true);
  chair(3.03,-3.08,Math.PI);
  chair(4.54,-3.99,-Math.PI/2);
  const tape=material('gold floor marker','#e5be60',.24);
  for(const dx of [-.36,.36])box('seat marker',3.03+dx,.018,-5.03,.037,.03,.69,tape);
  box('seat marker',3.03,.018,-5.375,.75,.03,.037,tape);

  const actors=[];
  function person(x,z,angle,stocky){
    const body=new TransformNode(stocky?'stocky placeholder':'slim placeholder',scene);
    body.position.set(x,0,z);body.rotation.y=angle;
    const top=new TransformNode('idle upper body',scene);top.parent=body;top.position.y=.58;
    const skin=material('placeholder skin',stocky?'#b78769':'#caa386'),shirt=stocky?m.red:m.blueChair;
    const hair=material('placeholder hair',stocky?'#473630':'#564033');
    const faceShadow=material('face shadow',stocky?'#99674f':'#aa7c65');
    const w=stocky?.51:.34, h=stocky?.37:.49, head=stocky?.285:.248;
    oval('rounded torso',0,h*.46,-.085,w,h,.32,shirt,top);
    oval('neck',0,h-.002,-.069,.125,.12,.135,skin,top);
    oval('human face',0,h+.145,-.04,head,.294,.245,skin,top).convertToFlatShadedMesh();
    oval('jaw',0,h+.071,-.004,stocky?.215:.176,.134,.177,skin,top);
    oval('nose',0,h+.141,.082,stocky?.051:.044,.073,.056,skin,top);
    oval('mouth',0,h+.079,.078,stocky?.083:.068,.015,.014,faceShadow,top);
    oval('hair crown',0,h+.247,-.062,head+.025,stocky?.126:.155,.243,hair,top).convertToFlatShadedMesh();
    oval('hair at nape',0,h+.179,-.121,head*.92,.167,.133,hair,top);
    const fringe=oval('side-swept hair',stocky?-.044:.035,h+.238,.039,head*.69,.065,.12,hair,top);
    fringe.rotation.z=stocky?-.13:.25;
    for(const s of [-1,1]){
      oval('ear',s*(head*.473),h+.143,-.048,.039,.076,.043,skin,top);
      oval('eyebrow',s*.053,h+.186,.066,.054,.016,.015,hair,top);
      oval('eye',s*.053,h+.163,.074,.041,.022,.022,m.keys,top);
      oval('seated thigh',s*.115,.495,.096,.179,.167,.45,m.metal,body);
      oval('seated shin',s*.115,.27,.272,.147,.393,.16,m.metal,body);
      oval('shoe',s*.115,.085,.339,.167,.124,.26,m.keys,body);
      const arm=oval('sleeve',s*(w/2-.012),h*.58,.007,.141,.245,.145,shirt,top);arm.rotation.x=-.39;
      const armrest=oval('forearm',s*(w/2-.006),.255,.167,.101,.097,.29,skin,top);armrest.rotation.x=-.15;
    }
    actors.push({top,phase:stocky?.7:2.4});
  }
  person(3.03,-3.08,Math.PI,true);person(4.54,-3.99,-Math.PI/2,false);

  box('Chromebook base',3.02,.842,-4.32,.49,.041,.335,m.charcoal);
  box('Chromebook keyboard',3.02,.866,-4.327,.395,.009,.21,m.keys);
  const hinge=new TransformNode('Chromebook hinge',scene);hinge.position.set(3.02,.865,-4.172);hinge.rotation.x=-1.56;
  box('Chromebook lid',0,.15,0,.49,.3,.033,m.charcoal,{parent:hinge});
  box('Chromebook display',0,.154,-.019,.437,.251,.008,m.screen,{parent:hinge});
  box('phone case',3.46,.845,-4.35,.124,.049,.215,m.keys);
  box('phone dark glass',3.46,.872,-4.35,.107,.005,.188,m.charcoal);
  box('notebook',2.43,.837,-4.22,.24,.026,.31,m.red);
  return { actors, hinge, targetChair, devices:{ chromebook:new Vector3(3.02,.96,-4.31), phone:new Vector3(3.46,.87,-4.35) } };
}
