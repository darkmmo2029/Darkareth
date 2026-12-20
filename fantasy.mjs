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
const creatures=Object.freeze({briarBear:'BriarBear',moonProwler:'MoonProwler',nightmaw:'Nightmaw',
  lumenwing:'Lumenwing',cinderkin:'Cinderkin',veilguard:'Veilguard',bear:'Bear',cat:'Wildcat',horse:'Steed',gryphon:'Gryphon',wyvern:'Wyvern',
  rat:'Rat',jackal:'Jackal',icegolem:'IceGolem',
  Blade:'Blade',Knife:'Knife',Hammer:'Hammer',Staff:'Staff',Axe:'Axe',wyrm:'Vaelgrim',wolf:'Hound',boar:'Boar',tent:'Tentacle',eye:'OldEye',maw:'OldMaw',
  wraith:'Wraith',golem:'Golem',skel:'Undead',scorp:'Scorpion'});
const sat=x=>Math.min(1,Math.max(0,x||0));
const eyes={orc:'#ffa742',goblin:'#f4cd44',lumari:'#86faff',nelf:'#e1d5ff',emberelf:'#bb6bff',worgaen:'#ffbf56',undead:'#97ff92',hornkin:'#ffc25d'};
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
        if(!animal){
          // Short cut. Sweep the fringe off the brow and layer the hair
          // behind each ear for a curved silhouette even without a braid.
          const fall=(side<0?.026:0)+.017*j;
          stroke('Locks',color,[[.023,1.789,.039],[.075,1.77,.051+dx],
            [.112,1.701,.015+dx],[.117,1.628,-.015+dx],[.123,1.559,-.038+dx],
            [.136,1.517-fall,-.022+dx],[.115,1.489-fall,.036+dx]],
            [.012,.029,.029,.024,.029,.022,.0004],1.5,9);
          stroke('Locks',color,[[.034*j,1.761,-.054],[.041*j,1.657,-.112],
            [.052*j,1.553,-.117],[.057*j,1.487-fall,-.114],[.054*j-.011,1.472-fall,-.083]],
            [.012,.036,.038,.036,.0004],1.05);
          if(!dead&&j===0){
            stroke('Detail',0x813c3d,[[0,1.546,.116],[.01,1.547,.116],[.021,1.547,.114],[.032,1.551,.108]],
              [.0028,.0034,.002,.0001],.79)
          }
        }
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
    if(h.female&&parts.KiltTrim){
      // Princess seams follow the shaped cuirass with a tapered return
      // under each arm. They share the continuous breastplate deformation.
      const seam=[[.019,1.182,.186],[.064,1.159,.183],[.117,1.162,.165],
        [.169,1.183,.139],[.20,1.226,.119],[.224,1.265,.094]];
      parts.ChestTrim.tube('Spine',gold,seam.map(([x,y,z])=>[side*x*W,y,z*D]),
        [.002,.006,.007,.008,.006,.001],.73);
      parts.KiltTrim.tube('Pelvis',bronze,[[side*.085*W,.866,.155*D],[side*.126*W,.808,.161*D],
        [side*.198*W,.742,.128*D],[side*.227*W,.719,.098*D]],[.002,.005,.006,.002]);
    }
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

// Only these layers contain the old shared facial features. Keep the rest
// of each original skinned layer, including its neck and other body details.
const facialLayers=['Skin','Brow','Detail','Iris','Drops'];
function withoutHead(source,head){
  const joint=source.attributes.skinIndex,weight=source.attributes.skinWeight;
  const kept=[],remap=new Int32Array(joint.count).fill(-1);
  for(let i=0;i<joint.count;i++){
    if(joint.getX(i)===head&&weight.getX(i)===1)continue;
    remap[i]=kept.length;kept.push(i)
  }
  if(!kept.length)return null;
  if(kept.length===joint.count)return source;
  const g=new THREE.BufferGeometry();
  for(const [name,a] of Object.entries(source.attributes)){
    const n=a.itemSize,b=new a.array.constructor(kept.length*n);
    for(let i=0;i<kept.length;i++)b.set(a.array.subarray(kept[i]*n,kept[i]*n+n),i*n);
    g.setAttribute(name,new THREE.BufferAttribute(b,n,a.normalized))
  }
  const src=source.index.array,idx=[];
  for(let t=0;t<src.length;t+=3){
    const i=remap[src[t]],j=remap[src[t+1]],k=remap[src[t+2]];
    if(i>=0&&j>=0&&k>=0)idx.push(i,j,k)
  }
  g.setIndex(idx);
  return g
}

// Draw a closed sculpt from horizontal contour lines. A transform can tilt
// the eyelids, crease the cheek or turn the axis along the ridge of an ear.
function contours(layer,tint,rows,n,transform){
  const head=layer.bones.get('Head'),base=layer.j.length,ink=new THREE.Color(tint);
  const push=([x,y,z],l)=>{
    layer.p.push(x,y,z);layer.j.push(head);
    layer.c.push(ink.r*l,ink.g*l,ink.b*l)
  };
  const point=(r,dx,dz)=>{
    const [y,w,z,d]=rows[r],p=[w*dx,y,z+d*dz];
    return transform?transform(...p,dx,dz):p
  };
  for(let r=0;r<rows.length;r++){
    for(let i=0;i<n;i++){
      const a=tau*i/n;
      push(point(r,Math.sin(a),Math.cos(a)),rows[r][4]??1);
      if(r){
        const u=base+(r-1)*n+i,v=base+(r-1)*n+(i+1)%n;
        layer.i.push(u,v,u+n,v,v+n,u+n)
      }
    }
  }
  for(const r of [0,rows.length-1]){
    const end=layer.j.length;
    push(point(r,0,0),rows[r][4]??1);
    for(let i=0;i<n;i++){
      const u=base+r*n+i,v=base+r*n+(i+1)%n;
      if(r===0)layer.i.push(end,v,u);
      else layer.i.push(end,u,v)
    }
  }
}

// 3E. A skin surface shared by the face, its painted contours and the
// edges of the eyelids. Positions are local to the original Head bind pose.
function sculptPatch(layer,bone,tint,n,m,sample,reverse=false){
  const c=new THREE.Color(tint),j=layer.bones.get(bone),base=layer.j.length;
  if(j===undefined)throw Error('Missing fitted joint '+bone);
  for(let r=0;r<=m;r++)for(let k=0;k<=n;k++){
    const [x,y,z,l=1,g=l,b=l]=sample(k/n,r/m);
    layer.p.push(x,y,z);layer.j.push(j);
    layer.c.push(sat(c.r*l),sat(c.g*g),sat(c.b*b));
    if(k<n&&r<m){
      const a=base+r*(n+1)+k,d=a+n+1;
      if(reverse)layer.i.push(a,d,a+1,d,d+1,a+1);
      else layer.i.push(a,a+1,d,d,a+1,d+1)
    }
  }
}

// Cubic interpolation of the sculptor's cross sections. The first column is
// height. Remaining columns give width and the front and back contours.
function sectionAt(rows,y){
  let k=0;
  while(k<rows.length-2&&rows[k+1][0]<y)k++;
  const a=rows[Math.max(0,k-1)],b=rows[k],c=rows[k+1],d=rows[Math.min(k+2,rows.length-1)];
  const span=c[0]-b[0],t=sat((y-b[0])/span),u=1-t,out=[];
  for(let i=1;i<b.length;i++){
    const v=span*(c[i]-a[i])/(c[0]-a[0]),w=span*(d[i]-b[i])/(d[0]-b[0]);
    out.push(b[i]*u*u*(1+2*t)+c[i]*t*t*(1+2*u)+t*u*(u*v-t*w))
  }
  return out
}

// The Ogre uses a low cranium, heavy maxilla and a forward lower jaw.
// The lip, eyelid and paint patches sample this same surface.
function ogreProfile(f){
  const j=f?.85:1;
  return [
    [1.49,.008,.148,.101],[1.493,.061*j,.159,.02],[1.501,.094*j,.17,-.038],
    [1.525,.119*j,.166,-.079],[1.551,.122*j,.149,-.098],[1.582,.116*j,.133,-.108],
    [1.609,.119,.119,-.112],[1.634,.122,.106,-.124],[1.661,.126,.127,-.125],
    [1.692,.117,.111,-.122],[1.73,.099,.086,-.116],[1.775,.066,.057,-.083],
    [1.802,.003,-.013,-.019]
  ]
}
function sculptPortrait(parts,h,bones){
  const {female:f,elf,ogre,dwarf,race,hx,hy,hz,origin}=h;
  const lum=race==='lumari',dead=race==='undead',night=race==='nelf',broad=ogre||dwarf;
  const ivory=0xffe9bb,gold=0xeab76b,ink=dead?0x1e1725:0x35212a;
  for(const name of facialLayers)parts[name]=new Relief(bones);
  const eyeX=lum?.046:elf?.045:.043,eyeY=1.634;
  const width=(f?.985:1)*(dead?.95:1),jaw=(f?.805:1)*(elf?.88:ogre?1.22:dwarf?1.09:dead?.82:1);
  const nose=(f?.87:1)*(dwarf?1.28:ogre?1.99:elf?.89:lum?.86:1);
  const mouthY=ogre?1.54:1.548;
  const rows=ogre?ogreProfile(f):[
    [1.49,.004,.093,.083],[1.495,.031*jaw,.108,.047],[1.509,.057*jaw,.115,-.009],
    [1.531,.077*jaw,.11,-.05],[1.552,.086*(jaw*.67+.33),.112,-.073],
    [1.58,.093*(jaw*.37+.63),.111,-.095],[1.602,.101*width,.113,-.11],
    [1.621,.106*width,.109,-.12],[1.64,.106*width,.106,-.124],
    [1.667,.107*width,.111,-.126],[1.706,.108,.108,-.127],
    [1.741,.101,.091,-.12],[1.771,.081,.064,-.1],[1.79,.05,.036,-.067],[1.802,.002,-.015,-.019]
  ];
  function relief(x,y){
    const u=Math.abs(x);
    if(ogre){
      const brow=bell(y,1.649+.21*u,.015)*bell(u,.054,.056);
      const bridge=bell(y,1.605,.034)*bell(u,0,.033);
      const flare=bell(y,1.583,.014)*bell(u,.026,.021);
      const orbit=bell(y,1.635,.014)*bell(u,eyeX,.029);
      return (f?.016:.026)*brow+.041*bridge+.021*flare-.009*orbit+
        .013*bell(y,1.603,.023)*bell(u,.082,.027)+.016*bell(y,1.54,.024)*bell(u,.054,.029)-
        .005*bell(y,1.511,.009)*bell(u,0,.012)
    }
    const noseLine=bell(u,0,(f?.012:.014)*nose);
    const bridge=(.020*bell(y,1.609,.034)+.008*bell(y,1.632,.027))*noseLine;
    const tip=.017*bell(y,1.592,.014)*bell(u,0,.015*nose);
    const wing=.014*bell(y,1.585,.008)*bell(u,.017*nose,.009*nose);
    const orbit=bell(u,eyeX,.029)*bell(y,eyeY,.016);
    const brow=(f?.007:.015)*bell(y,1.652+u*.14,.015)*bell(u,.042,.049);
    const cheek=(dead?-.006:.0045)*bell(y,1.607,.016)*bell(u,.061,.028);
    const mouth=.005*bell(u,.023,.016)*bell(y,mouthY,.017);
    const chin=(f?.001:.006)*bell(y,1.511,.014)*bell(u,0,.04);
    return (bridge+tip+wing)*(dead?.63:dwarf?1.17:f?.89:1)+brow+cheek+mouth+chin-.008*orbit+
      (ogre?.022*bell(y,1.533,.055):0)-.003*bell(y,1.529,.006)*bell(u,0,.027)
  }
  function face(x,y){
    const [w,front,back]=sectionAt(rows,y);
    const v=Math.sqrt(sat(1-(x/w)**2));
    return (front+back)*.5+(front-back)*.5*v+relief(x,y)*sat(v*2)
  }
  // Sample densely over the nose and mouth, more sparsely around the crown.
  const rings=[];
  for(const [lo,hi,count] of [[1.49,1.526,7],[1.526,1.674,42],[1.674,1.802,14]]){
    for(let i=0;i<count;i++)rings.push(lo+(hi-lo)*i/count)
  }
  rings.push(1.802);
  const layer=parts.Skin,base=layer.j.length,N=80;
  contours(layer,0xffffff,rings.map(y=>{
    const [w,front,back]=sectionAt(rows,y);
    return [y,w,(front+back)*.5,(front-back)*.5]
  }),N,(x,y,z,dx,dz)=>{
    // More vertices at the face center than at the back of the head.
    const a=Math.atan2(dx,dz),u=a-.545*dx;
    const [w,front,back]=sectionAt(rows,y);
    x=w*Math.sin(u);dz=Math.cos(u);
    return [x,y,.5*(front+back+dz*(front-back))+(dz>0?relief(x,y)*sat(dz*2):0)]
  });
  for(let i=base;i<layer.j.length;i++){
    const b=i*3,u=Math.abs(layer.p[b]),y=layer.p[b+1],front=sat(layer.p[b+2]*15);
    const shadow=bell(u,eyeX,.036)*bell(y,1.636,.021);
    const cheek=bell(u,.062,.032)*bell(y,1.596,.024);
    const noseShade=bell(u,.018*nose,.008)*bell(y,1.605,.028);
    const beard=bell(y,1.526,.04)*(f?0:ogre?.13:.21)*sat((u+.012)/.046);
    const l=.98-front*(shadow*(dead?.79:.42)+noseShade*.22+beard+.15*bell(y,1.529,.006)*bell(u,0,.03));
    const blush=front*(cheek*(f?.224:.126)+.14*bell(y,1.586,.011)*bell(u,0,.024));
    layer.c[b]=sat(l+.065*blush);layer.c[b+1]=sat(l-blush-.071);layer.c[b+2]=sat(l-.68*blush-.063)
  }

  function ribbon(tag,tint,profile,n=20,m=5){
    sculptPatch(parts[tag],'Head',tint,n,m,(u,v)=>{
      const [x,low,high,lift,tone=1]=profile(u);
      const y=low+(high-low)*v;
      return [x,y,face(x,y)+lift(v),tone*(.8+.2*Math.sin(v*3.14))]
    })
  }
  const lipW=ogre?(f?.044:.051):f?.036:.038;
  // Cupid's bow and lower lip follow the muzzle in both views.
  const smile=t=>mouthY+(f?.003:.0009)*t*t-.0015*bell(Math.abs(t),.45,.32);
  for(const upper of [false,true]){
    const tint=f?(dead?0x5d4356:elf?0x91405b:upper?0x8c3841:0xbc5858):upper?0x894f48:0xb17062;
    ribbon('Detail',tint,u=>{
      const t=2*u-1,L=smile(t),fall=1-t*t;
      const r=fall*(f?1:.85)*(upper?.0065+.002*bell(Math.abs(t),.28,.16)-.001*bell(t,0,.17):.009);
      return [t*lipW,L-(upper?0:r),L+(upper?r:0),v=>.0007+fall*(.002+.004*Math.sin(v*Math.PI))]
    },26,5)
  }
  ribbon('Detail',ink,u=>{
    const t=u*2-1,y=smile(t);
    return [t*lipW,y-.0013*(1-t*t),y+.0006,()=>.0014+.0036*(1-t*t)]
  },24,2);

  for(const side of [-1,1]){
    const mirror=u=>side<0?1-u:u;
    const stroke=(tag,c,pts,r,d=1,n=8)=>parts[tag].tube('Head',c,pts.map(([x,y,z])=>[side*x,y,z]),r,d,n);
    const eyeW=(f?.026:.023)*(lum?1.09:elf?1.06:1);
    const eyeH=(f?.0105:.0082)*(lum?1.2:1);
    const slope=elf?.007:lum?.005:f?.0033:.0014;
    function lid(t){
      const x=side*(eyeX+t*eyeW),y=eyeY+slope*t;
      const d=Math.pow(sat(1-t*t),.76);
      return [x,y-eyeH*.63*d,y+eyeH*d*(1-.23*t)]
    }
    const eyeDepth=(x,y)=>.006+.006*bell(Math.abs(x),eyeX,eyeW*.75)*bell(y,eyeY,.013);
    const glow=elf||lum||dead;
    // The eye socket gets a warm shaded rim, a dark waterline and a second
    // curved strip for the whites. Only the iris responds to the eye dye.
    const eyeStart=parts.Detail.j.length;
    let linerStart,whiteStart;
    for(const kind of ['shadow','liner','eye']){
      if(kind==='liner')linerStart=parts.Detail.j.length;
      if(kind==='eye')whiteStart=parts.Detail.j.length;
      const c=kind==='shadow'?(dead?0x3b293b:elf?0x6e3c61:0x8b5546):kind==='liner'?0x2a1925:0xfff3e4;
      const expand=kind==='shadow'?1.26:kind==='liner'?1.105:1;
      ribbon(kind==='eye'&&glow?'Iris':'Detail',c,u=>{
        const t=mirror(u)*2-1,[x,l,r]=lid(t);
        const a=x*expand+side*eyeX*(1-expand),d=1-t*t;
        const lower=l-(kind==='shadow'?.005:kind==='liner'?.002:0)*d;
        const higher=r+(kind==='shadow'?.008:kind==='liner'?(f?.004:.0024):0)*d;
        return [a,lower,higher,v=>kind==='shadow'?.0015:eyeDepth(a,lower+(higher-lower)*v)-(kind==='liner'?.002:0),kind==='eye'?1:.84]
      },24,6)
    }
    const pupilStart=parts.Detail.j.length;
    if(glow){
      // Keep a luminous rim around the iris, with a dark center and a
      // reflective crescent so the direction of the gaze is readable.
      for(const [c,r,depth] of [[lum?0x528ca6:dead?0x576b39:night?0x735297:0x874490,.0108,.0015],
        [lum?0x1c3149:0x351936,.0054,.0025]]){
        sculptPatch(parts.Detail,'Head',c,18,7,(u,v)=>{
          const k=2*u-1,dx=k*r*(f?1:.92);
          const [x,low,high]=lid(dx/eyeW-.05),rad=r*Math.sqrt(sat(1-k*k)),cy=eyeY+.001;
          const lo=Math.max(low,cy-rad),hi=Math.min(high,cy+rad);
          const y=lo+v*(hi-lo);
          return [x,y,face(x,y)+eyeDepth(x,y)+depth,.4+1.03*(1-v)]
        },side<0)
      }
      stroke('Detail',0xffffff,[[eyeX-.006,eyeY+.004],[eyeX-.0048,eyeY+.005]].map(([x,y])=>
        [x,y,face(x,y)+eyeDepth(x,y)+.0038]),[.002,.0016],1,8)
    }
    if(!glow){
      for(const [tag,c,r,off] of [['Detail',0x2d2528,.011,0],['Iris',0xffffff,.0097,.001],['Detail',0x191521,.0056,.002]]){
        sculptPatch(parts[tag],'Head',c,16,7,(u,v)=>{
          const k=2*u-1,dx=k*r*(f?1:.85);
          const t=dx/eyeW-.045,[x,L,H]=lid(t);
          const R=r*(f?1:.86)*Math.sqrt(sat(1-k*k)),cy=eyeY+.0015;
          const l=Math.max(L,cy-R),y=l+v*(Math.min(H,cy+R)-l);
          return [x,y,face(x,y)+eyeDepth(x,y)+.001+off,.72+.28*(1-v)]
        },side<0)
      }
      stroke('Detail',0xffffff,[[eyeX-.005,eyeY+.004,.0],[eyeX-.0035,eyeY+.0048,.0]].map(([x,y])=>
        [x,y,face(x,y)+eyeDepth(x,y)+.004]),[.0017,.0014],1,7)
    }
    const pupilEnd=parts.Detail.j.length;
    if(f||elf){
      ribbon('Detail',0x231824,u=>{
        const v=mirror(u),x=side*(eyeX+eyeW*(.56+v*.99)),y=eyeY+slope+.002+.012*v;
        return [x,y-.003*(1-v),y+.0052*(1-v),()=>.002+.006*(1-v)]
      },13,3)
    }
    h.eyelids.push({eyeStart,linerStart,whiteStart,pupilStart,pupilEnd,end:parts.Detail.j.length});
    ribbon('Brow',0xfff0db,u=>{
      const t=mirror(u),x=side*(.014+.072*t);
      const y=1.653+(f?.006:0)+(f?.01:.007)*Math.sin(t*2.7)+(f?.004:.003)*t;
      const r=(f?.0042:.007)*Math.pow(sat(1-t),.44)*(.76+.52*Math.sin(t*3.6));
      return [x,y-r,y+r,v=>.001+.003*Math.sin(Math.PI*v)]
    });
    if(elf)stroke('Brow',0xffe1b9,[[.059,1.67,.099],[.08,1.669,.083],[.116,1.679,.052],[.151,1.693,.026]],
      [.0038,.0045,.003,.0001],.8);
    ribbon('Detail',dead?0x332330:0x673d37,u=>{
      const t=mirror(u),x=side*(.008+.011*t)*nose,y=1.582+.002*t,d=Math.sin(t*Math.PI);
      return [x,y-.0019*d,y+.001*d,()=>.0014]
    },10,2);
    // Separate the raised outer helix from the shaded inner ear.
    const pointed=elf||lum,tip=elf?(night?.285:.233):.171;
    if(pointed){
      const y=night?1.757:lum?1.713:1.732;
      stroke('Skin',0xffe4d7,[[.085,1.611,.005],[.109,1.627,-.003],[.143,1.654,-.026],[tip,y,-.096]],
        [.022,.036,.021,.0003],.57,12);
      stroke('Skin',0xbc7470,[[.096,1.608,.017],[.115,1.629,.017],[.144,1.655,-.013],[tip-.023,y-.017,-.08]],
        [.008,.018,.011,.0002],.4);
      stroke('Skin',0xffebd4,[[.098,1.645,.009],[.118,1.662,.004],[.158,1.683,-.026],[tip,y,-.096]],
        [.006,.006,.004,.0001],.73)
    }else{
      stroke('Skin',0xf5d0bb,[[.101,1.577,.004],[.106,1.597,.004],[.108,1.625,-.002],[.107,1.645,-.012]],
        [.008,.015,.019,.006],1.28,11);
      stroke('Skin',0xbc7567,[[.106,1.592,.018],[.112,1.618,.018],[.109,1.635,.006]],[.002,.008,.004],.76)
    }
    const x=pointed?.113:.11,y=pointed?1.598:1.587;
    stroke('Drops',gold,[[x,y,.014],[x+.006,y-.012,.016],[x+.003,y-.018,.013]],[.005,.006,.004]);
    stroke('Drops',0x70c3df,[[x+.003,y-.013,.014],[x+.004,y-.024,.014],[x+.002,y-.037,.014]],[.002,.006,.0003]);
    if(lum||ogre){
      const horns=lum?[[.082,1.704,-.012],[.125,1.738,-.028],[.148,1.787,-.066],[.145,1.829,-.111],[.121,1.856,-.134],[.088,1.853,-.143]]:
        [[.084,1.705,-.008],[.125,1.737,.004],[.138,1.785,.018],[.131,1.817,.033]];
      stroke('Detail',lum?0x776497:ivory,horns,lum?[.041,.037,.027,.019,.01,.0003]:[.039,.024,.013,.0003],1,12);
      if(ogre){
        stroke('Detail',ivory,[[.046,1.513,.138],[.054,1.528,.168],[.069,1.558,.181],
          [.073,f?1.582:1.597,.172],[.062,f?1.59:1.612,.163]],
          [.016,f?.014:.021,.014,.006,.0002],1,12);
        stroke('Skin',0xefcbaf,[[.094,1.61,.016],[.126,1.627,.003],[.153,1.659,-.033],[.184,1.677,-.05]],[.029,.028,.018,.0003],.64);
        stroke('Detail',0xb48440,[[.104,1.7,.015],[.12,1.727,.016],[.13,1.75,.017]],[.034,.031,.022]);
        stroke('Detail',0xf2d4a3,[[.099,1.702,.002],[.143,1.758,.014],[.169,1.806,-.008],[.158,1.85,-.036]],[.034,.027,.016,.0004]);
        for(let j=0;j<3;j++)stroke('Detail',0x914b36,[[.074,1.603-j*.008,.117],[.085,1.597-j*.008,.108],[.104,1.592-j*.008,.085]],[.001,.003,.0001])
      }
    }
    // Individual freckles and star markings sit just above the cheek plane.
    if(lum||race==='human'||dwarf||race==='emberelf'){
      const arcane=lum||race==='emberelf';
      const color=lum?0xc5edff:arcane?0xffbc8d:0xa8694c;
      for(let k=0;k<(arcane?4:9);k++){
        const x=side*(arcane?.032+.013*k:.023+.049*(.5+.5*Math.sin(17*k+side)));
        const y=arcane?1.608+.008*Math.sin(k*2.4):1.599+.007*Math.cos(7*k+side);
        const r=arcane?k===2?.0032:.0018:.00086+.00072*Math.cos(k)**2;
        ribbon('Detail',color,u=>{
          const px=x+(u*2-1)*r,dy=r*Math.sin(Math.PI*u);
          return [px,y-dy,y+dy,()=>.0016]
        },6,2)
      }
    }
    if(night||lum||dead){
      const mark=night?0x683961:lum?0xbad5fb:0x49344a;
      for(const i of [0,1]){
        ribbon('Detail',mark,u=>{
          const t=mirror(u),x=side*(.038+i*.015+(.033-i*.009)*t),y=1.579+i*.012+t*(.039-i*.012);
          return [x,y-.007*t,y+.003*t,()=>.0011]
        },16,3)
      }
    }
  }
  for(const tag of facialLayers){
    const p=parts[tag].p;
    for(let i=0;i<p.length;i+=3){
      p[i]*=hx;p[i+1]=1.647+(p[i+1]-1.647)*hy;p[i+2]=origin+hz*p[i+2]
    }
  }
}


// Layered locks have a raised highlight along the sweep and a dark root.
// Each lock stays on the original hair layer, including under helmets.
const groomed=new Set(['Part','Locks','Long','Sidelocks','Crop','Braid','Crest']);
function groom(parts,h){
  const {hx,hy,hz,origin,female:f,gob,orc,elf,animal}=h;
  for(const name of groomed)parts[name]=new Relief(parts[name].bones);
  const pos=([x,y,z])=>[x*hx,1.647+(y-1.647)*hy,origin+z*hz];
  function lock(layer,points,depth,side=1,shade=1,sides=9){
    const hair=parts[layer],first=hair.j.length,rows=points.map((p,i)=>[i,...p]);
    const path=[],radii=[];
    const samples=layer==='Braid'?1:3;
    for(let k=0;k<=samples*(rows.length-1);k++){
      const [x,y,z,r]=sectionAt(rows,k/samples);
      path.push(pos([x*side,y,z]));radii.push(Math.max(.0003,r)*hx)
    }
    hair.tube('Head',0xffffff,path,radii,depth,sides);
    for(let i=first;i<hair.j.length;i++){
      const k=i-first,u=Math.floor(k/sides)/(path.length-1),v=k%sides/sides;
      const edge=.74+.17*Math.cos(v*tau*2)+.097*Math.sin(v*tau*3);
      const gleam=bell(u,.364+.077*Math.sin(v*tau+path[0][0]*29),.053);
      const a=shade*edge*(.54+.66*bell(u,.41,.206)+.35*bell(u,.74,.09)+.42*gleam);
      hair.c[3*i]=sat(a);hair.c[3*i+1]=sat(a*.93);hair.c[3*i+2]=sat(a*.86)
    }
  }
  const crest=orc||gob;
  // Interleaved combs along the crown, swept toward the nape.
  for(let k=0;k<9;k++){
    const u=k/8,r=1-u*.73,tip=(f?.057:.045)*Math.sin(2.6*k);
    for(const s of [-1,1]){
      const z=.094-u*.215;
      lock('Crest',[[.012,1.698+.025*r,z,.001],[.019,1.739+.013*r,z-.003,.023],
        [.019,1.79+.045*r,z-.006,.023],[.025+.28*tip,1.807+.073*r,z-.055,.017],
        [.026+tip,1.803+.09*r,z-.137+.015*s,.0003]],1.18,s,.89+.19*Math.cos(k*4.1))
    }
  }
  lock('Crest',[[.001,1.681,.102,.0006],[.001,1.732,.109,.019],
    [.005,1.801,.098,.026],[.01,1.864,.047,.023],[.032,1.894,-.023,.015],
    [.066,1.908,-.096,.0005]],.96,1,1.27);
  // A scalp cap follows a higher hairline over the forehead, with a low
  // nape and a cutout at each ear. The back hair grows from this same arc.
  sculptPatch(parts.Crop,'Head',0xfff4ea,52,13,(u,v)=>{
    const a=u*tau,front=Math.cos(a),part=f?.31:-.18;
    const hairline=1.625+.126*front-.04*front*front-.008*Math.cos(4*a)+.008*Math.cos(a*2+part);
    const bottom=Math.acos(Math.max(-.99,Math.min(.99,(hairline-1.653)/.166)));
    const phi=(1-v)*bottom+.003,ring=Math.sin(phi);
    const x=.121*ring*Math.sin(a),y=1.653+.166*Math.cos(phi),z=-.012+.138*ring*front;
    return [...pos([x,y,z]),.62+.16*v+.14*Math.sin(19*a+phi)]
  });
  for(let i=-4;i<=4;i++){
    const u=i/4,l=1-u*u;
    const shift=(f?.014:.025)*Math.sin(u*3+.67);
    const end=(f?.967:1.12)+u*u*.053+(h.dwarf?.045:0);
    lock('Long',[[.071*u,1.774,-.052,.023],[u*.105,1.672,-.112+.052*u*u,.03],
      [u*.119,1.54,-.132+.047*u*u,.034],[u*.134+shift,1.443,-.185+.018*u*u,.043],
      [u*.141,1.323,-.245,.037],[.154*u-shift,1.19,-.272-.025*l,.03],
      [.146*u+.017,end,-.296+.024*Math.sin(i*3),.0003]],1.09,1,1+.11*Math.sin(7*i));
    if(f)lock('Locks',[[.076*u,1.765,-.074,.013],[u*.106,1.656,-.098+.025*u*u,.03],
      [.127*u,1.539,-.111+.037*u*u,.034],[.131*u-shift,1.472,-.134+.046*u*u,.032],
      [.143*u+shift,1.426+.019*Math.cos(i*2),-.14+.051*u*u,.001]],1.08);
    else{
      // Lift the short style away from the brow, especially on the Orc.
      const rise=crest?(gob?.061:.048):.021;
      lock('Locks',[[.086*u,1.689+.022*l+.009*Math.sin(i*2),.104-.04*u*u,.002],[.093*u+.009,1.741+.013*l,.098-.041*u*u,.022],
        [u*.105-.011,1.763+l*(rise+.032),.033,.026],[.09*u-.025,1.754+l*(rise+.04),-.046,.025],
        [.091*u+.036,1.749+rise*l,-.137+.039*u*u,.0002]],1.05,1,.94+.1*Math.cos(i*5))
    }
  }
  const long=f?.056:0;
  for(const s of [-1,1]){
    const outer=animal?.166:orc?.132:.113,braidZ=animal?.128:.066;
    for(let j=0;j<3;j++){
      const v=j-1,b=outer+.012*v,part=crest?.032:elf?.022:.043;
      const z=.011*v,tip=(s===1?.01:.041)+.012*j;
      const curve=[[s*part,1.791+z,.042,.012],[.069,1.763+z,.087+z,.024],
        [.098,1.711,.078+z,.02],[b-.01,1.668,.064+z,.014],
        [b+.003,1.599,.049+z,.013],[b-.006,1.557-tip,.078+z,.0003]];
      lock('Part',curve,.87,s,1+.12*v);
      if(f){
        lock('Locks',[[s*.039,1.785,.047+z,.012],[.077,1.763,.081+z,.025],
          [.106,1.695,.065+z,.026],[b,1.623,.041+z,.019],[b+.006,1.546,.025+z,.023],
          [b-.008,1.472-tip,.052+z,.001]],1.17,s,.99+.11*v)
      }else{
        lock('Locks',[[.077,1.75,.056,.015],[.103,1.711,.058+z,.023],[.107,1.655,.039+z,.014],
          [.098,1.605-.012*j,.034+z,.001]],.81,s)
      }
      const reach=h.D*(f?.296:.197);
      lock('Sidelocks',[[.082,1.723,.069+z,.014],[b,1.636,.071+z,.023],
        [b-.01,1.53,.103+z,.021],[b+.012,1.455,.154+z,.022],
        [b+.039,1.354,reach*.81+z,.022],[b+.021,1.263,reach+z,.021],
        [b+.012,1.195-long+.014*j,reach-.014+z,.001]],.87,s,1+.09*v);
      // Three continuously interwoven strands. Flare the end over the
      // fitted chest instead of letting it disappear inside the cuirass.
      const braid=[];
      for(let i=0;i<=29;i++){
        const u=i/29,t=tau*(u*3.8+j/3),q=sat(u*1.48);
        const x=outer+.027*u+.015*Math.sin(t);
        const y=1.623-u*(.445+long+(elf?.043:0));
        const z=braidZ+(reach-braidZ)*q*q*(3-2*q)+.01*Math.cos(t)-.017*sat((u-.85)/.15);
        braid.push([x,y,z,.013*(1-.28*u)*(1-.97*sat((u-.93)/.07))])
      }
      lock('Braid',braid,.93,s,1+.15*v,6)
    }
  }
  // Asymmetric part and lifted fringe with a tapered temple.
  for(let i=0;i<5;i++){
    const shift=.009*i;
    const fringe=[[.04,1.771,.06,.008],[.03,1.767+shift,.095-shift*.6,.021],
      [-.017,1.743+shift,.113-shift*.48,.021],[-.069,1.714+shift,.097-shift*.37,.016],
      [-.098,1.668+shift,.069,.009],[-.095,1.63+shift,.055,.0002]];
    lock('Part',fringe,.72,1,.89+.06*i);
    if(f)lock('Locks',fringe,.84,1,.91+.06*i)
  }
}

// 3E.1. Armor workshop. Each inlay has an oxidized edge, two metal bevels,
// an inset shadow and a raised central rib. Wind the mirrored plates outward.
function chasedPlate(layer,joint,path,rise,edge,enamel,reverse=false){
  const N=path.length,center=[0,0,0];
  for(const p of path)for(let k=0;k<3;k++)center[k]+=p[k]/N;
  // Back each ridge with a closed, tapered socket. In profile the metal
  // meets the sleeve, leather or boot instead of hovering over the surface.
  const embed=joint.startsWith('Knee')?.086:joint.startsWith('Arm')?.061:
    joint==='Spine'?.052:joint.startsWith('Elbow')?.041:joint==='Head'?.039:.046;
  const sink=embed/Math.max(.001,Math.abs(rise[2]));
  const rows=[[.004,-sink,0x261829],[.69,-sink,0x463749],[.933,-sink*.51,0x594246],[.976,-.36,0x292038],[1,.05,0x6c4633],[.974,.22,edge],[.878,.38,edge],
    [.81,.24,0x272033],[.731,.32,enamel],[.49,.67,enamel],[.006,1,0xf1faff]];
  const bone=layer.bones.get(joint);
  if(bone===undefined)throw Error('Unknown plate anchor '+joint);
  for(let i=0;i<rows.length;i++){
    const [r,d,ink]=rows[i],color=new THREE.Color(ink);
    for(let j=0;j<N;j++){
      const point=path[j],a=layer.j.length;
      for(let k=0;k<3;k++)layer.p.push(center[k]+r*(point[k]-center[k])+d*rise[k]);
      const light=i===rows.length-1?.72:Math.max(.22,Math.min(1, .69+(point[1]-center[1])*4.3+(j%2?.14:0)+(i===6?.18:0)));
      layer.c.push(light*color.r,light*color.g,light*color.b);
      layer.j.push(bone);
      if(!i)continue;
      const b=j===N-1?a+1-N:a+1;
      if(reverse)layer.i.push(a-N,a,b-N,b-N,a,b);
      else layer.i.push(a-N,b-N,a,b-N,b,a)
    }
  }
  const last=layer.j.length-N,first=layer.j.length-N*rows.length;
  for(let j=1;j<N-1;j++){
    if(reverse)layer.i.push(first,first+j,first+j+1);
    else layer.i.push(first,first+j+1,first+j);
    if(reverse)layer.i.push(last,last+j+1,last+j);
    else layer.i.push(last,last+j,last+j+1)
  }
}

