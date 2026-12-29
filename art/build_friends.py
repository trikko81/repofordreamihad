"""Build two original, textured seated characters using Blender's Python API."""
import math
import random
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "models"
OUT.mkdir(parents=True, exist_ok=True)
SOURCE = Path(sys.argv[sys.argv.index("--") + 1]).resolve() if "--" in sys.argv else None

def texture(name, kind, base, variant):
    size = 128
    rng = random.Random(915 + variant)
    pixels = []
    def spot(u, v, x, y, w, h):
        return math.exp(-((u-x)/w)**2-((v-y)/h)**2)
    for iy in range(size):
        v = iy/(size-1)
        for ix in range(size):
            u = ix/(size-1)
            grain = rng.uniform(-.021,.021)
            grain += .018*math.sin(ix*.44+iy*.26)*math.sin(iy*.55)
            rgb = [c+grain for c in base]
            if kind == "face":
                reflected = min(abs(u-.443),abs(u-.557))
                socket = spot(reflected,v,0,.58,.035,.066)
                whites = spot(reflected,v,0,.575,.023,.023)
                iris = spot(min(abs(u-.448),abs(u-.552)),v,0,.575,.007,.017)
                brow = spot(reflected,v,0,.642,.031,.021)
                cheek = spot(min(abs(u-.409),abs(u-.591)),v,0,.428,.045,.10)
                mouth = spot(u,v,.5,.30,.039,.019)
                nostril = spot(abs(u-.5),v,.016,.42,.009,.016)
                light = spot(u,v,.5,.478,.034,.09)
                beard = spot(u,v,.5,.254,.11,.102)*(.026+.018*variant)
                for c in range(3):
                    rgb[c] += -socket*.123 + whites*.23 - iris*.45 - brow*.22 - mouth*.16 - nostril*.17 + light*.087 - beard
                    rgb[c] += cheek*(.029 if c==0 else -.042)
                rgb[0]+=mouth*.063
            elif kind == "cloth":
                fold = math.sin(u*math.tau*6+math.sin(v*12)*.75)
                seam = min(abs(u-.25),abs(u-.75))
                hem = max(0,1-v*22)*.07
                stain = spot(u,v,.61,.60,.10,.22)*.054
                for c in range(3):
                    rgb[c] += fold*.024 + math.sin(v*32+u*14)*.024 - max(0,.023-seam)*2.7 - hem - stain
                if not variant and 'hoodie' in name:
                    pocket = abs(u-.5) < .128 and .22 < v < .44
                    edge = pocket and (min(abs(u-.5-.128),abs(u-.5+.128))<.012 or min(v-.22,.44-v)<.026)
                    drawstring = .69 < v < .95 and abs(abs(u-.5)-.055)<.009
                    for c in range(3):
                        rgb[c] += (.032 if pocket else 0) - (.088 if edge else 0) + (.18 if drawstring else 0)
                if variant and 'fleece' in name:
                    zipper = .61 < v and abs(u-.5)<.010
                    for c in range(3):
                        rgb[c] += (.081 if zipper else 0) + rng.uniform(-.015,.015)
                if variant and 'track pants' in name:
                    piping = min(abs(u-.23),abs(u-.77))<.014
                    if piping:
                        rgb = [c+.09 for c in rgb]
            elif kind == "hair":
                strand = math.sin(u*math.tau*32+v*2)*.024 + math.sin(u*math.tau*11+v*8)*.025
                rgb = [c+strand for c in rgb]
            pixels.extend([max(0,min(1,c)) for c in rgb] + [1])
    image = bpy.data.images.new(name, width=size, height=size, alpha=False)
    image.colorspace_settings.name = 'sRGB'
    image.pixels.foreach_set(pixels)
    image.pack()
    return image

def material(name, kind, rgb, variant):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb,1)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Roughness'].default_value = .91
    tex = nodes.new('ShaderNodeTexImage')
    tex.image = texture(name+' painted pixels',kind,rgb,variant)
    tex.interpolation = 'Closest'
    mat.node_tree.links.new(tex.outputs['Color'],shader.inputs['Base Color'])
    return mat

