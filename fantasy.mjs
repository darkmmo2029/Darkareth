// 2. Shared WebGL2 world, lighting, shadows and post-processing.
import * as THREE from './three-runtime.mjs';
const {GLTFLoader, EffectComposer, RenderPass, UnrealBloomPass, OutputPass} = THREE;

export const races=Object.freeze({
  human:'Human', dwarf:'Dwarf', nelf:'Night_Elf', emberelf:'Ember_Elf', hornkin:'Hornkin',
  lumari:'Lumari', worgaen:'Worgen', ogre:'Ogre', goblin:'Goblin', orc:'Orc', undead:'Undead'
});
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
      m.visible=(!beast||['Knot','Braid','Pony','Twin','Crest'].includes(name))&&style.includes(name)&&(!(helm||hood)||['Long','Sidelocks','Braid','Pony'].includes(name));
      m.color.set(hair)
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
        if(name==='Mane')m.color.lerp(model.dye.set(hair),.18);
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

// Original race-and-body silhouette additions. Attached to existing bones, so
// locomotion, spellcasting, equipment sockets and authored clips stay intact.
function sculptHeroSilhouette(model,o){
  const J=model.joints;
  if(!J.Pelvis||!J.Spine||!J.Head)return;
  const female=!!o.g,orc=o.race==='orc',goblin=o.race==='goblin';
  // Scale the existing anatomical rig instead of substituting a static mesh.
  J.Spine.scale.set(female?.86:orc?1.23:goblin?.85:1,1,female?.91:orc?1.15:1);
  J.Pelvis.scale.set(female?1.18:orc?1.15:goblin?.95:1,1,female?1.1:1);
  J.Head.scale.set(goblin?1.29:orc?1.12:1,goblin?1.16:1,goblin?1.22:orc?1.1:1);
  for(const side of ['L','R']){
    if(J['Arm'+side])J['Arm'+side].scale.setScalar(female?.86:orc?1.19:goblin?.88:1);
    if(J['Thigh'+side])J['Thigh'+side].scale.set(female?1.18:orc?1.12:goblin?.86:1,1,female?1.12:1);
  }
  if(!model.sculpt){
    const parts=[];
    const add=(bone,geometry,color,pos,scale)=>{
      const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color,roughness:.8}));
      mesh.position.set(...pos);mesh.scale.set(...scale);
      mesh.castShadow=true;bone.add(mesh);parts.push(mesh);return mesh
    };
    const sphere=new THREE.SphereGeometry(1,14,10);
    const left=add(J.Spine,sphere,'#8b6c61',[-.13,.17,-.13],[.15,.16,.12]);
    const right=add(J.Spine,sphere,'#8b6c61',[.13,.17,-.13],[.15,.16,.12]);
    const jaw=add(J.Head,sphere,'#53843b',[0,-.16,-.07],[.26,.16,.23]);
    const earL=add(J.Head,sphere,'#4b9951',[-.3,.03,0],[.26,.095,.14]);
    const earR=add(J.Head,sphere,'#4b9951',[.3,.03,0],[.26,.095,.14]);
    model.sculpt={parts,left,right,jaw,earL,earR};
  }
  const S=model.sculpt;
  S.left.visible=S.right.visible=female&&!goblin;
  S.jaw.visible=orc;
  S.earL.visible=S.earR.visible=goblin;
  const skin=o.skin||'#b38b74';
  S.left.material.color.set(o.body||skin);
  S.right.material.color.set(o.body||skin);
  S.jaw.material.color.set(skin);
  S.earL.material.color.set(skin);
  S.earR.material.color.set(skin);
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
    if(J.Pelvis&&J.Spine&&J.Head)sculptHeroSilhouette(model,o);
    if(J.WingL)for(const side of ['L','R'])J['Wing'+side].scale.setScalar(o.lookKey==='felwarden'?.001:1);
    tint(model,o);
    if(model.layers.length)dress(model,o);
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