// Coordinates are fractions of the local body width and depth. The right
// and left handed sets use the same winding after reflection.
function forgeArmor(bones,h,kind){
  const {W,D,hx,hy,hz,origin,female:f}=h,fang=kind==='fang';
  const pieces=Object.create(null);
  for(const tag of ['ShoulderTrim','ChestTrim','HelmTrim','ShinTrim','TassetTrim','Gold_Trim','CrestStone'])
    pieces[tag]=new Relief(bones);
  const gold=fang?0xecc58b:0xffce76,edge=fang?0xffe5bc:0xdbeeff;
  const deep=fang?0x472129:0x17264c,mid=fang?0xb25329:0x415aae;
  const flash=fang?0xff9935:0x49f5ff;
  function panel(tag,bone,s,points,d,metal,paint){
    const head=bone==='Head';
    const path=points.map(([x,y,z])=>head?[s*x*hx,1.647+(y-1.647)*hy,origin+z*hz]:[s*x*W,y,z*D]);
    chasedPlate(pieces[tag],bone,path,[0,0,d*(head?hz:D)],metal,paint,s<0)
  }
  function jewel(tag,bone,s,x,y,z,w,a,d,metal,paint){
    panel(tag,bone,s,[[x,y-a,z],[x+w,y,z],[x,y+a,z],[x-w,y,z]],d,metal,paint)
  }
  for(const s of [-1,1]){
    const k=s<0?'L':'R',arm='Arm'+k,thigh='Thigh'+k,shin='Knee'+k;
    const shoulder=(pts,depth,trim,tint)=>panel('ShoulderTrim',arm,s,pts,depth,trim,tint);
    // A low, broad spaulder with hanging lames or a higher open fan.
    const root=f?.279:.31;
    if(fang){
      const p=pieces.ShoulderTrim;
      for(let i=0;i<11;i++){
        const a=i*.4-.8,b=Math.sin(a),c=Math.cos(a);
        p.tube(arm,[0xffdfaa,0xd09e66,0x986249][i%3],[
          [s*(root+.035*b)*W,1.453,.056*c*D],
          [s*(root+.11*b)*W,1.431,.129*c*D],
          [s*(root+.147*b)*W,1.396,.176*c*D],
          [s*(root+.189*b)*W,1.323+.032*Math.sin(5*i),.191*c*D]],
          [.025,.044,.031,.0003],.85,7)
      }
      // Backward sweeping ivory tusks grow from the leather socket.
      const n=f?2:3;
      for(let i=0;i<n;i++){
        const a=i/(n-1),z=.089-.172*a;
        p.tube(arm,i===0?0xf9e4b0:0xc79865,[
          [s*.32*W,1.412,z*D],[s*.4*W,1.473,z*D],
          [s*(f?.503:.527)*W,1.49+.037*a,(z-.036)*D],
          [s*(f?.536:.613)*W,1.527+.055*a,(z-.096)*D],
          [s*(f?.548:.669)*W,1.589+.045*a,(z-.169)*D]],
          [.057,.059,.041,.021,.0004],1,10)
      }
    }else{
      for(let j=0;j<(f?3:4);j++){
        const y=1.344-.029*j,z=.073+.026*j;
        const end=f?.493+.04*j:.625-.014*j,peak=(f?1.676:1.586)-j*.075;
        shoulder([[.277,y-.043,z+.042],[.466,y-.046,z+.014],
          [end,peak,-.094+.053*j],[.405,peak-.095,z-.039],[.303,y+.113,z+.024]],
          .052,j%2?gold:edge,j%2?deep:mid);
        const flange=[[.3,y+.01,z-.036],[.464,y-.036,z-.039],
          [end-.009,peak-.02,-.133+.053*j],[.398,peak-.098,z-.084]];
        chasedPlate(pieces.ShoulderTrim,arm,flange.map(([x,y,z])=>[s*x*W,y,z*D]),
          [0,0,-.022*D],j%2?gold:edge,j%2?mid:deep,s>0);
        const path=[[.323,y+.018,z+.054],[.421,y+.055,z+.031],
          [end-.017,peak-.03,-.067+.053*j]];
        pieces.ShoulderTrim.tube(arm,j%2?gold:0xbadfff,path.map(([x,y,z])=>[s*x*W,y,z*D]),[.003,.009,.001],.84,6)
      }
    }
    const mount=f?.315:.333;
    for(let j=0;j<(f?2:3);j++){
      const y=1.24+j*.056,z=.174+.011*j;
      shoulder([[mount-.014,y-.054,z],[.45,y+.003,z-.035],[.471,y+.085,z-.049],
        [mount+.016,y+.128,z-.014],[.215,y+.063,z-.03]],
        .031,j%2?edge:gold,j===2?mid:deep)
    }
    jewel('ShoulderTrim',arm,s,mount,1.382,.224,.049,.077,.023,gold,flash);
    // Close the back of the spaulder and carry the crest around the arm.
    for(let i=0;i<(f?2:3);i++){
      const y=1.245+i*.05,z=.144+.013*i;
      const outline=[[.327,y-.052,z+.009],[.462,y+.01,z-.053],[.44,y+.12,z-.036],
        [.31,y+.142,z-.003],[.189,y+.055,z-.053]];
      chasedPlate(pieces.ShoulderTrim,arm,outline.map(([x,y,z])=>[s*x*W,y,-z*D]),
        [0,0,-.034*D],i===1?edge:gold,i===1?mid:deep,s>0)
    }
    if(fang){
      // A scalloped pelt, with marrow fasteners and a darker undercoat.
      for(let i=0;i<8;i++){
        const a=i/7,x=.205+.236*a,y=1.427+.035*Math.sin(Math.PI*a);
        const length=.059+.043*Math.abs(Math.sin(i*5))+(f?0:.025);
        pieces.ShoulderTrim.tube(arm,[0xc6854f,0xffda9a,0xb67646,0xeda960][i%4],
          [[s*x*W,y+.007,.097*D],[s*x*W,y,.152*D],
            [s*(x+.023)*W,y-.026,.209*D],[s*(x+.037)*W,y-length,.221*D]],
          [.021,.032,.021,.0004],.82,7)
      }
      for(let i=0;i<3;i++){
        const y=1.316-.044*i,x=.258+i*.004;
        pieces.ShoulderTrim.tube(arm,0xffdfad,[[s*x*W,y+.032,.172*D],[s*(x+.04)*W,y,.219*D],
          [s*(x+.07)*W,y-.006,.22*D],[s*(x+.131)*W,y+.026,.184*D]],
          [.006,.011,.009,.002],1,7)
      }
    }
    // The male cut closes around the jaw. The female cut opens at the
    // temples and flares upward. Leave clearance for the animal ear roots.
    const short=h.animal||h.race==='lumari',spread=short?.147:f?.174:.199;
    if(!short){
      const arc=[[.09,1.723,.026],[.133,1.75,.016],[spread,1.8,-.007],
        [spread+.018,f?1.881:1.911,-.044],[spread-.008,f?1.942:1.983,-.099]];
      pieces.HelmTrim.tube('Head',fang?0xffdeaa:0xb6cce6,
        arc.map(([x,y,z])=>[x*hx*s,1.647+(y-1.647)*hy,z*hz+origin]),
        f?[.027,.025,.02,.012,.0002]:[.044,.041,.032,.017,.0002],.85,10)
    }
    panel('HelmTrim','Head',s,[[0,1.667,.15],[.094,1.696,.117],[spread,short?1.76:1.843,.007],
      [.082,1.754,.104],[.032,f?1.813:1.846,.093]],.024,gold,fang?0xb5946d:mid);
    if(!f)panel('HelmTrim','Head',s,[[.076,1.526,.096],[.126,1.574,.05],
      [.14,1.719,.022],[.097,1.698,.113],[.083,1.633,.101]],.022,edge,deep);
    // A segmented breastplate, with separate curved ribs on the fitted cut.
    const rib=(pts,depth,c)=>panel('ChestTrim','Spine',s,pts,depth,gold,c);
    if(f){
      rib([[.032,1.206,.193],[.142,1.174,.155],[.23,1.255,.098],[.207,1.36,.109],
        [.162,1.413,.101],[.114,1.335,.166]],.025,mid);
      rib([[.015,1.202,.191],[.128,1.214,.166],[.224,1.29,.113],
        [.143,1.254,.161],[.073,1.239,.186],[.02,1.27,.196]],.022,deep);
      for(let i=0;i<3;i++){
        const y=1.007+i*.049;
        rib([[.047,y,.16],[.144,y+.049,.105],[.175,y+.139,.091],
          [.083,y+.097,.155]],.021,i===2?mid:deep)
      }
    }else{
      for(let i=0;i<3;i++){
        const y=1.122+i*.074,z=.164+i*.014;
        rib([[.003,y-.055,z],[.179,y+.036,z-.042],[.256,y+.114,z-.1],
          [.21,y+.149,z-.072],[.079,y+.079,z-.001],[.003,y+.047,z+.004]],.032,i%2?mid:deep)
      }
    }
    // Hip lames hang off the upper thigh. Flared blades on one pattern,
    // overlapping broad guards on the other.
    for(let j=0;j<(f?2:3);j++){
      const y=(f?.629:.552)+j*.069,z=.146+j*.014;
      const lower=f?.298:.228,hi=f?.179:.117;
      panel('TassetTrim',thigh,s,[[lower,y,z-.083],[f?.329:.283,y+.073,z-.076],
        [.255,y+hi,z-.021],[.124,y+hi-.01,z],[.105,y+.092,z+.018]],
        .023,j%2?edge:gold,j%2?mid:deep)
    }
    for(let j=0;j<(f?2:3);j++){
      const y=.127+j*.073,z=.109+.011*j;
      panel('ShinTrim',shin,s,[[.123,y-.012,z+.014],[.21,y+.093,z-.036],
        [.209,y+.161,z-.039],[.123,y+.118,z+.019],[.041,y+.161,z-.037],
        [.042,y+.093,z-.036]],.024,j%2?gold:edge,deep)
    }
    // Wrap the boot across the instep, following the ankle instead of the
    // shin. Shorter covers keep the tips of split hooves and claws exposed.
    const hoof=h.bull||h.race==='lumari';
    const shoe=(u,v)=>{
      const a=(u-.5)*Math.PI*.94,c=Math.cos(a);
      const r=(hoof?.086:.09)-v*.013;
      const y=.039+.013*Math.abs(Math.sin(a))+.102*v;
      return [W*.123*s+r*Math.sin(a),y,
        .034-.039*v+c*((hoof?.137:.166)-.087*v*v),.69+.17*v+.14*Math.cos(8*a)]
    };
    sculptPatch(pieces.ShinTrim,'Foot'+k,fang?0x844131:0x354469,16,7,shoe);
    for(const v of [.16,.68]){
      const pts=Array.from({length:13},(_,i)=>shoe(i/12,v).slice(0,3));
      pieces.ShinTrim.tube('Foot'+k,gold,pts,pts.map(()=>.0055),1,6)
    }
    const x=.123;
    panel('ShinTrim',shin,s,[[x,.242,.149],[x+.078,.367,.099],[x+.11,f?.557:.509,.072],
      [x,.462,.149],[x-.087,.498,.072],[x-.061,.352,.109]],.035,gold,mid);
    jewel('ShinTrim',shin,s,x,.422,.174,f?.038:.054,f?.103:.083,.019,edge,deep);
    jewel('ShinTrim',shin,s,x,.427,.195,.019,.046,.012,gold,flash);
    for(let j=0;j<(f?2:3);j++){
      const y=.861+j*.056,z=.083+j*.009;
      panel('Gold_Trim','Elbow'+k,s,[[.339,y,z+.017],[.41,y+.057,z-.021],
        [f?.426:.442,y+.14,z-.073],[.337,y+.093,z+.008],[.28,y+.11,z-.022],
        [.284,y+.053,z-.016]],.024,gold,j%2?mid:deep)
    }
  }
  // Lapped neck guard follows the head behind the ears. The front
  // gorget stays anchored to the chest, below the moving jaw.
  if(!h.animal){
    for(let i=0;i<(f?1:2);i++){
      sculptPatch(pieces.HelmTrim,'Head',i?0x887456:fang?0x774330:0x39496b,24,6,(u,v)=>{
        const a=1.19+u*(tau-2.38),r=.121+.009*(1-v)+.009*i;
        const y=1.537+.074*i+.098*v+.041*Math.abs(Math.sin(a));
        return [r*hx*Math.sin(a),1.647+(y-1.647)*hy,origin+hz*(1.11*r*Math.cos(a)-.005),
          .57+.29*v+.14*Math.cos(12*a)]
      })
    }
  }
  for(const [low,high,color] of [[0,.9,fang?0x673723:0x28385a],[.9,1,edge]]){
    sculptPatch(pieces.ChestTrim,'Spine',color,32,4,(u,v)=>{
      const a=u*tau,t=low+(high-low)*v;
      const w=.192-.079*t+.007*Math.cos(8*a);
      const y=1.367+.112*t-(f?.085:.036)*Math.max(0,Math.cos(a))**4;
      return [W*w*Math.sin(a),y,D*(.158-.059*t)*Math.cos(a),.54+.31*t+.14*Math.cos(8*a)]
    })
  }
  jewel('HelmTrim','Head',1,0,1.75,.144,f?.044:.056,f?.093:.113,.022,gold,deep);
  jewel('HelmTrim','Head',1,0,1.732,.166,.021,.046,.011,edge,flash);
  jewel('ChestTrim','Spine',1,0,1.277,.218,f?.048:.075,f?.102:.135,.023,edge,deep);
  jewel('CrestStone','Spine',1,0,1.281,.245,f?.025:.038,f?.053:.075,.016,edge,0xffffff);
  return pieces
}

// Lighter kits expose the neckline and have lower shoulder clearance.
function fitLightArmor(parts,h){
  const {W,D,female:f}=h;
  if(!parts.MantleTrim||!parts.Robe_Trim)return;
  if(parts.CloakTrim){
    // Sew the border and a split diamond into the same cloth coordinates.
    // The cloth morph then carries the embroidery with the hem.
    for(const s of [-1,1]){
      const hem=(t,y)=>{
        const w=.288-.071*sat((y-.38)/.57),x=w*t;
        const z=-.305+.074*sat((y-.285)/.648)+.052*t*t+.012*Math.cos(t*16);
        return [s*x*W,y+.079*t*t+.012*Math.cos(t*12),(z-.008)*D]
      };
      for(const [color,thick,rows] of [
        [0xe5c189,.006,[[0,.335],[.35,.36],[.65,.377],[.935,.394],[.935,.496],[.935,.693],[.94,.916]]],
        [0xf2bd77,.01,[[0,.437],[.14,.493],[.32,.58],[.18,.627],[0,.72]]],
        [0xb07c4a,.009,[[0,.52],[.39,.653],[f?.61:.75,.742],[.48,.732],[.19,.682]]]
      ]){
        const pts=rows.map(([u,y])=>hem(u,y));
        parts.CloakTrim.tube('Cape',color,pts,pts.map(()=>thick),1,7)
      }
    }
  }
  for(const s of [-1,1]){
    const bone=s<0?'ArmL':'ArmR';
    for(let k=0;k<(f?2:3);k++){
      const y=1.286+.046*k,z=.131+.01*k;
      chasedPlate(parts.MantleTrim,bone,[[.297,y-.068,z+.008],[.426,y+.012,z-.06],
        [f?.487:.449,y+(f?.185:.103),-.022],[.335,y+.12,z-.022],[.21,y+.05,z-.01]]
        .map(([x,y,z])=>[s*x*W,y,z*D]),[0,0,.022*D],0xeab976,k%2?0x684640:0x352336,s<0)
    }
    for(let k=0;k<(f?3:2);k++){
      const y=.364+k*.14;
      chasedPlate(parts.Robe_Trim,'Skirt',[[.066,y,.251-.019*k],[.165,y+.111,.202-.029*k],
        [f?.214:.185,y+.235,.149-.027*k],[.111,y+.19,.217-.018*k]]
        .map(([x,y,z])=>[s*x*W,y,z*D]),[0,0,.023*D],0xe2b378,k===1?0x8056bc:0x352655,s<0)
    }
  }
}

// Both animal rigs keep their authored ears, horns, teeth and nose pads.
function combMane(parts,h,bones){
  const {W,D,hx,hy,hz,origin,bull,female:f}=h;
  parts.Mane=new Relief(bones);
  function strand(tag,color,rows,side,depth=.8){
    const path=[],radii=[],points=rows.map((p,k)=>[k,...p]);
    for(let k=0;k<=(rows.length-1)*3;k++){
      const [x,y,z,r]=sectionAt(points,k/3);
      path.push([x*side*hx,1.647+(y-1.647)*hy,z*hz+origin]);radii.push(hx*r)
    }
    parts[tag].tube('Head',color,path,radii,depth,8)
  }
  for(const s of [-1,1]){
    // The animal eyes keep their amber rim. The dark pupil and reflected
    // point sit in front of the glowing surface, within the blink mask.
    strand('Detail',0x28191b,[[.051,1.627,.115,.0002],[.051,1.632,.116,.0038],
      [.051,1.637,.116,.0041],[.051,1.641,.115,.0001]],s,.6);
    strand('Detail',0xffffee,[[.048,1.636,.119,.0003],[.048,1.638,.119,.0018],
      [.048,1.639,.119,.0003]],s);
    // Layer a pale cheek ruff over darker roots. Hornkin have shorter,
    // rounder tips. Worgaen carry the sweep back toward the ear.
    for(let i=0;i<4;i++){
      const d=i*.013;
      strand('Mane',i%2?0xffdfbe:0xeabda1,[[.058+d,1.606+.48*d,.084-.76*d,.005],
        [.085+d,1.589+.57*d,.081-.6*d,.016],
        [.099+d,1.557+.7*d,.063-.51*d,.013],
        [(.109+d)*(bull?.93:1.08),1.541+.7*d-(f?0:.018),.034-.33*d,.0003]],s,.68)
    }
    // Arch over the socket, tapering into a light cheek stripe.
    strand('Skin',0xffdda7,[[.024,1.627,.109,.001],[.048,1.616,.11,.007],
      [.072,1.616,.082,.009],[.094,1.622,.053,.0003]],s);
    strand('Detail',0x2b1b23,[[.023,1.633,.113,.0005],[.046,1.644,.116,.003],
      [.067,1.647,.104,.003],[.086,1.656,.077,.0003]],s);
    for(let k=0;k<5;k++){
      const a=k*.015,r=(f?.023:.03)*(1-k*.055);
      strand('Mane',k%2?0xe3b994:0xffe3c5,[[.071,1.607+a*.6,.045-a,.014],
        [.11,1.589+a*.54,.064-a,r*1.16],[.119+.008*k,1.547+a*.7,.028-a,r*.96],
        [.15+.012*k,1.49+a*.96+(f?.017:0),.017-a,.0002]],s);
      strand('Mane',k%2?0xf8cda4:0xd6b594,[[.042+a,1.703,-.019,.014],
        [.064+a,1.682,-.072,.036],[.09+a,1.585,-.109,.032],
        [.104+a,1.5,-.143,.032],[.114+a,1.419-(f?.111:0)+a,-.191,.0004]],s,1.16)
    }
    if(!f&&bull)for(let j=0;j<3;j++)strand('Mane',j===1?0xffe6c1:0xbe936f,
      [[.012+j*.017,1.517,.128,.018],[.014+j*.016,1.471,.133,.019],
        [.017+j*.017,1.421,.142,.014],[.011+j*.018,1.356+j*.019,.156,.0002]],s)
  }
  if(h.wolf){
    // Guard hairs grow away from the muzzle, below the two ear roots.
    // The shorter crown leaves the forehead clear of a human fringe.
    for(let k=-4;k<=4;k++){
      const t=k/4,x=.086*t,r=.027-.007*t*t,y=1.796-.047*t*t-.008*Math.sin(k*3.5);
      const peak=(f?.009:.041)*(.88+.12*Math.cos(k*4));
      strand('Mane',k%2?0xc3bdd1:0xe1e6fa,[
        [x*.86,y-.091+.021*Math.abs(t),.094-.036*t*t,.002],[x*.96,y-.046,.079-.024*t*t,r*.8],
        [x,y+.001,.009,r],[x*1.1,y-.012+peak,-.098,r*.67],
        [x*1.27,y+peak*1.3,-.156-.017*Math.sin(k*2),.0003]],1,.83)
    }
    // A double row of overlapping guard hairs covers the nape between
    // the ears, where the camera usually rests behind the player.
    for(let k=-5;k<=5;k++){
      const t=k/5,x=.095*t,tip=(f?1.407:1.362)+.058*t*t+.014*Math.cos(3*k);
      strand('Mane',k%2?0xacaabf:0xd6d7e1,[[x*.66,1.747,-.055,.015],
        [x*.86,1.689,-.11+.029*t*t,.047],[x,1.589,-.141+.025*t*t,.04],
        [x*1.06,1.489,-.147+.019*t*t,.029],[x*1.28,tip,-.183,.0003]],1,1.09);
      strand('Mane',k%2?0xf0eaf0:0xb9bdcc,[[x*.91,1.755,-.072,.008],
        [x*.97,1.682,-.139+.036*t*t,.036],[x,1.611,-.175+.025*t*t,.029],
        [x*1.38,tip+.134,-.225+.036*t*t,.0003]],1,.83)
    }
    // A continuous shadow mask and raised fur lines run from the eye
    // sockets to the crown. Short fine tips point up, never over the eyes.
    sculptPatch(parts.Mane,'Head',0xd4d5e4,32,14,(u,v)=>{
      const a=(u-.5)*3.5,sn=Math.sin(a),c=Math.cos(a);
      const y=1.638+.036*bell(sn,0,.35)+.019*Math.abs(sn)+.006*Math.sin(22*a);
      const t=y+(1.774-y)*v;
      const r=.129-.043*v*v+.002*Math.cos(19*a+sn*4*v);
      return [hx*sn*r,1.647+(t-1.647)*hy,hz*(r*c-.003)+origin,.72+.16*v+.09*Math.cos(19*a+sn*4*v)]
    });
    for(const s of [-1,1]){
      for(let k=0;k<6;k++){
        const t=k/5,x=.011+.015*k;
        strand('Mane',k%2?0xe8e5f2:0xb7bdcc,[[x,1.697-.029*t,.11-.028*t,.0003],
          [x+.018,1.716,.111-.038*t,.013],[x+.03,1.743,.079-.035*t,.016],
          [x+.05,1.793-.034*t+(f?.008:.021)*Math.sin(k*2),.008-.015*t,.0002]],s,.68)
      }
      for(let i=0;i<5;i++){
        const z=-.02-.018*i,y=1.72-.041*i,r=f?.035:.043;
        strand('Mane',i%2?0xe2deed:0xc8ccda,[
          [.053,y+.048,z,.016],[.092,y,z-.034,r],
          [.119,y-.017,z-.065,r*.62],[(f?.135:.168)-i*.004,y-(f?.082:.043),z-.116,.0003]],s);
        // Ruff wraps over the sides of the neck and tapers into the collar.
        const u=i*.017;
        strand('Mane',i%2?0xfff5eb:0xdad9de,[
          [.018+u,1.555+.2*u,.042-u,.01],[.041+u,1.514+.39*u,.055-u,.03],
          [.055+u,1.481+.2*u,.062-u,.024],
          [f?.107+u:.044+1.32*u,1.402+(f?.054:0)+.57*u,.086-u,.0003]],s,1.13)
      }
      strand('Skin',0xfff6f2,[[.018,1.612,.114,.001],[.044,1.602,.111,.009],
        [.072,1.597,.089,.014],[.112,1.586,.062,.0001]],s,.78)
    }
    for(let k=-5;k<=5;k++){
      const u=k*.014,x=Math.abs(u),fur=k%2?0xe7e1d9:0xb0afba;
      if(f){
        const side=Math.sign(u);
        if(side)parts.Mane.tube('Spine',fur,[
          [u*.86*W,1.53,.021*D],[u*W,1.491,.068*D],
          [u*W*1.27,1.459,(.092-x*.16)*D],[(u*1.56+.015*side)*W,1.391+x*.42,(.126-x*.72)*D]],
          [.014,.022,.017,.0002],.8,8);
        continue
      }
      parts.Mane.tube('Spine',fur,[[u*W,1.523,.037*D],[u*W,1.47,.095*D],
        [u*W*1.31,1.431,.116*D],[u*W*1.38,1.344+x,.14*D]],
        [.012,.024,.021,.0002],.77,7)
    }
  }else for(let k=-4;k<=4;k++){
    const t=k/4,x=.087*t,y=.037*(1-t*t),z=.108-.042*t*t;
    strand('Mane',k%2?0xffdbb4:0xd7af8b,[[x*.72+.017,1.683+.021*t-.018*Math.cos(k*1.6),z,.0004],
      [x*.9+.01,1.727,z,.016],[x,1.762+y,.052,.026],
      [x-.024,1.796+y,-.035,.028],[x-.02,1.772+y,-.128,.023],
      [x+.048,1.698+y,-.182,.0003]],1,1.1)
  }
}

// 3F. Fitted clothing follows a continuous neckline. Both the woven edge
// and the skin start on the same contour even when the wearer turns.
const shirtPanels=new Set(['Tunic','Cloth','Straps','Facing','Sleeve']);
function tailor(parts,h,bones){
  for(const k of shirtPanels)parts[k]=new Relief(bones);
  const {W,D,female:f,orc,animal,dwarf,gob,elf,brute}=h;
  const breadth=f?(brute?.97:elf?.91:.94):orc?1.036:1;
  const body=[
    [.843,.17,.123,0],[.93,.163,.119,0],[.992,.161,.117,0],[1.08,.174,.128,.001],
    [1.156,.199,.135,.002],[1.224,.227,.147,.006],[1.28,.244,.157,.007],
    [1.329,.256,.15,.005],[1.368,.257,.136,0],[1.391,.232,.121,0],
    [1.415,.194,.108,0],[1.433,.139,.098,0],[1.446,.105,.089,0]
  ];
  const neck=(f?.114:.079)+(elf?.009:brute?-.017:0);
  const top=a=>1.441-neck*Math.pow(Math.max(0,Math.cos(a)),f?5:7)-.009*Math.sin(a)**2;
  function pattern(a,y,distance=0){
    const cs=Math.cos(a),sn=Math.sin(a),[w,d,z]=sectionAt(body,y);
    const diagonal=1.025+.089*Math.abs(sn)+.021*Math.cos(3*a);
    const crease=.004*bell(y,diagonal,.017)-.0024*bell(y,diagonal+.023,.012);
    const seam=.0025*Math.cos(18*a+.5*y)*bell(y,1.088,.119)+crease;
    const pec=f?0:.015*bell(Math.abs(sn),.42,.31)*bell(y,1.284,.074);
    return [W*(w*breadth+seam+distance)*sn,y,D*(z+cs*(d+pec+seam+distance))]
  }
  const panel=(name,c,n,m,point)=>sculptPatch(parts[name],'Spine',c,n,m,point);
  panel('Tunic',0xfffcf6,48,27,(u,v)=>{
    const a=u*tau,y=.843+(top(a)-.843)*v;
    const shadow=(f?.26:.19)*bell(y,1.172,.049)*sat(1.3*Math.cos(a));
    const tuck=1.025+.089*Math.abs(Math.sin(a))+.021*Math.cos(3*a);
    const fold=.09*Math.cos(14*a+11*y)*bell(y,1.09,.08)+.13*bell(y,tuck,.014)-.19*bell(y,tuck+.021,.012);
    const seams=.21*bell(Math.abs(Math.sin(a)),.654,.04);
    return [...pattern(a,y),.98-shadow+fold-seams]
  });
  panel('Skin',0xffefe6,48,15,(u,v)=>{
    const a=u*tau,t=top(a),[x,y,z]=pattern(a,t,-.0005);
    const r=(f?.061:.066)*(brute?1.18:1);
    const narrow=1-(1-v)**(3.15+.54*Math.max(0,Math.cos(a)));
    const height=y+(1.568-y)*v;
    const ridge=bell(Math.abs(Math.sin(a)),.53+.32*v,.14)*bell(height,1.458,.066);
    const depth=r+.005*ridge+.014*bell(height,1.415,.032);
    const tilt=-.009+.04*THREE.MathUtils.smoothstep(height,1.447,1.566);
    const collar=bell(v,.34,.09)*Math.abs(Math.sin(2*a));
    return [x*(1-narrow)+narrow*W*depth*Math.sin(a),height,
      z*(1-narrow)+narrow*(D*depth*Math.cos(a)+tilt)+.004*collar,
      .92+.065*ridge-.36*bell(height,1.508,.048)-.12*bell(Math.sin(a),0,.18)*bell(v,.22,.11)]
  });
  panel('Cloth',0xd3ae8b,48,5,(u,v)=>{
    const a=tau*u;
    return [...pattern(a,top(a)-.018+.021*v,.003+.003*Math.sin(Math.PI*v)),.75+.24*Math.sin(Math.PI*v)]
  });
  for(const s of [-1,1]){
    const S=s<0?'L':'R';
    const bicep=f?(brute?.91:.757):.98;
    // Sweep the deltoid down into the front flexor, tapering at the elbow.
    const arm=[[1.048,.041,.043,.338,0],[1.104,.059,.062,.338,.001],
      [1.171,.073,.079,.337,.004],[1.222,.081,.088,.33,.008],
      [1.259,.083,.088,.32,.004],[1.319,.098,.102,.301,0],
      [1.36,.099,.102,.278,-.003],[1.396,.082,.083,.251,0],
      [1.417,.054,.062,.227,0],[1.426,.004,.015,.207,0]];
    sculptPatch(parts.Sleeve,'Arm'+S,0xfff9f6,24,22,(u,v)=>{
      const y=1.048+.378*v,[w,d,c,z]=sectionAt(arm,y),a=tau*u,dx=Math.sin(a),dz=Math.cos(a);
      const muscle=(f?.009:.013)*bell(y,1.227,.062)*Math.max(0,dz)
        +.004*bell(y,1.32,.044)*Math.max(0,dz);
      const crease=bell(y,1.259,.021)*bell(dx*s,.47,.62);
      const light=.94-.33*crease-.18*bell(y,1.097,.027)+.052*Math.cos(3*a)
        -.19*bell(y,1.182,.021)-.12*bell(y,1.275,.016)*bell(dx*s,.66,.55)+.08*bell(y,1.356,.031);
      return [W*(c*s+dx*w*bicep),y,D*(z+dz*d*bicep+muscle),light,light*.95,light*.92]
    });
    // A double-stitched leather waistcoat and a separate gold robe facing.
    for(const [name,tint,fine] of [['Straps',0x6b412d,false],['Facing',0xdca658,true]]){
      for(const border of [false,true]){
        panel(name,border?(fine?0xfce5ad:0xe4b677):tint,4,25,(u,v)=>{
          const corner=s*(u-.5),a=s*(.32+.4*v+.11*Math.sin(v*2.6)+(border?.058:0)+(border?.026:fine?.079:.138)*corner);
          const y=.956+v*(top(a)-.953);
          return [...pattern(a,y,border?.009:.005),.76+.24*Math.sin(Math.PI*u)]
        })
      }
      for(let i=0;i<5;i++){
        const y=1.023+i*.048,curve=[],radii=[];
        for(let j=0;j<=10;j++){
          const a=s*(j/10-.5)*.53;
          curve.push(pattern(a,y+s*a*.072,.009));radii.push(j===0||j===10?.006:.0032)
        }
        parts[name].tube('Spine',fine?0xffda90:0xd4a266,curve,radii,.8,6)
      }
    }
  }
  // Bind the embroidery to the same neckline as the cloth. The inner edge,
  // eyelets, inlay and knot all follow the fitted surface under motion.
  const gold=0xffcf83,bronze=0xb07b43,ink=0x422135;
  const stones={human:0x5ae2d5,undead:0x9be77e,lumari:0x95f6ff,orc:0xffad4d,
    goblin:0x7de6ab,ogre:0xd78d48,nelf:0xb7aaff,emberelf:0xe389ff,
    hornkin:0x72dfd0,worgaen:0xffbc61,dwarf:0xff9661};
  for(const tag of ['Straps','Facing']){
    const mage=tag==='Facing';
    const cord=(tint,r,knots,bias=.009)=>{
      const path=[],width=[];
      for(let i=0;i<=16;i++){
        const u=i/16,[a,drop]=knots(u);
        path.push(pattern(a,top(a)-drop,bias));
        width.push(r*(.26+.74*Math.sin(Math.PI*u)**.52))
      }
      parts[tag].tube('Spine',tint,path,width,.93,6)
    };
    for(const s of [-1,1]){
      cord(bronze,.008,t=>[s*(.025+1.19*t),.016],.006);
      cord(gold,.0036,t=>[s*(.014+1.24*t),.013],.013);
      cord(ink,.004,t=>[s*(.04+1.14*t),.029],.006);
      cord(gold,.0033,t=>[s*(.028+.592*t),.074-.047*t+.006*Math.sin(Math.PI*t)]);
      for(let j=0;j<3;j++){
        const a=.155+.141*j;
        cord(j===1?gold:bronze,.0046,t=>[s*(a+.097*t),.028+.029*(1-t)],.012)
      }
      if(mage)cord(0xffdf9a,.005,t=>[s*(.03+.73*t),.106-.089*t],.011)
    }
    // Two facets per side and a high central ridge catch light as the chest turns.
    for(const [tint,width,height,depth] of [[ink,.143,.05,.01],[gold,.122,.045,.016],
      [bronze,.103,.038,.019],[stones[h.race],.077,.033,.024]]){
      panel(tag,tint,8,8,(u,v)=>{
        const t=2*v-1,edge=1-Math.abs(t),a=(2*u-1)*width*edge;
        const y=top(0)-.037+height*t;
        const facet=1-Math.abs(2*u-1);
        return [...pattern(a,y,depth+.008*edge*facet),.56+.36*v+.34*facet]
      })
    }
  }
  // Fitted leggings join the moving thighs beneath the belt. The center
  // hem reaches lower to keep the garment closed during a long stride.
  sculptPatch(parts.Legs,'Pelvis',0x564049,48,17,(u,v)=>{
    const a=u*tau,dx=Math.sin(a),dz=Math.cos(a);
    const y=.756-.114*Math.cos(v*Math.PI),l=Math.sin(v*Math.PI);
    const top=.5-.5*Math.cos(v*Math.PI);
    const r=.203*l+.047*top*top;
    const rear=(f?.136:.155)*l+.038*top*top;
    const front=.128*l+.055*top*top;
    return [W*dx*r,y,D*dz*(dz<0?rear:front),.76+.2*v]
  })
}

