// 2. Shared WebGL2 world, lighting, shadows and post-processing.
import * as THREE from './three-runtime.mjs';
const {GLTFLoader, EffectComposer, RenderPass, UnrealBloomPass, OutputPass} = THREE;

export const races=Object.freeze({
  human:'Human', dwarf:'Dwarf', nelf:'Night_Elf', emberelf:'Ember_Elf', hornkin:'Hornkin',
  lumari:'Lumari', worgaen:'Worgen', ogre:'Ogre', goblin:'Goblin', orc:'Orc', undead:'Undead'
});
const raceByFile=Object.fromEntries(Object.entries(races).map(([race,key])=>[key,race]));
const enemies=Object.freeze({
  felguard:'Felguard', felwarden:'Felguard', drake:'Felguard', fimp:'Imp',
  pitlord:'Pitlord', azgaroth:'Pitlord', vaelthys:'VoidQueen'
});
const creatures=Object.freeze({bear:'Bear',cat:'Wildcat',horse:'Steed',gryphon:'Gryphon',wyvern:'Wyvern',
  Blade:'Blade',Knife:'Knife',Hammer:'Hammer',Staff:'Staff',Axe:'Axe',wyrm:'Vaelgrim',wolf:'Hound',boar:'Boar',tent:'Tentacle',eye:'OldEye',maw:'OldMaw',
  wraith:'Wraith',golem:'Golem',skel:'Undead',scorp:'Scorpion'});
const sat=x=>Math.min(1,Math.max(0,x||0));
const eyes={lumari:'#86faff',nelf:'#e1d5ff',emberelf:'#bb6bff',worgaen:'#ffbf56',undead:'#97ff92',hornkin:'#ffc25d'};
const metal=/plate|weapon|sword|axe|steel|iron|armor|armour|blade|metal|pauldron|gold|silver|mail|trim|greave|shield/i;
const soft=/skin|fur|horn|cloth|leather|hair|stone|silk|bone|robe|tusk/i;

// 3A. Keep the loader's UV layouts and texture objects. Data maps stay linear.
export function finishModel(root) {
  root.traverse(mesh=>{
    if(!mesh.isMesh)return;
    mesh.geometry.computeVertexNormals();
    mesh.castShadow=mesh.receiveShadow=true;
    for(const material of [].concat(mesh.material)){
      const tag=material.name||mesh.name;
      material.flatShading=false;
      for(const map of [material.map,material.emissiveMap]){
        if(map&&map.colorSpace!==THREE.SRGBColorSpace){map.colorSpace=THREE.SRGBColorSpace;map.needsUpdate=true}
      }
      const plate=(metal.test(tag)||tag==='Helm')&&!soft.test(tag);
      material.roughness=plate?.28:.85;
      material.metalness=plate?.8:.05;
      if(/eye|iris/i.test(tag)&&!/socket|brow/i.test(tag)){
        if(material.emissive&&!material.emissive.getHex())material.emissive.copy(material.color);
        material.emissiveIntensity=1.4
      }
      if(/Cloth|Membrane|Robe/i.test(tag))material.side=THREE.DoubleSide;
      material.needsUpdate=true
    }
  });
  return root
}
function reflectedSky(){
  // A small, locally generated lighting probe. Broad bands give metal readable edges.
  const w=128,h=64,bytes=new Uint8Array(w*h*4);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const u=x/w,v=y/h,edge=Math.exp(-Math.pow((v-.53)*15,2));
    const glint=Math.exp(-Math.pow((u-.7)*14,2)-Math.pow((v-.66)*7,2));
    const sky=sat((v-.43)*4),i=(y*w+x)*4;
    bytes.set([sat(.12+.23*sky+.28*edge+glint)*255,sat(.08+.32*sky+.24*edge+.8*glint)*255,
      sat(.064+.56*sky+.18*edge+.5*glint)*255,255],i)
  }
  const tex=new THREE.DataTexture(bytes,w,h,THREE.RGBAFormat);
  tex.magFilter=tex.minFilter=THREE.LinearFilter;
  tex.mapping=THREE.EquirectangularReflectionMapping;tex.needsUpdate=true;
  return tex
}
function puppet(asset,scene){
  const root=THREE.cloneRig(asset.scene),joints={},mats=[],unique=new Map();
  root.traverse(obj=>{
    if(obj.isBone)joints[obj.name]=obj;
    if(!obj.isMesh)return;
    const local=m=>{
      if(!unique.has(m)){const copy=m.clone();unique.set(m,copy);mats.push(copy)}
      return unique.get(m)
    };
    obj.material=Array.isArray(obj.material)?obj.material.map(local):local(obj.material);
    if(obj.isSkinnedMesh){
      // GLTFLoader splits material groups. Share one pose texture across the primitives.
      const first=unique.get('skeleton');
      if(first&&obj.skeleton.bones.every((bone,i)=>bone===first.bones[i]))obj.skeleton=first;
      else unique.set('skeleton',obj.skeleton)
    }
  });
  const pivot=new THREE.Group();pivot.matrixAutoUpdate=false;pivot.add(root);scene.add(pivot);
  let mixer,clips;
  if(asset.animations.length){
    mixer=new THREE.AnimationMixer(root);clips=asset.animations.map(clip=>[clip.name.toLowerCase(),mixer.clipAction(clip)])
  }
  const layers=[];
  if(mats.some(m=>m.name==='Tunic')){
    root.traverse(obj=>{if(obj.isSkinnedMesh)layers.push(obj)})
  }
  return {pivot,root,joints,mats,mixer,clips,layers,steel:new THREE.Color('#8496ae'),dye:new THREE.Color()}
}
// 3D. Sculpt the fitted hero layers in the original GLB's rest coordinates.
// No bone translation, hierarchy, inverse bind, animation or gameplay data is edited.
const variantCache=new WeakMap(),paintCache=new Map();
const widths={human:1,dwarf:1.21,emberelf:.90,nelf:.93,hornkin:1.34,worgaen:1.16,
  orc:1.19,ogre:1.34,undead:.89,lumari:.96,goblin:.91};
const tau=Math.PI*2;
const bell=(x,mid,r)=>Math.exp(-(((x-mid)/r)**2));
function heroShape(race,female){
  const bull=race==='hornkin',wolf=race==='worgaen',elf=race==='nelf'||race==='emberelf';
  const dwarf=race==='dwarf',gob=race==='goblin',orc=race==='orc',ogre=race==='ogre';
  const animal=bull||wolf,brute=animal||orc||ogre;
  const W=widths[race],D=W**.65;
  const hx=bull?1.32:wolf?1.14:dwarf||gob||ogre?1.18:orc?1.1:elf?.955:1;
  const hy=animal||dwarf||gob?1.11:1,hz=animal?1.18:brute||dwarf?1.08:1;
  const origin=animal?.042:brute?.01:0;
  return {race,female,bull,wolf,elf,dwarf,gob,orc,ogre,animal,brute,W,D,hx,hy,hz,origin}
}