def model(name, variant):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    for action in list(bpy.data.actions):
        bpy.data.actions.remove(action, do_unlink=True)
    stocky = variant == 0
    h = 1 if stocky else 1.11
    width = 1.12 if stocky else .83
    ribs = .86*h
    neck = .98*h
    armature = bpy.data.armatures.new(name+' bones')
    rig = bpy.data.objects.new(name+' rig',armature)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active=rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    def bone(label, head, tail, parent=None):
        item = armature.edit_bones.new(label)
        item.head=head; item.tail=tail
        if parent:
            item.parent=armature.edit_bones[parent]
    bone('pelvis',(0,0,.46),(0,.015,.61))
    bone('spine',(0,.015,.59),(0,.025,ribs),'pelvis')
    bone('neck',(0,.018,ribs),(0,-.012,neck),'spine')
    bone('head',(0,-.012,neck),(0,-.018,neck+.25),'neck')
    for s,side in [(-1,'L'),(1,'R')]:
        sx = s*.18*width
        bone('upper_arm.'+side,(sx,.03,ribs),(sx*1.15,-.085,.68*h),'spine')
        bone('forearm.'+side,(sx*1.15,-.085,.68*h),(sx*1.05,-.315,.774*h),'upper_arm.'+side)
        bone('hand.'+side,(sx*1.05,-.315,.774*h),(sx*1.02,-.423,.779*h),'forearm.'+side)
        bone('thigh.'+side,(s*.107,.04,.504),(s*.12,-.29,.49),'pelvis')
        bone('shin.'+side,(s*.12,-.29,.49),(s*.126,-.33,.105),'thigh.'+side)
        bone('foot.'+side,(s*.126,-.33,.105),(s*.126,-.485,.062),'shin.'+side)
    bpy.ops.object.mode_set(mode='OBJECT')
    mats = {
        'face': material(name+' face','face',(.79,.603,.494) if stocky else (.70,.519,.426),variant),
        'skin': material(name+' hands','plain',(.725,.526,.428) if stocky else (.648,.472,.385),variant),
        'shirt': material(name+(' green hoodie' if stocky else ' unbranded charcoal fleece'),'cloth',(.247,.394,.247) if stocky else (.23,.229,.199),variant),
        'pants': material(name+(' denim' if stocky else ' track pants'),'cloth',(.229,.247,.263) if stocky else (.198,.218,.256),variant),
        'hair': material(name+' hair','hair',(.172,.131,.108) if stocky else (.183,.137,.107),variant),
        'shoes': material(name+' shoes','cloth',(.15,.143,.126),variant),
        'eyes': material(name+' eye white','plain',(.63,.55,.44),variant),
    }
    vertices=[]; faces=[]; uvs=[]; groups=[]; slots=[]
    keys=list(mats)
    def rings(levels, n, mat, deform=None):
        start=len(vertices)
        for idx,(center,rx,ry,weights) in enumerate(levels):
            v=idx/(len(levels)-1)
            for i in range(n+1):
                u=i/n
                a=(u-.5)*math.tau
                p=(center[0]+math.sin(a)*rx,center[1]-math.cos(a)*ry,center[2])
                vertices.append(deform(p,u,v) if deform else p)
                uvs.append((u,v))
                groups.append(weights)
        for j in range(len(levels)-1):
            for i in range(n):
                a=start+j*(n+1)+i
                faces.append((a,a+1,a+n+2,a+n+1))
                slots.append(keys.index(mat))
    def axial(top, bottom, radii, mat, label, n=10):
        a,b=Vector(top),Vector(bottom)
        d=(b-a).normalized()
        r=d.cross(Vector((1,0,0))).normalized()
        t=d.cross(r).normalized()
        start=len(vertices)
        for j,(fraction,radius,radius2) in enumerate(radii):
            for i in range(n+1):
                u=i/n; angle=u*math.tau
                vertices.append(tuple(a+(b-a)*fraction+r*radius*math.cos(angle)+t*radius2*math.sin(angle)))
                groups.append({label:1});uvs.append((u,j/(len(radii)-1)))
        for j in range(len(radii)-1):
            for i in range(n):
                k=start+j*(n+1)+i
                faces.append((k,k+1,k+n+2,k+n+1));slots.append(keys.index(mat))
    def body(center,profile,mat,label,n=14):
        rings([((center[0],center[1]+dy,center[2]+z),rx,ry,{label:1}) for z,rx,ry,dy in profile],n,mat)
    rings([((0,.045,z*h),x*width,y,w) for z,x,y,w in [
        (.455,.001,.001,{'pelvis':1}),(.48,.172,.108,{'pelvis':1}),
        (.59,.167,.109,{'pelvis':.6,'spine':.4}),(.70,.178,.112,{'spine':1}),
        (.817,.211,.099,{'spine':1}),(.862,.184,.082,{'spine':1}),(.89,.068,.047,{'spine':1}),
        (.908,.001,.001,{'spine':1})]],14,'shirt')
    body((0,-.006,neck),[(-.088,.053,.049,0),(.02,.055,.051,0),(.052,.036,.033,0)],'skin','neck',10)
    if stocky:
        body((0,.091,ribs),[(-.084,.041,.035,.035),(-.052,.126,.086,.027),(.003,.147,.093,.015),(.07,.106,.065,.027),(.117,.012,.029,.051)],'shirt','spine')
    else:
        body((0,.006,ribs),[(.015,.081,.059,.014),(.051,.081,.057,.01),(.081,.067,.047,.031)],'shirt','spine',12)
    headw=.125 if stocky else .106
    def nose(p,u,v):
        protrusion=.045*math.exp(-((u-.5)/.052)**2-((v-.45)/.105)**2)
        return (p[0],p[1]-protrusion,p[2])
    profile=[(0,.016,.024,-.019),(.021,.083,.058,-.011),(.063,.113,.081,-.007),(.103,.121,.093,0),(.144,.124,.104,.005),(.176,.119,.100,.014),(.207,.107,.090,.019),(.232,.079,.068,.023),(.252,.002,.002,.026)]
    rings([((0,dy,neck+z),x*(headw/.124),y,{'head':1}) for z,x,y,dy in profile],20,'face',nose)
    if stocky:
        def hairline(p,u,v):
            front=math.exp(-((u-.5)/.20)**2)
            sweep=math.sin((u-.35)*math.pi*4)*.027
            return (p[0],p[1],p[2]+front*(.075+sweep)*(1-v)**2)
        rings([((0,.022+dy,neck+z),x,y,{'head':1}) for z,x,y,dy in [
            (.085,.128,.099,.035),(.139,.145,.118,.012),(.197,.151,.126,.002),
            (.243,.13,.112,.008),(.277,.071,.068,.013),(.283,.002,.002,.02)]],20,'hair',hairline)
    else:
        body((0,.021,neck),[(.118,.112,.079,.03),(.158,headw+.01,.101,.009),(.198,headw+.014,.106,.003),(.234,.102,.090,.011),(.261,.067,.058,.016),(.275,.001,.001,.02)],'hair','head',16)
        rng=random.Random(203)
        for row,count in [(0,11),(1,10),(2,7)]:
            for index in range(count):
                angle=index*math.tau/count+.29*row
                radius=[.108,.098,.068][row]
                x=math.sin(angle)*radius
                y=.017+math.cos(angle)*radius*.94
                z=.171+.043*row+rng.uniform(-.016,.016)
                w=rng.uniform(.034,.051)
                body((x,y,neck+z),[(-.021,.009,.011,0),(0,w,w*.88,0),(.024,w*.74,w*.78,0),(.042,.001,.002,0)],'hair','head',8)
    # Low-poly crown and ears break the silhouette of the baked facial texture.
    for s,side in [(-1,'L'),(1,'R')]:
        body((s*(headw-.005),.008,neck+.115),[(-.035,.004,.011,0),(-.017,.019,.019,0),(.021,.019,.018,0),(.039,.002,.01,0)],'skin','head',8)
        eye_x = s*(.056 if stocky else .049)
        body((eye_x,-.103,neck+.157),[(-.008,.011,.003,0),(0,.025,.011,0),(.01,.013,.004,0)],'eyes','head',10)
        body((eye_x+s*.002,-.114,neck+.157),[(-.007,.004,.003,0),(0,.009,.006,0),(.008,.004,.002,0)],'hair','head',8)
        body((eye_x,-.102,neck+.184),[(-.004,.016,.002,0),(.001,.026,.007,0),(.007,.012,.004,0)],'hair','head',10)
        sx=s*.18*width
        elbow=(sx*1.15,-.085,.68*h)
        wrist=(sx*1.05,-.315,.774*h)
        axial((sx*.88,.024,ribs),elbow,[(0,.04,.038),(.24,.075*width,.076),(.66,.065*width,.064),(1,.046,.044)],'shirt','upper_arm.'+side)
        axial(elbow,wrist,[(0,.046,.044),(.3,.053,.043),(.69,.041,.034),(.84,.032,.029)],'shirt','forearm.'+side)
        axial(elbow,wrist,[(.82,.031,.028),(1,.031,.027)],'skin','forearm.'+side)
        axial(wrist,(sx*1.02,-.423,.779*h),[(0,.027,.031),(.4,.026,.043),(.78,.021,.038),(1,.003,.022)],'skin','hand.'+side)
        knee=(s*.12,-.29,.49)
        ankle=(s*.126,-.33,.105)
        axial((s*.107,.067,.507),knee,[(0,.083,.078),(.21,.097,.093),(.69,.083,.073),(1,.071,.062)],'pants','thigh.'+side)
        axial(knee,ankle,[(0,.071,.062),(.17,.067,.058),(.66,.055,.047),(1,.051,.046)],'pants','shin.'+side)
        body((s*.126,-.407,.032),[(0,.052,.115,0),(.019,.066,.126,0),(.056,.062,.111,.007),(.095,.045,.065,.033),(.105,.004,.005,.05)],'shoes','foot.'+side,10)

    mesh=bpy.data.meshes.new(name+' model')
    mesh.from_pydata(vertices,[],faces)
    mesh.update()
    figure=bpy.data.objects.new(name,mesh)
    bpy.context.collection.objects.link(figure)
    uv=mesh.uv_layers.new(name='Paint UV')
    for polygon,slot in zip(mesh.polygons,slots):
        polygon.material_index=slot
        polygon.use_smooth=True
        for index in polygon.loop_indices:
            uv.data[index].uv=uvs[mesh.loops[index].vertex_index]
    for key in keys:
        mesh.materials.append(mats[key])
    bone_groups={bone.name:figure.vertex_groups.new(name=bone.name) for bone in armature.bones}
    for index,weights in enumerate(groups):
        for label,weight in weights.items():
            bone_groups[label].add([index],weight,'REPLACE')
    figure.parent=rig
    arm=figure.modifiers.new('Seated skin','ARMATURE')
    arm.object=rig
    # Match Blender and glTF front-face winding for all closed profile bands.
    bpy.context.view_layer.objects.active=figure
    bpy.ops.object.select_all(action='DESELECT')
    figure.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    for label in ['spine','neck','head','forearm.L','forearm.R']:
        joint=rig.pose.bones[label]
        joint.rotation_mode='XYZ'
        for frame in [1,21,41,61,81,101,121]:
            a=(frame-1)/120*math.tau
            amplitude={'spine':.023,'neck':.021,'head':.041,'forearm.L':.029,'forearm.R':.021}[label]
            phase=variant*.8+(1.6 if label.startswith('forearm') else 0)
            joint.rotation_euler=(math.sin(a+phase)*amplitude,math.cos(a+phase)*amplitude*.36,math.sin(a+phase)*amplitude*.56)
            joint.keyframe_insert(data_path='rotation_euler',frame=frame,group=label)
    rig.animation_data.action.name='Seated idle'
    scene=bpy.context.scene
    scene.frame_start=1;scene.frame_end=121;scene.render.fps=24;scene.frame_set(1)
    bpy.ops.object.select_all(action='DESELECT')
    rig.select_set(True); figure.select_set(True)
    bpy.context.view_layer.objects.active=rig
    bpy.ops.export_scene.gltf(filepath=str(OUT/(name+'.glb')),export_format='GLB',use_selection=True,
                              export_animations=True,export_skins=True,export_animation_mode='ACTIONS')
    print(f'EXPORTED {name}: {len(armature.bones)} bones, {len(vertices)} vertices')
    if SOURCE:
        SOURCE.mkdir(parents=True,exist_ok=True)
        for screen in bpy.data.screens:
            for area in screen.areas:
                if area.type=='VIEW_3D':
                    area.spaces.active.region_3d.view_distance=2.8
                    area.spaces.active.region_3d.view_location=(0,0,.7)
        bpy.ops.wm.save_as_mainfile(filepath=str(SOURCE/(name+'.blend')),compress=True)

if __name__ == '__main__':
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError('Run this generator in a fresh Blender background process with --factory-startup.')
    model('lenny',0)
    model('blake',1)