function sculptGreenskins(parts,h,bones){
  for(const tag of facialLayers)parts[tag]=new Relief(bones);
  const {female:f,gob,orc,hx,hy,hz,origin}=h;
  const shadow=0x251a24,gold=0xe6a543,ivory=0xffedc2;
  // A deep, forward mandible and flat muzzle versus a pinched chin,
  // high cheekbones and domed temples. Hair and helmets seat at y=1.69.
  const skull=orc?[
    [1.474,f?.028:.061,.084,.044,.53],[1.491,f?.059:.09,.065,.093,.76],
    [1.514,f?.074:.103,.047,.117,.96],[1.537,f?.086:.109,.03,.133,.89],
    [1.55,f?.087:.106,.022,.126,.66],[1.571,f?.088:.103,.013,.131,.93],
    [1.596,f?.099:.116,.004,.122],[1.613,f?.11:.123,.001,.111,.95],
    [1.633,.112,-.002,.11,.64],[1.654,.114,-.003,.118,.98],
    [1.685,.112,-.007,.119],[1.723,.105,-.011,.113],[1.762,.087,-.015,.096],
    [1.789,.052,-.016,.064],[1.8,.015,-.017,.019]
  ]:[
    [1.498,f?.012:.019,.08,.02,.64],[1.51,f?.029:.043,.058,.068,.83],
    [1.529,f?.044:.062,.03,.102],[1.546,.072,.016,.109,.76],
    [1.571,.079,.006,.112],[1.593,.104,-.003,.113],[1.608,.116,-.006,.11,1.04],
    [1.623,.113,-.008,.112,.63],[1.645,.115,-.009,.113,.77],
    [1.668,.116,-.008,.122],[1.702,.112,-.008,.121],[1.74,.103,-.009,.112],
    [1.77,.085,-.011,.093],[1.794,.053,-.015,.059],[1.804,.016,-.016,.019]
  ];
  contours(parts.Skin,0xfffafa,skull,32,(x,y,z,dx,dz)=>{
    const jaw=bell(y,1.527,.063),cheek=bell(y,1.603,.016)*bell(Math.abs(x),.079,.029);
    z+=Math.max(0,dz)*(.023*cheek+(orc?.048:.021)*jaw*dx*dx);
    if(f)z-=(orc?.018:.009)*jaw*sat(dz*2);
    return [x,y,z]
  });
  const snout=f?.013:0;
  // Bridge and nostril plane. A Goblin nose hooks down beyond the teeth.
  contours(parts.Skin,0xffebcc,orc?[
    [1.573,.014,.141,.009,.51],[1.582,.034,.146,.021,.83],[1.594,.038,.144,.027],
    [1.608,.03,.127,.036],[1.639,.018,.108,.022],[1.667,.016,.095,.017]
  ]:[
    [1.548,.004,.184,.006,.73],[1.558,.016,.182,.022,.93],[1.572,.023,.165,.043],
    [1.587,.024,.141,.048],[1.603,.017,.122,.04],[1.633,.013,.106,.025],[1.669,.008,.097,.012]
  ],16,(x,y,z)=>[x*(f?.84:1),y+(f&&gob?.012:0),z-snout*sat((1.641-y)/.05)]);

  for(const s of [-1,1]){
    const path=(tag,c,pts,r,d=1,n=8)=>parts[tag].tube('Head',c,pts.map(([x,y,z])=>[s*x,y,z]),r,d,n);
    function oval(tag,c,x,y,z,w,height,depth,tilt=0,turn=0){
      const rows=[];
      for(let k=-3;k<=3;k++){
        const a=k*Math.PI/6.6,t=Math.cos(a);
        rows.push([y+height*Math.sin(a),w*t,z,depth*t])
      }
      contours(parts[tag],c,rows,12,(dx,y,z)=>[s*x+dx,y+tilt*s*dx,z-turn*s*dx])
    }
    // Folded ear sail with a continuous leading edge, inset concha and lobe.
    const ear=gob?[
      [.088,.039,1.623,.031],[.116,.063,1.624,.029],[.151,.065,1.646,.024],
      [.187,.057,1.664,.019],[.225,.036,1.693,.013],[.266,.017,1.726,.006],[.299,.001,1.761,.001]
    ]:[
      [.084,.03,1.611,.027],[.112,.046,1.621,.026],[.145,.045,1.646,.02],
      [.166,.03,1.678,.014],[.183,.013,1.714,.008],[.196,.001,1.739,.001]
    ];
    const sweep=x=>(x-.099)*(gob?.57:.84),lift=x=>f?(x-.105)*.117:0;
    // The contour width runs along the depth axis after this rotation.
    const cross=rows=>rows.map(([x,height,y,depth])=>[x,depth,y,height]);
    contours(parts.Skin,0xffefd2,cross(ear),14,(a,x,b)=>[s*x,b+lift(x),s*a-sweep(x)]);
    const inner=ear.slice(1).map(([x,w,y,d],i)=>[x,w*(i?.67:.28),y-.002,d*.42]);
    contours(parts.Skin,0xc3836a,cross(inner),12,(a,x,b)=>[s*x,b+lift(x),s*a-sweep(x)+.023*sat(1-(x-.123)/(gob?.177:.075))]);
    const edge=ear.map(([x,w,y,d])=>[x,y+w*.82+lift(x),d*.49-sweep(x)]);
    path('Skin',0xffebc3,edge,ear.map(([x,w])=>w*.16),.9);
    const loop=(tag,x,y,z,r)=>{
      const ring=[];
      for(let i=0;i<=16;i++)ring.push([x+r*Math.cos(tau*i/16),y+r*1.18*Math.sin(tau*i/16),z]);
      path(tag,gold,ring,ring.map(()=>.0037),1,6)
    };
    const lobe=gob?.14:.132;
    oval('Skin',0xffdcb4,lobe,1.595,-.022,.017,.022,.018);
    loop('Detail',lobe,1.57,-.014,f?.019:.014);
    loop('Drops',gob?.17:.149,gob?1.598:1.6,gob?-.033:-.032,.013);
    oval('Drops',0x60e2d3,gob?.17:.149,1.573,gob?-.027:-.032,.006,.014,.006);

    // The recessed socket, iris, glint and lid each follow the eye slant.
    const x=gob?.052:.05,y=gob?1.63:1.631,z=gob?.096:.098;
    const w=gob?.031:.028,ey=gob?(f?.018:.015):(f?.014:.011);
    const incline=f?.29:.19;
    const eyeStart=parts.Detail.j.length;
    oval('Detail',shadow,x,y,z,w+.006,ey+.005,.011,incline,.42);
    const linerStart=eyeStart,whiteStart=parts.Detail.j.length;
    oval('Detail',gob?0xffe297:0xffdbac,x,y,z+.004,w,ey,.012,incline,.42);
    const pupilStart=parts.Detail.j.length;
    oval('Iris',0xffffff,x-.003,y,z+.015,ey*.84,ey*.95,.006,incline,.28);
    oval('Detail',0x231522,x-.003,y,z+.021,ey*.55,ey*.8,.003,incline,.23);
    oval('Detail',0xffffff,x-.006,y+.004,z+.024,.0026,.0025,.0017);
    const pupilEnd=parts.Detail.j.length;
    const lash=[[x-w,y-incline*w,z+.014],[x-w*.54,y+ey*.69,z+.017],
      [x+.005,y+ey*1.11,z+.014],[x+w,y+incline*w+.004,z-.004],
      [x+w+(f?.018:.009),y+incline*w+(f?.016:.008),z-.017]];
    path('Detail',shadow,lash,[.001,.003,f?.004:.0028,.003,.0001],.68,6);
    h.eyelids.push({eyeStart,linerStart,whiteStart,pupilStart,pupilEnd,end:parts.Detail.j.length});
    const ridge=gob?1.668:1.658,arch=f?.009:0;
    path('Skin',0xffe0b4,[[.004,ridge-.017,.109],[.028,ridge-.007+arch,.111],
      [.067,ridge+arch,.097],[.095,ridge+.001,.068],[.112,ridge-.003,.024]],
      [f?.007:.012,f?.01:.018,f?.011:.019,.012,.001],1.02);
    path('Brow',0xffecd0,[[.011,ridge-.018,.127],[.035,ridge-.009+arch,.128],
      [.068,ridge+.006+arch,.109],[.094,ridge+.006,.079],[gob?.136:.105,ridge+(gob?.009:-.008),.046]],
      [.002,f?.006:.011,f?.005:.011,.005,.0003],.81);
    path('Skin',0xffe6c3,[[.026,1.596,.101],[.062,1.605,.096],[.09,1.606,.073],[.114,1.616,.012]],
      [.001,.009,.013,.001],.76);
    const nx=(gob?.022:.029)*(f?.82:1),ny=gob?1.585:1.59,nz=(gob?.14:.15)-snout;
    oval('Skin',0xecc7aa,nx,ny,nz,gob?.013:.018,.011,.015,-.1,.15);
    oval('Detail',0x432525,nx,ny-.005,nz+.013,gob?.006:.009,.004,.003,.18,.12);
    if(orc){
      const lip=f?.017:0,base=f?.05:.065;
      path('Skin',f?0xd48a73:0xe8ad92,[[0,1.54,.161-lip],[.031,1.539,.158-lip],
        [base,1.536,.147-lip],[.086,1.544,.11-lip]],[.008,.009,.008,.001],.88);
      path('Detail',shadow,[[0,1.546,.161-lip],[.03,1.546,.157-lip],[base,1.545,.146-lip],
        [.087,1.553,.108-lip]],[.002,.003,.005,.001],.9);
      // Tusks grow from the sides of the lower jaw and curl back inward.
      const start=.127-lip;
      path('Detail',ivory,[[base-.007,1.52,start],[base,1.532,start+.022],
        [base+.009,1.554,start+.041],[base+.012,1.583,start+.048],
        [base+.008,f?1.598:1.615,start+.042]],(f?[.009,.013,.01,.005,.0002]:[.013,.019,.015,.009,.0002]),1,12);
      if(!f)path('Detail',gold,[[base+.004,1.542,start+.031],[base+.006,1.549,start+.037]],[.019,.0175],1,12)
    }else{
      const lip=f?.009:0;
      const grin=[[0,1.544,.126-lip],[.021,1.543,.124-lip],[.044,1.547,.115-lip],
        [.064,1.556,.095-lip],[.078,1.571,.064-lip]];
      path('Detail',f?0x713340:shadow,grin,[.004,.005,.006,.003,.0005],.76);
      for(let i=0;i<3;i++){
        const u=.01+.017*i,v=.13-lip-.0029*i*i;
        path('Detail',ivory,[[u,1.55+i*.002,v-.004],[u,1.546+i*.002,v],[u-.001,1.542-i*.0006,v-.001]],
          [.004,.006,.0002],.74,6)
      }
    }
  }
  // Match the GLB hair and helm space, independently of the head pivot.
  for(const tag of facialLayers){
    const p=parts[tag].p;
    for(let i=0;i<p.length;i+=3){
      p[i]*=hx;p[i+1]=1.647+(p[i+1]-1.647)*hy;p[i+2]=origin+hz*p[i+2]
    }
  }
}

// The stock surcoat has only a few horizontal rings. Split its long edges
// before fitting so a seam, gem and backing can follow the same convex curve.
// Only touched rigid panels get extra vertices, once per cached variant.
const fittedPanels=new Set(['Tunic','Straps','ChestPlate','ChestTrim','Facing','CrestStone',
  'Legs','Kilt','KiltTrim','Tassets','TassetTrim','Robe_Cloth','Robe_Sash','Robe_Trim']);
function refinePanels(g){
  const a=g.attributes,positions=Array.from(a.position.array),colors=Array.from(a.color.array);
  const joints=Array.from(a.skinIndex.array),weights=Array.from(a.skinWeight.array);
  const midpoints=new Map(),indices=[];
  function midpoint(i,j){
    if(i>j)return midpoint(j,i);
    const key=i*1048576+j;
    if(midpoints.has(key))return midpoints.get(key);
    const v=positions.length/3;
    for(let k=0;k<3;k++)positions.push(.5*(positions[i*3+k]+positions[j*3+k]));
    for(let k=0;k<4;k++){
      colors.push(Math.round(.5*(colors[i*4+k]+colors[j*4+k])));
      joints.push(joints[i*4+k]);weights.push(weights[i*4+k])
    }
    midpoints.set(key,v);return v
  }
  function length2(i,j){
    // Make the split decision on the shared edge itself. A triangle center
    // cutoff can open a crack halfway down the flared robe after posing.
    const a=positions[i*3+1],b=positions[j*3+1];
    if(Math.max(a,b)<.45||Math.min(a,b)>1.46)return 0;
    const x=positions[i*3]-positions[j*3],y=positions[i*3+1]-positions[j*3+1],z=positions[i*3+2]-positions[j*3+2];
    return x*x+y*y+z*z
  }
  function split(i,j,k){
    const ij=length2(i,j),jk=length2(j,k),ki=length2(k,i);
    if(Math.max(ij,jk,ki)<.046**2){indices.push(i,j,k);return}
    if(jk>ij&&jk>=ki)[i,j,k]=[j,k,i];
    else if(ki>ij&&ki>jk)[i,j,k]=[k,i,j];
    const m=midpoint(i,j);
    split(i,m,k);split(m,j,k)
  }
  const src=g.index.array;
  for(let t=0;t<src.length;t+=3){
    const i=src[t],j=src[t+1],k=src[t+2];
    if(weights[i*4]===255&&weights[j*4]===255&&weights[k*4]===255&&
      joints[i*4]===joints[j*4]&&joints[i*4]===joints[k*4])split(i,j,k);
    else indices.push(i,j,k)
  }
  for(const [key,values] of [['position',positions],['color',colors],['skinIndex',joints],['skinWeight',weights]]){
    const attr=a[key];
    g.setAttribute(key,new THREE.BufferAttribute(new attr.array.constructor(values),attr.itemSize,attr.normalized))
  }
  g.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(positions.length),3));
  g.setIndex(indices)
}