// Sweep rings along each curve. Parallel transport keeps the cross-section
// stable at a bend, including a braid turning over a pauldron.
class Relief {
  constructor(bones){
    this.bones=bones;this.p=[];this.c=[];this.j=[];this.i=[]
  }
  tube(joint,hex,points,radii,depth=1,sides=8){
    const bone=this.bones.get(joint);
    if(bone===undefined)throw Error('Missing hero joint '+joint);
    const ink=new THREE.Color(hex),path=points.map(p=>new THREE.Vector3(...p));
    const base=this.j.length,t=new THREE.Vector3(),normal=new THREE.Vector3(0,0,1);
    const across=new THREE.Vector3();
    for(let k=0;k<path.length;k++){
      const p=path[k];
      t.subVectors(path[Math.min(k+1,path.length-1)],path[Math.max(k-1,0)]).normalize();
      if(Math.abs(normal.dot(t))>.995)normal.set(1,0,0);
      if(Math.abs(normal.dot(t))>.995)normal.set(0,1,0);
      across.crossVectors(t,normal).normalize();normal.crossVectors(across,t).normalize();
      for(let n=0;n<sides;n++){
        const a=tau*n/sides,dx=Math.sin(a)*radii[k],dz=depth*Math.cos(a)*radii[k];
        this.p.push(p.x+dx*across.x+dz*normal.x,p.y+dx*across.y+dz*normal.y,p.z+dx*across.z+dz*normal.z);
        this.j.push(bone);
        const light=.81+.12*Math.cos(a)+.06*k/(path.length-1);
        this.c.push(ink.r*light,ink.g*light,ink.b*light);
        if(k){
          const u=base+(k-1)*sides+n,v=base+(k-1)*sides+(n+1)%sides;
          this.i.push(u,v,u+sides,v,v+sides,u+sides)
        }
      }
    }
    const end=base+(path.length-1)*sides;
    for(let n=1;n<sides-1;n++)this.i.push(base,base+n+1,base+n,end,end+n,end+n+1)
  }
  rim(joint,hex,x,y,z,w,d,r,slope=0,tilt=0){
    const curve=[];
    for(let i=0;i<=24;i++){
      const a=i*tau/24;
      curve.push([x+w*Math.sin(a),y+slope*Math.abs(Math.sin(a))+tilt*Math.cos(a),z+d*Math.cos(a)])
    }
    this.tube(joint,hex,curve,curve.map(()=>r),1,7)
  }
  // Extend one existing material group, preserving all source skin weights.
  build(source){
    const count=source?.attributes.position.count||0,total=count+this.j.length;
    const g=new THREE.BufferGeometry();
    for(const [name,size,Type,norm] of [['position',3,Float32Array,false],['normal',3,Float32Array,false],
      ['color',4,Uint8Array,true],['skinIndex',4,Uint16Array,false],['skinWeight',4,Uint8Array,true]]){
      const src=source?.attributes[name],a=new THREE.BufferAttribute(new Type(total*size),size,norm);
      if(src){
        if(src.array.constructor===Type&&src.itemSize===size&&src.normalized===norm)a.array.set(src.array);
        else for(let i=0;i<count;i++)for(let k=0;k<size;k++){
          a.setComponent(i,k,k<src.itemSize?src.getComponent(i,k):1)
        }
      }
      for(let i=0;i<this.j.length;i++){
        const v=count+i,b=i*3;
        if(name==='position')a.setXYZ(v,this.p[b],this.p[b+1],this.p[b+2]);
        if(name==='color')a.setXYZW(v,this.c[b],this.c[b+1],this.c[b+2],1);
        if(name==='skinIndex')a.setX(v,this.j[i]);
        if(name==='skinWeight')a.setX(v,1)
      }
      g.setAttribute(name,a)
    }
    g.setIndex([...(source?.index.array||[]),...this.i.map(v=>v+count)]);
    return g
  }
}

// Painted detail is generated once per surface, in sRGB. Imported maps and UVs
// are kept. None of the paints use the game's random number stream.
const surfaces={
  ChestPlate:'plate',ShoulderPlate:'plate',Tassets:'plate',Greaves:'plate',Helm:'plate',
  Bracer:'hide',Leather:'hide',Straps:'hide',Legs:'hide',Mantle:'hide',
  Kilt:'weave',Tabard:'weave',MantleCloth:'weave',Robe_Cloth:'weave',Robe_Sash:'weave',
  Hood:'weave',Tunic:'weave',Long:'hair',Pony:'hair',Sidelocks:'hair',Crop:'hair',Mane:'hair'
};
function surfacePaint(kind){
  if(paintCache.has(kind))return paintCache.get(kind);
  const canvas=document.createElement('canvas');canvas.width=canvas.height=256;
  const p=canvas.getContext('2d'),grad=p.createLinearGradient(0,0,0,256);
  grad.addColorStop(0,'#fffefd');grad.addColorStop(.22,'#fbf8f2');
  grad.addColorStop(.64,'#e3dfe0');grad.addColorStop(1,'#b9b3bb');
  p.fillStyle=grad;p.fillRect(0,0,256,256);
  function line(points,width,color,dash=[]){
    p.strokeStyle=color;p.lineWidth=width;p.setLineDash(dash);p.beginPath();
    for(const [x,y] of points)p.lineTo(x,y);
    p.stroke()
  }
  // Deterministic strokes and a low contrast brushed surface.
  for(let i=0;i<340;i++){
    const x=(i*47.71)%256,y=(i*37.37)%256;
    line([[x,y],[x+12+9*Math.sin(i),y-1]],.7,i%2?'#ffffff22':'#362e3013')
  }
  if(kind==='plate'){
    for(const y of [32,161,213]){
      const seam=[[0,y-22],[67,y-8],[128,y+24],[189,y-8],[256,y-22]];
      line(seam,6,'#4d384640');line(seam,2,'#3c333a99');
      line(seam.map(([x,v])=>[x,v-2.6]),2.6,'#ffffffdf')
    }
    for(const x of [47,209])for(const y of [31,156,207]){
      p.fillStyle='#29243399';p.beginPath();p.arc(x,y,3.7,0,tau);p.fill();
      p.fillStyle='#fff7da';p.beginPath();p.arc(x,y-1,2.4,0,tau);p.fill()
    }
  }else if(kind==='hide'){
    for(const x of [54,202]){
      const path=[[x,0],[x+(x<128?8:-8),122],[x,256]];
      line(path,7,'#46302d4c');line(path,2.1,'#fff3cecd',[6,6])
    }
    for(const y of [19,231]){
      line([[0,y],[256,y]],5,'#43303369');line([[0,y-1],[256,y-1]],2,'#fff6c9c0',[5,5])
    }
  }else if(kind==='weave'){
    for(let i=0;i<256;i+=4)line([[i,0],[i,256]],1,'#49364412');
    for(const y of [14,238]){
      const path=[];
      for(let x=0;x<=256;x+=8)path.push([x,y+(x%16?4:-4)]);
      line(path,2,'#6553666a');line([[0,y+6],[256,y+6]],2,'#fff8e568')
    }
  }else{
    for(let x=-12;x<275;x+=4){
      const path=[];
      for(let y=0;y<=256;y+=8)path.push([x+8*Math.sin(y/60+x/54),y]);
      line(path,1.6,x%12?'#6d475438':'#ffffff8c')
    }
  }
  const paint=new THREE.CanvasTexture(canvas);
  paint.name='Drakareth '+kind;paint.colorSpace=THREE.SRGBColorSpace;
  paintCache.set(kind,paint);return paint
}