// One continuous, fully clothed profile. Shape the cloth, breastplate and
// applied metalwork together rather than placing separate volumes on top.
function bodice(x,y,z,W,D){
  const u=Math.abs(x)/W,v=z/D;
  const plane=sat((v-.01)/.106),front=plane*plane*(3-2*plane);
  const arch=bell(u,.091,.078);
  const high=bell(y,1.276-.019*arch,.097);
  return D*front*((.036+.063*arch)*high+.012*bell(y,1.328,.103)-.009*bell(y,1.119,.06))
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
      // Painted contact shadows for the temples, cheekbones and jaw.
      if(name==='Skin'){
        const c=g.attributes.color;
        const value=1-.27*bell(fy,1.514,.026)-.21*bell(fy,1.731,.052)
          -.22*bell(fx,.083,.03)*bell(fy,1.571,.026)-.18*bell(fx,.095,.021)*bell(fy,1.641,.05);
        const cheek=sat(fz*12)*bell(fx,.069,.027)*bell(fy,1.604,.018);
        c.setXYZ(i,c.getX(i)*value,c.getY(i)*(value-.09*cheek),c.getZ(i)*(value-.06*cheek))
      }
      const eyes=bell(fy,1.634,.019)*bell(fx,animal?.052:.043,.031);
      const jaw=1-sat((fy-1.501)/.106);
      if(h.bull&&name==='Gold_Trim'&&female&&fz>.18){
        x*=.884;z-=.017
      }
      if(h.mane&&name==='Mane'){
        radius=.17*hx
      }else if(h.groom&&groomed.has(name)){
        if(h.gob||h.orc){
          const back=sat((fy-1.338)/.26);
          x*=1+back*(h.gob?.19:female?.09:.21);
          if(h.gob)y+=.094*(y-1.647)*back;
          z+=back*((h.gob?.16:.11)*z+(h.gob?.029:.024))
        }
        radius=.165*hx
      }else{
        if(name==='Crop'&&fy>1.65&&fz>.05){
          y+=.017*bell(fx,.028,.032)-.012*bell(fx,.087,.023)
        }
        if(name==='Locks'&&fy>1.658){
          const front=sat((fz-.013)/.074);
          if(female){
            x+=front*.031*bell(fy,1.706,.05);
            y+=front*(.017-.032*bell(fx,.082,.022))*bell(fy,1.68,.043)
          }else if(h.orc||h.gob){
            // Sharper, swept-back short cut for the two high-browed skulls.
            const comb=front*bell(fy,1.682,.087);
            y+=comb*(h.orc?.057:.076);z-=comb*(h.orc?.022:.05);
            y+=bell(fy,1.773,.046)*bell(fx,.024,.054)*(h.orc?.027:.051)
          }
        }
        if(female&&(name==='Sidelocks'||name==='Braid')&&fz>.09){
          z+=D*.068*bell(fy,1.269,.103)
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
        if(h.animal&&facialLayers.includes(name)){
          const front=sat((fz-.034)/.101),mid=bell(fy,1.546,.069);
          x*=1-(female?.134:.016)*mid*front;
          z-=(female?.017:0)*front*mid*sat((fz-.13)/.085);
          if(fy>1.612&&fy<1.652&&fz>.08&&fx<.092){
            const w=bell(fx,.052,.04);
            y+=w*((fy-1.634)*(female?.47:.21)+(fx-.052)*.19);
            x+=w*(x-Math.sign(x)*.052*hx)*(female?.24:.075)
          }
          if(female&&name==='Brow')y+=.004
        }else if(h.portrait&&facialLayers.includes(name)){
          // Facial features have already been sculpted in this rig's coordinates.
          radius=.15*hx
        }else if(h.orc||h.gob){
          const beard=beardNames.has(name);
          if(h.orc&&beard)z+=.054*bell(fy,1.516,.086)*sat(fz/.086);
          x*=h.gob?1.19:female?1.09:1.21;
          y=1.647+(y-1.647)*(h.gob?1.094:1);
          z=z*(h.gob?1.16:1.11)+(h.gob?.029:.024);
          if(female&&(name==='Part'||name==='Locks'))x+=.015*bell(fy,1.743,.066)
        }else if(female){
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
          if(name==='Brow'){
            y+=.0028+.007*bell(fx,.058,.024);
            if(!animal)x*=1.044
          }
          if(!animal&&fy<1.62&&fy>1.49&&fx<.106&&name==='Skin'){
            x*=1-.092*bell(fy,1.551,.05);
            z+=.004*bell(fy,1.599,.018)*bell(fx,.057,.025)
          }
          if(name==='Part'||name==='Locks')x+=.011*bell(fy,1.738,.08)
        }else if(name==='Brow')z+=.002;
        if(elf&&!h.portrait&&fx>.115&&fy>1.598)y+=.035*sat((fx-.115)/.158);
        radius=.15*hx
      }
    }else if(bone==='Spine'||bone==='Pelvis'||bone==='Skirt'){
      if(h.tailored&&bone==='Pelvis'&&name==='Leather'&&y<.82){
        x*=.77;z*=.65
      }
      if(h.tailored&&bone==='Spine'&&name==='Gold_Trim'){
        // Seat the old high-collar binding behind the V neckline.
        x*=.66;z*=.64;y-=.063
      }
      if(h.tailored&&bone==='Spine'&&name==='Skin'&&i<g.userData.originalCount){
        x*=.58;z*=.55
      }
      // Fit the waist, hip guards and rear drape to the same silhouette.
      const waist=bell(y,.994,.15),hip=bell(y,.756,.11),chest=bell(y,1.286,.095);
      if(female){
        const fitted=bone==='Spine';
        const kilt=name==='Kilt'||name==='KiltTrim';
        const tab=name==='Tabard'||name==='TabardTrim';
        const seat=bell(y,.754,.105),side=bell(Math.abs(x)/W,.109,.079);
        if(fitted&&z>0)z+=bodice(x,y,z,W,D);
        x*=1-(fitted?.20:.18)*waist+(W>1.1?.087:.124)*hip+(fitted?.03*chest:0);
        z*=1-.133*waist+.038*hip;
        if(z<0)z-=D*seat*(.053+.035*side)*sat(-z/(D*.11));
        if(kilt){
          // Raised side hems expose the leg silhouette while the back panel
          // follows the seat. Leggings and the belt stay fully closed.
          const edge=sat((.822-y)/.107),outer=sat(Math.abs(x)/(.264*W));
          x*=1-.134*edge;
          z*=1-edge*(.119-(z<0?.035*side:0));
          y+=edge*(.044*outer-.016)
        }
        if(tab){x*=.8;z-=.023*D*sat((.86-y)/.17);y+=.043*sat((.82-y)/.24)}
        if(bone==='Skirt')x*=1-.107*bell(y,.521,.17)
      }else{
        x*=1-.04*waist+.022*chest;
        if(z>0&&bone==='Spine')z+=.007*chest*sat(z/.1)
      }
      if(female&&bone==='Spine'){
        const neck=bell(y,1.478,.067);
        x*=1-.19*neck;z*=1-.137*neck
      }
      if(h.orc||h.gob){
        const bulk=bell(y,1.314,.188);
        x*=1+bulk*(h.orc?(female?.065:.14):-.117);
        z*=1+bulk*(h.orc?.076:-.049)
      }
      if(bone==='Skirt')radius=.327*W
      if(bone==='Pelvis'&&y>.845&&y<.996&&name!=='Tabard'&&name!=='TabardTrim'){
        x*=1-.046*bell(y,.923,.087)
      }
    }else if(bone==='Cape'&&female){
      const fall=sat((1.26-y)/.51);
      x*=1-.42*fall;
      z-=D*.063*bell(y,.756,.219)
    }else if(bone.startsWith('Arm')||bone.startsWith('Elbow')||bone.startsWith('Hand')){
      const hand=bone.startsWith('Hand'),upper=bone.startsWith('Arm');
      center=side*W*(upper?.338-.037*sat((y-1.18)/.134):.338);
      radius=(upper?.145:.089)*W;
      if(female&&name!=='ShieldTrim'&&name!=='ShieldCloth'){
        const k=hand?.94:name==='Sleeve'?1:upper?.79+.03*sat((y-1.205)/.06):.78;
        if(upper&&name!=='Sleeve'&&y>1.19)y=1.19+(y-1.19)*.918;
        x=center+(x-center)*k;
        if(upper)x-=side*.03*W*sat((y-1.19)/.08);
        const c=hand?.024:0;z=c+(z-c)*k
      }
      if(upper&&(name==='Leather'||name==='Gold_Trim')&&y<1.209){
        const c=side*W*.336,q=(female?1.14:1.08)*(h.brute&&female?1.1:1);
        x=c+(x-c)*q;z*=q
      }
      if(name==='Sleeve'&&female&&h.brute){
        x=center+(x-center)*.923;z*=.923
      }
      if(name==='Mantle'||name==='MantleTrim'||name==='Fur'){
        const pivot=side*.286*W;
        x=pivot+(x-pivot)*(female?.98:.99);
        z*=female?.95:.99;
        y=1.347+(y-1.347)*.82+.012
      }
      if(bone.startsWith('Elbow')){
        const k=.84+.14*bell(y,1.025,.058);
        x=center+(x-center)*k;z*=k
      }
      if((h.orc||h.gob)&&!name.startsWith('Shield')){
        const k=hand?(h.gob?1.25:1.19):h.orc?(female?1.1:1.17):.86;
        x=center+(x-center)*k;z*=k;
        if(upper)x+=side*(h.orc?.026:-.037)*W*sat((y-1.12)/.17)
      }
    }else if(bone.startsWith('Knee')||bone.startsWith('Thigh')||bone.startsWith('Foot')){
      const tasset=name==='Tassets'||name==='TassetTrim';
      center=side*W*(tasset?.166:.123);
      radius=.123*W;
      if(name==='Legs'&&bone.startsWith('Thigh')){
        const fill=(female?.023:.06)*bell(y,.7,.091);
        x=center+(x-center)*(1+fill);
        z*=1+fill
      }
      if(female){
        const muscle=bell(y,.695,.158);
        const k=tasset?1+.092*muscle:bone.startsWith('Foot')?.985:bone.startsWith('Knee')?.93:.87+.344*muscle;
        x=center+(x-center)*k;
        if(tasset)x+=side*.007*W;
        z*=k;
        if(bone.startsWith('Thigh')){
          if(z<0)z-=D*.079*bell(y,.764,.107)*sat(-z/(D*.099));
          else z+=D*.016*bell(y,.635,.116)*sat(z/(D*.09))
        }
      }
    }
    if(h.wolf&&bone==='Head'&&female){
      if(y<1.721)x*=1-.089*bell(y,1.572,.109);
      if(name==='Mane'&&y<1.55&&z<.084){
        x*=1.09;z-=.034*sat((1.55-y)/.09)
      }
    }
    if(h.wolf&&bone==='Head'&&(name==='Detail'||name==='Skin')&&y<1.625){
      const a=sat((z-.142)/.12);
      x*=1-(female?.19:.074)*a;z+=(female?.008:.019)*a
    }
    if(h.tailored&&bone==='Cape'){
      // Folds at the shoulder flatten into a shallow arc at the hem.
      const fall=sat((1.35-y)/1.08);
      z+=D*(.056*fall+.034*Math.sin(4.45*fall)*fall+.012*fall*Math.cos(x/W*35))
    }
    if(h.ogre){
      if(bone==='Head'){
        z+=.036;y-=.024;
        if(name==='Skin'&&x*x>.007&&y<1.608)x*=1+.064*bell(y,1.533,.052);
        if(beardNames.has(name))z+=.064*bell(y,1.522,.081)
      }
      if(bone==='Spine'){
        const n=bell(y,1.448,.081),belly=bell(y,1.058,.178);
        x*=1+.26*n+(female?.16:.32)*belly;
        z*=1+.16*n+(female?.19:.33)*belly;
        if(name==='Skin'&&y>1.391)z+=.031*THREE.MathUtils.smoothstep(y,1.391,1.511)
      }
    }
    if(h.tailored&&bone==='Head'){
      // Move the entire portrait, jewelry and helmet as a unit. The rig's
      // head pivot remains the anchor for spell and weapon transforms.
      if(!animal&&!h.orc&&!h.gob){
        z+=.025;y-=.014
      }
      if(h.wolf&&name==='Skin'){
        if(y>1.695&&z>.021&&Math.abs(x)<.115)z-=.024*THREE.MathUtils.smoothstep(y,1.695,1.742);
        const snout=sat((z-.128)/.073)*bell(y,1.523,.071);
        const mask=bell(Math.abs(x),.069,.05)*bell(y,1.644,.04)*sat(z/.12);
        // Blend the imported cheek tufts into the swept ruff. Keep the
        // ear roots behind the outer guard hairs as the head turns.
        if(Math.abs(x)>.102&&z<.106&&y>1.443&&y<1.729){
          const t=bell(y,1.588,.097);
          x*=1-.19*t;z-=.035*t
        }
        const c=g.attributes.color,k=1+.97*snout-.52*mask;
        if(female&&y>1.632&&Math.abs(x)>.108&&z<.03){
          x*=1+.11*sat((y-1.632)/.093);
          y+=.022*sat((y-1.664)/.107)
        }
        c.setXYZ(i,sat(c.getX(i)*k),sat(c.getY(i)*k),sat(c.getZ(i)*k))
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

// 3G. Bind the upper trousers, short coat and edging in the same coordinates.
// The top ring stays anchored at the belt. Each leg takes over gradually
// below the hip. Never edit the imported skeleton or a cached actor's pose.
const stridePanels=new Set(['Legs','Kilt','KiltTrim','Tassets','TassetTrim','Tabard','TabardTrim']);
function bindStride(g,name,h,indices){
  const {position:p,skinIndex:j,skinWeight:w}=g.attributes;
  const left=indices.get('ThighL'),right=indices.get('ThighR'),root=indices.get('Pelvis');
  const hem=name==='Kilt'||name==='KiltTrim',front=name==='Tabard'||name==='TabardTrim';
  const soft=hem||name==='Legs'||front;
  const lift=front?new THREE.BufferAttribute(new Float32Array(p.count*3),3):null;
  const lag=soft?new THREE.BufferAttribute(new Float32Array(p.count*3),3):null;
  const smooth=THREE.MathUtils.smoothstep;
  for(let i=0;i<p.count;i++){
    const bone=j.getX(i),y=p.getY(i);
    if(y<.49||y>.91||w.getX(i)!==1)continue;
    const x=p.getX(i)/h.W,z=p.getZ(i)/h.D;
    if(bone===left||bone===right){
      // Split byte weights exactly so their sum remains 255 on every GPU.
      const back=1-smooth(z,-.166,-.032);
      const pin=Math.round(255*smooth(y,.56-.042*back,.806-.041*back));
      if(pin){
        j.setXYZW(i,bone,root,0,0);
        w.setXYZW(i,(255-pin)/255,pin/255,0,0)
      }
    }else if(front){
      // The long front flap swings out as one piece over either knee.
      const hinge=smooth(.864-y,0,.16);
      const reach=hinge*(.864-y)*(h.female?1.18:1);
      lift.setXYZ(i,0,reach*.337,reach*.646)
    }else if(bone===root){
      const side=smooth(x,-.08,.08);
      const follow=(1-smooth(y,.581,.824))*(.27+.73*smooth(z,-.14,.072));
      const total=Math.round(255*follow),r=Math.round(total*side);
      j.setXYZW(i,root,left,right,0);
      w.setXYZW(i,(255-total)/255,(total-r)/255,r/255,0)
    }else continue;
    if(lag){
      // Use one continuous displacement field so seams and cloth settle
      // together. Pin the waistband, rigid kit and the roots of tails.
      const band=smooth(y,.57,.702)*(1-smooth(y,.753,.854));
      const softArea=band*(.34+.66*(1-smooth(z,-.178,.035)));
      lag.setXYZ(i,0,.009*softArea,-.004*softArea)
    }
  }
  if(lag){
    lag.name='Stride settle';
    g.morphTargetsRelative=true;
    g.morphAttributes.position=[lag];
    if(lift){
      lift.name='Knee clearance';g.morphAttributes.position.push(lift)
    }
    g.userData.stride=true;
    g.computeBoundingBox();g.computeBoundingSphere()
  }
}

// Substep the spring for consistent damping at lower frame rates. Only the
// actor's morph coefficients change. A time jump discards old momentum.
function settleStride(fit,o,p,t,joints){
  if(!fit?.cloth?.length)return;
  const dt=t-fit.time;
  fit.time=t;
  if(!(dt>=0&&dt<.25)||o.dead||o.ride){
    fit.offset=fit.speed=0
  }else if(dt>0){
    const drive=p.walk*Math.cos(2*p.phase);
    const count=Math.ceil(dt*120),step=dt/count;
    for(let i=0;i<count;i++){
      fit.speed+=step*(400*(drive-fit.offset)-29*fit.speed);
      fit.offset+=step*fit.speed
    }
    if(!drive&&Math.abs(fit.offset)+.05*Math.abs(fit.speed)<.001)fit.offset=fit.speed=0
  }
  const value=Math.max(-1,Math.min(1,fit.offset));
  const lift=THREE.MathUtils.smoothstep(-Math.min(joints.ThighL.rotation.x,joints.ThighR.rotation.x),.12,1.18);
  for(const mesh of fit.cloth){
    const weights=mesh.morphTargetInfluences;
    weights[0]=value;
    if(weights.length>1)weights[1]=lift
  }
}

// 3H. Secondary motion in the fitted rest mesh. Each morph is computed once
// per body. The skeleton and the bind poses are shared with the combat rig.
const respiratory=new Set(['Tunic','Cloth','Straps','Facing','Skin']);
const flowing=new Set(['Braid','Sidelocks','Long','Mane','Pony','Twin','Beard','Goatee','Bob','Crest','Drops']);
function bindExpression(g,name,h,indices){
  const torso=h.tailored&&respiratory.has(name);
  const face=name==='Iris'||name==='Detail'||name==='Brow';
  const cape=name==='MantleCloth'||name==='CloakTrim';
  if(!torso&&!face&&!cape&&!flowing.has(name))return;
  const {position:p,skinIndex:j}=g.attributes;
  const head=indices.get('Head'),spine=indices.get('Spine'),smooth=THREE.MathUtils.smoothstep;
  const targets=new Map();
  function put(key,i,x,y,z){
    let attr=targets.get(key);
    if(!attr){
      attr=new THREE.BufferAttribute(new Float32Array(3*p.count),3);
      attr.name=key;targets.set(key,attr)
    }
    attr.setXYZ(i,x,y,z)
  }
  const green=h.gob||h.orc,lum=h.race==='lumari';
  const width=h.hx*(h.gob?1.19:h.orc?h.female?1.09:1.21:1);
  const height=h.hy*(h.gob?1.094:1);
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    if(cape){
      const fall=sat((1.35-y)/1.08),side=x/h.W;
      const taper=fall*fall;
      const seam=Math.sin(25*side+.5*fall);
      const phase=fall*5.3+side*2;
      put('drape',i,.044*taper,.012*taper*seam,.045*fall*Math.sin(phase));
      put('ripple',i,-.016*fall,.013*taper,.045*fall*Math.cos(phase));
      put('billow',i,0,.048*taper,-.172*taper+.024*seam*fall);
      continue
    }
    if(torso){
      if(j.getX(i)!==spine||y<1.01||y>1.473)continue;
      // Zero displacement at the joints. Stitching, gemstones, neckline,
      // cloth and exposed skin share the exact same falloff.
      const forward=smooth(z/h.D,.015,.125);
      const center=1-smooth(Math.abs(x)/h.W,.128,.245);
      const envelope=smooth(y,1.01,1.216)*(1-smooth(y,1.348,1.473))*center;
      const inhale=envelope*(.28+.72*forward);
      const flex=envelope*forward*bell(y,1.268,.122)*(h.female?1:.47);
      put('breath',i,.013*x*envelope,.0047*inhale,.008*inhale*Math.sign(z));
      put('settle',i,0,.009*flex,-.0034*flex);
      continue
    }
    if(j.getX(i)!==head)continue;
    const xx=Math.abs(x)/width,yy=1.647+(y-1.647)/height;
    if(face){
      if(name==='Brow'){
        if(yy>1.59)put('brow',i,0,.004*(1-smooth(xx,.085,.142)),0);
        continue
      }
      // The origin and tilt differ for each skull. Only move vertices of
      // the eye patches, leaving cheek paint, teeth and jewelry untouched.
      const id=i-g.userData.originalCount;
      const range=h.eyelids.find(r=>id>=r.eyeStart&&id<r.end);
      const legacy=!h.eyelids.length&&yy>1.607&&yy<1.666&&xx<.094&&z>h.origin+.073*h.hz;
      // The original Undead head has no outer eyelid. Only the light
      // sclera closes over the iris. Keep its dark socket in the skull.
      if(legacy&&!h.animal&&name==='Detail'&&g.attributes.color.getX(i)<.1)continue;
      if(name==='Detail'&&!range&&!legacy)continue;
      const cx=h.gob||h.animal?.052:h.orc?.05:lum?.046:h.elf?.045:.043;
      const cy=h.gob?1.63:h.orc?1.631:1.634;
      const slope=green?(h.female?.29:.19):h.animal?.2:h.elf?.26:lum?.18:h.female?.13:.055;
      const close=1.647+(cy-.003+slope*(xx-cx)+.003*((xx-cx)/.027)**2-1.647)*height;
      const pupil=name==='Iris'||(range&&id>=range.pupilStart&&id<range.pupilEnd);
      const liner=range&&id>=range.linerStart&&id<range.whiteStart;
      const exposed=range&&id>=range.whiteStart&&id<range.pupilEnd;
      const compression=liner?.835:pupil||exposed?1:legacy?.965:.905;
      put('blink',i,0,(close-y)*compression,liner?.003:0);
      if(pupil&&h.eyelids.length&&!(name==='Iris'&&h.portrait&&(h.elf||lum||h.race==='undead'))){
        const amount=.0033*width;
        put('gaze',i,amount,0,-Math.sign(x)*amount*.42)
      }
      continue
    }
    // Roots are stationary. The tips of longer locks have a longer arc.
    const crest=name==='Crest',earring=name==='Drops';
    const free=crest?smooth(yy,1.747,1.889):earring?1-smooth(yy,1.539,1.604):
      1-smooth(yy,name==='Mane'?1.31:1.12,1.616);
    if(!free)continue;
    const lateral=earring?.009:crest?.014:name==='Mane'?.024:.049;
    const flow=(z>0?.013:-.046)*((earring||crest)?.35:1);
    put('sway',i,lateral*free,.003*free*Math.sign(x),0);
    put('trail',i,0,.012*free,flow*free)
  }
  if(targets.size){
    g.morphTargetsRelative=true;
    g.morphAttributes.position=Array.from(targets.values());
    g.userData.channels=Array.from(targets.keys());
    g.computeBoundingBox();g.computeBoundingSphere()
  }
}

function animateExpression(fit,o,p,t){
  if(!fit?.expression?.length)return;
  const life=fit.life,dt=t-life.time;
  life.time=t;
  if(life.seed===undefined){
    // Seed once. In the world the caller's seed may change with position.
    const race=fit.catalog.variants[fit.variant].h.race;
    life.seed=((o.seed||0)*.31+race.charCodeAt(0)*.43+race.length*.21+fit.variant*1.13)%tau
  }
  const a=life.seed,off=!!(o.dead||o.frozen),idle=1-sat(p.walk+p.aim+p.power);
  const walking=off||o.ride?0:p.walk;
  // A short, damped spring responds to both footfalls. The input is bounded
  // and substepped. Reusing an actor after a long pause cannot store energy.
  if(off||o.ride||!(dt>=0&&dt<.25)){
    life.bounce=life.speed=0
  }else if(dt>0){
    const drive=-walking*Math.cos(2*p.phase);
    const n=Math.ceil(dt*120),step=dt/n;
    for(let k=0;k<n;k++){
      life.speed+=step*(560*(drive-life.bounce)-31*life.speed);
      life.bounce+=step*life.speed
    }
    if(!drive&&Math.abs(life.bounce)+.04*Math.abs(life.speed)<.001)life.bounce=life.speed=0
  }
  const cycle=t*(2.04+.13*Math.cos(a))+a;
  const blinkAt=(t+2.61+a*.71)%(3.78+.38*Math.sin(a));
  const blink=THREE.MathUtils.smoothstep(blinkAt,0,.076)*(1-THREE.MathUtils.smoothstep(blinkAt,.098,.217));
  const look=Math.sin(1.3*t+a)+.33*Math.sin(2.45*t+a);
  life.blink=o.dead?1:o.frozen?0:blink;
  life.gaze=(1-life.blink)*idle*.87*Math.tanh(3.7*look);
  life.brow=.48*Math.sin(.83*cycle)+.31*idle-.47*life.blink-.38*p.power;
  life.breath=(.84*Math.sin(cycle)+.14*Math.sin(2*cycle-.62))*(1-.56*walking);
  life.settle=Math.max(-1,Math.min(1,life.bounce));
  life.sway=.16*Math.sin(t*1.74+a)+.08*Math.sin(3.42*t+a)+.63*walking*Math.sin(p.phase-.58)+.12*p.twist;
  life.trail=.10*Math.sin(cycle-.55)+.51*walking+.32*life.settle+.17*p.power;
  life.drape=.15*Math.sin(cycle)+walking*Math.sin(p.phase);
  life.ripple=.15*Math.cos(cycle)+walking*Math.cos(p.phase);
  life.billow=walking;
  if(fit.layers)for(const mesh of fit.layers.values()){
    const channels=mesh.geometry.userData.channels;
    if(!mesh.visible||!channels)continue;
    for(let i=0;i<channels.length;i++)mesh.morphTargetInfluences[i]=off?0:life[channels[i]]
  }
  for(const mesh of fit.expression){
    const channels=mesh.geometry.userData.channels,weights=mesh.morphTargetInfluences;
    for(let i=0;i<channels.length;i++){
      const key=channels[i],stiff=fit.plate&&(key==='breath'||key==='settle');
      weights[i]=stiff||(off&&key!=='blink')?0:life[key]
    }
  }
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
      h.eyelids=[];
      headRelief(pieces,h);
      const sculpt=(!h.animal&&(race!=='undead'||female))&&facialLayers.every(name=>{
        const g=catalog.originals.get(name);
        return g&&!g.attributes.uv&&!g.morphAttributes.position
      });
      h.portrait=sculpt&&!h.orc&&!h.gob;
      if(h.portrait)sculptPortrait(pieces,h,catalog.indices);
      else if(sculpt)sculptGreenskins(pieces,h,catalog.indices);
      h.mane=h.animal&&catalog.originals.has('Mane')&&!catalog.originals.get('Mane').attributes.uv&&
        !catalog.originals.get('Mane').morphAttributes.position;
      if(h.mane)combMane(pieces,h,catalog.indices);
      h.groom=Array.from(groomed).every(name=>{
        const g=catalog.originals.get(name);
        return g&&!g.attributes.uv&&!g.morphAttributes.position
      });
      if(h.groom)groom(pieces,h);
      h.tailored=Array.from(shirtPanels).every(name=>{
        const g=catalog.originals.get(name);
        return g&&!g.attributes.uv&&!g.morphAttributes.position
      });
      if(h.tailored)tailor(pieces,h,catalog.indices);
      armorRelief(pieces,h);
      const forged=new Map();
      const sets=['star','fang'].map(kind=>forgeArmor(catalog.indices,h,kind));
      fitLightArmor(pieces,h);
      for(const [name,source] of catalog.originals){
        // Preserve externally authored textured layers and morph targets.
        if(source.attributes.uv||source.morphAttributes.position){
          geometries.set(name,source);continue
        }
        const replaced=(h.groom&&groomed.has(name))||(h.tailored&&shirtPanels.has(name));
        const headOnly=(h.mane&&name==='Mane')||(sculpt&&facialLayers.includes(name));
        const base=replaced?null:headOnly?withoutHead(source,catalog.indices.get('Head')):source;
        const g=pieces[name].build(base);
        if(sets[0][name]&&h.tailored){
          const cuts=sets.map(pattern=>{
            // Join the embellishment before shaping it. Trim and plates then
            // follow the same race profile and thigh weights as their backing.
            const detail=pattern[name].build(g);
            detail.userData.originalCount=g.attributes.position.count;
            if(stridePanels.has(name)||female&&fittedPanels.has(name))refinePanels(detail);
            contourHero(detail,name,h,badge.skeleton.bones);
            if(stridePanels.has(name))bindStride(detail,name,h,catalog.indices);
            return detail
          });
          forged.set(name,cuts)
        }
        g.userData.originalCount=base?.attributes.position.count||0;
        const walking=h.tailored&&stridePanels.has(name);
        if(walking||female&&fittedPanels.has(name))refinePanels(g);
        contourHero(g,name,h,badge.skeleton.bones);
        if(h.tailored&&name==='Skin'){
          // Continuous neck weights. Every stored pair adds to 255, even
          // when the lower jaw turns and the gorget stays with the ribs.
          const {position:p,skinIndex:j,skinWeight:w}=g.attributes;
          const baseNeck=catalog.indices.get('Spine'),head=catalog.indices.get('Head');
          for(let i=0;i<p.count;i++)if(j.getX(i)===baseNeck&&p.getY(i)>1.423){
            const b=Math.round(255*THREE.MathUtils.smoothstep(p.getY(i),1.423,1.535));
            j.setXYZW(i,baseNeck,head,0,0);
            w.setXYZW(i,(255-b)/255,b/255,0,0)
          }
        }
        if(walking)bindStride(g,name,h,catalog.indices);
        else bindExpression(g,name,h,catalog.indices);
        geometries.set(name,g)
      }
      catalog.variants[variant]={geometries,h,forged}
    }
    const {geometries}=catalog.variants[variant];
    fit.expression=[];fit.life={};
    fit.cloth=[];fit.offset=fit.speed=0;fit.time=undefined;
    for(const mesh of model.layers){
      const m=mesh.material;
      mesh.geometry=geometries.get(m.name);mesh.boundingBox=null;mesh.boundingSphere=null;
      if(mesh.geometry.userData.stride){
        mesh.updateMorphTargets();fit.cloth.push(mesh)
      }else if(mesh.geometry.userData.channels){
        mesh.updateMorphTargets();fit.expression.push(mesh)
      }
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
// 3E.2. Class robes and Wildhide. Slot meshes share the entire hero rig,
// including breathing across the neckline and the actor's original gait.
const vestments={
  arcane:[0x462575,0x864fbd,0xffcd76,0xdb82ff,0x241537],
  frost:[0xd0dfef,0xe3efff,0xf8fcff,0x6af0ff,0x6689b8],
  fire:[0x68202d,0xc44228,0xffbe58,0xff922e,0x290e23],
  warlock:[0x281c35,0x72152e,0xbdb4c7,0xff2249,0x100e1c],
  druid:[0x47352b,0x84332c,0xd5b782,0x82efbb,0x292326]
};
const orderOf=o=>o.k==='mage'?(o.spec==='frost'?'frost':o.spec==='fire'?'fire':'arcane'):
  o.k==='warlock'?'warlock':o.k==='druid'?'druid':null;
function tailorOrder(catalog,form,order,bones){
  const h=form.h,{W,D,hx,hy,hz,origin,female:f}=h;
  const wild=order==='druid',hell=order==='warlock',snow=order==='frost',fire=order==='fire';
  const [base,cloth,gold,gem,ink]=vestments[order];
  const parts={},kit=new Map();
  for(const name of ['cowl','mantle','bodice','cuffs','veil','jewels','runes'])parts[name]=new Relief(catalog.indices);
  const P='Spine',S='Skirt',H='Head';
  for(const side of [-1,1]){
    const k=side<0?'L':'R',arm='Arm'+k,wrist='Elbow'+k,leg='Thigh'+k;
    function point(b,[x,y,z]){
      return b===H?[side*x*hx,1.647+(y-1.647)*hy,origin+z*hz]:[side*x*W,y,z*D]
    }
    function sweep(layer,b,tint,path,r,depth=1,n=8){
      parts[layer].tube(b,tint,path.map(row=>point(b,row)),r,depth,n)
    }
    function inlay(layer,b,path,paint=ink,relief=.023,edge=gold){
      chasedPlate(parts[layer],b,path.map(row=>point(b,row)),[0,0,relief*D],edge,paint,side<0)
    }
    function drop(layer,b,x,y,z,w,r,tint,d=.017){
      sweep(layer,b,tint,[[x,y-r,z],[x,y-r*.15,z],[x,y+r*.27,z],[x,y+r,z]],[.0002,w,.74*w,.0002],d/w,7)
    }
    function curl(layer,b,x,y,z,r,c){
      const path=[],radii=[];
      for(let i=0;i<=22;i++){
        const t=i/22,a=t*9.53-.65;
        path.push([x+r*(1-t)*Math.cos(a),y+r*(1-t)*Math.sin(a),z+.012*t]);
        radii.push(.001+.0055*Math.sin(t*Math.PI)**.44)
      }
      sweep(layer,b,c,path,radii)
    }
    // Winged pauldrons are constructed from overlapping quills, ribs or
    // beveled crystals. The sleeve is free to rotate underneath them.
    if(wild){
      for(let i=0;i<13;i++){
        const a=i*.399-.9,s=Math.sin(a),c=Math.cos(a),tip=.056*Math.cos(i*2.2);
        sweep('mantle',arm,[0xd1b093,0x82614a,0xe5c590,0x573e32][i%4],
          [[.257,1.404,0],[.301+.077*s,1.456,.078*c],[.321+.141*s,1.395,.159*c],
            [.319+.157*s,1.263+tip,.191*c]], [.018,.044,.036,.0005],.74)
      }
      inlay('mantle',arm,[[.322,1.228,.18],[.449,1.304,.122],[.455,1.451,.041],
        [.315,1.503,.104],[.191,1.422,.132],[.205,1.331,.157]],0x495451,.048);
      curl('mantle',arm,.315,1.377,.191,.083,gold);
      drop('runes',arm,.315,1.377,.215,.013,.027,gem,.01);
      for(let i=0;i<3;i++){
        const z=.079-.075*i;
        sweep('mantle',arm,0x6a5945,[[.353,1.383,z],[.465,1.412,z],[.509,1.466,z-.074],
          [.475,1.524,z-.131],[.435,1.539,z-.15]],[.061,.056,.041,.023,.002],1,11)
      }
    }else if(hell){
      for(let j=0;j<(f?3:4);j++){
        const y=1.324+j*.031,z=.115-.081*j,x=.586-.043*j;
        sweep('mantle',arm,0x31273f,[[.31,y,z],[.395,y+.081,z],[x-.06,y+.139,z-.08],
          [x,y+.26,z-.172],[x-.031,y+.315,z-.203]],[.091,.078,.049,.021,.001],.68,11);
        sweep('runes',arm,gem,[[.353,y+.06,z+.057],[.425,y+.105,z+.031],[x-.056,y+.156,z-.043],
          [x-.009,y+.283,z-.162]],[.007,.014,.012,.0005])
      }
      for(let j=0;j<3;j++){
        const x=.298+.061*j;
        inlay('mantle',arm,[[x,1.227+.034*j,.163-.035*j],[x+.108,1.363,.111-.051*j],
          [x+.103,1.466+.038*j,.031-.035*j],[x-.052,1.443,.109-.021*j],[x-.078,1.351,.149-.022*j]],
          j%2?cloth:ink,.042)
      }
      drop('mantle',arm,.303,1.392,.191,.054,.078,gold,.037);
      drop('runes',arm,.303,1.392,.224,.031,.051,gem);
    }else if(snow){
      for(let i=0;i<13;i++){
        const a=i*.388-.91,s=Math.sin(a),c=Math.cos(a),length=.073*Math.cos(i*3.12);
        sweep('mantle',arm,[0xf2f7ff,0xaccbe8,0xdae7f7][i%3],
          [[.205,1.417,0],[.27+.065*s,1.477,.081*c],[.31+.162*s,1.386,.155*c],
            [.324+.241*s,1.241+length,.198*c]], [.021,.055,.038,.0003],.68,9)
      }
      for(let i=0;i<3;i++){
        const off=.035*i;
        sweep('mantle',arm,i===1?ink:gold,[[.161,1.415+off,.091],[.281,1.383+off,.196],[.429,1.361+off,.129],[.538,1.317+off,.021]],[.008,.016,.013,.001])
      }
      drop('runes',arm,.308,1.395,.215,.026,.068,gem);
    }else{
      for(let j=0;j<3;j++){
        const y=1.242+.062*j;
        inlay('mantle',arm,[[.29,y-.047,.174],[.441,y+.035,.099],[.468,y+.131,.019],
          [.31,y+.131,.144],[.191,y+.088,.11]],j===2?cloth:base,.038)
      }
      for(let i=0;i<4;i++){
        const z=.137-.083*i,x=.524-.046*i,y=(f?1.563:1.523)+i*.035;
        sweep('mantle',arm,fire?0xb9341b:0x7134a9,[[.298,1.396,z],[.385,1.474,z-.024],
          [x,y,z-.134]],[.018,.076,.0004],.62,6);
        sweep('runes',arm,gem,[[.284,1.385,z+.043],[.392,1.474,z+.021],
          [x,y,z-.134]],[.009,.031,.0004],.72,5)
      }
      curl('mantle',arm,.303,1.38,.213,.064,gold);
      drop('runes',arm,.302,1.378,.23,.02,.036,gem)
    }
    // Cross-over lapels and forked waist panels, tailored before skinning.
    const center=f?.047:.078;
    inlay('bodice',P,[[center*.53,1.026,.132],[.147,1.113,.099],[.232,1.253,.088],
      [.21,1.385,.111],[.116,1.415,.104],[.055,1.301,.164],[.043,1.19,.15]],wild?0x51473b:cloth,.024);
    sweep('bodice',P,gold,[[.008,1.069,.143],[center,1.201,.168],[.106,1.308,.181],
      [.118,1.38,.149],[.178,1.424,.049]],[.003,.009,.014,.012,.006]);
    sweep('bodice',P,ink,[[.019,1.045,.13],[.135,1.15,.121],[.193,1.242,.123],[.237,1.341,.094]],
      [.004,.013,.012,.002]);
    if(hell||wild){
      for(let j=0;j<4;j++){
        const y=1.025+j*.064;
        sweep('bodice',P,j%2?gold:0x998679,[[.002,y,.155+j*.01],[.067,y+.026,.156+.008*j],
          [.113+j*.018,y+.035,.137],[.162+.02*j,y+.076,.072]],[.005,.012,.011,.002])
      }
    }
    for(let j=0;j<3;j++){
      const a=j*.054;
      sweep('cuffs',wrist,j===1?cloth:gold,[[.338,.878+a,.021],[.338,.893+a,.018],[.338,.911+a,.016]],
        [(.061+j*.008)*W,(.072+j*.008)*W,(.067+j*.008)*W],D/W,14)
    }
    inlay('cuffs',wrist,[[.338,.879,.098],[.417,1.015,.056],[.388,1.099,.074],
      [.338,1.061,.103],[.275,1.076,.074],[.277,.98,.077]],base,.02);
    if(wild){
      for(let j=0;j<5;j++){
        const a=j*.036;
        inlay('veil',leg,[[.146+a,.364+.043*j,.151-.02*j],[.211+a,.592,.112-.021*j],
          [.207+.51*a,.866,.128-.014*j],[.096+a,.842,.179-.013*j]],
          [0x89332c,0x664239,0xb57354,0x4c382f,0x9d352b][j],.015,j%2?ink:gold)
      }
      for(let j=0;j<6;j++){
        const a=j*.05;
        sweep('veil',leg,j%2?0x957254:0xd2af78,[[.116+a*.42,.81,.168-a*.24],
          [.138+a*.42,.74,.178-a*.26],[.163+a*.5,.626+.038*Math.sin(j),.185-a*.23]],[.014,.034,.0003],.64)
      }
      inlay('veil',leg,[[.132,.517,.184],[.229,.632,.132],[.203,.825,.16],
        [.096,.853,.202],[.055,.676,.212]],0x495453,.028);
      curl('veil',leg,.138,.721,.218,.059,gold)
    }else{
      const seam=[[.067,.843,.174],[.092,.665,.197],[.119,.473,.222],[.195,.292,.207],[.287,.218,.154]];
      sweep('veil',S,gold,seam,[.008,.009,.008,.013,.006]);
      for(let j=0;j<(hell?4:3);j++){
        const a=.055*j,tip=hell?.099+.118*(j%2):.19+.056*j;
        inlay('veil',S,[[.052+a,tip,.295-a*.33],[.124+a,.338,.24-a*.34],
          [.143+.62*a,.683,.178-.46*a],[.111+a*.5,.84,.15-a*.3],[.035+.79*a,.617,.211-a*.361]],
          j%2?base:cloth,.023,j%2?ink:gold)
      }
      for(let i=0;i<5;i++){
        const y=.335+i*.106;
        drop('veil',S,.044,y,.307-i*.022,.014,.036,gold,.009)
      }
    }
    // Circlets keep the muzzle and long ears exposed.
    sweep('cowl',H,gold,[[0,1.68,.144],[.078,1.699,.105],[.128,1.731,.005],
      [.089,1.721,-.102],[0,1.714,-.141]],[.013,.014,.01,.011,.013]);
    if(wild){
      const shift=h.animal?.063:0;
      sweep('cowl',H,0xb89d73,[[.084,1.704,.065],[.133+shift,1.783,.039],
        [.203+shift,1.848,-.012],[.286+shift,1.952,-.088],[.272+shift,2.012,-.13]],[.039,.034,.021,.013,.001]);
      for(let j=0;j<3;j++){
        const x=.132+shift+j*.055,y=1.783+j*.053,d=.036-.039*j;
        sweep('cowl',H,0xf3dbab,[[x,y,d],[x-.011,y+.058,d+.012],[x+.009,y+.123,d-.021]],[.021,.014,.0003])
      }
    }else if(hell){
      sweep('cowl',H,0x554052,[[.103,1.715,0],[.174,1.774,-.043],[.196,1.863,-.073],
        [.152,1.94,-.03],[.106,1.972,.021]],[.045,.041,.026,.015,.0005]);
      sweep('cowl',H,gold,[[.097,1.577,.092],[.114,1.671,.081],[.128,1.747,.046],[.183,1.811,-.022]],
        [.001,.017,.022,.004])
    }else{
      const y=snow?1.844:1.921;
      sweep('cowl',H,gold,[[.024,1.682,.137],[.089,1.74,.102],[.108,y-.085,.053],[.092,y,.024]],[.007,.016,.008,.001]);
      drop('cowl',H,.066,1.718,.12,.013,.036,gem,.009)
    }
    if(side>0){
      drop('bodice',P,0,1.314,.191,.051,.092,gold,.029);
      drop('jewels',P,0,1.316,.222,.026,.054,gem,.016);
      drop('bodice','Pelvis',0,.919,.211,.064,.069,ink,.041);
      drop('jewels','Pelvis',0,.919,.252,.029,.042,gem,.017);
      drop('cowl',H,0,1.705,.151,.025,.046,gem,.014)
    }
  }
  for(const [name,part] of Object.entries(parts)){
    if(!part.j.length)continue;
    const g=part.build(null);
    if(name==='bodice'||name==='veil')refinePanels(g);
    contourHero(g,'Regalia',h,bones);
    if(name==='bodice'||name==='jewels')bindExpression(g,'Facing',h,catalog.indices);
    if(wild&&name==='veil')bindStride(g,'Tassets',h,catalog.indices);
    kit.set(name,g)
  }
  return kit
}

function fitOrder(model,o,fitted,order,show,robe){
  const fit=model.fitting;
  if(!fit||!fitted.h.tailored)return;
  // Each skinned layer reuses the actor's skeleton and its cached geometry.
  if(!order){
    if(fit.layers)for(const mesh of fit.layers.values())mesh.visible=false;
    return
  }
  const {badge,catalog}=fit;
  fitted.orders??=new Map();
  if(!fitted.orders.has(order))fitted.orders.set(order,tailorOrder(catalog,fitted,order,badge.skeleton.bones));
  fit.layers??=new Map();
  const set=fitted.orders.get(order),q=o.gear?.q;
  const suit=q?.[3]>=0&&!o.bare,arms=q?.[2]>=0,legs=q?.[5]>=0,head=q?.[1]>=0;
  const visible={cowl:head,mantle:arms||suit,runes:arms||suit,cuffs:q?.[4]>=0,
    bodice:suit,jewels:suit,veil:!o.ride&&(legs||suit)&&(order==='druid'||robe)};
  for(const mesh of fit.layers.values())mesh.visible=false;
  const [base,cloth,gold,gem,ink]=vestments[order];
  for(const [name,g] of set){
    if(!visible[name])continue;
    let mesh=fit.layers.get(name);
    if(!mesh){
      mesh=badge.clone(false);mesh.name='Vestment '+name;
      mesh.skeleton=badge.skeleton;mesh.material=badge.material.clone();
      mesh.material.name='Order_'+name;mesh.material.visible=true;
      mesh.material.color.set(0xffffff);
      mesh.material.roughness=.44;mesh.material.metalness=.52;
      mesh.material.side=THREE.DoubleSide;mesh.material.map=null;
      badge.parent.add(mesh);fit.layers.set(name,mesh)
    }
    if(mesh.geometry!==g){
      mesh.geometry=g;mesh.boundingSphere=null;mesh.boundingBox=null;
      if(g.userData.channels)mesh.updateMorphTargets()
    }
    mesh.visible=true;
    const mat=mesh.material;
    if(name==='jewels'||name==='runes'){
      mat.emissive.set(gem);
      mat.emissiveIntensity=.43+.11*Math.sin((o.t||0)*2.9)+.64*sat(o.cast)
    }
  }
  for(const m of model.mats){
    if(!m.visible)continue;
    if(['Robe_Cloth','Tunic','MantleCloth','Kilt','Sleeve'].includes(m.name)&&
       !(order==='druid'&&m.name==='Sleeve')&&(suit||legs)){
      if(!o.dye)m.color.set(base)
    }else if(m.name==='Mantle'&&visible.mantle)m.color.set(ink);
    else if(m.name==='Robe_Sash'&&visible.veil)m.color.set(cloth);
    else if(m.name==='Robe_Trim'&&visible.veil)m.color.set(gold);
    else if(m.name==='Tabard'&&order==='druid'&&visible.veil)m.color.set(cloth)
  }
}

function dress(model,o){
  const {joints:J,mats}=model;
  const mat=o.gear?.m,q=o.gear?.q,heavy=!!q&&(mat==='plate'||mat==='mail');
  const beast=o.race==='hornkin'||o.race==='worgaen';
  const shroud=!!o.robe,faulds=!o.ride&&!shroud&&heavy&&q[5]>=0;
  const tabard=!o.ride&&!shroud&&(heavy||o.bare||o.k==='druid');
  const plate=heavy&&q[3]>=0&&!o.bare,robe=!!o.robe&&!o.ride;
  if(model.fitting)model.fitting.plate=plate;
  const guard=heavy&&q[2]>=0,helm=heavy&&q[1]>=0,hood=!heavy&&q?.[1]>=0;
  const shade=heroDyes[o.dye]||(o.k==='warrior'&&o.gear?.f?'#7d2c30':heroColors[o.k])||o.body||'#4e5061';
  const hair=o.hc||'#483332',trim=o.paTrim||'#fbe1b6';
  const iris=heroIris[o.iris]||o.eyes||eyes[o.race]||'#58838b';
  const style=haircuts[o.hr]||haircuts[0],beard=beards[o.g?0:o.bd]||beards[0];
  const cloak=!o.ride&&!beast&&o.race!=='lumari'&&!o.bare;
  const fitted=model.fitting?.catalog.variants[model.fitting.variant];
  const fang=mat==='mail',smith=fang?1:0;
  const light=fitted?.h.tailored&&!o.bare&&!shroud&&!guard&&q&&q[3]<0;
  const show={
    Fur:!light&&!guard&&!shroud&&(beast||o.bare||o.race==='dwarf'||o.race==='orc'),
    ShieldTrim:!!o.shield,ShieldCloth:!!o.shield,Tassets:faulds,TassetTrim:faulds,
    Tabard:tabard&&!light,TabardTrim:tabard&&!light,Helm:helm,HelmTrim:helm,Hood:hood,Diadem:!helm&&(o.adorn>=2||hood),Drops:!!o.adorn,
    Straps:!plate&&!o.robe,Facing:!!o.robe,ChestPlate:plate,ChestTrim:plate,CrestStone:plate,
    Mantle:!guard&&!o.bare&&!light,MantleTrim:!guard&&!o.bare&&!light,ShoulderPlate:guard,ShoulderTrim:guard,
    Kilt:!robe&&!o.ride,KiltTrim:!robe&&!o.ride,Legs:!robe,Greaves:!robe&&heavy&&q[6]>=0,
    ShinTrim:!robe&&heavy&&q[6]>=0,MantleCloth:cloak&&!light,CloakTrim:cloak&&!light
  };
  const order=fitted?.h.tailored&&orderOf(o);
  if(order){
    const suit=q?.[3]>=0&&!o.bare;
    if(q?.[1]>=0){show.Hood=false;show.Diadem=false}
    if(suit||q?.[2]>=0){show.Mantle=true;show.MantleTrim=false;show.Fur=false}
    if(suit){show.Facing=false;show.Straps=false}
  }
  const gold=q?.[3]>=3?o.belt:trim;
  if(fitted){
    for(const mesh of model.layers){
      const tag=mesh.material.name,collection=fitted.forged.get(tag);
      if(!collection)continue;
      const equipped=heavy&&(tag!=='Gold_Trim'||q[4]>=0);
      const geometry=equipped?collection[smith]:fitted.geometries.get(tag);
      if(mesh.geometry!==geometry){
        mesh.geometry=geometry;mesh.boundingBox=null;mesh.boundingSphere=null
      }
    }
  }
  for(const m of mats){
    const name=m.name;
    if(haircutNames.has(name)){
      m.visible=o.race!=='worgaen'&&(!beast||['Knot','Braid','Pony','Twin','Crest','Sidelocks','Long'].includes(name))&&style.includes(name)&&(!(show.Helm||show.Hood)||['Long','Sidelocks','Braid','Pony'].includes(name));
      m.color.set(hair);
      if(name==='Crest')m.color.multiplyScalar(1.36);
      if(beast&&m.visible)m.color.lerp(model.dye.set(o.skin||'#6a4a32'),.45)
    }else if(beardNames.has(name)){
      m.visible=o.race!=='worgaen'&&beard.includes(name);m.color.set(hair)
    }else if(name.startsWith('Robe_')){
      m.visible=robe;
      m.color.set(name==='Robe_Boot'?'#ffffff':name==='Robe_Trim'?'#ffeecd':name==='Robe_Sash'?'#342341':shade)
    }else m.visible=show[name]??true;
    if(!m.visible)continue;
    switch(name){
      case 'Mane':case 'Fur':
        m.color.set(beast?o.skin||'#6a4a32':'#ac9176').multiplyScalar(name==='Mane'?.67:1.65);
        if(o.race==='worgaen')m.color.lerp(model.dye.set('#4b5266'),name==='Mane'?.68:.37);
        else if(name==='Mane')m.color.lerp(model.dye.set(hair),.32);
        break;
      case 'ShieldCloth':m.color.set(o.shield).lerp(model.dye.set(shade),.67);break;
      case 'Tabard':m.color.set(heroDyes[o.dye]||o.tabard||shade).lerp(model.dye.set(shade),.63);break;
      case 'Tassets':m.color.set(o.legs||'#9397a0').lerp(model.dye.set(fang?'#994930':'#3a5587'),.64);break;
      case 'Skin':
        if(o.race==='worgaen')m.color.set(o.skin||'#6e6872').lerp(model.dye.set('#85899a'),.55);
        break;
      case 'Brow':m.color.set(beast?o.skin||hair:hair).multiplyScalar(.5);break;
      case 'Iris':
        m.color.set(iris);m.emissive.set(iris);m.emissiveIntensity=o.iris||o.eyes?1.4:o.race==='goblin'||o.race==='orc'?.43:eyes[o.race]?1.4:.08;break;
      case 'Tunic':m.color.set(o.bare?o.skin:shade);break;
      case 'Sleeve':
        m.color.set(o.robe?shade:o.skin||'#af8775');
        if(!o.robe&&o.race==='worgaen')m.color.lerp(model.dye.set('#85899a'),.55);
        break;
      case 'Hood':case 'Kilt':case 'Cloth':case 'MantleCloth':
        m.color.set(shade);break;
      case 'Mantle':m.color.set(o.robe?shade:heavy?'#5b4841':'#69472f');break;
      case 'Bracer':m.color.set(o.gloves||'#684331');break;
      case 'ChestPlate':case 'ShoulderPlate':case 'Helm':case 'Greaves':{
        const slot=name==='Helm'?1:name==='ShoulderPlate'?2:name==='Greaves'?6:3;
        const armor=slot===1?o.metal:slot===2?o.pauld:slot===6?o.boots:o.body;
        m.color.set(armor||'#9397a0').lerp(model.steel,.43);
        if(fitted)m.color.lerp(model.dye.set(fang?'#a24f31':'#3a5989'),.75);
        if(o.dye)m.color.lerp(model.dye.set(shade),.63);
        break
      }
      case 'ChestTrim':m.color.set(gold||'#ffe0a2');break;
      case 'HelmTrim':m.color.set(o.plume||o.hatTrim||'#ffe5c3');break;
      case 'ShoulderTrim':m.color.set(trim);break;
      case 'CrestStone':
        m.color.set(fang?'#ff7738':'#4cf6ff');m.emissive.copy(m.color);m.emissiveIntensity=.68;break
    }
  }
  if(fitted&&heavy){
    // Keep the item's tint on the base metal. A restrained highlight on the
    // inset work protects the enamel from very dark rarity colors.
    for(const m of mats)if(fitted.forged.has(m.name)&&m.name!=='CrestStone'&&
      (m.name!=='Gold_Trim'||q[4]>=0)){
      m.color.lerp(model.dye.set(fang?'#ffe8ce':'#fff6ee'),.87)
    }
  }
  if(fitted)fitOrder(model,o,fitted,order,show,robe);
  const narrow=o.g?.91:1;
  J.Spine.scale.set(narrow,1,o.g?.95:1);
  J.Head.scale.set(([1,.94,1.07,1.02][o.trait]||1)/narrow,1,1);
  J.Skirt.scale.set(1,1,1+.24*sat(o.move));
  // Hidden clothing must not reappear when the shadow pass overrides materials.
  for(const mesh of model.layers)mesh.visible=mesh.material.visible
}
function tint(model,o){
  const {mats}=model;
  const staff=o.species==='Staff'&&vestments[orderOf({k:o.focus,spec:o.spec})];
  const iris=o.eyes||eyes[o.race]||'#fbd396',accent=o.spellColor||o.eyes||o.emb||'#7ddcff';
  for(const m of mats){
    if(m.name==='Skin')m.color.set(o.skin||'#c8a187');
    if(m.name==='Silk'||m.name==='Veil'){
      m.side=THREE.DoubleSide;
      if(m.name==='Silk'){
        m.transparent=true;m.opacity=.74;m.depthWrite=false;
        m.color.set(accent).lerp(model.dye.set('#ffffff'),.28)
      }
    }
    if(m.name==='Vest'&&o.species==='lumenwing')m.color.set(accent);
    if(staff){
      const [,cloth,gold,gem]=staff;
      if(m.name==='Gold_Trim')m.color.set(gold);
      if(m.name==='Leather')m.color.set(cloth);
      if(m.name==='Rune'){m.color.set(gem);m.emissive.set(gem);m.emissiveIntensity=1.08+sat(o.cast);continue}
    }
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
    if(m.name==='Gold_Trim'&&!staff)m.color.set(o.paTrim||'#ffe4bf');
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
// 3I. Two-foot support, push-off and recovery on the original GLB pivots.
// Walk phase is supplied by the game. No simulation positions are edited.
function articulateWalk(o,p,J,w,hunch,beast){
  J.Pelvis.rotation.y=0;
  if(!p.walk||p.air||o.dead||o.ride||o.spin)return;
  const amount=sat(p.walk),swing=Math.sin(w),pass=Math.cos(w);
  const armed=sat(Math.max(p.aim,p.power,o.bowD||0,p.draw,o.block?1:0,o.eat?1:0));
  const free=amount*(1-armed),stride=o.robe?.68:1;
  const dip=(.017+.046*pass*pass*stride+(beast?.038:0))*amount;
  const drop=dip+.048*p.power+.032*p.aim;
  J.Pelvis.position.y=.82-drop;
  J.Pelvis.position.x=.034*swing*amount;
  J.Pelvis.rotation.y=-.088*pass*free;
  J.Spine.rotation.y+=free*(.194*Math.cos(w-.14)-.125*Math.sin(p.phase));
  J.Spine.rotation.x+=free*(-.063+.022*Math.cos(2*w-.62));
  J.Spine.rotation.z=.041*swing*amount;
  J.Head.rotation.y-=free*.086*Math.cos(w-.23);
  J.Head.rotation.x-=free*(.042+.032*Math.cos(2*w-.98));
  J.Head.rotation.z=-.033*swing*amount;
  J.Cape.rotation.x-=amount*(.38+.046*Math.cos(2*w-.62));
  for(const side of [-1,1]){
    const r=side>0,k=r?'R':'L';
    const u=((w/tau+(r?0:.5))%1+1)%1;
    const planted=u<.54,v=planted?u/.54:(u-.54)/.46;
    const smooth=THREE.MathUtils.smoothstep;
    // Heel contact and toe release ease into the planted part of the stride.
    const support=v<.1?5*v*v:v>.9?.9-5*(1-v)**2:v-.05;
    const reach=planted?1-2*support/.9:Math.cos(Math.PI*(1-v));
    const foot=planted?-.145*(1-smooth(v,0,.22))+.28*smooth(v,.68,1)
      :.28+.19*Math.sin(Math.PI*v)-.425*smooth(v,.34,.96);
    const pitch=foot*amount,roll=Math.max(-.092*Math.sin(pitch),.186*Math.sin(pitch))-.125*(1-Math.cos(pitch));
    const lift=planted?0:.085*Math.sin(Math.PI*v)**2*amount;
    const z=.249*reach*amount*stride+side*(1-amount)*armed*.145;
    const down=.695-drop-roll-lift;
    const bend=Math.acos(Math.max(-1,Math.min(1,(z*z+down*down-.33**2-.365**2)/(.66*.365))));
    const hip=-Math.atan2(z,down)-Math.atan2(.365*Math.sin(bend),.33+.365*Math.cos(bend));
    J['Thigh'+k].rotation.x=hip;
    J['Knee'+k].rotation.x=bend;
    J['Foot'+k].rotation.x=pitch-hip-bend;
    if(!free||o.held==='dagger'||(r&&['staff','dark','wood','bonestaff'].includes(o.held)))continue;
    const a=J['Arm'+k].rotation,b=J['Elbow'+k].rotation;
    const push=side*Math.cos(w-.14);
    a.x+=free*(.062+.416*push-.56*hunch-a.x);
    a.z+=side*free*(.042-.04*push);
    a.y+=free*.076*side*Math.sin(w-.35);
    b.x+=free*(-.475+.224*side*Math.cos(w-.58)-b.x);
    J['Hand'+k].rotation.x+=free*.084*side*Math.cos(w-.97)
  }
}

function humanoidPose(model,o,tools){
  const J=model.joints,t=o.t||0,w=o.walk||0,m=sat(o.move);
  const p=tools.motionPose(o,t,w,m);
  const beast=o.race==='worgaen',hunch=beast?.28:o.race==='undead'?.17:
    o.race==='ogre'?.174:o.race==='orc'||o.race==='hornkin'?.125:o.race==='goblin'?.12:0;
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
  if(model.fitting)articulateWalk(o,p,J,w,hunch,beast);
  settleStride(model.fitting,o,p,t,J);
  animateExpression(model.fitting,o,p,t);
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
// Independently posed familiars and druid skins. All offsets are measured
// from the stored bind height, so pooling and pause/resume cannot drift.
function companionPose(model,o){
  const J=model.joints,t=o.t||0,w=o.walk||0,m=sat(o.move),a=Math.sin(Math.PI*sat(o.atk));
  const fairy=o.species==='lumenwing',beast=!!J.PawR0;
  const fly=fairy||o.species==='cinderkin',breathe=Math.sin(2.8*t+(o.seed||0)*3);
  const h=model.bodyY;
  J.Body.rotation.set(.022*breathe+(beast?-.13:.24)*a+.062*m,.037*Math.sin(w)*m,.016*breathe);
  J.Body.position.y=h+(fairy?-.876:fly?.156:0)+(fly?.052*breathe:.027*m*Math.cos(2*w))+.051*a;
  J.Neck.rotation.set(-.029*breathe+.15*a-.052*m,.129*Math.sin(t*1.31),.048*breathe);
  J.Tail.rotation.set(.107*breathe,.368*Math.sin(t*2.23+w*.26),0);
  if(J.Jaw)J.Jaw.rotation.x=.044+.53*a+.041*breathe;
  for(const s of [-1,1]){
    const k=s<0?'L':'R';
    if(!beast){
      const flap=Math.sin((fairy?16:fly?9:3.4)*t+(o.seed||0));
      J['Fan'+k].rotation.set(.083*breathe,s*(.32+(fly?.45:.14)*flap),s*(.087*flap+.21*a));
      J['Claw'+k].rotation.set(-.127-.92*a+s*(fly?.133*breathe:.362*Math.sin(w)*m),s*.139*a,s*(.102+.093*breathe+.28*a));
      J['Leg'+k+'0'].rotation.x=fly?.176+s*.193*breathe:s*.436*m*Math.sin(w);
      J['Hock'+k+'0'].rotation.x=fly?.335:.39*m*Math.max(0,s*Math.cos(w));
      continue
    }
    for(let i=0;i<2;i++){
      const phase=w+(i?Math.PI:0)+(s>0?0:Math.PI),v=Math.max(0,Math.cos(phase));
      const hip=.472*m*Math.sin(phase)-(i?0:.39*a),knee=.539*m*v*v+(i?0:.31*a);
      J['Leg'+k+i].rotation.x=hip-.45*knee;
      J['Hock'+k+i].rotation.x=knee;
      J['Paw'+k+i].rotation.x=-hip-.55*knee+.174*v*m
    }
  }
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
 function sculpt(j){
  const T=THREE,{Color,Vector3:V}=T,pi=Math.PI,sin=Math.sin,cos=Math.cos;
  const stacks=new Map();
  function batch(b,lit){
   const k=b+(lit?'Light':'');
   if(!stacks.has(k))stacks.set(k,{b,lit,p:[],c:[],finishType:[],idx:[]});
   return stacks.get(k)
  }
  function surface(b,col,n,m,at,lit=false,open=false){
   const {p,c,finishType,idx}=batch(b,lit),s=p.length/3,rgb=new Color(col),l=open?n+1:n;
   // Per-vertex surface response keeps trim, leather and steel in the same draw.
   const leather=rgb.r>rgb.b*1.48&&rgb.r<.39;
   const metal=leather?.04:rgb.r>.33&&rgb.g>.155&&rgb.b<rgb.g*.8?.79:rgb.b>rgb.r&&rgb.g>rgb.r*.75?.62:.23;
   for(let r=0;r<=m;r++)for(let i=0;i<l;i++){
    const [x,y,z,f=1]=at(i/n,r/m,r);p.push(x,y,z);finishType.push(metal);c.push(rgb.r*f,rgb.g*f,rgb.b*f);
    if(r<m&&i<n){const a=s+r*l+i,d=s+r*l+(i+1)%l;idx.push(a,d,a+l,d,d+l,a+l)}
   }
  }
  function loft(b,c,rows,n=16,lit=false){
   surface(b,c,n,rows.length-1,(u,v,r)=>{
    const [y,rx,rz,x=0,z=0,bend=0]=rows[r],a=u*pi*2;
    return [x+sin(a)*rx,y+bend*Math.abs(sin(a)),z+cos(a)*rz,.55+.6*v+.12*cos(2*a)]
   },lit)
  }
  function orb(b,c,x,y,z,rx,ry,rz,lit=false,n=12){
   loft(b,c,Array.from({length:9},(_,i)=>{const a=pi*(i/8-.5);return[y+ry*sin(a),rx*cos(a),rz*cos(a),x,z]}),n,lit)
  }
  function tube(b,c,line,radii,lit=false,n=9){
   const v=line.map(q=>new V(...q)),axes=[];let side=new V(0,0,1);
   for(let i=0;i<v.length;i++){
    const dir=v[Math.min(i+1,v.length-1)].clone().sub(v[Math.max(0,i-1)]).normalize();
    if(Math.abs(side.dot(dir))>.99)side=new V(1,0,0);
    const a=side.clone().cross(dir).normalize();side=dir.clone().cross(a).normalize();axes.push([a,side])
   }
   surface(b,c,n,v.length-1,(u,h,r)=>{
    const [a,d]=axes[r],radius=typeof radii==='number'?radii:radii[r];
    const pt=v[r].clone().addScaledVector(a,cos(2*pi*u)*radius).addScaledVector(d,sin(2*pi*u)*radius);
    return [pt.x,pt.y,pt.z,.54+.58*h+.23*cos(2*pi*u)]
   },lit)
  }
  function jewel(b,c,x,y,z,w,h,d,lit=false){
   loft(b,c,[[y-h,.0001,.0001,x,z],[y-h*.08,w,d,x,z],[y+h*.18,w*.88,d*.87,x,z],[y+h,.0001,.0001,x,z]],4,lit)
  }
  function finish(){
   for(const {b,lit,p,c,finishType,idx} of stacks.values()){
    const g=new T.BufferGeometry();g.setAttribute('position',new T.BufferAttribute(new Float32Array(p),3));g.setAttribute('color',new T.BufferAttribute(new Float32Array(c),3));g.setIndex(idx);g.computeVertexNormals();g.computeBoundingSphere();
    const mat=lit?new T.MeshBasicMaterial({vertexColors:true,side:T.DoubleSide}):new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,roughness:.39,metalness:.49});
    if(!lit&&b!=='Head'&&b!=='pelvis'){
     g.setAttribute('temper',new T.BufferAttribute(new Float32Array(finishType),1));
     mat.onBeforeCompile=shader=>{
      shader.vertexShader='attribute float temper;varying vec3 forgePoint;varying float coat;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nforgePoint=position;coat=temper;');
      shader.fragmentShader='varying vec3 forgePoint;varying float coat;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
       vec3 f=forgePoint*vec3(85.,140.,93.);
       float grain=sin(f.x*1.5+sin(f.z*2.1))*sin(f.y*.93+sin(f.x));
       float brush=sin(f.y*4.+1.6*sin(f.x+f.z));
       float hide=grain*sin(f.z*3.7+f.y);
       diffuseColor.rgb*=.95+mix(.145*hide,.049*brush,coat)+.043*grain;
      `).replace('#include <metalnessmap_fragment>',`#include <metalnessmap_fragment>
       metalnessFactor=coat;
       roughnessFactor=clamp(.765-.60*coat+.079*grain+.04*brush,.217,.94);
      `)
     }
    }else if(!lit){mat.roughness=.8;mat.metalness=.05}
    const o=new T.Mesh(g,mat);o.name='Regalia_'+b;o.castShadow=!lit;o.receiveShadow=true;j[b].add(o)
   }
  }
  return {orb,tube,loft,jewel,surface,finish}
 }
// Creature ornaments are generated once per pooled actor and follow its joints.
// Each family has a metal, a dyed surface and a luminous accent.
const heraldry=[
 ['#ac9567','#524735','#efc76e','wolf boar jackal bandc gaolrat r_mudfoot r_sandfang r_greymane r_granite golem'],
 ['#ce7843','#692b28','#ff8541','scorp stalker bandw drake wyrm trogg hound cultist cinderjaw r_razorback r_grukk wb_ignarok cinderA cinderB'],
 ['#a3d4e5','#245279','#99faff','frost r_rimefang fwolf fgolem fmystic ulvar hrimgar glasswayA glasswayB'],
 ['#c4aa95','#681835','#ff556c','convict rioter shiv bazil varkhan rhound nethrak oldmaw flesh'],
 ['#aeb584','#344841','#9dfec1','skel knight r_varr r_mire bskel bghoul bshade morth vessa tollA tollB'],
 ['#90c6bd','#1e4050','#3de5dc','dknight dacolyte dwraith moll deeppriest'],
 ['#a18dc6','#362658','#ca83ff','felhound voidwraith riftgolem vcult vguard prophet oldeye eyetent rwraith vaelthys wb_xalvora'],
 ['#9d895e','#382e36','#b6f664','felguard rfelguard fimp pitwarden kazrok azgaroth wb_grath'],
 ['#e8dcbd','#544363','#fff9b5','wraith r_sirocco silentA silentB'],
 ['#bacdec','#337096','#91fffb','gsteed gwolf ggryph gwyv']
];
const monsterDyes=new Map();
for(const [edge,hide,flame,ids] of heraldry)ids.split(' ').forEach((id,index)=>monsterDyes.set(id,{edge,hide,flame,index}));
// Motif, number of crown points, tempo and sweep direction for each encounter.
const regents={
 wyrm:[0,7,1.17],cinderjaw:[0,5,2.43],shiv:[1,3,3.1],bazil:[2,4,1.72],varkhan:[3,7,-1.72],
 morth:[2,6,-1.45],vessa:[3,9,1.67],ulvar:[1,6,-1.5],hrimgar:[2,8,.87],moll:[3,4,2.01],
 deeppriest:[0,8,-.93],prophet:[3,5,1.46],oldeye:[1,11,-.85],oldmaw:[0,13,1.53],
 pitwarden:[2,5,-1.9],nethrak:[0,6,2.22],kazrok:[2,7,1.33],vaelthys:[3,10,-1.22],azgaroth:[0,9,1.14],
 wb_ignarok:[0,12,-1.8],wb_xalvora:[3,12,1.51],wb_grath:[2,10,-.98],tollA:[2,4,1.88],tollB:[3,6,-2.03],
 glasswayA:[1,8,1.92],glasswayB:[1,9,-1.09],cinderA:[2,3,2.24],cinderB:[0,11,-2.08],silentA:[2,8,-1.28],silentB:[3,7,.83]
};
// Mark the original bind-space surface. Grain follows the skin through animation.
function markHide(model,o){
 const detail=model.decor;
 if(!detail)return;
 const type=o.species,family=type==='golem'||type==='icegolem'?1:
   ['wolf','rat','jackal','horse','boar','gryphon','wyvern'].includes(type)?2:
   ['scorp','wyrm','tent','maw','eye'].includes(type)?3:0;
 for(const mat of model.mats){
  if(!/^(Skin|Scales|Stone|Fur|Underbelly|Plate|Cloth|Leather|Horn|Membrane)$/.test(mat.name))continue;
  const pattern=new THREE.Vector3(family,detail.index*.723,type==='wyrm'||type==='eye'||type==='maw'?.38:1);
  mat.onBeforeCompile=shader=>{
   shader.uniforms.hideMark={value:pattern};
   shader.vertexShader='varying vec3 localHide;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nlocalHide=position;');
   shader.fragmentShader='varying vec3 localHide; uniform vec3 hideMark;\n'+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
    vec3 skinP=localHide*hideMark.z;
    float shift=hideMark.y;
    float knot=sin(13.*skinP.y+6.*skinP.x+shift)+.38*sin(22.*skinP.z+shift);
    float mottling=sin(29.*skinP.z+2.*knot+shift)*sin(22.*skinP.y+8.*skinP.x+knot);
    float mask=1.+.08*mottling;
    if(hideMark.x==1.){
     float crack=abs(sin(12.*skinP.y+5.*skinP.z+knot+shift+.22*mottling));
     mask=.99+.19*mottling-.39*(1.-smoothstep(.014,.11,crack));
    }else if(hideMark.x==2.){
     float stripes=smoothstep(.32,.77,sin(28.*skinP.z+10.*abs(skinP.x)+knot+shift));
     mask=1.05-.28*stripes+.094*sin(193.*skinP.y+6.*mottling+8.*skinP.z);
    }else if(hideMark.x==3.){
     float scaleRidge=sin(skinP.y*73.+2.*sin(skinP.x*61.+skinP.z*35.)+shift);
     mask=.93+.137*scaleRidge+.11*mottling;
    }
    diffuseColor.rgb*=mix(1.,mask,1.-smoothstep(.03,.075,length(fwidth(skinP))));
   `)
  };
 }
}

function creatureDetails(J,o){
 const id=o.mobId,colors=monsterDyes.get(id);
 if(!colors)return null;
 const {edge,hide,flame,index}=colors,n=index%4,boss=regents[id],rare=boss||o.rare;
 const bones={...J},S=sculpt(bones),{tube,jewel,loft}=S;
 const {sin,cos,PI}=Math,grandeur=(rare?1.24:1)+index*.018;
 const crest=(b,x,y,z,w,h,d,tilt=0)=>{
  const path=[[x,y,z],[x+tilt*.6,y+h*.57,z+d*.5],[x+tilt,y+h,z+d]];
  tube(b,hide,path,[w,w*.59,.0002],false,7);
  tube(b,edge,path.slice(0,2),[w*1.03,w*.61],false,7);
  if(rare)tube(b,flame,path.map(([x,y,z],i)=>[x,y,z+w*(1-i*.5)]),[w*.13,w*.11,.0001],true,5)
 };
 let anchor,cy,radius,back;
 if(J.Crown){
  anchor='Crown';cy=.16;radius=1.04;back=-.45;
  for(let i=-3;i<=3;i++)crest(anchor,i*.104,.244,.02,.108,.8-.122*Math.abs(i),-.7,i*.123);
  for(let i=0;i<5;i++)if(J['Cervical'+i])for(const s of [-1,1])
   crest('Cervical'+i,s*.19,.254,.1,.132,.36,-.31,s*.179)
 }else if(J.Orb){
  anchor='Orb';cy=0;radius=2.35;back=-.5;
  const count=boss[1];
  for(let i=0;i<count;i++){
   const a=2*PI*i/count,x=sin(a),y=cos(a);
   tube(anchor,hide,[[x*1.42,y*1.42,0],[x*1.98,y*1.98,.39],[x*2.18,y*2.18,1.16]],[.32,.19,.003]);
   jewel(anchor,flame,x*1.91,y*1.91,.61,.095,.16,.089,true)
  }
 }else if(J.Head){
  const kit=!!J.spine_03,huge=J.ArmL&&Math.abs(J.ArmL.position.x)>.285;
  anchor='Head';cy=kit?.095:.166;radius=kit?.201:huge?.56:.407;back=-radius*.65;
  if(!kit&&(o.species==='golem'||o.species==='icegolem'||o.species==='skel')){
   const rock=o.species!=='skel',width=rock?.196:.153;
   const mask=rock?hide:'#d5c69d',z=rock?.219:.171;
   loft(anchor,mask,[[.008,width*.55,.069,0,z-.061],[.076,width*.84,.083,0,z-.047],[.179,width,.086,0,z-.034],[.244,width*.91,.08,0,z-.057],[.302,width*.41,.051,0,z-.068]],rock?7:11);
   for(const s of [-1,1]){
    const brow=[[0,.158,z+.047],[s*.08,.209,z+.053],[s*width,.238,z-.018]];
    tube(anchor,rock?edge:mask,brow,[.022,.037,.005],false,7);
    jewel(anchor,'#161323',s*.068,.143,z+.045,.067,.058,.018);
    jewel(anchor,flame,s*.068,.143,z+.064,.035,.014,.011,true);
    for(let i=0;i<3;i++)tube(anchor,rock?edge:'#837867',[[s*(.014+i*.024),.064,z+.034],[s*(.012+i*.02),.017,z+.008]],[.01,.005],false,5)
   }
   if(rock)jewel(anchor,flame,0,.219,z+.05,.018,.043,.017,true);
   else jewel(anchor,'#211b23',0,.091,z+.039,.018,.024,.013)
  }
  const chest=kit?'spine_03':'Spine',k=kit?.54:huge?1.35:1;
  if(J[chest])for(const s of [-1,1]){
   const x=s*(kit?.177:huge?.34:.235),y=kit?.117:.397;
   loft(chest,hide,[[y-.089*k,.171*k,.177*k,x],[y+.024*k,.149*k,.174*k,x],[y+.139*k,.053*k,.057*k,x]],9);
   loft(chest,edge,[[y-.1*k,.175*k,.186*k,x],[y-.066*k,.17*k,.183*k,x]],9);
   if(rare||s===1)for(let i=0;i<1+(boss?2:n%2);i++)crest(chest,x+s*i*.046*k,y+.04*k,i*.053*k-.047*k,.058*k,(.20+.052*n-.048*i)*k*grandeur,-.096*k,s*.118*k);
   jewel(chest,edge,x,y,.174*k,.07*k,.096*k,.019*k);
   jewel(chest,flame,x,y,.188*k,.039*k,.065*k,.015*k,true);
   if(rare)crest(anchor,s*radius*.34,cy+.099*k,0,.052*k,k*(.21+.058*n),-.15*k,s*k*(.117+.056*(boss?.[0]||0)))
  }
 }else if(J.Body&&J.Neck&&!J.LegL0){
  anchor='Neck';cy=.099;radius=.46;back=-.24;
  for(let i=-2;i<=2;i++)crest(anchor,.078*i,.176,-.036,.063,.27*grandeur-.03*Math.abs(i),-.165,.056*i);
  for(const s of [-1,1])for(let i=0;i<3;i++){
   const x=s*(.15+.062*i);
   tube('Body',i%2?edge:hide,[[x,.49,-.028],[x*1.36,.202,-.118],[x*1.57,-.245-i*.119,-.218]],[.067,.054,.001]);
   jewel('Body',flame,x,.417,.04,.025,.048,.018,true)
  }
 }else if(J.Body&&J.Neck){
  anchor='Neck';cy=.166;radius=.502;back=-.109;
  for(let i=0;i<4+n;i++){
   const v=i/(3+n),big=id==='boar'||rare;
   crest('Body',0,.165+.038*sin(v*PI),.366-v*.765,.074,(big?.234:.125)*grandeur*(1-.34*v),-.174)
  }
  for(const s of [-1,1]){
   const x=s*.169;
   for(let i=0;i<3;i++)tube('Body',i===1?edge:hide,[[x*.44,.149,.242-i*.14],[x*1.25,.061,.177-i*.14],[x*1.28,-.117,.078-i*.14]],[.041,.027,.001],false,6);
   if(rare||o.ghost)crest('Neck',s*.099,.147,.167,.065,.238+.03*n,-.211,s*.117);
   jewel('Body',rare?flame:edge,x*1.39,.038,.264,.027,.079,.048,!!rare)
  }
 }else if(J.ClawL){
  for(let i=-2;i<=2;i++)crest('Body',.067*i,.119,.11,.055,.15+.042*n,-.214,.046*i);
  for(const b of ['ClawL','ClawR'])for(let i=0;i<=2;i++)jewel(b,i===1?flame:edge,0,.081,.116+i*.086,.05,.054,.073,i===1)
 }else if(J.Tendril0){
  for(let i=0;i<10&&J['Tendril'+i];i++)for(const s of [-1,1])crest('Tendril'+i,s*.138,.38,0,.085,.155+.055*n,-.045,s*.133)
 }
 let sigil;
 if(boss&&anchor){
  sigil=bones.Ascendant=new THREE.Group();
  J[anchor].add(sigil);sigil.position.set(0,cy,back);
  const [pattern,count]=boss;
  for(let i=0;i<count;i++){
   const a=2*PI*i/count,l=radius*(1+.114*(i%2)),h=radius*(.136+.048*pattern);
   const point=(f,d)=>[l*d*sin(a+f*PI/count),l*d*cos(a+f*PI/count),0];
   tube('Ascendant',edge,[point(-.64,1),point(0,pattern===2?1.17:.896),point(.64,1)],radius*.019,false,6);
   tube('Ascendant',flame,[point(0,.96),point(0,1.08),point(pattern===1?.39:0,1.05+h/radius)],[radius*.014,radius*.061,.0001],true,5)
  }
 }
 S.finish();
 const lights=[];
 for(const b of Object.values(bones))if(b?.children)for(const mesh of b.children)if(mesh.name.startsWith('Regalia_')&&mesh.material?.isMeshBasicMaterial)lights.push(mesh.material);
 return {sigil,boss,lights,index,torso:J.Spine||J.spine_03||J.Neck||J.Orb,head:J.Head}
}
function awaken(d,o){
 if(!d)return;
 const {sigil,boss,lights,index}=d,beat=(o.t||0)*(boss?boss[2]:1.76)+index;
 const force=Math.max(sat(o.charge),sat(o.cast),Math.sin(Math.PI*sat(o.atk)));
 const brightness=1.02+.18*Math.sin(beat*1.66)+.98*force;
 for(const m of lights)m.color.setRGB(brightness,brightness,brightness);
 if(sigil){
  // Apply after the base clip has restored its pose for this frame.
  const hit=Math.sin(Math.PI*sat(o.atk));
  if(d.torso&&force){
   const power=.13+.053*boss[0];
   d.torso.rotateX((hit-.51*force)*power);
   d.torso.rotateY((boss[2]>0?1:-1)*power*force);
   if(d.head)d.head.rotateX(-.7*power*hit)
  }
  sigil.rotation.z=beat*.19+force*(boss[0]===1?1.083:.42);
  sigil.rotation.y=.177*Math.sin(beat)+force*.19;
  sigil.scale.setScalar(1+.048*Math.sin(beat*1.3)+force*(.19+.047*boss[0]));
  sigil.visible=!o.dead&&o.state!=='sleep'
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
  let transparent,bloomSized='';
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
  // The original renderer remains available while textures load and at ?armory=0.
  const wardrobe=new URLSearchParams(location.search).get('armory')==='0'||typeof DecompressionStream!=='function'
    ?null:connectWardrobe(THREE,armory(THREE),scene,tools);
  function begin(){
    wardrobe?.begin();
    for(const group of pool.values()){
      group.used=0;
      for(const model of group.list)model.pivot.visible=false
    }
  }
  function draw(o,matrix,body){
    if(wardrobe?.draw(o,matrix,body))return true;
    const key=creatures[o.species]||enemies[o.lookKey]||races[o.race]||'Human';
    if(!assets.has(key)){load(key);return false}
    const poolKey=o.mobId?key+':'+o.mobId:key;
    if(!pool.has(poolKey))pool.set(poolKey,{used:0,list:[]});
    const group=pool.get(poolKey);
    if(group.used===group.list.length){
      const model=puppet(assets.get(key),scene);
      model.bodyY=model.joints.Body?.position.y;
      if(o.mobId){model.decor=creatureDetails(model.joints,o);markHide(model,o)}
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
    root.scale.set(o.g?.92:1,1,o.species==='rat'?.62:o.g?.96:1);
    if(J.WingL)for(const side of ['L','R'])J['Wing'+side].scale.setScalar(o.lookKey==='felwarden'?.001:1);
    tint(model,o);
    if(model.layers.length){
      createHeroMesh(model,raceByFile[key]||o.race,o.gender??o.g,o.k||null);
      dress(model,o)
    }
    if(model.mixer)playClip(model,o);
    else if(J.Crown)dragonPose(model,o);
    else if(J.PawR0||J.FanR&&J.ClawR)companionPose(model,o);
    else if(J.Pelvis)humanoidPose(model,o,tools);
    else creaturePose(model,o);
    if(model.decor)awaken(model.decor,o);
    return true
  }
  // The shadow atlas is only built the first time shadows actually render, so the
  // Console and Phone presets (which run with shadows off) never allocate it.
  let shadowTarget=null;const shadowCamera=new THREE.Camera();
  const depth=new THREE.MeshDepthMaterial({polygonOffset:true,polygonOffsetFactor:1.5,polygonOffsetUnits:3});
  function prepare(w,h,view,projection,env,focus,shadow,doBloom,fb,lightVP){
    if(target.width!==w||target.height!==h){
      renderer.setViewport(0,0,w,h);composer.setSize(w,h);
      if(!bloom.enabled){bloom.setSize(32,32);bloomSized=''}
    }
    camera.matrixAutoUpdate=false;camera.matrix.fromArray(view).invert();camera.updateMatrixWorld(true);
    camera.projectionMatrix.fromArray(projection);camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    scene.fog.color.fromArray(env.hor);scene.fog.density=1.8/env.fogR[1];
    fill.intensity=env.portrait?1.47:.85;
    rim.intensity=env.portrait?2.27:.7;
    sun.target.position.set(...focus);rim.target.position.copy(sun.target.position);
    const direction=new THREE.Vector3().fromArray(env.lightDir).normalize();
    if(env.portrait)direction.set(.55,.72,.85).normalize();
    sun.position.copy(sun.target.position).addScaledVector(direction,110);
    rim.position.copy(rim.target.position).addScaledVector(direction,-20);rim.position.y=focus[1]+10;
    sun.castShadow=!!shadow;renderer.shadowMap.enabled=!!shadow;
    const wantBloom=!!doBloom&&hdr;
    if(wantBloom!==bloom.enabled||(wantBloom&&bloomSized!==w+'x'+h)){
      bloom.enabled=wantBloom;
      // UnrealBloomPass holds five mip render targets. composer.setSize grows them
      // whether or not the pass is enabled, so shrink them by hand when it is off.
      if(wantBloom){bloom.setSize(w,h);bloomSized=w+'x'+h}
      else{bloom.setSize(32,32);bloomSized=''}
    }
    renderer.resetState();
    if(shadow){
      // Write the rig silhouettes into the native terrain shadow atlas as well.
      if(!shadowTarget)shadowTarget=new THREE.WebGLRenderTarget(2048,2048);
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
  return {wardrobe,begin,draw,prepare,finish,load,hdr,assets,pool,scene,renderer,composer,bloom,sun,rim,fill}
}

// PC Armory. Adapted from Quaternius characters, bestiary, outfits, props and motion.
// Drakareth • PC armory. All attachment coordinates are in the target joint's local frame.
function armory(T){
 const index=armoryTracks;
 const {Color,Vector3:V,Quaternion:Q}=T,pi=Math.PI, sin=Math.sin,cos=Math.cos;
 const races={
 orc:['Orc','Orc',1,1.13,1.09,.45,'#759a41','#231e26','#ffc560'],
 ogre:['Ogre','Orc',1.45,1.36,1.25,1,'#c58450','#4b2417','#f9c450'],
 goblin:['Goblin','Elf',.72,1.055,1.46,.11,'#99c546','#70253d','#ffdb4c'],
 emberelf:['Ember Elf','Elf',1.1,.95,1.03,0,'#edb089','#9d222e','#c480ff'],
 nelf:['Night Elf','Elf',1.1,.93,1.03,0,'#866bb5','#204f67','#c9eaff'],
 lumari:['Lumari','Elf',1.25,1,1.03,.1,'#6b9ede','#292557','#65faff'],
 dwarf:['Dwarf','Elf',.82,1.26,1.24,.73,'#d89568','#ad5022','#7cceef'],
 human:['Human','Elf',1,1,1.04,.23,'#d89472','#58291c','#79b5db'],
 undead:['Undead','Elf',1,.91,1.06,0,'#9fa597','#b8bdcb','#baff5d'],
 hornkin:['Hornkin','Orc',1.35,1.28,1.14,.72,'#865131','#442b29','#ffc167'],
 worgaen:['Worgaen','Orc',1,1.09,1.07,.29,'#676882','#2e3143','#fbd181']};
 const orders={
 warrior:['Sunsteel','#2a4b72','#b5c8dd','#ffc77a','#49d7ff','sword'],
 mage:['Winterglass','#35469e','#80bdfd','#e4edff','#68edff','staff'],
 warlock:['Blood pact','#631836','#612851','#ffad76','#ff284e','dark'],
 druid:['Briarheart','#174b42','#577235','#dba567','#99ff88','wood'],
 ranger:['Thornwatch','#224535','#486761','#dca754','#b3f574','bow'],
 shaman:['Stormcaller','#245b74','#396582','#f0bf73','#75ffff','axe'],
 rogue:['Night veil','#3d2256','#47506c','#c3c0d9','#d588ff','dagger'],
 cleric:['Dawnbound','#ded0aa','#dfb370','#ffdd95','#fff5b8','mace'],
 reaper:['Rimeblade','#203347','#557387','#c0e2ff','#38eaff','runeblade'],
 necro:['Grave oath','#262547','#403954','#d9c7ae','#9eff68','bonestaff']};
 const mobs={fimp:['Fel Imp','Imp','warlock'],trogg:['Emberdeep Trogg','Puglin','shaman'],bandc:['Mudfoot Bandit','human','rogue'],bandw:['Redrock Raider','orc','shaman'],cultist:['Cinder Cultist','undead','warlock']};
 // One fetch per shared section. Match every image against the embedded manifest.
 const cache=new Map(),sources=new Map(),sections=new Map(),images=new Map();
 const loader=new T.GLTFLoader(new T.LoadingManager().setURLModifier(url=>{
  const texture=images.get(url);if(!texture)throw Error('Missing armor map '+url);return texture
 }));
 function range(key){
  const [file,offset,size]=armoryData[key];
  if(!sections.has(file)){
   const path='/models/'+file;
   const task=fetch(path).then(async response=>{
    if(!response.ok)throw Error(path+' HTTP '+response.status);
    const buffer=await response.arrayBuffer();
    if(new TextDecoder().decode(buffer.slice(0,16))!=='DRAKARETH-ARMORY')throw Error('Invalid '+path);
    return buffer
   });
   sections.set(file,task)
  }
  return sections.get(file).then(data=>new Uint8Array(data,offset,size))
 }
 async function unpack(key){
  const b=await range(key);
  return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
 }
 async function readRig(k){
  const [bin]=await Promise.all([unpack(k+'.glb.gz'),...armoryMaps[k].map(async id=>{
   if(images.has(id))return;
   const bytes=await range(id);
   if(!images.has(id))images.set(id,URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'})))
  })]);
  return loader.parseAsync(bin,'')
 }
 function get(k){
  if(!cache.has(k))cache.set(k,readRig(k).then(g=>{
   g.scene.traverse(o=>{if(o.isMesh){o.castShadow=o.receiveShadow=true;o.frustumCulled=false;o.material.normalScale?.setScalar(.7)}});
   return g.scene
  }).catch(e=>{console.warn('[Armory] Cannot open '+k,e);throw e}));
  return cache.get(k)
 }
 const motions=(async()=>{
  const buf=new Float32Array(await unpack('anim.gz'));let pos=0;
  function take(n){const a=buf.subarray(pos,pos+n);pos+=n;return a}
  for(const [name,tracks] of index){
   const set=tracks.map(([bone,n,rot])=>({bone,t:take(n),rot,values:take(n*(rot?4:3))}));
   sources.set(name,{set,d:Math.max(.1,...set.map(x=>x.t[x.t.length-1]))})
  }
  if(pos!==buf.length)throw Error('Incomplete animation data')
 })();
 motions.catch(e=>console.warn('[Armory] Motion unavailable, using original rigs',e));
 const dot=new Q(),axis=new V();
 function sample(a,name,time){
  const {set,d}=sources.get(name);time=Math.max(0,Math.min(d,time));
  for(const {bone,t,rot,values} of set){
   const b=a.j[bone];if(!b)continue;
   let lo=0,hi=t.length-1;while(hi-lo>1){const k=(hi+lo)>>1;if(t[k]<=time)lo=k;else hi=k}
   const w=hi===lo?0:(time-t[lo])/(t[hi]-t[lo]);
   if(rot){b.quaternion.fromArray(values,lo*4);if(w)b.quaternion.slerp(dot.fromArray(values,hi*4),w)}
   else b.position.fromArray(values,lo*3).lerp(axis.fromArray(values,hi*3),w).multiplyScalar(a.hip.z/.9167).add(a.hip)
  }
 }
 // Layered metalwork. Batch parts by socket to keep rendering cost bounded.
 function dye(m,shade,mode='cloth'){
  const v=new Color(shade);m.onBeforeCompile=shader=>{
   shader.uniforms.thread={value:v};
   shader.fragmentShader='uniform vec3 thread;\n'+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
    vec3 base=diffuseColor.rgb;float gray=dot(base,vec3(.29,.59,.12));
    float amount=${mode==='cloth'?'smoothstep(.002,.07,base.g-base.r*.9)':mode==='giant'?'smoothstep(.006,.06,gray)':mode==='skin'?'smoothstep(.02,.15,gray)':'1.'};
    diffuseColor.rgb=mix(base,thread*clamp(gray*${mode==='cloth'?'5.1':mode==='hair'?'3.3':mode==='giant'?'5.56':'2.71'},.023,2.0),amount);`)
  };m.customProgramCacheKey=()=>mode;return v
 }
 // Fit the outfit in bind space once per shape. All pieces use the same
 // continuous profile, including the overlap between the tunic and legs.
 const fittings=new WeakMap();
 function fitLayer(n,a){
  const {f,r}=a,gob=r==='goblin',ogre=r==='ogre';
  const base=n.geometry,tag=(f?'f':'m')+(gob?'g':ogre?'o':'h');
  let store=fittings.get(base);
  if(!store)fittings.set(base,store=new Map());
  if(store.has(tag)){n.geometry=store.get(tag);return}
  if(!f&&!gob&&!ogre)return;
  const g=base.clone(),p=g.attributes.position;
  const bell=(y,c,w)=>Math.exp(-(((y-c)/w)**2));
  const leg=n.name.endsWith('_Legs'),sleeve=n.name.includes('_Arms');
  for(let i=0;i<p.count;i++){
   let x=p.getX(i),y=p.getY(i),z=p.getZ(i);
   const bust=bell(y,1.318,.087),waist=bell(y,1.153,.104),
    hip=bell(y,.932,.107),thigh=bell(y,.795,.148);
   if(sleeve){
    const radius=ogre?(f?1.04:1.22):gob?.92:.94;
    y=(y-(f?1.393:1.427))*radius+(f?1.393:1.427);
    z=(z+.058)*radius-.058
   }else if(f){
    const cut=ogre?.87:1;
    x*=1+cut*((leg?.18:.086)*hip+.13*thigh-.152*waist+.04*bust);
    const front=Math.min(1,Math.max(0,(z+.015)*10));
    z+=cut*(front*bust*(.042+.02*bell(Math.abs(x),.066,.048))
       -(z+.019)*waist*.115+(z+.046)*(.144*hip+.13*thigh)
       -(1-front)*((leg?.039:.017)*hip+.009*thigh));
    if(leg)z+=front*.017*thigh;
    if(!leg&&y<1.02&&z<-.12)z+=.036*hip
   }
   if(ogre&&!sleeve&&!leg){
    const mass=bell(y,1.215,.224)*(f?.47:1);
    x*=1+mass*.145;
    z+=mass*((z+.03)*.12+.024)
   }
   if(gob&&!sleeve){x*=1-.035*bell(y,1.42,.124);z*=.96}
   p.setXYZ(i,x,y,z)
  }
  g.computeVertexNormals();g.computeBoundingSphere();g.computeBoundingBox();
  store.set(tag,g);n.geometry=g
 }
 function coiffure(a,S){
  const {hr:k,hair,skin,r,f}=a,{tube,orb,loft}=S,H='Head';
  const shadow=new Color(skin).multiplyScalar(.38),shine=new Color(hair).lerp(new Color('#edcdaa'),.104);
  if(r==='goblin'||r==='ogre'){
   const gob=r==='goblin',h=gob?.056:.066,z=gob?.131:.147;
   for(const s of [-1,1]){
    const q=gob?.013:.021;
    orb(H,shadow,s*q,h-.004,z,.005,.003,.004,false,8);
    tube(H,new Color(skin).multiplyScalar(1.12),[[s*.029,h+.008,.086],[s*.056,h+.011,.077],[s*.08,h+.027,.032]],[.008,.014,.003]);
    tube(H,shadow,[[s*.002,h-.031,gob?.101:.123],[s*.027,h-.035,gob?.094:.119],[s*.048,h-.027,gob?.078:.102]],[.002,.0025,.0005]);
    if(!gob){
     tube(H,'#af7134',[[s*.063,.026,.137],[s*.065,.034,.141]],[.016,.015]);
     const x=(f?.92:1)*s;
     for(let i=0;i<3;i++)tube(H,i===1?'#cda065':'#997143',[[x*(.127+.004*i),.175+i*.005,-.003],[x*(.131+.004*i),.178+i*.005,-.007]],[.034-i*.001,.034-i*.001],false,14)
    }else{
     for(let i=0;i<3;i++)orb(H,shadow,s*(.038+i*.008),.062+.003*(i%2),.091-.004*i,.0019,.0016,.0017,false,6)
    }
   }
  }
  if(!k||k===4)return;
  const tuft=['worgaen','hornkin'].includes(r),high=tuft?.049:0;
  if(!tuft)loft(H,hair,[[.055,.072,.071,0,-.031],[.114,.091,.087,0,-.017],[.159,.077,.075,0,-.012],[.186,.047,.05,0,-.011],[.194,.006,.012,0,-.009]],18);
  if(k===7)return;
  const strand=(c,points,rs)=>tube(H,c,points.map(([x,y,z])=>[x,y+high,z]),rs,false,8);
  if(k===8||k===2){
   const top=k===8;
   orb(H,hair,0,top?.206:.145,top?-.046:-.095,.055,.047,.054);
   orb(H,'#c59754',0,top?.183:.144,top?-.037:-.119,.046,.015,.036);
   if(!top)for(let i=-2;i<=2;i++)strand(i===1?shine:hair,[[0,.15,-.11],[.014*i,.161,-.164],[.017*i,.046,-.184],[.021*i,-.115,-.143]], [.018,.024,.022,.001])
  }else if(k===3||k===9||k===5){
   for(let i=-4;i<=4;i++)for(let j=-2;j<=2;j++){
    if(k===3&&j!==0)continue;
    const x=.029*j,y=.17-.003*i*i-.004*j*j,z=.021*i;
    if(k===5)orb(H,(i+j)%4?hair:shine,x,y+.004+high,z-.021,.034,.032,.032,false,8);
    else strand(i%3?hair:shine,[[x,y,z],[1.2*x,y+.042,z-.033],[1.73*x,y+(k===3?.107:.074)-.012*Math.abs(j),z-.08]], [.029,.023,.001])
   }
  }else if(k===6||k===10){
   for(const s of [-1,1]){
    const braid=k===6;
    for(let n=0;n<3;n++){
     const w=[],rr=[];
     for(let i=0;i<=21;i++){
      const u=i/21,t=u*14+n*2*pi/3;
      w.push([s*(.05+.051*Math.sin(2.4*u)+.011*sin(t)+(braid?0:.055*u)),.15-u*.298,.011*cos(t)+(braid?.105*u:-.067*u)]);
      rr.push(i===21?.001:.016-.006*u)
     }
     strand(n===1?shine:hair,w,rr);
     if(!n)orb(H,'#e3b770',...w[17],.024,.009,.023)
    }
   }
  }else{
   for(let i=-8;i<=8;i++){
    const t=i*.267,x=Math.sin(t)*.086,z=-Math.cos(t)*.106;
    if(k===13&&Math.abs(i)<6)continue;
    const depth=k===11?.165:k===13?.228:.328;
    strand(i%4?hair:shine,[[x*.63,.162,z*.45],[x,.124,z],[x*1.08+(k===12?.017:0),.123-depth*.6,z*1.1],[x*.94,.119-depth,z-.011]], [.023,.029,.025,k===11?.012:.001])
   }
  }
 }
 function lineage(a,S){
  const {j,r,f,hair,skin}=a,{tube,loft,surface,orb}=S;
  const H='Head',gob=r==='goblin',ogre=r==='ogre';
  if(!gob&&!ogre)return;
  const shade=(hex,v)=>new Color(hex).multiplyScalar(v);
  const brass='#c58b47',ivory='#e0bd87';
  j.Head.scale.setScalar(gob?(f?1.46:1.52):(f?1.21:1.28));
  j.Head.scale.x*=gob?1.12:.94;
  j.neck_01.scale.y=gob?.91:.79;
  for(const sign of [-1,1]){
   const s=sign;
   if(gob){
    // Curved, recessed ear shell, both faces meet on the rolled edge.
    const ear=(u,v)=>{
     const h=Math.pow(1-u,.75),y=.072+u*(f?.118:.091)+.009*sin(pi*u);
     return [s*(.062+u*.155),y+h*(.046+.028*sin(pi*u))*(v*2-1),
       -.014-.092*u+h*.038*(1-sin(v*pi))]
    };
    surface(H,shade(skin,.84),14,8,(u,v)=>[...ear(u,v),.48+.54*v+.16*u],false,true);
    for(const edge of [0,1])tube(H,skin,Array.from({length:11},(_,i)=>ear(i/10,edge)),
        Array.from({length:11},(_,i)=>(1-i/10)*.013+.0004));
    tube(H,shade(skin,1.16),[ear(.08,.24),ear(.27,.48),ear(.67,.66)],[.012,.007,.001]);
    const [ex,ey,ez]=ear(.255,0);
    tube(H,brass,Array.from({length:15},(_,i)=>[ex+.007*sin(i*pi/7),ey-.011+.017*cos(i*pi/7),ez+.01*sin(i*pi/7)]),.0028);
    const by=f?.102:.118;
    tube(H,shade(hair,.64),[[s*.01,by-.006,.098],[s*.044,by+.012,.087],[s*.089,by+.022,.025]],[.005,.009,.0004]);
    // Side locks leave the eyes clear. Goggles only appear when equipped.
    if(f&&!a.hr)tube(H,hair,[[s*.068,.159,.047],[s*.085,.09,.059],[s*.079,.033,.061],[s*.093,-.031,.046]],[.017,.014,.009,.001]);
    if(a.slots[1]>=0){
     orb(H,'#593622',s*.042,.153,.076,.04,.035,.021);
     orb(H,brass,s*.042,.153,.091,.035,.032,.016);
     orb(H,'#24616a',s*.042,.153,.099,.029,.026,.012);
     tube(H,'#7cdae0',[[s*.021,.158,.109],[s*.032,.169,.11],[s*.055,.17,.107]],[.001,.003,.0003],true)
    }
   }else{
    const hx=f?.92:1;
    const horn=[[.062,.122,.001],[.097,.152,.006],[.135,.168,-.003],[.158,.201,-.028],[.162,.235,-.045],[.15,.266,-.055]];
    const path=horn.map(([x,y,z])=>[x*s*hx,y*hx+.01,z]);
    tube(H,'#63432d',path.slice(0,3),[.045,.041,.029],false,14);
    tube(H,ivory,path.slice(1),[.039,.031,.022,.011,.0004],false,14);
    tube(H,brass,[path[1],path[1].map((v,i)=>v*.73+path[2][i]*.27)],[.042,.04]);
    const y=f?.105:.122,z=f?.102:.115;
    tube(H,shade(skin,.83),[[s*.009,y,z],[s*.04,y+.013,z-.006],[s*.085,y+.022,.065]],[.009,.016,.005]);
    tube(H,hair,[[s*.012,y+.003,z+.01],[s*.041,y+.017,z+.008],[s*.082,y+.028,.071]],[.004,.007,.001]);
    const tx=(f?.043:.058)*s;
    tube(H,ivory,[[tx,.002,.102],[tx*1.06,.021,.135],[tx*1.18,.055,.15],[tx*1.24,f?.079:.105,.141]],[.018,.015,.01,.0006],false,11);
    if(f){if(!a.hr)tube(H,hair,[[s*.06,.1,.045],[s*.088,.057,.062],[s*.094,-.03,.078],[s*.112,-.129,.098]],[.021,.025,.016,.002])}
    else for(let i=0;i<3;i++)tube(H,hair,[[s*.018*i,-.01,.095],[s*.022*i,-.046,.097],[s*.018*i,-.102+i*.014,.113]],[.021,.02,.001]);
   }
  }
  if(gob){
   loft(H,skin,[[.039,.002,.004,0,.149],[.048,.014,.019,0,.14],[.058,.022,.031,0,.122],[.074,.016,.034,0,.107],[.1,.012,.017,0,.09],[.113,.002,.002,0,.08]],14);
   if(a.slots[1]>=0)tube(H,'#6a3923',[[-.062,.147,.085],[0,.145,.11],[.062,.147,.085]],.007)
  }else{
   // A wide jaw and a blunt nasal bridge distinguish the giant from an Orc.
   loft(H,skin,[[-.038,.015,.009,0,.064],[-.03,.05,.038,0,.066],[-.009,.071,.061,0,.066],[.016,.072,.059,0,.064],[.035,.062,.039,0,.055]]);
   loft(H,skin,[[.057,.02,.012,0,.117],[.067,.035,.027,0,.125],[.084,.029,.031,0,.12],[.118,.015,.016,0,.098],[.13,.002,.002,0,.082]]);
   if(a.slots[1]>=0)tube(H,brass,[[-.089,.151,.04],[-.052,.158,.089],[0,.148,.112],[.052,.158,.089],[.089,.151,.04]],.01)
  }
 }
 // Plate edges share the same contour as the lining. Inset flutes catch the
 // rim light even when no environment map is available in the current zone.
 function panels(a,S){
  const {f,r,job,slots}=a,{tube,orb,loft,surface,jewel}=S;
  const B='spine_03',P='spine_01',heavy=['warrior','reaper','shaman','cleric'].includes(job),
    wild=job==='druid'||job==='ranger',ogre=r==='ogre';
  const [,cloth,plate,gold,light]=orders[job];
  const dark=new Color(cloth).multiplyScalar(.36),edge=new Color(gold).multiplyScalar(.88);
  const steel=new Color(plate).lerp(new Color('#253346'),heavy?.46:.59);
  const line=(fn,n=12)=>Array.from({length:n+1},(_,i)=>fn(i/n));
  function border(b,c,fn,r=.004){tube(b,c,line(fn),r,false,6)}
  const cq=slots[3],sq=slots[2],rich=cq>=2;
  if(cq>=0){
   const contour=f?[
    [-.167,.105,.082,-.017],[-.131,.111,.101,-.014],[-.104,.127,.138,-.009],
    [-.077,.145,.165,-.003],[-.038,.154,.183,0],[.009,.156,.175,0],
    [.048,.156,.144,0],[.084,.158,.113,0],[.12,.153,.087,0],[.139,.115,.078,0]
   ]:[
    [-.18,.147,.11,-.01],[-.125,.165,.114,-.007],[-.078,.182,.124,0],
    [-.022,.195,.156,0],[.028,.2,.16,0],[.085,.207,.152,0],[.132,.2,.135,0],[.166,.146,.103,0]
   ];
   const at=(u,v,offset=0)=>{
    const k=v*(contour.length-1),i=Math.min(Math.floor(k),contour.length-2);
    const [y,w,z,d]=contour[i].map((q,m)=>q+(contour[i+1][m]-q)*(k-i));
    const t=u*1.48,l=Math.abs(u),cv=cos(t),arch=sin(pi*v);
    const lift=f?.032:.023;
    const relief=(f?.009:.006)*sin(2.65*pi*l)*arch+.006*Math.pow(1-l,10);
    return [(w+offset+(ogre?.014:0))*sin(t),y+(v-.43)*lift*l+lift*l*l,
      d+(z+offset+(ogre?(f?.034:.086)*(1-.67*v):0))*cv+relief]
   };
   const main=cq===0?new Color(cloth).lerp(new Color('#543727'),.32):heavy?steel:cloth;
   surface(B,main,36,20,(u,v)=>{
    const x=2*u-1;
    return [...at(x,v),.53+.91*v+.22*cos(15*x)+.23*cos(29*x)*sin(pi*v)]
   },false,true);
   for(const s of [-1,1]){
    const path=(v,u)=>at(s*u,v,.006);
    for(const h of [.02,.99])border(B,edge,u=>path(h,u),h>.5?.006:.003);
    const inlay=(u,h)=>path(h+.28*u-.069*sin(pi*u),u);
    for(const h of (heavy?[.14,.24,.62]:[.18,.6])){
     surface(B,h>.5?steel:dark,14,3,(u,v)=>[...inlay(u,h+.069*v),.62+.5*v],false,true);
     border(B,edge,u=>inlay(u,h+.06),.0036)
    }
    border(B,cq?edge:plate,v=>path(v,.145+.3*v+.065*sin(2*pi*v)),.003);
    for(let n=0;n<4;n++)orb(B,edge,...path(.31+.11*n,.73),.004,.004,.004,false,6);
    if(cq>=3){
     for(let i=0;i<3;i++){
      const engrave=u=>at(s*(.053+.39*u),.55-.096*i+.22*u-.068*sin(u*pi),.013);
      border(B,i===1?steel:edge,engrave,.004);
      if(cq===5&&i!==1)tube(B,light,line(engrave),.0028,true,6)
     }
    }
    for(let i=0;i<10;i++){
     const inset=v=>at(s*.89,.073+.06*i+.033*v,.008);
     tube(B,cq<=1?'#c69a73':edge,[inset(0),inset(1)],.0026,false,5)
    }
    if(rich)border(B,edge,v=>path(.48+.35*v,.46+.16*sin(v*pi)),.0036)
   }
   // Backplate and mantle. Taper each row to the waist and roll the
   // shoulder seams into the front panel so the armor reads from behind.
   const rear=(u,v,offset=0)=>{
    const a=u*1.69,crest=sin(pi*v);
    const w=(f?.111:.158)+(f?.071:.072)*v+.012*crest+(ogre?.02:0);
    const y=-(f?.167:.183)+v*(f?.32:.36)-.043*(u*u)*v+.035*(1-v)*u*u;
    const d=(f?.094:.114)+.052*crest-.021*v+(ogre?.014:0);
    return [w*sin(a),y,-(.022+d*cos(a)+offset+.007*cos(4*a)*crest)]
   };
   surface(B,main,32,14,(u,v)=>[...rear(u*2-1,v),.59+.71*v+.15*cos(30*u)],false,true);
   for(const s of [-1,1]){
    border(B,edge,u=>rear(s*u,.99,.004),.005);
    border(B,edge,u=>rear(s*u,.017,.003),.004);
    const wrap=[rear(s*.62,.929),[s*(f?.119:.153),f?.149:.17,-.041],
      [s*(f?.117:.155),f?.148:.167,.024],at(s*.62,.78)];
    tube(B,main,wrap,[.022,.024,.024,.02],false,9);
    tube(B,edge,wrap.map(([x,y,z])=>[x,y+.02,z]),.004);
    for(let i=0;i<(rich?3:2);i++){
     const v0=.22+i*.178;
     const rib=(u,v)=>rear(s*u,v0+.31*u+.107*v+.05*sin(pi*u),.009+.012*(1-v));
     surface(B,i===1?steel:main,16,5,(u,v)=>[...rib(u,v),.58+.65*v],false,true);
     border(B,edge,u=>rib(u,.08),.0047)
    }
    border(B,edge,t=>rear(s*(.105+.19*t*t),.04+.894*t,.023),.0033);
    for(let i=0;i<4;i++)orb(B,edge,...rear(s*.57,.26+.16*i,.021),.005,.005,.005,false,6)
   }
   const [rx,ry,rz]=rear(0,.588,.033);
   jewel(B,edge,rx,ry,rz,.042,.078,.016);
   jewel(B,rich?light:cloth,rx,ry,rz-.01,.027,.054,.013,rich);
   if(job==='ranger'&&a.tool==='bow'){
    const start=[-.134,-.189,-.174],end=[.128,.208,-.214];
    tube(B,'#4d322a',[start,end],[.054,.063],false,12);
    for(const t of [.04,.28,.74,.968]){
     const p=v=>start.map((n,i)=>n+(end[i]-n)*v);
     tube(B,edge,[p(t-.014),p(t+.014)],[.063,.065])
    }
    for(let i=0;i<5;i++){
     const h=.265+.024*(i%3),x=.146+i*.014,z=-.214+.031*cos(i*2);
     tube(B,'#c69a6e',[[x-.046,.171,z],[x,h,z]],.004);
     tube(B,cloth,[[x-.021,h-.039,z],[x,h,z]],[.014,.004])
    }
   }
   const [x,y,z]=at(0,.627,.01);
   jewel(B,dark,x,y,z,.049,.069,.017);
   jewel(B,edge,x,y,z+.009,.037,.056,.016);
   jewel(B,light,x,y,z+.019,.021,.035,.015,cq>=2);
   if(cq>=1){
    const w=(f?.108:.144)+(ogre?.025:0);
    for(let l=0;l<3;l++){
     const at=(u,v)=>[w*sin(u*1.42)*(1+.09*v),.058+l*.037+.034*v+.032*Math.abs(u),
       ((f?.109:.129)+(ogre?.061:0)+l*.002+.007*v)*cos(u*1.42)];
     surface(P,l===2?steel:dark,18,3,(u,v)=>[...at(2*u-1,v),.67+.65*v],false,true);
     border(P,edge,u=>at(2*u-1,.06),.0028)
    }
   }
  }
  for(const s of [-1,1]){
   if(sq>=0){
    const x=s*(f?.172:.218),z=f?-.027:-.015;
    const w=(f?.131:.161)*(heavy?1:.84)*(sq>=3?1:.91);
    const count=sq>=3?3:2;
    for(let i=0;i<count;i++){
     const y=(f?.03:.033)+i*.044;
     const shell=(u,v,pad=0)=>{
      const th=2*pi*u,c=cos(th),sn=sin(th);
      const outer=.5+.5*sn;
      const radius=w*(1-i*.076)*(1-.45*v*v-.51*v**6)+pad;
      return [x+s*(.009*(count-i)+sn*radius), y+.091*v+.06*outer-
       (.034*(1-v)*Math.abs(c)**6)+.018*sin(v*pi),z+c*radius*1.085]
     };
     surface(B,i%2?steel:cloth,32,9,(u,v)=>[...shell(u,v),.48+.85*v+.15*cos(12*pi*u)],false);
     for(const v of [.028,.22])tube(B,v<.1?edge:dark,line(u=>shell(u,v,.001),32),v<.1?.0065:.0035,false,6);
     if(i===count-1){
      orb(B,steel,x+s*.012,y+.116,z,w*.34,.018,w*.35);
      for(const v of [.0,.105,.215,.32,.44,.56,.68,.79,.895])
       border(B,edge,h=>shell(v,.035+.87*h,.002),.0035);
      for(const u of [.0625,.161,.267,.369,.5,.717,.901])
       orb(B,edge,...shell(u,.135,.004),.007,.007,.007,false,7);
      const p=shell(.01,.4);
      jewel(B,edge,p[0],p[1],p[2],.026,.047,.012);
      jewel(B,light,p[0],p[1],p[2]+.009,.014,.029,.008,sq>=3)
     }
    }
    if(sq>=2){
     const high=(wild?.245:heavy?.196:.205)+(sq===5?.068:0);
     if(sq===5)for(let i=0;i<3;i++){
      const tip=[x+s*(w+.069-.016*i),.315-.026*i,z-.052*i];
      const rim=[[x+s*w*.41,.183,z-.046*i],[x+s*w,.236,z-.047*i],tip];
      tube(B,edge,rim,[.024,.017,.0001],false,6);
      tube(B,light,rim.map(v=>[v[0],v[1],v[2]+.009]),[.009,.01,.0001],true,5)
     }
     for(let i=0;i<(sq>2?3:1);i++){
      const h=high-i*.017,k=z+.05-i*.055;
      const sail=(u,v)=>[x+s*(w*.16+.104*u*(1-v)+.138*v),.139+.045*u*(1-v)+v*(h-.032),k-.067*v+.034*sin(u*pi)*(1-v)];
      surface(B,wild?cloth:steel,6,9,(u,v)=>[...sail(u,v),.5+.59*v+.28*sin(pi*u)],false,true);
      for(const u of [0,.5,1])border(B,u===.5?plate:edge,v=>sail(u,v),u===.5?.005:.003);
      if(job==='druid'&&i===0)tube(B,'#dec099',[[x,.175,.01],[x+s*.074,.251,-.025],[x+s*.107,.329,-.051],[x+s*.084,.395,-.02]],[.025,.019,.012,.0003])
     }
    }
   }
   if(slots[5]>=0){
    const leg=s<0?'thigh_r':'thigh_l';
    for(let i=0;i<2;i++){
     const row=(u,v)=>{
      const t=u*2.08-.93,q=(f?.111:.119)+(ogre?.014:0)+.015*(1-v)+.008*i;
      return [s*(.016+q*cos(t)),.155+.085*v-.069*i+.051*cos(t*2.3),.031+q*sin(t)]
     };
     surface(leg,i?steel:cloth,16,5,(u,v)=>[...row(u,v),1.22-.67*v+.14*cos(18*u)],false,true);
     border(leg,edge,u=>row(u,1),.004)
    }
   }
  }
 }
 // Main axis is local +Z, origin at the center of the grip. Keep the metal
 // bevel, recessed fuller and sharpened edge separate from the leather wrap.
 function forgeWeapon(a,S){
  const {tube,orb,surface,jewel}=S,{tool,slots,design,job,j}=a;
  if(tool==='none')return;
  const [,cloth,plate,gold,light]=orders[job],grade=slots[0],fine=grade>=2,rare=grade>=3;
  const trim=fine?gold:'#ac8050',iron=grade?'#344455':'#444049',steel=fine?'#9eb4ca':'#879095',bright=fine?'#e1efff':'#c9ccbf';
  const wood=grade?'#422734':'#583721',w='focus',big=tool.startsWith('great'),dir=design%3;
  const knife=tool==='dagger',rune=tool==='runeblade',bone=tool==='bonestaff';
  const line=(n,fn)=>Array.from({length:n+1},(_,i)=>fn(i/n));
  const len=big?.335:knife?.129:.182;
  const size=(a.f?.92:1)*(a.r==='ogre'?.84:a.r==='goblin'?.9:1);
  j.focus.scale.setScalar(size);j.second.scale.setScalar(size);
  function grip(b){
   tube(b,wood,[[0,0,-len],[0,0,.13]],.02);
   const n=big?16:9;
   tube(b,'#82533a',line(n*6,u=>[.019*sin(u*n*pi*2),.019*cos(u*n*pi*2),-len+.014+u*(len+.087)]),.0034,false,5);
   for(const z of [-len,.11])tube(b,trim,[[0,0,z-.012],[0,0,z+.012]],[.026,.023]);
   orb(b,iron,0,0,-len-.015,.029,.03,.039);
   jewel(b,trim,0,0,-len-.032,.034,.034,.032)
  }
  function blade(b){
   grip(b);
   const length=(big?1.075:knife?.371:rune?.842:.695)+dir*.014;
   const wide=(big?.085:knife?.033:rune?.078:.051)*(1+grade*.036);
   const curl=knife?.045:dir===2?.032:0;
   const profile=(u,v,side)=>{
    const spine=(1-.26*v)*(1-Math.max(0,(v-.76)/.24));
    const scallop=(rune||big)?.18*Math.exp(-(((v-.12)/.057)**2))-.105*Math.exp(-(((v-.26)/.05)**2)):0;
    const breadth=wide*(spine+scallop);
    return [u*breadth+curl*v*v,side*(.18+.126*(1-Math.abs(u)))*breadth,.119+length*v]
   };
   const bands=[[-1,-.716,bright,.19,1],[-.716,-.18,steel,1,1.1],[-.18,.18,iron,1.09,1.09],[.18,.716,steel,1.1,1],[.716,1,bright,1,.19]];
   for(const side of [-1,1]){
    for(const [u0,u1,c,h0,h1] of bands){
     surface(b,c,2,23,(u,v)=>{
      const [x,y,z]=profile(u0+(u1-u0)*u,v,side);
      return [x,y*(h0+(h1-h0)*u),z,.77+.23*v+.19*u+.075*sin(11*v)]
     },false,true)
    }
    if(grade>=4)for(const hand of [-1,1]){
     const path=line(18,t=>{
      const [x,y,z]=profile(hand*(.34+.145*sin(t*4*pi)),.048+.728*t,side);
      return [x,y*1.14,z]
     });
     tube(b,grade===5?light:trim,path,big?.004:.0025,grade===5,5)
    }
    if(rare||rune)for(let i=0;i<6;i++){
     const q=.11+i*.085;
     tube(b,light,[-.19,.065,-.06,.21].map((u,n)=>{
      const [x,y,z]=profile(u,q+.017*n,side);return [x,y*1.29,z]
     }),.0029,true,6)
    }
   }
   for(const s of [-1,1]){
    const span=knife?.088:big?.209:.154;
    const curve=u=>[s*span*u,0,.119+(rune?.089:dir===1?-.054:.051)*u*u-.019*sin(pi*u)];
    tube(b,iron,line(9,curve),line(9,u=>.031-.022*u+.004*cos(7*u)),false,8);
    for(const side of [-1,1])tube(b,trim,line(9,u=>{
     const [x,,z]=curve(u);return [x,side*(.029-.02*u),z]
    }),.005,false,6);
    jewel(b,trim,...curve(.97),.014,.015,.03);
    jewel(b,trim,0,s*.02,.138,.048,.022,.073);
    jewel(b,rare||rune?light:cloth,0,s*.035,.142,.029,.013,.044,rare||rune)
   }
  }
  if(['dagger','sword','runeblade','greatsword'].includes(tool)){
   blade(w);if(knife)blade('second');return
  }
  if(tool==='bow'){
   const b='second';
   for(const s of [-1,1]){
    const limb=u=>[0,.151*(1-cos(pi*u))*.5-.046*Math.sin(2*pi*u)-.113*u**8,s*(.055+.615*u)];
    tube(b,wood,line(20,limb),line(20,u=>.017+.016*sin(pi*u)-.011*u),false,10);
    for(const side of [-1,1])tube(b,trim,line(20,u=>{
     const [x,y,z]=limb(u);return [x+side*(.015+.014*sin(pi*u)-.009*u),y,z]
    }),.0047,false,6);
    for(const u of [.1,.48,.8])jewel(b,trim,...limb(u),.031,.042,.054);
    if(fine)jewel(b,light,...limb(.48),.034,.021,.031,rare)
   }
   tube(b,wood,[[0,0,-.11],[0,0,.11]],.023);
   // A separate string allows its center to follow the other hand.
   j.string=new T.Group();j.second.add(j.string);
   for(const s of [-1,1])tube('string','#d9c9a1',[[0,.038,s*.67],[0,.185,0]],.0023,false,5);
   j.arrow=new T.Group();j.second.add(j.arrow);
   tube('arrow','#c69c6b',[[0,0,0],[0,0,.85]],.007,false,6);
   jewel('arrow',steel,0,0,.85,.024,.01,.062);
   for(const s of [-1,1])tube('arrow',cloth,[[0,0,0],[s*.011,0,.036],[0,0,.118]],[.007,.015,.001]);
   return
  }
  grip(w);
  const axe=tool==='axe'||tool==='greataxe',mace=tool==='mace';
  const end=axe?(big?.835:.516):mace?.48:.755;
  const shaft=tool==='wood'?'#764833':wood;
  const curve=u=>[tool==='wood'?.025*sin(10*u):0,0,-(axe||mace?len:.694)+(end+(axe||mace?len:.694))*u];
  tube(w,shaft,line(21,curve),line(21,u=>.019+.005*cos(u*4*pi)+.006*u),false,10);
  for(const u of [.005,.18,.85,.91,.98]){
   const [x,y,z]=curve(u);tube(w,trim,[[x,y,z-.013],[x,y,z+.013]],[.032,.035])
  }
  if(axe){
   const reach=big?.252:.192;
   for(const s of [-1,1]){
    if(s<0&&!big){
     tube(w,iron,[[0,0,end-.04],[-.063,0,end-.021],[-.114,0,end+.03]],[.051,.038,.001],false,7);continue
    }
    const fan=(u,v,side)=>{
     const x=reach*(u+.084*sin(pi*v));
     return [s*x,side*(.031*(1-u**5)+.003),end-.063+(v-.5)*(.104+u**2*reach*1.35)-.061*u+.032*sin(2*pi*u)]
    };
    for(const side of [-1,1]){
     for(const [l,h,c]of [[0,.28,iron],[.28,.76,steel],[.76,.82,trim],[.82,1,bright]])
      surface(w,c,6,12,(u,v)=>[...fan(l+u*(h-l),v,side),.66+.41*v+.12*cos(u*pi)],false,true);
     tube(w,trim,line(15,u=>fan(u,.88,side)),.005);
     jewel(w,light,s*.069,side*.033,end-.044,.026,.009,.041,rare)
    }
    for(const v of [0,1])surface(w,iron,14,1,(u,h)=>fan(u,v,h*2-1),false,true)
   }
   tube(w,trim,[[0,0,end-.119],[0,0,end+.014],[0,0,end+.086]],[.042,.046,.001]);return
  }
  if(mace){
   tube(w,iron,[[0,0,end-.123],[0,0,end+.063]],.067);
   for(let k=0;k<8;k++){
    const t=k*pi/4;
    tube(w,k%2?trim:steel,[[0,0,end-.14],[.079*cos(t),.079*sin(t),end-.064],[.094*cos(t),.094*sin(t),end+.022],[0,0,end+.082]],[.009,.034,.043,.008],false,6)
   }
   jewel(w,light,0,0,end+.093,.034,.034,.052,fine);return
  }
  const thorn=tool==='wood',shade=tool==='dark';
  const horn=bone?'#dec5a0':thorn?'#917047':shade?'#623346':trim;
  for(const s of [-1,1]){
   const p=[[0,0,end-.103],[.081*s,.004,end],[s*(thorn?.14:.112),0,end+.092],
      [s*(shade?.14:.079),-.02,end+.173],[s*(bone?.107:.034),0,end+(thorn?.255:.217)]];
   tube(w,horn,p,[.034,.028,.022,.016,.0003],false,9);
   tube(w,trim,p.map(([x,y,z])=>[x,y-.019,z]),[.006,.006,.006,.004,.0002]);
   if(thorn||bone||shade)tube(w,horn,[p[1],[s*.136,0,end+.033],[s*.192,0,end+(shade?.002:.129)]],[.023,.014,.0005]);
   if(thorn)for(const u of [.019,.072])jewel(w,'#76a756',s*(.131+u*.39),0,end+u,.048,.016,.06);
   if(fine)tube(w,trim,[p[1],[0,.024*s,end+.162],p[3]],[.012,.009,.004])
  }
  if(bone){
   orb(w,horn,0,0,end+.096,.081,.065,.077);
   for(const s of [-1,1])orb(w,light,s*.03,-.056,end+.094,.017,.012,.018,true);
   for(let i=-2;i<=2;i++)tube(w,horn,[[i*.017,-.038,end+.075],[i*.016,-.048,end+.018]],[.01,.006])
  }else{
   jewel(w,light,0,0,end+.096,.054,.051,.104,true);
   for(let i=0;i<4;i++)jewel(w,trim,cos(i*pi/2)*.043,sin(i*pi/2)*.043,end+.048,.015,.015,.059)
  }
 }
 function makeShield(a,S){
  const {surface,tube,jewel,orb}=S,j=a.j;
  j.guard=new T.Group();j.hand_l.add(j.guard);
  j.guard.position.set(.052,.047,.016);
  j.guard.scale.setScalar((a.f?.88:1)*(a.r==='ogre'?.86:1));
  const [,cloth,plate,gold,light]=orders[a.job];
  const p=(t,r,d=0)=>[.274*sin(t)*r*(1-.25*Math.max(0,-cos(t))),(.337*cos(t)-.084*Math.max(0,-(cos(t)**7)))*r,.069*(1-r*r)+d];
  for(const [from,to,c]of [[.001,.66,cloth],[.66,.71,gold],[.71,.91,plate],[.91,.98,gold],[.98,1,'#282633']])
   surface('guard',c,32,4,(u,v)=>[...p(u*2*pi,from+(to-from)*v),.79+.18*cos(4*pi*u)+.15*sin(pi*v)]);
  for(let i=0;i<16;i++){
   const t=i*pi/8;
   orb('guard',gold,...p(t,.817,.003),.01,.01,.011,false,7);
   if(i%2===0)tube('guard',gold,[p(t,.045,.006),p(t,.34,.011),p(t,.7,.004)],[.038,.016,.002],false,7)
  }
  jewel('guard',gold,0,0,.085,.082,.123,.034);
  jewel('guard',light,0,0,.102,.057,.093,.024,a.slots[0]>=3)
 }
 // All rotations and IK distances below are in rig space. A parent's world
 // scale (notably the Ogre's width) must never skew a wrist or planted foot.
 const rightAxis=new V(1,0,0),upAxis=new V(0,1,0),frontAxis=new V(0,0,1);
 const unit=x=>Math.min(1,Math.max(0,x));
 function basis(a,b,out){
  out.identity();
  for(let n=b;n&&n!==a.root;n=n.parent)out.premultiply(n.quaternion);
  return out
 }
 function faceJoint(a,b,rot){
  b.quaternion.copy(basis(a,b.parent,a.inv).invert()).multiply(rot)
 }
 function pointArm(a,b,x,y,z){
  const desired=a.direction.set(x,y,z).normalize().applyQuaternion(basis(a,b.parent,a.inv).invert());
  const prev=a.oldDir.copy(upAxis).applyQuaternion(b.quaternion);
  b.quaternion.premultiply(a.turn.setFromUnitVectors(prev,desired))
 }
 // Cache the skinned sole's lowest samples in heel, midfoot and toe bands.
 // Convert weighted bone positions back into the local frame for sloped
 // poses and nonuniform race scales. The gameplay capsule never moves here.
 function contactPoints(mesh){
  const {position,skinIndex,skinWeight}=mesh.geometry.attributes;
  const bands=new Map(),base=new V(),morph=mesh.geometry.morphAttributes.position?.[0];
  for(let i=0;i<position.count;i++){
   base.fromBufferAttribute(position,i);
   if(base.y>.05)continue;
   if(morph)base.addScaledVector(new V().fromBufferAttribute(morph,i),mesh.morphTargetInfluences[0]);
   const key=(base.x<0?'r':'l')+Math.floor(base.z*18);
   if(bands.has(key)&&bands.get(key).y<=base.y)continue;
   const parts=[];
   for(let k=0;k<4;k++){
    const w=skinWeight.getComponent(i,k);if(!w)continue;
    const b=skinIndex.getComponent(i,k);
    parts.push([mesh.skeleton.bones[b],base.clone().applyMatrix4(mesh.bindMatrix).applyMatrix4(mesh.skeleton.boneInverses[b]),w])
   }
   bands.set(key,{y:base.y,parts})
  }
  return [...bands.values()]
 }
 function soleHeight(a){
  a.top.updateWorldMatrix(true,false);
  a.inverse.copy(a.top.matrixWorld).invert();
  for(const leg of a.steps)leg.foot.updateWorldMatrix(true,true);
  let low=Infinity;
  for(const sample of a.soles){
   let y=0;
   for(const [bone,point,w] of sample.parts)
    y+=w*a.floor.copy(point).applyMatrix4(bone.matrixWorld).applyMatrix4(a.inverse).y;
   low=Math.min(low,y)
  }
  return low
 }
 // Width factors in the game's distance-based walkPh calculation.
 const strideWidth={human:1,orc:1.12,dwarf:1.18,nelf:.95,emberelf:.94,undead:.9,ogre:1.42,goblin:.88,lumari:1.06,hornkin:1.26,worgaen:1.1};
 // Strike time runs from wind-up through contact to the original stance.
 // All directions here are in actor space. Damage and cooldowns stay in the game.
 const ease=(lo,hi,x)=>{const p=unit((x-lo)/(hi-lo));return p*p*(3-2*p)};
 function combatMotion(a,o){
  const {tool,j}=a;
  const phase=1-unit(o.atk||0),great=tool.startsWith('great'),blade=tool==='sword'||tool==='runeblade';
  const staff=['staff','wood','dark','bonestaff','firestaff'].includes(tool);
  const bow=tool==='bow',knife=tool==='dagger',axe=tool==='axe'||tool==='greataxe';
  const x=a.motion;
  x.swing=x.l=x.r=x.flare=x.guard=x.release=0;
  const draw=unit(o.bowD||o.cast||0),powered=o.charging?(.35+.65*unit(o.charge||0)):unit(o.cast||0);
  if(bow){
   x.release=unit(o.release||0);
   const tension=Math.max(draw,x.release*.93);
   if(tension){
    j.spine_03.rotateY(-.13*tension);
    j.Head.rotateY(.13*tension);
    if(x.release){
     pointArm(a,j.upperarm_l,.22,-1+tension,.18+.83*tension);
     pointArm(a,j.lowerarm_l,.05,-1+tension,.5+.5*tension);
     pointArm(a,j.upperarm_r,-.42-.5*tension,-1+1.12*tension,-.16-.44*tension);
     pointArm(a,j.lowerarm_r,-.09+1.16*tension,-.89+1.16*tension,.31+.13*tension)
    }
   }
   x.flare=draw;return
  }
  const spell=powered>0;
  if(!o.atk&&!spell&&!o.block)return;
  const up=great?.325:knife?.15:.23,hit=great?.585:.485;
  const drive=ease(0,up,phase)*(1-ease(.68,1,phase)),through=ease(up,.69,phase);
  const impact=Math.sin(pi*ease(up-.04,.76,phase));
  const recoil=Math.sin(pi*ease(hit,.94,phase));
  const strength=spell?powered:drive;
  const sign=(o.variant&1)&&blade?-1:1;
  const twist=spell?-.27*strength:strength*(.49-1.07*through)*sign;
  const lean=spell?-.067*strength:strength*(-.125+.24*through)+.078*impact;
  const power=unit(o.block?1:strength);
  x.swing=through;x.flare=spell?powered:impact;x.guard=o.block?1:drive;
  j.spine_01.rotateY(twist*.25);j.spine_02.rotateY(twist*.33);
  j.spine_03.rotateY(twist*.42);j.spine_03.rotateX(lean);
  j.neck_01.rotateY(-twist*.45);j.Head.rotateY(-twist*.45);j.Head.rotateX(-lean*.67);
  const direct=(b,weight,X,Y,Z)=>{
   if(weight<=0)return;
   const q=a.from.copy(b.quaternion);pointArm(a,b,X,Y,Z);b.quaternion.slerp(q,1-weight)
  };
  const arm=(main,weight,x1,y1,z1,x2,y2,z2)=>{
   const s=main?'r':'l';
   direct(j['upperarm_'+s],weight,x1,y1,z1);direct(j['lowerarm_'+s],weight,x2,y2,z2)
  };
  if(spell||staff){
   const charge=spell?powered:drive,launch=spell?(o.charging?0:1-powered):through;
   arm(true,charge,-.59,-.78+.61*launch,.12+.53*launch,-.14,.31-.34*launch,.85);
   arm(false,charge,.52,.02,.89,-.13,.55-.52*launch,.93);
   x.r=charge;x.aim.set(-.29+.26*launch,.98-.67*launch,.19+.83*launch);
   x.roll=.17;return
  }
  if(great){
   // Both hands use the same target axis. The off hand is one grip below
   // the leading hand. Reduce reach at the elbow limit on short rigs.
   if(strength)pairedGrip(a,strength,through,impact,axe);
   return
  }
  if(knife){
   const slash=(main,p)=>{
    const s=main?-1:1,w=ease(0,.24,p)*(1-ease(.58,1,p)),cross=ease(.19,.79,p);
    arm(main,w,s*(.88-1.29*cross),-.27+.33*cross,-.46+1.46*cross,
       s*(.38-1.09*cross),.61-.82*cross,.57+.67*Math.sin(pi*cross));
    const goal=main?x.aim:x.other;goal.set(s*(.93-1.59*cross),.27-.54*cross,.5+.61*Math.sin(pi*cross));
    if(main)x.r=w;else x.l=w
   };
   const first=!(o.variant&1);
   slash(first,unit(phase/.67));slash(!first,unit((phase-.31)/.69));
   x.roll=.92;return
  }
  if(blade){
   const wide=tool==='runeblade'?1.19:1;
   arm(true,strength,-.18-sign*(.69-1.15*through),-.18+.23*impact,
       -.39+1.34*through+.55*impact,-sign*(.69-1.25*through),.48-.79*through,.62+.58*impact);
   x.aim.set(-sign*wide*(1-1.94*through),.78-1.15*through,.08+1.29*impact+.29*through);
   x.roll=.21+.49*through
  }else{
   const y=axe?.85:1;
   arm(true,strength,-.46+.55*through,y-1.32*through,-.22+1.18*through+.36*impact,
     -.21+.33*through,.91-1.18*through,.12+1.12*impact+.58*through);
   x.aim.set(axe?-.67+.99*through:-.18+.27*through,1-1.73*through+.09*recoil,
        -.28+.89*through+1.22*impact);
   x.roll=axe?-.93:.41
  }
  x.r=strength;
  if(a.shield)arm(false,power,.25,-.86,.56,-.52,.66,.78);
  else arm(false,power,.55,-.94,-.45+.36*through,-.42,-.44,.75)
 }
 function pairedGrip(a,weight,travel,impact,axe){
  const {j,ik}=a;
  const dir=ik.dir.set(axe?-.56+.74*travel:-.91+1.54*travel,
    1.07-(axe?1.63:1.28)*travel,-.39+.87*travel+1.09*impact).normalize();
  // Resolve grip in unscaled root space, preserving the original hand
  // pose in the transition into and out of a strike.
  a.root.updateWorldMatrix(true,false);
  ik.inv.copy(a.root.matrixWorld).invert();
  const local=(b,p)=>{b.updateWorldMatrix(true,false);return p.setFromMatrixPosition(b.matrixWorld).applyMatrix4(ik.inv)};
  const mid=ik.mid.copy(local(j.upperarm_r,ik.R)).lerp(local(j.upperarm_l,ik.L),.5);
  mid.x+=-.134+.24*travel;mid.y+=.277-.43*travel;mid.z+=.193+.183*impact+.105*travel;
  const gap=.087*j.focus.scale.x;
  for(const side of [-1,1]){
   const hand=side<0?j.hand_r:j.hand_l,up=side<0?j.upperarm_r:j.upperarm_l;
   const low=side<0?j.lowerarm_r:j.lowerarm_l,grip=side<0?j.focus:j.second;
   const pt=side<0?ik.R:ik.L;
   const axis=ik.axis.set(0,1,0),q=ik.q.setFromUnitVectors(axis,ik.fist.set(side*.16,-.11,.96).normalize());
   const socket=ik.offset.copy(grip.position).multiply(hand.scale).applyQuaternion(q);
   const goal=ik.goal.copy(mid).addScaledVector(dir,-side*gap).sub(socket).sub(pt);
   const L=low.position.length(),D=hand.position.length(),len=Math.min(L+D-.002,Math.max(.085,goal.length()));
   goal.normalize();
   const pole=ik.pole.set(side*.95,-.53,-.57);
   pole.addScaledVector(goal,-pole.dot(goal)).normalize();
   const h=(L*L+len*len-D*D)/(2*len);
   const elbow=ik.elbow.copy(goal).multiplyScalar(h).addScaledVector(pole,Math.sqrt(Math.max(0,L*L-h*h)));
   const wrist=ik.wrist.copy(goal).multiplyScalar(len).sub(elbow);
   for(const b of [up,low,hand]){
    const old=a.from.copy(b.quaternion);
    if(b===hand)faceJoint(a,b,q);
    else{const d=b===up?elbow:wrist;pointArm(a,b,d.x,d.y,d.z)}
    b.quaternion.slerp(old,1-weight)
   }
  }
 }
 function combatSetup(a){
  a.from=new Q();
  a.motion={aim:new V(),other:new V(),swing:0,flare:0,r:0,l:0};
  a.ik={inv:new T.Matrix4(),q:new Q()};
  for(const key of ['dir','R','L','mid','pole','axis','offset','fist','goal','elbow','wrist'])a.ik[key]=new V();
  a.gems=[];
  a.pivot.traverse(n=>{if(n.name.startsWith('Regalia_')&&n.material?.isMeshBasicMaterial)a.gems.push(n.material)})
 }

 function strideRig(a,o,m,w,t){
  const {j,tool,f,r}=a,gob=r==='goblin',ogre=r==='ogre';
  const jump=unit(o.air||0),amount=m*(1-jump),active=amount*amount*(3-2*amount);
  const turn=(o.strafe||0)*active,wide=ogre?.146:gob?.108:f?.109:.13;
  const run=ease(.15,1,o.run||0)*active;
  const drift=sin(w)*active,lift=cos(w)*active;
  const carry=tool.startsWith('great'),archer=tool==='bow',draw=archer?unit(o.bowD||o.cast||0):0;
  const staff=['staff','dark','wood','bonestaff','firestaff'].includes(tool);
  const rot=a.rot,temp=a.temp;
  // Start in a relaxed stance. Let the legs turn into a strafe without
  // changing the direction of the player's aim or the camera.
  const roll=(f?.049:.034)*drift+.013*sin(2.32*t)*(1-active);
  const hipYaw=turn*.38-(.138+.035*run)*lift+.06*(1-active);
  j.pelvis.position.copy(a.hip);
  j.pelvis.position.x=.026*drift+.008*sin(t*1.7)*(1-active);
  j.pelvis.position.y+=.014*active;
  rot.setFromAxisAngle(upAxis,hipYaw).multiply(temp.setFromAxisAngle(rightAxis,f?.211:.127));
  rot.multiply(temp.setFromAxisAngle(frontAxis,roll));
  faceJoint(a,j.pelvis,rot);
  faceJoint(a,j.spine_01,rot.setFromAxisAngle(upAxis,.17*turn-.04*lift).multiply(temp.setFromAxisAngle(rightAxis,.035+.062*active)));
  const twist=(.114+.095*run)*lift+.062*turn+.025*sin(t*1.64)-.26*draw;
  const lean=(ogre?.118:gob?.082:r==='worgaen'?.123:.017)+.063*active+.145*run+.009*sin(2.4*t);
  faceJoint(a,j.spine_02,rot.setFromAxisAngle(upAxis,twist*.64).multiply(temp.setFromAxisAngle(rightAxis,lean*.67)));
  faceJoint(a,j.spine_03,rot.setFromAxisAngle(upAxis,twist).multiply(temp.setFromAxisAngle(rightAxis,lean)).multiply(temp.setFromAxisAngle(frontAxis,-roll*.84)));
  faceJoint(a,j.neck_01,rot.setFromAxisAngle(upAxis,twist*.46).multiply(temp.setFromAxisAngle(rightAxis,lean+.075)));
  faceJoint(a,j.Head,rot.setFromAxisAngle(upAxis,.026*lift+.04*sin(t*.91)+(o.look||0)).multiply(temp.setFromAxisAngle(rightAxis,(ogre?.145:gob?.106:.074)+.014*cos(2*w)*active)));
  const scale=j.thigh_l.scale.y,L=j.calf_l.position.length()*scale,D=j.foot_l.position.length()*scale;
  const reach=L+D,half=(gob?.445:ogre?.402:.432)*reach;
  const crouch=(ogre?.048:.032)+.087*active*cos(w)**2;
  const distance=pi*strideWidth[r]/(3.24*races[r][2]*a.root.scale.z);
  const gain=Math.min(.9,Math.max(-.48,distance/half-2));
  const legs=a.steps;
  let floor=reach-crouch-j.thigh_l.position.y;
  for(let index=0;index<2;index++){
   const sign=index?1:-1,k=legs[index];
   const u=((w/pi+index+1)%2+2)%2;
   // Constant ground speed in stance, smooth forward recovery after toe-off.
   const v=Math.max(0,u-1),swing=sin(pi*v),pass=sin(pi*u);
   const stroke=u<=1?1-2*u+gain*u*(1-u)*(1-2*u):
      -1-2*v+12*v*v-8*v*v*v+gain*v*(1-v)*(1-2*v);
   const advance=(1-active)*sign*.052+active*half*stroke+sign*.172*jump;
   const heelRise=(.144+.126*run)*swing*swing*active+.013*active*(1-pass*pass)+jump*(index?.17:.049);
   k.recovery=swing*swing;k.pitch=active*(.42*sin(2*pi*v)*swing-.14*cos(pi*u)**3)+.29*jump;
   k.yaw=turn+sign*(.111-.073*active);
   const hip=k.offset.copy(k.thigh.position).applyQuaternion(basis(a,j.pelvis,temp));
   const offset=sign*(wide-.031*active);
   k.dx=offset*cos(turn)+advance*sin(turn)-hip.x-j.pelvis.position.x;
   k.dz=advance*cos(turn)-offset*sin(turn)-hip.z;
   k.raise=heelRise-hip.y;
   floor=Math.min(floor,Math.sqrt(Math.max(.01,reach*reach-.0016-k.dx*k.dx-k.dz*k.dz))+k.raise)
  }
  for(const k of legs){
   const down=floor-k.raise;
   const dist=Math.hypot(k.dx,down,k.dz);
   const vec=a.direction.set(k.dx,-down,k.dz).normalize();
   const knee=a.oldDir.set(sin(k.yaw),0,cos(k.yaw));
   knee.addScaledVector(vec,-vec.dot(knee)).normalize();
   const along=(L*L+dist*dist-D*D)/(2*dist),height=Math.sqrt(Math.max(0,L*L-along*along));
   const u=k.offset.copy(vec).multiplyScalar(along).addScaledVector(knee,height);
   const frame=(b,direction)=>{
    rot.setFromAxisAngle(upAxis,k.yaw).multiply(temp.setFromAxisAngle(rightAxis,pi));
    rot.premultiply(a.turn.setFromUnitVectors(a.down,direction.normalize()));
    faceJoint(a,b,rot)
   };
   vec.multiplyScalar(dist).sub(u);
   frame(k.thigh,u);frame(k.calf,vec);
   rot.setFromAxisAngle(upAxis,k.yaw).multiply(temp.setFromAxisAngle(rightAxis,(f?1.937:1.971)+k.pitch));
   faceJoint(a,k.foot,rot);
   if(k.toes)k.toes.quaternion.copy(k.bind).multiply(temp.setFromAxisAngle(rightAxis,-.22*active*(k.recovery||0)));
   const side=k.sign,main=side<0;
   let swingArm=-side*((.385+.31*run)*lift+.083*drift);
   if((main&&staff)||(!main&&a.shield)||archer)swingArm*=.45;
   const reachOut=f?.36:.312;
   pointArm(a,k.upper,side*reachOut,-1,-.14+swingArm);
   pointArm(a,k.lower,side*.115,-.94+.655*run,.35+.38*run+swingArm+(main&&staff?.32:0));
   if(carry){
    pointArm(a,k.upper,side*.125,-.98,.24+.052*drift);
    pointArm(a,k.lower,-side*.185,main?-.14:-.887,.9)
   }
   if(draw){
    const blend=ease(0,.46,draw);
    const reach=(bone,x,y,z)=>{
     const from=a.from.copy(bone.quaternion);pointArm(a,bone,x,y,z);bone.quaternion.slerp(from,1-blend)
    };
    if(!main){
     reach(k.upper,.31,-.93+draw,.04+.9*draw);
     reach(k.lower,.08,-.92+.92*draw,.4+.6*draw)
    }else{
     reach(k.upper,-.35-.52*draw,-1+1.04*draw,-.17-.15*draw);
     reach(k.lower,-.11+1.15*draw,-.91+1.1*draw,.35+.14*draw)
    }
   }
  }
 }
 function profile(a,S){
  const {j,f,r,skin,hair,eye}=a,{loft,tube,jewel,orb}=S,H='Head',p='pelvis';
  const beast=r==='hornkin'||r==='worgaen',wolf=r==='worgaen',gob=r==='goblin',ogre=r==='ogre',dwarf=r==='dwarf';
  j.Head.scale.setScalar(races[r][4]);if(gob||ogre)j.Head.scale.x*=1.1;
  if(gob||ogre||beast)j.neck_01.scale.y=ogre?.87:.94;
  if(beast){
   const muzzle=wolf?'#908996':'#b78158',nose='#231c2a',mane=hair;
   orb(H,skin,0,.075,.01,.121,.144,.135);orb(H,muzzle,0,.035,.136,wolf?.07:.103,.065,.11);
   orb(H,nose,0,.06,.224,wolf?.038:.071,.027,.027);
   tube(H,nose,[[-.065,.014,.159],[-.045,.021,.202],[0,.011,.244],[.045,.021,.202],[.065,.014,.159]],.006);
   for(let i=-2;i<=2;i++){
    const x=i*.027;
    tube(H,mane,[[x,.173,.007],[x,.216,.014],[x+.031,.243-.011*Math.abs(i),-.082],[x+.041,.23,-.136]],[.037,.023,.013,.0004])
   }
   if(!wolf)tube(H,'#f9ce75',Array.from({length:17},(_,i)=>[.034*sin(i*pi/8),.014+.034*cos(i*pi/8),.26]),.006);
   else tube(H,skin,[[0,.132,.089],[0,.092,.152],[0,.061,.207]],[.033,.04,.021]);
   for(const s of [-1,1]){
    orb(H,'#110f16',s*(wolf?.016:.035),.066,.246,.009,.009,.005);
    if(wolf){
     tube(H,'#f3ddb3',[[s*.041,.028,.214],[s*.042,-.011,.219]],[.009,.001]);
     tube(H,'#9a5865',[[s*.082,.158,.05],[s*.099,.186,.043],[s*.12,.247,-.031]],[.017,.015,.001]);
    }else tube(H,skin,[[s*.079,.112,0],[s*.141,.11,-.031],[s*.189,.089,-.055]],[.026,.032,.002]);
    orb(H,nose,s*.052,.107,.119,.035,.024,.014);
    orb(H,eye,s*.052,.105,.133,.023,.011,.005,true);
    tube(H,mane,[[s*.017,.113,.143],[s*.06,.132,.123],[s*.113,.15,.054]],[.011,.023,.002]);
    if(wolf)tube(H,skin,[[s*.075,.118,.004],[s*.098,.179,.002],[s*.129,.273,-.06]],[.057,.048,.001]);
    else tube(H,'#f6e1b8',[[s*.077,.145,0],[s*.18,.155,.01],[s*.227,.196,.034],[s*.253,.272,.029]],[.056,.04,.025,.001]);
    for(let i=0;i<6;i++)tube(H,i%2?skin:mane,[[s*.065,.126-i*.026,-.014],[s*.115,.1-i*.032,-.035],[s*(.176-.014*i),.079-i*.039,-.099]],[.048,.042,.001]);
    tube(H,mane,[[s*.075,.086,.083],[s*.117,.038,.056],[s*.148,-.01,.04]],[.031,.037,.001]);
    for(let k=0;k<4;k++){
     const h=.017*k;
     tube(H,mane,[[s*.061,.059-h,.045],[s*(.086+h*.21),-.001-h,.062],[s*(.097+h*.34),-.048-h*1.25,.065]],[.028,.023,.001])
    }
    if(!wolf)tube(H,hair,[[s*.044,-.003,.1],[s*.04,-.07,.111],[s*.024,-.146,.159]],[.045,.036,.001]);
   }
  }
  lineage(a,S);coiffure(a,S);
  if(dwarf&&!f)for(let s=-3;s<=3;s++){
   const x=s*.017,y=-.177+Math.abs(s)*.026;
   tube(H,hair,[[x,.032,.091],[x*1.13,-.038,.105],[x*.82,y,.153],[x*.78,y-.032,.163]],[.023,.028,.014,.001]);
   if(s%2===0)orb(H,'#e2ad5b',x*.855,y+.013,.147,.019,.012,.02)
  }
  if(!a.hr&&['human','dwarf','undead'].includes(r))for(const s of [-1,1]){
   tube(H,hair,[[s*.043,.147,.046],[s*.078,.126,.012],[s*.082,.072,-.003],[s*.074,.034,.019]],[.037,.029,.018,.001])
  }
  if(r==='lumari'){
   for(const s of [-1,1]){
    tube(H,'#c0daff',[[s*.072,.129,-.024],[s*.126,.145,-.046],[s*.166,.182,-.105],[s*.139,.245,-.16]],[.044,.035,.026,.002]);
    tube(H,skin,[[s*.065,.057,.016],[s*.103,-.03,.05],[s*.089,-.13,.093],[s*.11,-.176,.097]],[.014,.013,.008,.001])
   }
   tube(p,skin,[[0,.01,-.089],[0,-.1,-.29],[.08,-.42,-.43],[.234,-.637,-.57],[.29,-.55,-.707]],[.057,.049,.032,.024,.013]);
   jewel(p,eye,.29,-.531,-.71,.039,.083,.039,true)
  }
 }
 function equip(a,S){
  const {j,f,r,job,slots}=a,{loft,tube,jewel,surface}=S;
  const B='spine_03',P='spine_01',H='Head', [,cloth,plate,gold,light]=orders[job];
  const magic=['mage','warlock','necro','cleric'].includes(job),thorn=job==='druid';
  const d=f?.84:1,elite=slots[3]>=3;
  function stone(b,x,y,z,w,h,t){
   jewel(b,gold,x,y,z,w,h,t);
   jewel(b,light,x,y,z+t*.56,w*.62,h*.63,t*.88,true)
  }
  panels(a,S);
  if(slots[3]>=0){
   const z=(f?.145:.178),v=f?-.082:-.108;
   if(elite){
    for(let i=0;i<3;i++)jewel(B,gold,0,v-.039*i,z-.037,.016,.023,.009);
    const len=magic?.84:thorn?.57:.41;
    for(const s of [-1,1]){
     const trail=(u,v)=>[s*((.009+u*.174)*d*(1+.23*v)+.012*v),.052-len*v+.11*u*v,-.142-.149*v+.031*cos(u*pi*2)*v];
     surface(P,cloth,11,12,(u,v)=>[...trail(u,v),.7+.22*cos(u*6*pi)+.2*(1-v)],false,true);
     for(const q of [0,1])tube(P,gold,Array.from({length:9},(_,i)=>trail(q,i/8)),.006)
    }
    const point=(u,v)=>[(u-.5)*2*d*(.088+.02*sin(v*pi)),-.018-(magic?.74:.421)*v+.137*v*Math.abs(.5-u)*2,.143+.121*v+.019*sin(v*pi)-.025*Math.abs(.5-u)];
    surface(P,cloth,12,9,(u,v)=>[...point(u,v),.81+.14*cos(12*u)],false,true);
    for(const q of [0,.32,.68,1])tube(P,gold,Array.from({length:10},(_,i)=>point(q,i/9)),q===.5?.003:.006);
    for(let i=0;i<4;i++){
     const [x,y,z]=point(.5,.1+.152*i);
     jewel(P,i===1?light:gold,x,y,z+.008,.019-i*.003,.036-i*.003,.009,i===1)
    }
   }
  }
  if(magic&&elite&&slots[3]>=0)for(const s of [-1,1]){
   const coord=(u,v)=>{const angle=.26+u*2.68;return [s*(.177*d+.16*v+.05*sin(pi*v))*sin(angle),.029-v*(.781+.133*u),(.162+.131*v)*cos(angle)+.075*v]};
   surface(P,cloth,16,12,(u,v)=>[...coord(u,v),.68+.13*sin(19*u)+.28*v],false,true);
   for(const q of [0,.42,1])tube(P,q===.42?plate:gold,Array.from({length:9},(_,i)=>coord(q,i/8)),.006);
   tube(P,gold,Array.from({length:16},(_,i)=>coord(i/15,1)),.007)
  }
  if(slots[5]>=0){
   const w=(f?.124:.173)+(r==='ogre'?.026:0),z=(f?.107:.144)+(r==='ogre'?.055:0);
   loft(P,'#543328',[[-.034,w,z],[.009,w+.004,z+.005],[.062,w*.92,z*.928]]);
   for(const h of [-.033,.05])loft(P,gold,[[h,w+.002,z+.003],[h+.009,w+.004,z+.007]]);
   stone(P,0,.014,z+.008,.058*d,.066*d,.02)
  }
  if(slots[1]>=0&&!['goblin','ogre','worgaen','hornkin'].includes(r)){
   for(const s of [-1,1]){
    const high=r==='orc'||r==='ogre'?.15:.128;
    tube(H,gold,[[0,high,.109],[s*.055,high+.016,.09],[s*.091,high+.023,.037],[s*.093,high,-.036]],[.009,.009,.011,.005]);
    if(slots[1]>=3&&r!=='ogre')tube(H,thorn?'#e7c785':gold,[[s*.07,.127,.063],[s*.096,.18,.033],[s*(thorn?.18:.121),thorn?.33:.217,-.031]],[.018,.013,.0004]);
    if(thorn&&slots[1]>=3)tube(H,gold,[[s*.119,.22,.012],[s*.079,.273,.01]],[.011,.001])
   }
   stone(H,0,r==='orc'||r==='ogre'?.15:.13,.111,.017,.028,.009)
  }
  for(const s of [-1,1]){
   const side=s<0?'r':'l',k='calf_'+side,arm='lowerarm_'+side;
   const iron=new Color(plate).lerp(new Color('#202336'),.45);
   if(slots[6]>=0&&!(magic&&elite)){
    const w=f?.085:.098;
    const greave=(u,v)=>{
     const t=u*1.64,radius=w*(1.04+.13*sin(pi*v)-.29*v);
     return [radius*sin(t),.064+.279*v+.036*u*u-.046*(1-v)*cos(t),-.006-(radius+.026*(1-v))*cos(t)]
    };
    surface(k,iron,20,10,(u,v)=>[...greave(2*u-1,v),1.18-.49*v+.16*cos(16*u)],false,true);
    for(const q of [-.9,0,.9])tube(k,q?gold:plate,Array.from({length:10},(_,i)=>greave(q,i/9)),.0046);
    for(const h of [.022,.199,.944])tube(k,gold,Array.from({length:19},(_,i)=>greave(i/9-1,h)),.0046);
    jewel(k,iron,0,.041,-.107,.079,.103,.032);
    jewel(k,gold,0,.038,-.137,.036,.064,.012);
    jewel(k,cloth,0,.039,-.146,.02,.046,.009)
   }
   if(slots[4]>=0){
    const w=(f?.063:.081)*(r==='ogre'?1.14:1);
    for(let i=0;i<2;i++){
     const y=.038+i*.08*d,rad=w*(1.19-.16*i);
     const row=(h,t)=>[y+h*d,rad*t,rad*t*1.035,0,0,h*.17];
     loft(arm,i===1?cloth:iron,[row(0,.8),row(.008,1),row(.026,.99),row(.094,.838),row(.109,.77)]);
     loft(arm,gold,[row(.009,1.015),row(.016,1.036),row(.021,1.01)]);
     for(let n=0;n<7;n++){
      const t=n*2*pi/7;
      tube(arm,plate,[[rad*sin(t),y+.019,rad*1.034*cos(t)],[rad*.84*sin(t),y+.094*d,rad*.877*cos(t)]],[.004,.002],false,5)
     }
    }
   }
  }
  const socket=(name,hand,l)=>{j[name]=new T.Group();j[name].position.set(l*.038*d,.078*d,0);j[hand].add(j[name])};
  socket('focus','hand_r',-1);socket('second','hand_l',1);
  forgeWeapon(a,S);
  if(slots[0]===5&&a.tool!=='none'){
   const bow=a.tool==='bow',knife=a.tool==='dagger';
   for(const b of bow?['second']:knife?['focus','second']:['focus']){
    for(const side of [-1,1]){
     const z=bow?0:.128,span=knife?.073:.102;
     const wing=[[0,0,z],[side*span*.55,0,z+.036],[side*span,0,z+.102]];
     tube(b,gold,wing,[.024,.017,.001],false,6);
     jewel(b,light,side*span*.52,.009,z+.04,.014,.012,.026,true)
    }
   }
  }
 }
 function bestiary(a,S){
  const {j,r}=a,{tube,loft,jewel}=S,imp=r==='fimp',g=imp?'#ea9e61':'#d79843',c=imp?'#412238':'#31595d';
  for(const s of [-1,1]){
   if(imp){
    tube('Head',g,[[s*.092,.141,0],[s*.17,.201,-.044],[s*.183,.291,-.082],[s*.131,.351,-.117]],[.046,.034,.019,.001]);
    tube('spine_03',c,[[s*.095,.13,-.055],[s*.246,.29,-.146],[s*.362,.41,-.235]],[.046,.049,.001]);
   }else{
    tube('Head','#725037',[[s*.091,.2,.078],[s*.191,.206,.05],[s*.279,.184,0]],[.042,.034,.001])
   }
   const x=s*(imp?.18:.203),y=imp?.14:.079;
   loft('spine_03',c,[[y-.05,.132,.144,x,-.044],[y+.018,.14,.153,x,-.044],[y+.11,.036,.033,x,-.067]]);
   loft('spine_03',g,[[y-.048,.138,.15,x,-.044],[y-.026,.142,.154,x,-.044]]);
   jewel('spine_03',imp?'#ff481a':'#83ffe2',x,y,.11,.021,.044,.013,true)
  }
 }
 // The raw rigs and skeletons stay shared as immutable templates. Each actor gets its own bones.
 const trims=new WeakMap();
 function trim(m,f,r){
  const base=m.geometry;let map=trims.get(base);
  if(!map){map=new Map();trims.set(base,map)}
  const animal=r==='worgaen'||r==='hornkin',round=['dwarf','human','undead','goblin'].includes(r),id=animal?'fur':round?'round':'full';
  if(map.has(id)){m.geometry=map.get(id);return}
  const g=base.clone(),p=g.attributes.position,idx=g.index,F=[];
  for(let k=0;k<p.count;k++){
   const x=p.getX(k),y=p.getY(k);
   if(round&&Math.abs(x)>.068&&Math.abs(x)<.21&&y>(f?1.555:1.635))p.setX(k,Math.sign(x)*(.068+(Math.abs(x)-.068)*.16))
  }
  for(let k=0;k<idx.count;k+=3){
   for(let i=k;i<k+3;i++){
    const n=idx.getX(i),x=Math.abs(p.getX(n)),y=p.getY(n);
    if(x>(f?.67:.835)||(y>(f?1.445:1.50)&&x<.17&&(!animal||y<(f?1.54:1.614)&&x<.066))){
     F.push(idx.getX(k),idx.getX(k+1),idx.getX(k+2));break
    }
   }
  }
  g.setIndex(F);if(round)g.computeVertexNormals();map.set(id,g);m.geometry=g
 }
 const defaults=Array(7).fill(4);
 async function make(opt){
  let {race:r,job='warrior',f=false,slots=defaults,skin,hair,weapon,shield}=opt;
  const mob=mobs[r],beast=mob&&['Imp','Puglin'].includes(mob[1]);
  const tag=r;
  if(mob){job=mob[2];if(!beast)r=mob[1]}
  const data=races[r],kind=f?'Female':'Male',file=beast?mob[1]:data[1]+'_'+kind;
  const tool=slots[0]<0?'none':weapon||orders[job][5],kit=kind+'_Ranger';
  const [base,wear]=await Promise.all([get(file),beast?null:get(kit),motions]);
  const root=T.cloneRig(base),j={},top=new T.Group(),pivot=new T.Group(),mats=[];
  const animal=r==='hornkin'||r==='worgaen';
  const a={r,tag,f,job,tool,hr:opt.hr|0,design:opt.design||0,kit,root,top,pivot,j,mats,beast,slots,lv:Math.max(...slots.slice(1)),skin:skin||data?.[6],hair:hair||data?.[7],eye:data?.[8],props:[]};
  pivot.add(top);top.add(root);pivot.name='Armory_'+tag;
  root.traverse(n=>{
   if(n.isBone)j[n.name]=n;
   if(!n.isMesh||beast)return;
   const m=n.material=n.material.clone();mats.push(m);
   if(n.name.endsWith('_Body')){trim(n,f,r);if(r!=='orc'||skin)dye(m,a.skin,r==='ogre'?'giant':'skin')}
   if(n.name.endsWith('_Hair')){n.visible=!animal&&!a.hr&&(f||r!=='ogre');if(n.visible)dye(m,a.hair,'hair')}
   if(n.name.endsWith('_Eyes')){n.visible=!animal;m.emissive.set(a.eye);m.emissiveIntensity=['human','dwarf','orc','goblin','ogre'].includes(r)?.12:.68}
   if(n.name.endsWith('_Horns'))n.visible=false;
  });
  a.hip=j.pelvis.position.clone();
  if(!beast){
   Object.assign(a,{inv:new Q(),turn:new Q(),rot:new Q(),temp:new Q(),direction:new V(),oldDir:new V(),down:new V(0,-1,0)});
   a.steps=['r','l'].map((side,i)=>{
    const toes=j['ball_'+side];
    return {sign:i?1:-1,foot:j['foot_'+side],thigh:j['thigh_'+side],calf:j['calf_'+side],upper:j['upperarm_'+side],lower:j['lowerarm_'+side],offset:new V(),toes,bind:toes?.quaternion.clone()}
   })
  }
  const S=sculpt(j);
  if(!beast){
   const outfit=T.cloneRig(wear),layers=[];
   outfit.traverse(n=>{if(n.isSkinnedMesh&&!/Hood|Pauldron/.test(n.name))layers.push(n)});
   const frame=data[3]*(r==='ogre'&&f?.94:1);
   root.scale.set(frame,1,1+(frame-1)*.62);
   for(const n of layers){
    fitLayer(n,a);
    const bones=n.skeleton.bones.map(b=>j[b.name]);
    if(bones.some(b=>!b))throw Error('Unknown joint in '+n.name);
    n.bind(new T.Skeleton(bones,n.skeleton.boneInverses),n.bindMatrix.clone());
    root.getObjectByName('Armature').add(n);
    if(/Knee/.test(n.name)&&['mage','necro','warlock','cleric'].includes(job)&&slots[3]>=3)n.visible=false;
    const m=n.material=n.material.clone();mats.push(m);
    const coat=orders[job][1];
    if(/_Arms$|_Body$/.test(n.name))dye(m,new Color(coat).lerp(new Color('#766153'),.27),'hair');
    m.roughness=.79;m.metalness=.05;
    if(/_Legs$/.test(n.name))dye(m,new Color(coat).lerp(new Color('#6c5247'),.52),'hair');
    if(/Boots|Bracer|Knee/.test(n.name)&&slots[/Bracer/.test(n.name)?4:6]>=1)dye(m,new Color(orders[job][2]).lerp(new Color('#393136'),.57),'hair');
   }
   root.traverse(n=>{if(n.morphTargetDictionary?.Size!==undefined)n.morphTargetInfluences[n.morphTargetDictionary.Size]=data[5]*(f?.55:1)});
   const boot=layers.find(n=>n.name.endsWith('_Boots'));
   if(boot){a.soles=contactPoints(boot);a.inverse=new T.Matrix4()}
   profile(a,S);
   if(r==='goblin'||r==='ogre'){
    for(const leg of [j.thigh_l,j.thigh_r]){
     leg.scale.setScalar(r==='goblin'?.89:.958)
    }
    for(const hand of [j.hand_l,j.hand_r])hand.scale.setScalar(r==='ogre'?1.18:1.09)
   }
   equip(a,S);
   const scale=f?.85:1;
   async function attach(k,b,xyz,rot,mul){
    const thing=(await get(k)).clone();thing.position.fromArray(xyz);thing.rotation.fromArray(rot);
    thing.scale.setScalar(scale*mul);j[b].add(thing);a.props.push(thing)
   }
   a.shield=tool!=='none'&&!tool.startsWith('great')&&(shield??(job==='warrior'));
   if(a.shield){
    if(slots[0]<1)await attach('Shield_Wooden','hand_l',[.068*scale,.05*scale,.012],[0,-pi/2,0],1.04);
    else makeShield(a,S)
   }
  }else bestiary(a,S);
  S.finish();
  if(opt.mobId)a.decor=creatureDetails(j,opt);
  if(j.string){
   const g=j.string.children[0].geometry;
   a.string=g.attributes.position;a.restString=a.string.array.slice();
   a.nock=new V();a.arrowAxis=new V();g.boundingSphere.radius=1.55
  }
  a.cloth=[];
  j.spine_01.children.forEach(n=>{
   if(n.isMesh&&n.name==='Regalia_spine_01'){
    const attr=n.geometry.attributes.position;
    a.cloth.push([attr,attr.array.slice()])
   }
  });
  combatSetup(a);
  a.flash=mats.map(m=>m.emissive.clone());
  a.floor=new V();pose(a,{t:0});return a
 }
 function pose(a,o){
  const {j,root,beast}=a,t=o.t||0,w=o.walk||0,m=Math.max(0,Math.min(1,o.move||0)),atk=o.atk||0,cast=o.cast||o.charging;
  const sway=sin(2.4*t),angle=cos(w),armed=!beast&&a.tool!=='none';
  if(o.action&&sources.has(o.action)){
   sample(a,o.action,t%sources.get(o.action).d)
  }else if(beast&&atk>0&&!cast){
   sample(a,'Melee_Hook',(1-Math.min(atk,1))*.46)
  }else{
   sample(a,beast?'Zombie_Idle_Loop':armed?'Sword_Regular_Combo':'Idle_No_Loop',beast?t%1.33:0);
   if(m>0&&beast)sample(a,'Zombie_Walk_Fwd_Loop',((w/(2*pi)%1+1)%1)*1.332);
   if(!beast){
    strideRig(a,o,m,w,t);
    combatMotion(a,o)
   }
   j.spine_02.rotateX(.021*sway);j.Head.rotateY(.051*sin(t*.9));
   j.Head.rotateX(-.014*sway);
   if(beast)j.spine_02.rotateX(.035)
  }
  if(a.cloth.length){
   const shift=Math.min(1,m+(o.action?1:atk));
   for(const [attr,src] of a.cloth){
    for(let v=0;v<src.length;v+=3){
     const y=-src[v+1];if(y<.08)continue;
     const x=src[v],z=src[v+2],side=Math.max(-1,Math.min(1,x*5));
     const drift=shift*Math.min(.31,(y-.08)*.54),wind=sin(t*2.51-y*4);
     attr.array[v]=x+.016*y*wind;
     attr.array[v+2]=z+(z<-.055?-1:1)*drift*(.68+.32*side*angle)+.026*y*wind
    }
    attr.needsUpdate=true
   }
  }
  const strikePose=a.motion;
  if(o.action||beast)strikePose.r=strikePose.l=strikePose.flare=strikePose.guard=0;
  const shine=1+.105*sin(2.45*t)+.9*strikePose.flare;
  for(const m of a.gems)m.color.setRGB(shine,shine,shine);
  if(a.decor)awaken(a.decor,o);
  if(j.focus){
   const staff=['staff','dark','bonestaff','firestaff','wood'].includes(a.tool);
   const move=sin(t*1.75)*.024+angle*m*.045;
   const orient=(node,x,y,z,roll=0)=>{
    const q=a.rot.setFromUnitVectors(frontAxis,a.direction.set(x,y,z).normalize());
    if(roll)q.multiply(a.temp.setFromAxisAngle(frontAxis,roll));
    faceJoint(a,node,q)
   };
   if(j.guard)orient(j.guard,.87-.72*strikePose.guard,-.04,.54+.55*strikePose.guard,.1);
   if(a.tool.startsWith('great')){
    j.focus.updateWorldMatrix(true,false);j.second.updateWorldMatrix(true,false);
    const off=a.direction.setFromMatrixPosition(j.second.matrixWorld);
    j.focus.parent.worldToLocal(off);
    off.sub(j.focus.position).negate();
    j.focus.quaternion.setFromUnitVectors(frontAxis,off.normalize()).multiply(a.temp.setFromAxisAngle(frontAxis,.54))
   }else if(a.tool==='bow'){
    const power=unit(o.bowD||cast||0),aim=Math.max(power,strikePose.release||0);
    const q=a.rot.setFromAxisAngle(frontAxis,-.27*(1-aim)).multiply(a.temp.setFromAxisAngle(rightAxis,-pi/2));
    faceJoint(a,j.second,q);
    j.focus.updateWorldMatrix(true,false);
    const hand=a.direction.setFromMatrixPosition(j.focus.matrixWorld);
    j.second.worldToLocal(hand);
    a.nock.set(0,.185,0).lerp(hand,power);
    const attr=a.string;
    for(let i=0;i<attr.count;i++){
     const k=i*3,x=a.restString[k],y=a.restString[k+1],z=a.restString[k+2];
     if(Math.abs(z)<.1)attr.setXYZ(i,x+a.nock.x,y+a.nock.y-.185,z+a.nock.z)
    }
    attr.needsUpdate=true;
    j.arrow.visible=power>.045;
    j.arrow.position.copy(a.nock);
    j.arrow.quaternion.setFromUnitVectors(frontAxis,a.arrowAxis.set(-.019,0,0).sub(a.nock).normalize())
   }else{
    const strike=Math.sin(pi*unit(atk));
    if(staff)orient(j.focus,-.265+move,1,cast?.31:.19);
    else orient(j.focus,-.48+move,.22*strike-(a.tool==='dagger'?.31:.53),.81,a.tool==='axe'?-.49:.64);
    orient(j.second,.54+move,-.31,.81,-.64);
    for(const main of [true,false]){
     const weight=main?strikePose.r:strikePose.l;
     if(!weight)continue;
     const b=main?j.focus:j.second,dir=main?strikePose.aim:strikePose.other;
     a.from.copy(b.quaternion);
     orient(b,dir.x,dir.y,dir.z,(main?1:-1)*strikePose.roll);
     b.quaternion.slerp(a.from,1-weight)
    }
   }
  }
  if(beast&&!o.action)j.Head.rotateX(a.r==='trogg'?-.72:-.51);
  // Use both feet for the support plane, preserving the raised foot on each step.
  root.position.y=0;
  if(a.soles?.length){
   root.position.y=.002-soleHeight(a)
  }else{
   let low=10;
   for(const foot of [j.foot_l,j.foot_r]){
    foot.updateWorldMatrix(true,false);
    a.floor.setFromMatrixPosition(foot.matrixWorld);root.parent.worldToLocal(a.floor);
    low=Math.min(low,a.floor.y)
   }
   root.position.y=(a.r==='trogg'?.04:a.r==='fimp'?.075:.064)-low
  }
  if(o.action&&/Jump|Climb|Slide|Lay|Knockback/.test(o.action))root.position.y=0;
  for(let i=0;i<a.mats.length;i++){
   const m=a.mats[i];m.emissive.copy(a.flash[i]);
   if(o.flash)m.emissive.addScalar(Math.min(.42,o.flash))
  }
 }
 return {make,pose,get,races,orders,mobs,sources,motions}
}

// Rendering only. Native forms, unsupported props and failed loads use Spiritbound.
function connectWardrobe(T,api,scene,tools){
 const buckets=new Map(),active=new Set(),bad=new Set();let generation=0;
 const info={hits:0,misses:0,failed:0,requests:new Set()};
 const dispose=a=>{
  a.pivot.removeFromParent();
  a.pivot.traverse(n=>{
   if(n.name==='Collision'||n.name.startsWith('Regalia_')){n.material.dispose();n.geometry.dispose()}
   n.skeleton?.dispose()
  });for(const mat of a.mats)mat.dispose()
 };
 function begin(){
  generation++;
  for(const a of active)a.pivot.visible=false;
  active.clear();
  for(const [key,bucket]of buckets){
   bucket.use=0;
   if(!bucket.loading&&generation-bucket.last>180){bucket.list.forEach(dispose);buckets.delete(key)}
  }
 }
 function draw(o,matrix,body){
  if(o.ride||o.eat||o.flag>=0||o.held&&['pick','knife','sickle','drumstick'].includes(o.held))return false;
  const mob=o.species==='man'&&api.mobs[o.lookKey];
  if(!mob&&(!body||!o.k||!api.races[o.race]||!api.orders[o.k]||o.species))return false;
  const opt=mob?{race:o.lookKey,mobId:o.mobId,rare:o.rare}:{race:o.race,job:o.k,f:!!o.g,skin:o.skin,hair:o.hc,hr:o.hr|0,
   weapon:o.held,shield:!!o.shield,slots:o.gear?.q,design:o.wd|0};
  if(!mob&&opt.slots&&o.equippedChest!=null&&o.equippedChest!==opt.slots[3]){
   // The old bare-chested Ogre option masks even an equipped starter chest.
   opt.slots=opt.slots.slice();opt.slots[3]=o.equippedChest
  }
  const key=JSON.stringify(opt);
  if(bad.has(key))return false;
  if(!buckets.has(key)){
   if(buckets.size>=44)return false;
   buckets.set(key,{use:0,list:[]})
  }
  const b=buckets.get(key);b.last=generation;
  if(!b.list[b.use]){
   if(!b.loading&&b.list.length<6&&info.requests.size<5){
    b.loading=true;
    const request=api.make(opt).then(a=>{
     a.pivot.visible=false;a.pivot.matrixAutoUpdate=false;scene.add(a.pivot);b.list.push(a);
     if(body){
      const rad=body.radius/body.scale;
      a.collider=new T.Mesh(new T.CapsuleGeometry(rad,body.height/body.scale-2*rad,4,8),new T.MeshBasicMaterial());
      a.collider.name='Collision';a.collider.visible=false;a.collider.position.y=body.height/(2*body.scale);
      a.pivot.add(a.collider)
     }
    }).catch(e=>{bad.add(key);info.failed++;console.warn('[Armory] Native rig retained',o.race,e)})
     .finally(()=>{b.loading=false;info.requests.delete(request)});
    info.requests.add(request)
   }
   info.misses++;return false
  }
  const a=b.list[b.use++];
  try{
   a.pivot.matrix.fromArray(matrix);a.pivot.matrixWorldNeedsUpdate=true;
   if(a.collider){const w=[1,.92,1.09,1.06][o.frame]||1;a.collider.scale.set(1/w,1,1/w)}
   a.top.scale.setScalar(a.r==='fimp'?.92:a.r==='trogg'?1.68:1);
   api.pose(a,o);
   a.pivot.updateMatrixWorld(true);
   if(o.cast||o.charging){
    const p=tools.motionPose(o,o.t||0,o.walk||0,o.move||0);
    tools.attach({HandL:a.j.hand_l,HandR:a.j.hand_r,Spine:a.j.spine_03,Head:a.j.Head},{...o,held:null,shield:null},p,true)
   }
   active.add(a);a.pivot.visible=true;info.hits++;return true
  }catch(e){a.pivot.visible=false;bad.add(key);info.failed++;console.warn('[Armory] Native pose retained',e);return false}
 }
 return {draw,begin,info}
}

const armoryData={"Female_Ranger.glb.gz":["Armory_91fec63ad77377.bin",17,742653],"9ed61f7726a54-1024.jpg":["Armory_91fec63ad77377.bin",742670,3309],"Male_Ranger.glb.gz":["Armory_5989f8352c25f1.bin",17,732532],"d53eba0a389f2-1024.jpg":["Armory_5989f8352c25f1.bin",732549,12640],"dfc6d03f7ca80-1024.jpg":["Armory_46fe377f1dfee7.bin",17,457753],"aca03d2fba125-1024.jpg":["Armory_46fe377f1dfee7.bin",457770,226995],"7407bccfc39ca-512.jpg":["Armory_46fe377f1dfee7.bin",684765,56561],"Elf_Male.glb.gz":["Armory_17b0deaab63281.bin",17,342016],"5e2d5dc16c566-1024.jpg":["Armory_17b0deaab63281.bin",342033,340287],"50422bbda9661-512.jpg":["Armory_17b0deaab63281.bin",682320,52751],"bb27bb56c5001-1024.jpg":["Armory_17b0deaab63281.bin",735071,7931],"Imp.glb.gz":["Armory_51be11ade2925b.bin",17,337363],"Elf_Female.glb.gz":["Armory_51be11ade2925b.bin",337380,333579],"ae488acdc40d4-1024.jpg":["Armory_51be11ade2925b.bin",670959,75182],"Orc_Female.glb.gz":["Armory_5e16a24e7b9d04.bin",17,319769],"dd64da2af3180-1024.jpg":["Armory_5e16a24e7b9d04.bin",319786,314725],"2d83d8df79aca-512.jpg":["Armory_5e16a24e7b9d04.bin",634511,108954],"Orc_Male.glb.gz":["Armory_4eab5cd1d19230.bin",17,298351],"cfcd39f47d1e8-1024.jpg":["Armory_4eab5cd1d19230.bin",298368,221977],"846ef2170b04e-1024.jpg":["Armory_4eab5cd1d19230.bin",520345,210008],"Axe_Bronze.glb.gz":["Armory_4eab5cd1d19230.bin",730353,14791],"694766f08e221-1024.jpg":["Armory_27265a0478f708.bin",17,187888],"16e164c50c2f2-1024.jpg":["Armory_27265a0478f708.bin",187905,187326],"b27f71cc5c494-1024.jpg":["Armory_27265a0478f708.bin",375231,184080],"b96361e839570-1024.jpg":["Armory_27265a0478f708.bin",559311,175064],"c56921f3f092a-1024.jpg":["Armory_27265a0478f708.bin",734375,6196],"Puglin.glb.gz":["Armory_663c80d099038c.bin",17,166512],"c98938e3295cd-1024.jpg":["Armory_663c80d099038c.bin",166529,160471],"34a4de1134f88-1024.jpg":["Armory_663c80d099038c.bin",327000,156903],"f103514119fbb-1024.jpg":["Armory_663c80d099038c.bin",483903,144750],"c4b28a8ba8efe-512.jpg":["Armory_663c80d099038c.bin",628653,117584],"b15123d4d1f24-1024.jpg":["Armory_0de5c14760064d.bin",17,143477],"anim.gz":["Armory_0de5c14760064d.bin",143494,126973],"3340c4cc47ff0-512.jpg":["Armory_0de5c14760064d.bin",270467,102568],"b474ebce1b9cc-1024.jpg":["Armory_0de5c14760064d.bin",373035,102216],"609a1dc35ef8e-1024.jpg":["Armory_0de5c14760064d.bin",475251,102196],"ab7315c864c9a-512.jpg":["Armory_0de5c14760064d.bin",577447,98555],"075fbc9ec2fab-512.jpg":["Armory_0de5c14760064d.bin",676002,68777],"75225a4ccfd8c-512.jpg":["Armory_4e41802a68c72d.bin",17,84235],"7bf417e82baf3-512.jpg":["Armory_4e41802a68c72d.bin",84252,81988],"da88be46c64d3-1024.jpg":["Armory_4e41802a68c72d.bin",166240,77904],"592b3713bfb04-1024.jpg":["Armory_4e41802a68c72d.bin",244144,71878],"3adb0b163243e-1024.jpg":["Armory_4e41802a68c72d.bin",316022,68189],"dc1fbb4cdb647-1024.jpg":["Armory_4e41802a68c72d.bin",384211,65913],"55f8affdd51b5-1024.jpg":["Armory_4e41802a68c72d.bin",450124,48474],"Sword_Bronze.glb.gz":["Armory_4e41802a68c72d.bin",498598,30177],"Shield_Wooden.glb.gz":["Armory_4e41802a68c72d.bin",528775,24697],"31fc68fc724fe-1024.jpg":["Armory_4e41802a68c72d.bin",553472,20984],"099e09c538858-1024.jpg":["Armory_4e41802a68c72d.bin",574456,20869],"38fa700321bb2-1024.jpg":["Armory_4e41802a68c72d.bin",595325,14453]};
const armoryMaps={"Orc_Female":["694766f08e221-1024.jpg","3adb0b163243e-1024.jpg","b474ebce1b9cc-1024.jpg","31fc68fc724fe-1024.jpg","dfc6d03f7ca80-1024.jpg","b15123d4d1f24-1024.jpg","d53eba0a389f2-1024.jpg"],"Elf_Female":["c98938e3295cd-1024.jpg","ae488acdc40d4-1024.jpg","592b3713bfb04-1024.jpg","9ed61f7726a54-1024.jpg","bb27bb56c5001-1024.jpg","dfc6d03f7ca80-1024.jpg","b15123d4d1f24-1024.jpg","d53eba0a389f2-1024.jpg"],"Female_Ranger":["dd64da2af3180-1024.jpg","846ef2170b04e-1024.jpg","aca03d2fba125-1024.jpg"],"Orc_Male":["b27f71cc5c494-1024.jpg","dc1fbb4cdb647-1024.jpg","55f8affdd51b5-1024.jpg","31fc68fc724fe-1024.jpg","dfc6d03f7ca80-1024.jpg","b15123d4d1f24-1024.jpg","d53eba0a389f2-1024.jpg"],"Elf_Male":["b96361e839570-1024.jpg","da88be46c64d3-1024.jpg","099e09c538858-1024.jpg","9ed61f7726a54-1024.jpg","bb27bb56c5001-1024.jpg","dfc6d03f7ca80-1024.jpg","b15123d4d1f24-1024.jpg","d53eba0a389f2-1024.jpg"],"Male_Ranger":["dd64da2af3180-1024.jpg","846ef2170b04e-1024.jpg","aca03d2fba125-1024.jpg"],"Axe_Bronze":["c4b28a8ba8efe-512.jpg","75225a4ccfd8c-512.jpg","2d83d8df79aca-512.jpg"],"Sword_Bronze":["c4b28a8ba8efe-512.jpg","75225a4ccfd8c-512.jpg","2d83d8df79aca-512.jpg"],"Shield_Wooden":["3340c4cc47ff0-512.jpg","075fbc9ec2fab-512.jpg","7bf417e82baf3-512.jpg","ab7315c864c9a-512.jpg","50422bbda9661-512.jpg","7407bccfc39ca-512.jpg","c4b28a8ba8efe-512.jpg","75225a4ccfd8c-512.jpg","2d83d8df79aca-512.jpg"],"Imp":["c56921f3f092a-1024.jpg","5e2d5dc16c566-1024.jpg","f103514119fbb-1024.jpg","16e164c50c2f2-1024.jpg"],"Puglin":["38fa700321bb2-1024.jpg","cfcd39f47d1e8-1024.jpg","609a1dc35ef8e-1024.jpg","34a4de1134f88-1024.jpg"]};
const armoryTracks=[["Idle_No_Loop",[["root",1,true],["pelvis",76,false],["pelvis",76,true],["spine_01",1,true],["spine_02",76,true],["spine_03",76,true],["neck_01",76,true],["Head",76,true],["clavicle_l",76,true],["upperarm_l",76,true],["lowerarm_l",76,true],["hand_l",1,true],["index_01_l",1,true],["index_02_l",1,true],["index_03_l",1,true],["index_04_leaf_l",1,true],["middle_01_l",1,true],["middle_02_l",1,true],["middle_03_l",1,true],["middle_04_leaf_l",1,true],["pinky_01_l",1,true],["pinky_02_l",1,true],["pinky_03_l",1,true],["pinky_04_leaf_l",1,true],["ring_01_l",1,true],["ring_02_l",1,true],["ring_03_l",1,true],["ring_04_leaf_l",1,true],["thumb_01_l",1,true],["thumb_02_l",1,true],["thumb_03_l",1,true],["thumb_04_leaf_l",1,true],["clavicle_r",76,true],["upperarm_r",76,true],["lowerarm_r",76,true],["hand_r",1,true],["index_01_r",1,true],["index_02_r",1,true],["index_03_r",1,true],["index_04_leaf_r",1,true],["middle_01_r",1,true],["middle_02_r",1,true],["middle_03_r",1,true],["middle_04_leaf_r",1,true],["pinky_01_r",1,true],["pinky_02_r",1,true],["pinky_03_r",1,true],["pinky_04_leaf_r",1,true],["ring_01_r",1,true],["ring_02_r",1,true],["ring_03_r",1,true],["ring_04_leaf_r",1,true],["thumb_01_r",1,true],["thumb_02_r",1,true],["thumb_03_r",1,true],["thumb_04_leaf_r",1,true],["thigh_l",76,true],["calf_l",76,true],["foot_l",76,true],["ball_l",1,true],["ball_leaf_l",1,true],["thigh_r",76,true],["calf_r",76,true],["foot_r",76,true],["ball_r",1,true],["ball_leaf_r",1,true]]],["Melee_Hook",[["root",1,true],["pelvis",15,false],["pelvis",15,true],["spine_01",1,true],["spine_02",15,true],["spine_03",15,true],["neck_01",15,true],["Head",15,true],["clavicle_l",15,true],["upperarm_l",15,true],["lowerarm_l",15,true],["hand_l",15,true],["index_01_l",1,true],["index_02_l",1,true],["index_03_l",1,true],["index_04_leaf_l",1,true],["middle_01_l",1,true],["middle_02_l",1,true],["middle_03_l",1,true],["middle_04_leaf_l",1,true],["pinky_01_l",1,true],["pinky_02_l",1,true],["pinky_03_l",1,true],["pinky_04_leaf_l",1,true],["ring_01_l",1,true],["ring_02_l",1,true],["ring_03_l",1,true],["ring_04_leaf_l",1,true],["thumb_01_l",1,true],["thumb_02_l",1,true],["thumb_03_l",1,true],["thumb_04_leaf_l",1,true],["clavicle_r",15,true],["upperarm_r",15,true],["lowerarm_r",15,true],["hand_r",15,true],["index_01_r",1,true],["index_02_r",1,true],["index_03_r",1,true],["index_04_leaf_r",1,true],["middle_01_r",1,true],["middle_02_r",1,true],["middle_03_r",1,true],["middle_04_leaf_r",1,true],["pinky_01_r",1,true],["pinky_02_r",1,true],["pinky_03_r",1,true],["pinky_04_leaf_r",1,true],["ring_01_r",1,true],["ring_02_r",1,true],["ring_03_r",1,true],["ring_04_leaf_r",1,true],["thumb_01_r",1,true],["thumb_02_r",1,true],["thumb_03_r",1,true],["thumb_04_leaf_r",1,true],["thigh_l",15,true],["calf_l",15,true],["foot_l",15,true],["ball_l",15,true],["ball_leaf_l",1,true],["thigh_r",15,true],["calf_r",15,true],["foot_r",15,true],["ball_r",15,true],["ball_leaf_r",1,true]]],["Sword_Regular_A",[["root",1,true],["pelvis",14,false],["pelvis",14,true],["spine_01",1,true],["spine_02",14,true],["spine_03",14,true],["neck_01",14,true],["Head",14,true],["clavicle_l",14,true],["upperarm_l",14,true],["lowerarm_l",14,true],["hand_l",14,true],["index_01_l",14,true],["index_02_l",14,true],["index_03_l",14,true],["index_04_leaf_l",1,true],["middle_01_l",14,true],["middle_02_l",14,true],["middle_03_l",14,true],["middle_04_leaf_l",1,true],["pinky_01_l",14,true],["pinky_02_l",14,true],["pinky_03_l",14,true],["pinky_04_leaf_l",1,true],["ring_01_l",14,true],["ring_02_l",14,true],["ring_03_l",14,true],["ring_04_leaf_l",1,true],["thumb_01_l",14,true],["thumb_02_l",14,true],["thumb_03_l",14,true],["thumb_04_leaf_l",1,true],["clavicle_r",14,true],["upperarm_r",14,true],["lowerarm_r",14,true],["hand_r",14,true],["index_01_r",1,true],["index_02_r",1,true],["index_03_r",1,true],["index_04_leaf_r",1,true],["middle_01_r",1,true],["middle_02_r",1,true],["middle_03_r",1,true],["middle_04_leaf_r",1,true],["pinky_01_r",1,true],["pinky_02_r",1,true],["pinky_03_r",1,true],["pinky_04_leaf_r",1,true],["ring_01_r",1,true],["ring_02_r",1,true],["ring_03_r",1,true],["ring_04_leaf_r",1,true],["thumb_01_r",1,true],["thumb_02_r",1,true],["thumb_03_r",1,true],["thumb_04_leaf_r",1,true],["thigh_l",14,true],["calf_l",14,true],["foot_l",14,true],["ball_l",14,true],["ball_leaf_l",1,true],["thigh_r",14,true],["calf_r",14,true],["foot_r",14,true],["ball_r",1,true],["ball_leaf_r",1,true]]],["Sword_Regular_Combo",[["root",1,true],["pelvis",91,false],["pelvis",91,true],["spine_01",1,true],["spine_02",91,true],["spine_03",91,true],["neck_01",91,true],["Head",91,true],["clavicle_l",91,true],["upperarm_l",91,true],["lowerarm_l",91,true],["hand_l",91,true],["index_01_l",91,true],["index_02_l",91,true],["index_03_l",91,true],["index_04_leaf_l",1,true],["middle_01_l",91,true],["middle_02_l",91,true],["middle_03_l",91,true],["middle_04_leaf_l",1,true],["pinky_01_l",91,true],["pinky_02_l",91,true],["pinky_03_l",91,true],["pinky_04_leaf_l",1,true],["ring_01_l",91,true],["ring_02_l",91,true],["ring_03_l",91,true],["ring_04_leaf_l",1,true],["thumb_01_l",91,true],["thumb_02_l",91,true],["thumb_03_l",91,true],["thumb_04_leaf_l",1,true],["clavicle_r",91,true],["upperarm_r",91,true],["lowerarm_r",91,true],["hand_r",91,true],["index_01_r",1,true],["index_02_r",1,true],["index_03_r",1,true],["index_04_leaf_r",1,true],["middle_01_r",1,true],["middle_02_r",1,true],["middle_03_r",1,true],["middle_04_leaf_r",1,true],["pinky_01_r",1,true],["pinky_02_r",1,true],["pinky_03_r",1,true],["pinky_04_leaf_r",1,true],["ring_01_r",1,true],["ring_02_r",1,true],["ring_03_r",1,true],["ring_04_leaf_r",1,true],["thumb_01_r",1,true],["thumb_02_r",1,true],["thumb_03_r",1,true],["thumb_04_leaf_r",1,true],["thigh_l",91,true],["calf_l",91,true],["foot_l",91,true],["ball_l",91,true],["ball_leaf_l",1,true],["thigh_r",91,true],["calf_r",91,true],["foot_r",91,true],["ball_r",1,true],["ball_leaf_r",1,true]]],["Walk_Carry_Loop",[["root",1,true],["pelvis",61,false],["pelvis",61,true],["spine_01",1,true],["spine_02",61,true],["spine_03",61,true],["neck_01",61,true],["Head",61,true],["clavicle_l",61,true],["upperarm_l",1,true],["lowerarm_l",61,true],["hand_l",1,true],["index_01_l",1,true],["index_02_l",1,true],["index_03_l",1,true],["index_04_leaf_l",1,true],["middle_01_l",1,true],["middle_02_l",1,true],["middle_03_l",1,true],["middle_04_leaf_l",1,true],["pinky_01_l",1,true],["pinky_02_l",1,true],["pinky_03_l",1,true],["pinky_04_leaf_l",1,true],["ring_01_l",1,true],["ring_02_l",1,true],["ring_03_l",1,true],["ring_04_leaf_l",1,true],["thumb_01_l",1,true],["thumb_02_l",1,true],["thumb_03_l",1,true],["thumb_04_leaf_l",1,true],["clavicle_r",1,true],["upperarm_r",1,true],["lowerarm_r",61,true],["hand_r",1,true],["index_01_r",1,true],["index_02_r",1,true],["index_03_r",1,true],["index_04_leaf_r",1,true],["middle_01_r",1,true],["middle_02_r",1,true],["middle_03_r",1,true],["middle_04_leaf_r",1,true],["pinky_01_r",1,true],["pinky_02_r",1,true],["pinky_03_r",1,true],["pinky_04_leaf_r",1,true],["ring_01_r",1,true],["ring_02_r",1,true],["ring_03_r",1,true],["ring_04_leaf_r",1,true],["thumb_01_r",1,true],["thumb_02_r",1,true],["thumb_03_r",1,true],["thumb_04_leaf_r",1,true],["thigh_l",61,true],["calf_l",61,true],["foot_l",61,true],["ball_l",61,true],["ball_leaf_l",1,true],["thigh_r",61,true],["calf_r",61,true],["foot_r",61,true],["ball_r",61,true],["ball_leaf_r",1,true]]],["Zombie_Idle_Loop",[["root",1,true],["pelvis",41,false],["pelvis",41,true],["spine_01",1,true],["spine_02",41,true],["spine_03",41,true],["neck_01",41,true],["Head",41,true],["clavicle_l",41,true],["upperarm_l",41,true],["lowerarm_l",41,true],["hand_l",41,true],["index_01_l",41,true],["index_02_l",41,true],["index_03_l",41,true],["index_04_leaf_l",1,true],["middle_01_l",41,true],["middle_02_l",41,true],["middle_03_l",41,true],["middle_04_leaf_l",1,true],["pinky_01_l",41,true],["pinky_02_l",41,true],["pinky_03_l",41,true],["pinky_04_leaf_l",1,true],["ring_01_l",41,true],["ring_02_l",41,true],["ring_03_l",41,true],["ring_04_leaf_l",1,true],["thumb_01_l",41,true],["thumb_02_l",41,true],["thumb_03_l",41,true],["thumb_04_leaf_l",1,true],["clavicle_r",41,true],["upperarm_r",41,true],["lowerarm_r",41,true],["hand_r",1,true],["index_01_r",41,true],["index_02_r",41,true],["index_03_r",41,true],["index_04_leaf_r",1,true],["middle_01_r",41,true],["middle_02_r",41,true],["middle_03_r",41,true],["middle_04_leaf_r",1,true],["pinky_01_r",41,true],["pinky_02_r",41,true],["pinky_03_r",41,true],["pinky_04_leaf_r",1,true],["ring_01_r",41,true],["ring_02_r",41,true],["ring_03_r",41,true],["ring_04_leaf_r",1,true],["thumb_01_r",41,true],["thumb_02_r",41,true],["thumb_03_r",41,true],["thumb_04_leaf_r",1,true],["thigh_l",41,true],["calf_l",41,true],["foot_l",41,true],["ball_l",1,true],["ball_leaf_l",1,true],["thigh_r",41,true],["calf_r",41,true],["foot_r",41,true],["ball_r",1,true],["ball_leaf_r",1,true]]],["Zombie_Walk_Fwd_Loop",[["root",1,true],["pelvis",41,false],["pelvis",41,true],["spine_01",1,true],["spine_02",41,true],["spine_03",41,true],["neck_01",41,true],["Head",41,true],["clavicle_l",41,true],["upperarm_l",41,true],["lowerarm_l",41,true],["hand_l",41,true],["index_01_l",1,true],["index_02_l",1,true],["index_03_l",1,true],["index_04_leaf_l",1,true],["middle_01_l",1,true],["middle_02_l",1,true],["middle_03_l",1,true],["middle_04_leaf_l",1,true],["pinky_01_l",1,true],["pinky_02_l",1,true],["pinky_03_l",1,true],["pinky_04_leaf_l",1,true],["ring_01_l",1,true],["ring_02_l",1,true],["ring_03_l",1,true],["ring_04_leaf_l",1,true],["thumb_01_l",1,true],["thumb_02_l",1,true],["thumb_03_l",1,true],["thumb_04_leaf_l",1,true],["clavicle_r",41,true],["upperarm_r",41,true],["lowerarm_r",41,true],["hand_r",41,true],["index_01_r",1,true],["index_02_r",1,true],["index_03_r",1,true],["index_04_leaf_r",1,true],["middle_01_r",1,true],["middle_02_r",1,true],["middle_03_r",1,true],["middle_04_leaf_r",1,true],["pinky_01_r",1,true],["pinky_02_r",1,true],["pinky_03_r",1,true],["pinky_04_leaf_r",1,true],["ring_01_r",1,true],["ring_02_r",1,true],["ring_03_r",1,true],["ring_04_leaf_r",1,true],["thumb_01_r",1,true],["thumb_02_r",1,true],["thumb_03_r",1,true],["thumb_04_leaf_r",1,true],["thigh_l",41,true],["calf_l",41,true],["foot_l",41,true],["ball_l",41,true],["ball_leaf_l",1,true],["thigh_r",41,true],["calf_r",41,true],["foot_r",41,true],["ball_r",41,true],["ball_leaf_r",1,true]]]];