function headRelief(layers,h){
  const {female,elf,dwarf,orc,ogre,bull,wolf,animal,gob,race,hx,hy,hz,origin}=h;
  const alien=race==='lumari',dead=race==='undead';
  const point=([x,y,z])=>[x*hx,1.647+(y-1.647)*hy,z*hz+origin];
  const strand=(mat,color,path,radii,d=1,n=8)=>{
    if(layers[mat])layers[mat].tube('Head',color,path.map(point),radii,d,n)
  };
  if(!animal&&!dead){
    // Nose bridge, turned tip and separate nostril wings.
    const size=gob?1.65:orc||ogre?1.42:dwarf?1.24:1;
    const end=gob?1.566:1.588;
    strand('Skin',0xffebd7,[[0,1.654,.097],[0,1.635,.105],[0,1.61,.115],
      [0,end,.119+.01*size],[0,end-.01,.117]],[.008,.012,.011,.013*size,.006],.94,10)
  }
  for(const side of [-1,1]){
    function stroke(mat,color,path,radii,d,n){
      strand(mat,color,path.map(([x,y,z])=>[x*side,y,z]),radii,d,n)
    }
    const x=animal?.052:.043,z=animal?.098:.101;
    stroke('Skin',0xffeadf,[[.009,1.646,.097],[.034,1.653,.108],[.058,1.659,.101],
      [.081,1.661,.078],[.099,1.651,.048]],[.003,female?.008:.012,.01,.008,.001],.78);
    if(elf){
      stroke('Brow',0xffefd7,[[.024,1.652,.116],[.05,1.661,.109],[.077,1.668,.091],
        [.114,1.676,.063],[.151,1.692,.035]],[.004,.006,.005,.003,.0003],.61);
      stroke('Skin',0xffdfc8,[[.105,1.652,.005],[.139,1.677,-.015],[.205,1.707,-.05],
        [.278,1.739,-.092]],[.006,.009,.005,.0005],.75)
    }
    // Painted upper lid with an upward flick. Leave the iris unobscured.
    stroke('Detail',0x35202a,[[x-.021,1.634,z+.007],[x-.009,1.643,z+.011],
      [x+.008,1.645,z+.011],[x+.021,1.639,z+.007],[x+(female?.034:.027),1.645,z+.001]],
      [.0004,.0027,.0031,.0024,.00025],.72,6);
    if(dead||wolf||elf||alien){
      stroke('Iris',0xfffafa,[[x-.013,1.634,z+.014],[x,1.634,z+.016],
        [x+.015,1.637,z+.011]],[.0003,.005,.0004],.65,7)
    }
    if(orc||ogre||gob){
      const size=gob?.67:ogre?1.12:1;
      stroke('Detail',0xffe4b2,[[.052,1.537,.115],[.057,1.554,.129],[.061,1.57,.133],
        [.057,1.59+(gob?-.012:.007),.128]],[.012*size,.009*size,.005*size,.0002],1,10)
    }
    if(bull||alien){
      const points=bull?[[.088,1.695,.001],[.122,1.716,.007],[.141,1.73,.014],[.157,1.734,.022]]:
        [[.086,1.709,-.016],[.109,1.728,-.022],[.128,1.744,-.034],[.14,1.755,-.037]];
      for(const i of [1,2]){
        const radius=(bull?.055:.038)*hx-(i-1)*.004;
        strand('Gold_Trim',i===1?0x99602f:0xf1bd71,points.slice(i,i+2).map(([a,b,c],j)=>
          [side*(a+(j?-1:1)*.005),b,c]),[radius,radius-.001],1,12)
      }
    }
    if(animal){
      stroke('Skin',0xffdeb5,[[.013,1.584,.162],[.035,1.573,.179],[.056,1.557,.164],
        [.073,1.549,.126]],[.016,.019,.018,.001],.68);
      for(let i=0;i<3;i++)stroke('Mane',i%2?0xe6baa3:0xffefe0,
        [[.088,1.663,.015],[.118,1.623,.033],[.146,1.578-i*.015,.012],[.165,1.541-i*.02,-.013]],
        [.012,.019,.016,.0003],.83)
    }

    // Interleaved locks, plaits and a tapered tail follow the chosen haircut.
    if(animal){
      for(let i=0;i<4;i++){
        const x=.017+i*.018;
        stroke('Mane',i%2?0xe2b69a:0xffe1ce,[[x,1.71,.049],[x,1.765,.042],[x+.017,1.817-i*.007,-.018],
          [x+.043,1.79,-.11],[x+.062,1.716-.013*i,-.184]],[.008,.025,.025,.024,.0004],.95)
      }
    }
    const length=(elf||alien?.06:dwarf||gob?-.03:0)+(female?.042:0);
    const start=animal?.149:.111;
    if(!animal){
      // A low, swept hairline replaces the straight edge of the skull cap.
      stroke('Part',0xffe4d3,[[.002,1.765,.065],[.035,1.742,.107],[.061,1.709,.102],
        [.079,1.666,.091],[.075,1.633,.083]],[.014,.021,.014,.007,.0003],.62);
      if(female&&!dead){
        stroke('Skin',0xde9082,[[.001,1.551,.115],[.009,1.553,.115],[.023,1.551,.112],[.034,1.552,.106]],
          [.003,.004,.002,.0002],.82)
      }
    }
    for(let j=0;j<3;j++){
      const dx=(j-1)*.013;
      const color=[0xffdfbc,0xdab299,0xfff3e5][j];
      stroke('Part',color,[[.004,1.773,.064],[.052,1.759,.093+dx],[.093,1.706,.076+dx],
        [.101,1.643,.053+dx],[.098,1.573,.068+dx],[.112,1.522,.057+dx]],
        [.01,.019,.014,.012,.008,.0004],.74);
      if(female){
        stroke('Locks',color,[[.062,1.741,.048],[.093,1.685,.059+dx],[start,1.59,.052+dx],
          [start+.009,1.512,.07+dx],[start-.015,1.445-.012*j,.112+dx]],
          [.013,.019,.016,.01,.0004],.83);
        stroke('Sidelocks',color,[[.097,1.68,.056],[start+dx,1.58,.072],[start+dx,1.487,.131],
          [.142+dx,1.407,.178],[.138+dx,1.33,.201],[.123+dx,1.218-length*.68+.014*j,.212]],
          [.009,.019,.018,.016,.012,.0004],.76)
      }
      const path=[],radii=[];
      for(let i=0;i<=20;i++){
        const u=i/20,a=u*tau*2.65+j*tau/3;
        path.push([start+.024*u+.015*Math.sin(a),1.6-u*(.41+length),
          .056+.152*Math.sin(Math.min(1,u*1.47)*1.57)+.012*Math.cos(a)]);
        radii.push((i===20?.0005:.013*(1-.34*u)))
      }
      stroke('Braid',color,path,radii,.85,6);
      stroke('Pony',color,[[.01,1.752,-.119],[.018+dx,1.704,-.182],[.029+dx,1.611,-.212],
        [.028+dx,1.461,-.252],[.037+dx,1.331,-.308],[.047+dx,1.215-length+.013*j,-.343]],
        [.009,.02,.025,.025,.015,.0005],.85,7);
      stroke('Long',color,[[.077+dx,1.721,-.061],[.104+dx,1.582,-.116],
        [.118+dx,1.463,-.181],[.125+dx,1.332,-.253],[.117+dx,1.19,-.308],
        [.08+dx,1.118-length+j*.026,-.346]],[.012,.028,.027,.025,.015,.0004],.81)
    }
  }
}

// Real rims project beyond the base plates and cast their own shadows.
function armorRelief(parts,h){
  const {W,D}=h;
  const gold=0xe5ad67,bronze=0x865637,ink=0x3e241e;
  for(const side of [-1,1]){
    const k=side<0?'L':'R',upper='Arm'+k,fore='Elbow'+k,shin='Knee'+k;
    const x=.301*W*side,arm=.338*W*side,knee=.123*W*side;
    for(const [name,size] of [['ShoulderTrim',1],['MantleTrim',.81]]){
      const piece=parts[name];
      piece.rim(upper,gold,x,1.365,0,.156*size*W,.176*size*D,.009,-.039*size);
      piece.rim(upper,bronze,x,1.344,0,.152*size*W,.171*size*D,.007,-.03*size);
      const top=name==='MantleTrim'?1.458:1.49;
      for(const s of [-1,1]){
        piece.tube(upper,gold,[[x,top,.015],[x+s*.063*size*W,top-.035,.104*size*D],
          [x+s*.09*size*W,top-.076,.124*size*D],[x+s*.108*size*W,1.336,.119*size*D]],
          [.003,.008,.006,.003],.84)
      }
    }
    // Articulated forearm and boot cuffs, attached to their original limb.
    parts.Gold_Trim.rim(fore,gold,arm,.887,.017,.057*W,.061*D,.007,.008);
    parts.Bracer.tube(fore,0xccb5a0,[[arm,1.032,.005],[arm,1.052,.004],[arm,1.067,.005],[arm,1.075,.004]],
      [.076*W,.084*W,.089*W,.08*W],D/W,14);
    parts.Gold_Trim.rim(fore,bronze,arm,1.06,.006,.086*W,.089*D,.009,.008);
    parts.Gold_Trim.rim(fore,gold,arm,1.073,.005,.086*W,.088*D,.005,.01);
    parts.Legs.rim(shin,ink,knee,.414,0,.1*W,.108*D,.021,.014);
    parts.Legs.rim(shin,gold,knee,.433,0,.103*W,.109*D,.007,.014);
    parts.ShinTrim.rim(shin,gold,knee,.416,0,.117*W,.12*D,.006,.014);
    parts.TassetTrim.rim('Thigh'+k,bronze,side*.166*W,.688,0,.109*W,.135*D,.008,.043);
    parts.ChestTrim.tube('Spine',gold,[[0,1.387,.155*D],[side*.085*W,1.39,.153*D],
      [side*.145*W,1.372,.138*D],[side*.206*W,1.35,.098*D]],[.006,.009,.009,.004]);
    for(let i=0;i<3;i++){
      const a=.53+i*.41;
      parts.Gold_Trim.tube('Pelvis',i===1?gold:bronze,
        [[side*.202*W*Math.sin(a),.875,.156*D*Math.cos(a)],
          [side*.215*W*Math.sin(a),.914,.164*D*Math.cos(a)],
          [side*.198*W*Math.sin(a),.964,.151*D*Math.cos(a)]],[.01,.013,.01],.72)
    }
  }
  for(const [y,w,d] of [[.873,.211,.162],[.968,.194,.151]]){
    parts.Gold_Trim.rim('Pelvis',gold,0,y,0,w*W,d*D,.006)
  }
}

// Signed strokes of the ten class badges, in the local plane of the clasp.
const insignia={
  warrior:[[[0,-4],[0,4]],[[-2,-1],[2,-1]],[[-1,2],[0,4],[1,2]]],
  mage:[[[0,4],[1,1],[3,0],[1,-1],[0,-4],[-1,-1],[-3,0],[-1,1],[0,4]]],
  cleric:[[[0,-4],[0,4]],[[-3,1],[3,1]]],
  shaman:[[[2,4],[-2,0],[1,0],[-2,-4]]],
  druid:[[[0,-4],[0,2]],[[0,-2],[-3,1],[0,4],[3,1],[0,-2]]],
  warlock:[[[-3,3],[-2,0],[0,-3],[2,0],[3,3]],[[0,0],[0,3]]],
  rogue:[[[-3,-3],[3,3]],[[-3,3],[3,-3]],[[-3,0],[0,-3]],[[3,0],[0,-3]]],
  ranger:[[[0,-4],[0,4]],[[-2,1],[0,4],[2,1]],[[-2,-2],[0,-4],[2,-2]]],
  reaper:[[[2,-3],[1,2]],[[-3,0],[-2,2],[0,3],[3,2]]],
  necro:[[[-2,-2],[-3,1],[0,3],[3,1],[2,-2],[-2,-2]],[[0,-2],[0,-4]]]
};
function clasp(bones,shape,job){
  const piece=new Relief(bones),z=.178*shape.D+.029;
  const border=[];
  for(let i=0;i<=8;i++)border.push([.055*Math.cos(i*tau/8),.92+.052*Math.sin(i*tau/8),z]);
  piece.tube('Pelvis',0xf4ca82,border,border.map(()=>.006),1,7);
  piece.tube('Pelvis',0x342636,[[0,.92,z-.026],[0,.92,z-.01],[0,.92,z]],[.055,.055,.05],1,8);
  for(const line of insignia[job]||insignia.warrior){
    piece.tube('Pelvis',0xffdc86,line.map(([x,y])=>[x*.009,.92+y*.009,z+.008]),line.map(()=>.0056),1,7)
  }
  const geometry=piece.build(null);
  geometry.computeVertexNormals();geometry.computeBoundingSphere();
  return geometry
}

// Sculpt around the bind centres. Skinning, including the weapon sockets,
// continues to use precisely the skeleton originally supplied by the GLB.
function contourHero(g,name,h,bones){
  const {W,D,female,hx,hy,hz,origin,animal,elf}=h;
  const {position:p,skinIndex:j}=g.attributes;
  const uv=surfaces[name]?new THREE.BufferAttribute(new Float32Array(2*p.count),2):null;
  const yRange=new Map();
  for(let i=0;i<p.count;i++){
    let x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const bone=bones[j.getX(i)].name,side=bone.endsWith('L')?-1:1;
    let center=0,radius=.254*W;
    if(bone==='Head'){
      const fy=1.647+(y-1.647)/hy,fx=Math.abs(x)/hx,fz=(z-origin)/hz;
      const eyes=bell(fy,1.634,.019)*bell(fx,animal?.052:.043,.031);
      const jaw=1-sat((fy-1.501)/.106);
      if(name==='Crop'&&fy>1.65&&fz>.05){
        y+=.017*bell(fx,.028,.032)-.012*bell(fx,.087,.023)
      }
      if(name==='Long'&&fz<0){
        z-=.052*bell(fy,1.365,.255)+.023*bell(fy,1.616,.132);
        y-=(.102+(elf?.036:0))*sat((1.497-fy)/.32)*bell(fx,.045,.114);
        x+=.011*Math.sin(30*fy+9*fx)*sat((1.55-fy)/.23)
      }
      if(name==='Pony'&&fy<1.64)z-=.024*bell(fy,1.351,.23);
      if(name==='Braid'&&fy<1.54)z+=.027*bell(fy,1.386,.118);
      if(name==='Mane'&&animal&&female&&fy<1.498&&fz>.052){
        y+=.106*sat((1.498-fy)/.197);
        x*=1+.46*sat((1.498-fy)/.194)
      }
      if(female){
        const face=1-sat((fx-.075)/.054);
        x*=1-(animal?.115:.265)*jaw*face;
        if(fy>1.49&&fz>0&&fx<.109){
          z-=.009*jaw*face;
          z-=.006*bell(fy,1.587,.024)*bell(fx,0,.025)
        }
        if(fz>.077&&fy>1.604&&fy<1.657){
          y+=eyes*((fy-1.634)*.25+(fx-.043)*.16);
          x+=eyes*(x-Math.sign(x)*.043*hx)*.13
        }
        if(name==='Brow')y+=.0028;
        if(name==='Part'||name==='Locks')x+=.011*bell(fy,1.738,.08)
      }else if(name==='Brow')z+=.002;
      if(elf&&fx>.115&&fy>1.598)y+=.035*sat((fx-.115)/.158);
      radius=.15*hx
    }else if(bone==='Spine'||bone==='Pelvis'||bone==='Skirt'){
      // A continuous cuirass with two subtle compound curves above a cinched belt.
      const waist=bell(y,.994,.15),hip=bell(y,.756,.11),chest=bell(y,1.286,.095);
      if(female){
        const fitted=bone==='Spine';
        x*=1-(fitted?.173:.178)*waist+(W>1.1?.04:.07)*hip-(fitted?.034*chest:0);
        if(name==='Kilt'||name==='KiltTrim'){
          x*=1-.084*sat((.776-y)/.072);
          y-=.072*sat((.79-y)/.093)*(.49+.51*bell(Math.abs(x)/W,.124,.087))
        }
        z*=1-.124*waist+.06*hip;
        if(fitted&&z>0){
          const side=bell(Math.abs(x)/W,.098,.087);
          z+=(.011+.034*side)*chest*sat(z/.1)*D
        }
      }else{
        x*=1-.04*waist+.022*chest;
        if(z>0&&bone==='Spine')z+=.007*chest*sat(z/.1)
      }
      if(bone==='Skirt')radius=.327*W
    }else if(bone.startsWith('Arm')||bone.startsWith('Elbow')||bone.startsWith('Hand')){
      const hand=bone.startsWith('Hand'),upper=bone.startsWith('Arm');
      center=side*W*(upper?.338-.037*sat((y-1.18)/.134):.338);
      radius=(upper?.145:.089)*W;
      if(female&&name!=='ShieldTrim'&&name!=='ShieldCloth'){
        const k=hand?.92:upper&&y>1.205?.905:.81;
        x=center+(x-center)*k;
        if(upper)x-=side*.019*W*sat((y-1.19)/.08);
        const c=hand?.024:0;z=c+(z-c)*k
      }
    }else if(bone.startsWith('Knee')||bone.startsWith('Thigh')||bone.startsWith('Foot')){
      const tasset=name==='Tassets'||name==='TassetTrim';
      center=side*W*(tasset?.166:.123);
      radius=.123*W;
      if(female){
        const k=tasset?1.06:bone.startsWith('Foot')?.985:bone.startsWith('Knee')?.93:.825;
        x=center+(x-center)*k;
        if(tasset)x+=side*.012*W;
        z*=k
      }
    }
    p.setXYZ(i,x,y,z);
    if(uv){
      const b=j.getX(i);
      let r=yRange.get(b);
      if(!r)yRange.set(b,r=[y,y]);
      r[0]=Math.min(r[0],y);r[1]=Math.max(r[1],y);
      uv.setX(i,sat(.5+.477*(x-center)/radius))
    }
  }
  if(uv){
    for(let i=0;i<p.count;i++){
      const [low,high]=yRange.get(j.getX(i));
      uv.setY(i,(p.getY(i)-low)/Math.max(.0001,high-low))
    }
    g.setAttribute('uv',uv)
  }
  g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere()
}

// Called from draw() for the game's existing fitted GLB puppets. Materials,
// animation state and skeletons stay private to the actor. Reuse only geometry
// and immutable texture maps across instances of the same rest mesh.
export function createHeroMesh(model,race,gender,heroClass='warrior'){
  if(!model.layers.length||!Object.hasOwn(widths,race))return model.root;
  const female=gender===1||gender===true||gender==='female';
  const job=Object.hasOwn(insignia,heroClass)?heroClass:'warrior';
  const variant=female?1:0;
  if(!model.fitting){
    const base=model.layers.find(m=>m.material.name==='Gold_Trim');
    if(!base?.skeleton)return model.root;
    const bones=base.skeleton.bones;
    const key=base.geometry;
    let catalog=variantCache.get(key);
    if(!catalog){
      const originals=new Map(model.layers.map(mesh=>[mesh.material.name,mesh.geometry]));
      // A replacement GLB with a different rig keeps its own authored appearance.
      if(!['Skin','ShoulderTrim','MantleTrim','Bracer','Legs','ShinTrim','TassetTrim','ChestTrim']
        .every(name=>originals.has(name))||!model.layers.every(m=>m.geometry.index))return model.root;
      catalog={originals,indices:new Map(bones.map((b,i)=>[b.name,i])),variants:[],badges:new Map()};
      variantCache.set(key,catalog)
    }
    const badge=base.clone(false);
    badge.name='Class clasp';badge.material=base.material.clone();badge.material.name='BuckleTrim';
    badge.skeleton=base.skeleton;
    base.parent.add(badge);model.mats.push(badge.material);
    model.fitting={catalog,badge}
  }
  const fit=model.fitting,{catalog,badge}=fit;
  if(fit.variant!==variant){
    if(!catalog.variants[variant]){
      const h=heroShape(race,female),pieces=Object.create(null),geometries=new Map();
      for(const name of catalog.originals.keys())pieces[name]=new Relief(catalog.indices);
      headRelief(pieces,h);
      armorRelief(pieces,h);
      for(const [name,source] of catalog.originals){
        // Preserve externally authored textured layers and morph targets.
        if(source.attributes.uv||source.morphAttributes.position){
          geometries.set(name,source);continue
        }
        const g=pieces[name].build(source);
        contourHero(g,name,h,badge.skeleton.bones);
        geometries.set(name,g)
      }
      catalog.variants[variant]={geometries,h}
    }
    const {geometries}=catalog.variants[variant];
    for(const mesh of model.layers){
      const m=mesh.material;
      mesh.geometry=geometries.get(m.name);mesh.boundingBox=null;mesh.boundingSphere=null;
      if(surfaces[m.name]&&!m.map&&!catalog.originals.get(m.name).attributes.uv&&mesh.geometry.attributes.uv){
        m.map=surfacePaint(surfaces[m.name]);m.needsUpdate=true
      }
    }
    fit.variant=variant
  }
  badge.visible=!!heroClass;
  if(fit.job!==job){
    if(!catalog.badges.has(job))catalog.badges.set(job,clasp(catalog.indices,catalog.variants[variant].h,job));
    badge.geometry=catalog.badges.get(job);badge.boundingBox=null;badge.boundingSphere=null;
    fit.job=job
  }
  return model.root
}

// 3C. Each piece was bound in its own race's rest pose. Selection is local to the
// pooled actor, including actors of the same race wearing different clothes.
const haircuts=[
  ['Crop','Locks'],['Crop','Long','Part','Sidelocks'],['Crop','Pony','Part'],
  ['Crest'],[],['Crop','Curl','Locks'],['Crop','Part','Braid','Long'],['Crop'],
  ['Crop','Knot'],['Crop','Spiky','Locks'],['Crop','Twin','Part'],['Crop','Bob','Part'],
  ['Crop','Long','Curl','Sidelocks'],['Crop','Part','Sidelocks']
];
const beards=[[],['Stubble'],['Stubble','Goatee','Whiskers'],['Stubble','Whiskers','Beard'],
  ['Goatee'],['Whiskers'],['Stubble','Whiskers','Beard','Plaits']];
const heroColors={warrior:'#344969',mage:'#544184',necro:'#343148',warlock:'#632144',
  reaper:'#342c4f',cleric:'#eee1bb',shaman:'#227073',rogue:'#402c47',ranger:'#2c5947',druid:'#42614c'};
const heroDyes=[null,'#247765','#973348','#587fa9','#784992','#27334b'];
const heroIris=[null,'#ffd15b','#67ecff','#c692ff','#75ffad','#ff604c'];
const haircutNames=new Set(haircuts.flat()),beardNames=new Set(beards.flat());
function dress(model,o){
  const {joints:J,mats}=model;
  const mat=o.gear?.m,q=o.gear?.q,heavy=!!q&&(mat==='plate'||mat==='mail');
  const beast=o.race==='hornkin'||o.race==='worgaen';
  const shroud=!!o.robe,faulds=!o.ride&&!shroud&&heavy&&q[5]>=0;
  const tabard=!o.ride&&!shroud&&(heavy||o.bare||o.k==='druid');
  const plate=heavy&&q[3]>=0&&!o.bare,robe=!!o.robe&&!o.ride;
  const guard=heavy&&q[2]>=0,helm=heavy&&q[1]>=0,hood=!heavy&&q?.[1]>=0;
  const shade=heroDyes[o.dye]||(o.k==='warrior'&&o.gear?.f?'#7d2c30':heroColors[o.k])||o.body||'#4e5061';
  const hair=o.hc||'#483332',trim=o.paTrim||'#fbe1b6';
  const iris=heroIris[o.iris]||o.eyes||eyes[o.race]||'#58838b';
  const style=haircuts[o.hr]||haircuts[0],beard=beards[o.g?0:o.bd]||beards[0];
  const cloak=!o.ride&&!beast&&o.race!=='lumari'&&!o.bare;
  const show={
    Fur:!guard&&!shroud&&(beast||o.bare||o.race==='dwarf'||o.race==='orc'),
    ShieldTrim:!!o.shield,ShieldCloth:!!o.shield,Tassets:faulds,TassetTrim:faulds,
    Tabard:tabard,TabardTrim:tabard,Helm:helm,HelmTrim:helm,Hood:hood,Diadem:!helm&&(o.adorn>=2||hood),Drops:!!o.adorn,
    Straps:!plate&&!o.robe,Facing:!!o.robe,ChestPlate:plate,ChestTrim:plate,CrestStone:plate,
    Mantle:!guard&&!o.bare,MantleTrim:!guard&&!o.bare,ShoulderPlate:guard,ShoulderTrim:guard,
    Kilt:!robe&&!o.ride,KiltTrim:!robe&&!o.ride,Legs:!robe,Greaves:!robe&&heavy&&q[6]>=0,
    ShinTrim:!robe&&heavy&&q[6]>=0,MantleCloth:cloak,CloakTrim:cloak
  };
  const gold=q?.[3]>=3?o.belt:trim;
  for(const m of mats){
    const name=m.name;
    if(haircutNames.has(name)){
      m.visible=(!beast||['Knot','Braid','Pony','Twin','Crest','Sidelocks','Long'].includes(name))&&style.includes(name)&&(!(helm||hood)||['Long','Sidelocks','Braid','Pony'].includes(name));
      m.color.set(hair);
      if(beast&&m.visible)m.color.lerp(model.dye.set(o.skin||'#6a4a32'),.45)
    }else if(beardNames.has(name)){
      m.visible=beard.includes(name);m.color.set(hair)
    }else if(name.startsWith('Robe_')){
      m.visible=robe;
      m.color.set(name==='Robe_Boot'?'#ffffff':name==='Robe_Trim'?'#ffeecd':name==='Robe_Sash'?'#342341':shade)
    }else m.visible=show[name]??true;
    if(!m.visible)continue;
    switch(name){
      case 'Mane':case 'Fur':
        m.color.set(beast?o.skin||'#6a4a32':'#ac9176').multiplyScalar(name==='Mane'?.67:1.65);
        if(name==='Mane')m.color.lerp(model.dye.set(hair),.32);
        break;
      case 'ShieldCloth':m.color.set(o.shield).lerp(model.dye.set(shade),.67);break;
      case 'Tabard':m.color.set(heroDyes[o.dye]||o.tabard||shade).lerp(model.dye.set(shade),.63);break;
      case 'Tassets':m.color.set(o.legs||'#9397a0');break;
      case 'Brow':m.color.set(beast?o.skin||hair:hair).multiplyScalar(.5);break;
      case 'Iris':
        m.color.set(iris);m.emissive.set(iris);m.emissiveIntensity=o.iris||o.eyes||eyes[o.race]?1.4:.08;break;
      case 'Tunic':m.color.set(o.bare?o.skin:shade);break;
      case 'Sleeve':m.color.set(o.robe?shade:o.skin||'#af8775');break;
      case 'Hood':case 'Kilt':case 'Cloth':case 'MantleCloth':
        m.color.set(shade);break;
      case 'Mantle':m.color.set(o.robe?shade:heavy?'#5b4841':'#69472f');break;
      case 'Bracer':m.color.set(o.gloves||'#684331');break;
      case 'ChestPlate':case 'ShoulderPlate':case 'Helm':case 'Greaves':{
        const slot=name==='Helm'?1:name==='ShoulderPlate'?2:name==='Greaves'?6:3;
        const armor=slot===1?o.metal:slot===2?o.pauld:slot===6?o.boots:o.body;
        m.color.set(armor||'#9397a0').lerp(model.steel,.43);
        if(o.dye)m.color.lerp(model.dye.set(shade),.63);
        break
      }
      case 'ChestTrim':m.color.set(gold||'#ffe0a2');break;
      case 'HelmTrim':m.color.set(o.plume||o.hatTrim||'#ffe5c3');break;
      case 'ShoulderTrim':m.color.set(trim);break;
      case 'CrestStone':m.color.set(o.paTrim||iris);break
    }
  }
  const narrow=o.g?.91:1;
  J.Spine.scale.set(narrow,1,o.g?.95:1);
  J.Head.scale.set(([1,.94,1.07,1.02][o.trait]||1)/narrow,1,1);
  J.Skirt.scale.set(1,1,1+.24*sat(o.move));
  // Hidden clothing must not reappear when the shadow pass overrides materials.
  for(const mesh of model.layers)mesh.visible=mesh.material.visible
}
function tint(model,o){
  const {mats}=model;
  const iris=o.eyes||eyes[o.race]||'#fbd396',accent=o.spellColor||o.eyes||o.emb||'#7ddcff';
  for(const m of mats){
    if(m.name==='Skin')m.color.set(o.skin||'#c8a187');
    if(m.name==='Weapon')m.color.set(o.alloy||'#bdc5ce');
    if(m.name==='Cloth')m.color.set(o.tabard||o.body||'#673240');
    if(m.name.startsWith('Robe_')){
      m.visible=!!o.robe&&!o.ride;
      m.color.set(m.name==='Robe_Trim'?'#ffe6bd':o.body||'#4d376e')
    }
    if(m.name==='Hair')m.color.set(o.hc||'#4c3932');
    if(m.name==='Plate'){
      m.color.set(o.body||'#a4abb9').lerp(new THREE.Color('#a2b2c3'),o.robe?.14:.31);
      m.roughness=.28;m.metalness=.8
    }
    if(m.name==='Gold_Trim')m.color.set(o.paTrim||'#ffe4bf');
    if(m.name==='Eyes'){m.color.set(iris);m.emissive.set(iris);m.emissiveIntensity=1.4}
    if(m.name==='Rune'){m.color.set(accent);m.emissive.set(accent);m.emissiveIntensity=o.weak?2.3:.52+.16*(o.wq||0)+sat(o.cast)}
    if(m.emissive&&!/Eyes|Iris|Rune/.test(m.name)){
      m.emissive.setRGB(.55,.2,.09).multiplyScalar(sat(o.flash));
      if(o.frozen)m.emissive.setRGB(.09,.24,.39);
      if(o.ghost)m.emissive.setRGB(.028,.185,.298)
    }
  }
}
// 3B. Authored clips, when present, take precedence over the rig controller.
function playClip(model,o){
  const tag=o.dead?/death|dead/:o.charging||o.cast?/cast|magic|spell/:o.atk?/attack|strike/:o.move>.08?/walk|run/:/idle|stand/;
  const clip=model.clips.find(([name])=>tag.test(name))||model.clips.find(([name])=>/idle/.test(name));
  if(!clip)return;
  if(clip!==model.active){
    model.active?.[1].fadeOut(.13);clip[1].reset().fadeIn(.13).play();model.active=clip
  }
  model.mixer.update(Math.max(0,Math.min(.1,o.t-(model.last||o.t))));model.last=o.t
}
function humanoidPose(model,o,tools){
  const J=model.joints,t=o.t||0,w=o.walk||0,m=sat(o.move);
  const p=tools.motionPose(o,t,w,m);
  const beast=o.race==='worgaen',hunch=beast?.28:o.race==='undead'?.17:
    o.race==='orc'||o.race==='hornkin'?.125:o.race==='goblin'?.12:0;
  const breath=.017*Math.sin(t*2.56+o.seed);
  const idle=!p.wind&&!p.aim&&!m;
  J.Pelvis.position.y=.82-p.drop+(o.ride?-.11:0);
  J.Pelvis.position.x=.024*Math.cos(p.phase)*m;
  J.Spine.rotation.set(hunch+p.lean+breath,p.twist+(o.look||0)*.15,-.034*m*Math.sin(w));
  J.Head.rotation.set(-hunch*.65-.55*breath+.08*p.power,o.look||.085*Math.sin(t*.79+o.seed)*(idle?1:0),0);
  if(J.Skirt)J.Skirt.rotation.set(-.04*m+.03*m*Math.cos(2*w),.07*Math.sin(w)*m,.052*m*Math.cos(w));
  J.Tail.rotation.set(-.13*m,.26*Math.sin(2.3*t+o.seed)+.18*Math.sin(w)*m,0);
  J.Cape.rotation.set(.06+.46*m+.036*Math.sin(t*3.2),-.15*p.twist,.032*Math.sin(t*2.8));
  for(const s of [-1,1]){
    const k=s<0?'L':'R';
    const a=tools.armPose(o,p,s,t,0,0);
    const l=tools.stepPose(w,s,p.walk,p.drop,p.air,(1-m)*Math.max(p.aim,p.power));
    // Retarget the original foot path to the measured thigh and shin lengths.
    const skirted=model.layers.length&&o.robe&&!o.ride;
    const z=(-.42*Math.sin(l.hip)-.29*Math.sin(l.hip+l.knee))*(skirted?.43:1);
    const down=.42*Math.cos(l.hip)+.29*Math.cos(l.hip+l.knee)-.015;
    const flex=beast?.21:0;
    const bend=Math.acos(Math.min(1,Math.max(-1,(down*down+z*z-.33*.33-.365*.365)/(2*.33*.365))));
    const knee=o.ride?.94:bend+flex;
    const hip=o.ride?-1.12:-Math.atan2(z,down)-Math.atan2(.365*Math.sin(bend),.33+.365*Math.cos(bend))-.5*flex;
    J['Thigh'+k].rotation.set(hip,(o.strafe||0)*m*.29,s*(o.ride?.53:.012));
    J['Knee'+k].rotation.x=knee;
    J['Foot'+k].rotation.x=o.ride?.18:l.ankle+l.hip+l.knee-hip-knee;
    J['Arm'+k].rotation.set(o.ride?-.84:o.eat&&s>0?-.51:a.pitch-.52*hunch,a.yaw,a.out*.65,'YXZ');
    J['Elbow'+k].rotation.x=o.ride?-.59:o.eat&&s>0?-1.87:a.bend;
    J['Hand'+k].rotation.x=a.wrist;
    J['Wing'+k].rotation.set(-.16*m,s*(.27+.14*Math.sin(t*2.43)+p.aim*.53+p.power*.23),s*(.042*Math.cos(t*2.43)+p.aim*.27))
  }
  model.pivot.updateMatrixWorld(true);
  tools.attach(J,o,p,!!model.layers.length)
}
// Vaelgrim shares the original head transform with fire projectiles and breath damage.
function dragonPose(model,o){
  const J=model.joints,t=o.t,fly=o.flying,sleep=o.state==='sleep';
  const a=o.atk>0?Math.sin((1-o.atk)*Math.PI):0;
  J.Chest.scale.y=1+Math.sin(t*(sleep?1.2:2.5))*.03;
  const flap=fly?Math.sin(t*(o.state==='takeoff'?9:5.5)):0;
  for(const side of [-1,1]){
    const k=side<0?'L':'R',sail=J['Sail'+k];
    sail.rotation.set(0,fly?0:sleep?-side*1.35:side*.9,side*(fly?.25+flap*.75:sleep?-.25:.5),sleep?'YZX':'ZXY');
    J['Web'+k].rotation.z=side*(fly?flap*.5:sleep?-.3:-1.2);
    for(let i=0;i<2;i++){
      const phase=(o.walk||0)+Math.PI*(i+(side>0?1:0));
      J['Paw'+k+i].rotation.x=fly?.9:Math.sin(phase)*.6*sat(o.move)
    }
  }
  for(let i=0;i<6;i++){
    J['Coil'+i].rotation.set(!i?(fly?-.05:.15):.05,Math.sin(t*1.6+i*.7)*(sleep?.35:.22),0,'YXZ')
  }
  J.Cervical0.rotation.x=sleep?.75:fly?-.15:o.breath>0?.05:-.55+a*.6;
  J.Cervical1.rotation.x=J.Cervical2.rotation.x=sleep?.25:.12;
  J.Crown.rotation.x=sleep?.4:fly?.1:.4-a*.3;
  J.Mandible.rotation.x=o.breath>0?.7:a*.8;
  J.Crown.updateWorldMatrix(true,false);
  o.onHead(J.Crown.matrixWorld.elements)
}
function creaturePose(model,o){
  const J=model.joints,w=o.walk||0,v=sat(o.move),t=o.t||0;
  const attack=Math.sin(Math.PI*sat(o.atk)),reach=sat(o.cast);
  if(J.Body){
    J.Body.rotation.x=.017*Math.sin(t*2+o.seed)-.12*attack;
    J.Body.position.y=model.bodyY+.032*v*Math.sin(w*2);
  }
  if(J.Neck)J.Neck.rotation.set(-.35*attack-.31*reach+.04*Math.sin(t*3),.095*Math.sin(t*1.11),0);
  if(J.Jaw)J.Jaw.rotation.x=.07+attack*.46+reach*.23;
  if(J.Tail)J.Tail.rotation.y=.29*Math.sin(t*3+w*.28);
  for(const s of [-1,1]){
    const k=s<0?'L':'R';
    for(let i=0;i<4;i++){
      const leg=J['Leg'+k+i],phase=w+Math.PI*(i%2)+(s<0?Math.PI:0);
      if(leg)leg.rotation.set(Math.sin(phase)*.59*v,0,s*v*.15*Math.max(0,Math.cos(phase)));
      if(J['Hock'+k+i])J['Hock'+k+i].rotation.x=-.55*v*Math.max(0,Math.cos(phase));
    }
    if(J['Fan'+k])J['Fan'+k].rotation.set(0,o.flying?0:s*.83,s*(o.flying?.53*Math.sin(5*t):.157+.043*Math.sin(2*t)));
    if(J['Claw'+k])J['Claw'+k].rotation.set(-attack*.72-reach*1.25+.075*Math.sin(t*2+s),-s*attack*.48,0)
  }
  if(J.Orb)J.Orb.rotation.set(.095*Math.sin(t*2.2),.25*Math.sin(t*.89),.085*Math.sin(t));
  for(let i=0;i<10;i++){
    const j=J['Tendril'+i];if(!j)continue;
    const a=t*1.97+o.seed+i*.82;
    j.rotation.set(.048*Math.sin(a)-attack*.049,.066*Math.cos(a),.058*Math.cos(a*.92))
  }
}
export function createArt(gl,tools){
  const renderer=new THREE.WebGLRenderer({canvas:gl.canvas,context:gl,alpha:false,antialias:true});
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.15;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  scene.fog=new THREE.FogExp2(0x9bb8d9,.014);scene.environment=reflectedSky();scene.environmentIntensity=.89;
  const fill=new THREE.HemisphereLight(0x9bb8d9,0x4a3b2c,.85);
  const sun=new THREE.DirectionalLight(0xffe6b8,2.4),rim=new THREE.DirectionalLight(0x6ea8ff,.7);
  sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);sun.shadow.bias=-.0005;
  Object.assign(sun.shadow.camera,{near:1,far:220,left:-30,right:30,top:30,bottom:-30});
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(fill,sun,sun.target,rim,rim.target);
  const hdr=!!gl.getExtension('EXT_color_buffer_float');
  const target=new THREE.WebGLRenderTarget(1,1,{type:hdr?THREE.HalfFloatType:THREE.UnsignedByteType,depthBuffer:true});
  const composer=new EffectComposer(renderer,target);
  const pass=new RenderPass(scene,camera);pass.clear=false;
  const bloom=new UnrealBloomPass(new THREE.Vector2(1,1),.35,.4,.85);
  let transparent;
  composer.addPass(pass);
  // Finish the game's water, spells and first-person weapons against the same depth.
  composer.addPass({enabled:true,needsSwap:false,setSize(){},render(r,write,read){
    r.resetState();r.setRenderTarget(read);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);
    transparent();r.resetState()
  }});
  composer.addPass(bloom);composer.addPass(new OutputPass());
  const loader=new GLTFLoader(),pending=new Map(),assets=new Map(),pool=new Map(),capsules=new Map();
  const hidden=new THREE.MeshBasicMaterial();hidden.visible=false;
  function load(key,file=key+'.glb'){
    if(!pending.has(key)){
      const path='/models/'+file;
      const result=loader.loadAsync(path).then(asset=>{
        finishModel(asset.scene);assets.set(key,asset);return asset
      }).catch(error=>{console.warn('[Drakareth] Failed to load '+path,error);return null});
      pending.set(key,result)
    }
    return pending.get(key)
  }
  function begin(){
    for(const group of pool.values()){
      group.used=0;
      for(const model of group.list)model.pivot.visible=false
    }
  }
  function draw(o,matrix,body){
    const key=creatures[o.species]||enemies[o.lookKey]||races[o.race]||'Human';
    if(!assets.has(key)){load(key);return false}
    if(!pool.has(key))pool.set(key,{used:0,list:[]});
    const group=pool.get(key);
    if(group.used===group.list.length){
      const model=puppet(assets.get(key),scene);
      model.bodyY=model.joints.Body?.position.y;
      group.list.push(model)
    }
    const model=group.list[group.used++];
    const {pivot,root,joints:J}=model;
    pivot.visible=true;pivot.matrix.fromArray(matrix);pivot.matrixWorldNeedsUpdate=true;
    if(body){
      if(!capsules.has(o.race)){
        const r=body.radius/body.scale;
        capsules.set(o.race,new THREE.CapsuleGeometry(r,body.height/body.scale-2*r,5,10))
      }
      if(!model.collider){
        model.collider=new THREE.Mesh(capsules.get(o.race),hidden);model.collider.name='Collision';
        model.collider.visible=false;pivot.add(model.collider)
      }
      const frame=[1,.92,1.09,1.06][o.frame]||1;
      model.collider.scale.set(1/frame,1,1/frame);
      model.collider.position.y=body.height/(2*body.scale)
    }
    root.scale.set(o.g?.92:1,1,o.g?.96:1);
    if(J.WingL)for(const side of ['L','R'])J['Wing'+side].scale.setScalar(o.lookKey==='felwarden'?.001:1);
    tint(model,o);
    if(model.layers.length){
      createHeroMesh(model,raceByFile[key]||o.race,o.gender??o.g,o.k||null);
      dress(model,o)
    }
    if(model.mixer)playClip(model,o);
    else if(J.Crown)dragonPose(model,o);
    else if(J.Pelvis)humanoidPose(model,o,tools);
    else creaturePose(model,o);
    return true
  }
  const shadowTarget=new THREE.WebGLRenderTarget(2048,2048),shadowCamera=new THREE.Camera();
  const depth=new THREE.MeshDepthMaterial({polygonOffset:true,polygonOffsetFactor:1.5,polygonOffsetUnits:3});
  function prepare(w,h,view,projection,env,focus,shadow,doBloom,fb,lightVP){
    if(target.width!==w||target.height!==h){
      renderer.setViewport(0,0,w,h);composer.setSize(w,h)
    }
    camera.matrixAutoUpdate=false;camera.matrix.fromArray(view).invert();camera.updateMatrixWorld(true);
    camera.projectionMatrix.fromArray(projection);camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    scene.fog.color.fromArray(env.hor);scene.fog.density=1.8/env.fogR[1];
    sun.target.position.set(...focus);rim.target.position.copy(sun.target.position);
    const direction=new THREE.Vector3().fromArray(env.lightDir).normalize();
    sun.position.copy(sun.target.position).addScaledVector(direction,110);
    rim.position.copy(rim.target.position).addScaledVector(direction,-20);rim.position.y=focus[1]+10;
    sun.castShadow=!!shadow;renderer.shadowMap.enabled=!!shadow;
    bloom.enabled=!!doBloom&&hdr;
    renderer.resetState();
    if(shadow){
      // Write the rig silhouettes into the native terrain shadow atlas as well.
      renderer.setRenderTargetFramebuffer(shadowTarget,fb);
      renderer.setRenderTarget(shadowTarget);
      shadowCamera.projectionMatrix.fromArray(lightVP);
      const auto=renderer.autoClear;
      scene.overrideMaterial=depth;renderer.autoClear=false;renderer.shadowMap.enabled=false;
      try{renderer.render(scene,shadowCamera)}
      finally{scene.overrideMaterial=null;renderer.autoClear=auto;renderer.shadowMap.enabled=true;renderer.resetState()}
    }
    renderer.setRenderTarget(composer.readBuffer)
  }
  function finish(callback){
    transparent=callback;
    renderer.resetState();
    try{composer.render()}finally{renderer.resetState();gl.bindVertexArray(null);transparent=null}
  }
  return {begin,draw,prepare,finish,load,hdr,assets,pool,scene,renderer,composer,bloom,sun,rim,fill}
}
