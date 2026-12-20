import {chromium} from 'playwright';
import {readFile,readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const port=4238;
const host='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['server.js'],{cwd:new URL('../',import.meta.url),env:{...process.env,PORT:String(port),DATA_FILE:'artifacts/unused.json'}});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try{
  const page=await browser.newPage({viewport:{width:960,height:540}}),errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.stack)});
  page.on('console',m=>{if(['error','warning','log'].includes(m.type())){console.log(m.text().slice(0,500));if(m.type()==='error'||/GL_INVALID|GL Error|Failed to load/.test(m.text()))errors.push(m.text())}});
  const files=(await readdir(new URL('../models/',import.meta.url))).filter(n=>n.endsWith('.glb')).map(n=>n.slice(0,-4));
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  async function exercise(files){
    const check=(b,msg)=>{if(!b)throw Error(msg)};
    await artReady;check(art,'No renderer');
    // Use the shipped browser bundle for the test, including the exact
    // geometry and texture constructors consumed by the generator.
    const runtime=await import('./three-runtime.mjs');
    for(const entry of ['BufferGeometry','BufferAttribute','CanvasTexture','GLTFLoader','Color']){
      check(typeof runtime[entry]==='function','missing renderer export '+entry)
    }
    const {finishModel}=await import('./fantasy.mjs');
    const testMat={name:'Armor',map:{},normalMap:{},aoMap:{}},copy={...testMat};
    let normals=false;
    finishModel({traverse:f=>f({isMesh:true,geometry:{computeVertexNormals(){normals=true}},material:[testMat]})});
    check(normals&&testMat.map===copy.map&&testMat.map.colorSpace==='srgb'&&testMat.normalMap===copy.normalMap&&
      testMat.aoMap===copy.aoMap&&!testMat.normalMap.colorSpace&&!testMat.aoMap.colorSpace&&testMat.roughness===.28&&testMat.metalness===.8,'PBR maps');
    await Promise.all(files.map(key=>art.load(key)));
    for(const key of files)check(art.assets.has(key),key);
    for(const [name,asset] of art.assets)asset.scene.traverse(m=>{
      if(!m.isMesh)return;
      check(m.isSkinnedMesh&&m.geometry.getAttribute('normal')&&!m.material.flatShading,'rig '+name);
      check(m.geometry.getAttribute('normal').array.every(Number.isFinite),name+' normals');
    });
    resize();dayT=110;computeEnv();lightEnv();SET.shadows=true;SET.bloom=true;
    genWorld();
    for(const ch of chunks)ch.dirty=false;
    newHero({race:'human',f:0,cls:'warrior',name:'Test',g:0,sk:0,hc:1,hr:1});
    started=true;Object.assign(P,{x:10,y:11,z:10,lvl:60});recalc();P.hp=maxHp();
    const keys=Object.keys(RACES);
    const batch=(names,phase=0)=>{
      setCamera([10,12.31,13.18],[10,12.04,10]);
      art.begin();IO.n=IS.n=IF.n=IV.n=IA.n=VX.n=VX.m=0;clearTailoring();CUR=IO;
      names.forEach((race,i)=>{
        const x=10+(i-(names.length-1)/2)*1.67;
        if(RACES[race]){
          const h={...heroState(),x,race,sk:RACES[race].sk[0],a:Math.PI/2+.29,walk:phase,move:phase?1:0,
            k:i===1?'mage':'warrior',g:i===1?1:0,charging:i===1,charge:.82,cast:i===1?1:0,t:1};
          drawHero(h)
        }else{
          const m=mkMob(race,x,11,10,60);m.a=Math.PI/2+.4;m.walk=phase;m.moving=.9;m.atkT=m.atkDur*.44;
          drawMob(m,1.3)
        }
        check(MS.sp===0,'stack '+race)
      });
      renderFrame(false);
      const err=gl.getError();check(!err,'GL '+err+' '+names);
      for(const [name,group] of art.pool)for(const model of group.list)if(model.pivot.visible){
        check(!model.collider||!model.collider.visible,'collider');
        for(const joint of Object.values(model.joints))check(joint.matrixWorld.elements.every(Number.isFinite),'pose '+name)
      }
      return view.toDataURL('image/png')
    };
    window.drawBatch=batch;
    window.drawRaid=()=>{
      INST={dun:'eye',kind:'dun'};genEyeTemple();mobs=mkDunMobs(60);
      mobs.find(m=>m.t==='oldeye').dead=true;updRaid(.02);devourMe();
      for(const c of chunks)if(c.cx>=1&&c.cx<=3&&c.cz>=7&&c.cz<=9)c.dirty=true;
      ENV.fogR=[14,52];ENV.tint=[.95,.8,1.1];ENV.light=.6;ENV.hor=[.14,.04,.2];lightEnv();
      camUpdate(.02,1.5);collect(1.5);renderFrame(false);
      portraitPass(1.5);check(P.isDevoured&&gl.getError()===0,'stomach rendering and portraits');
      return view.toDataURL('image/png')
    };
    window.drawDragon=()=>{
      const m=mkMob('wyrm',10,11,10,63);
      m.bank=.21;m.moving=1;m.walk=2.2;m.a=2.11;
      setCamera([10,15.1,24.5],[10,13.6,10]);
      const states=['sleep','fight','fly','dive','takeoff','flyhome','fight'];
      for(const [i,state] of states.entries()){
        m.state=state;m.breath=i===1?1:0;m.atkT=m.atkDur*.31;
        art.begin();clearTailoring();IO.n=IS.n=IA.n=IF.n=0;CUR=IO;
        MS.reset().t(10,11,10).ry(Math.PI/2-m.a);
        drawWyrm(m,1.91,Math.sin(.69*Math.PI));
        const baseline=m.headM;m.headM=null;
        IO.n=IS.n=IA.n=IF.n=0;
        drawMob(m,1.91);
        check(art.pool.get('Vaelgrim:wyrm').used&&baseline.every((x,j)=>Math.abs(x-m.headM[j])<.00001),'breath socket '+state)
      }
      renderFrame(false);check(gl.getError()===0,'dragon rendering');
      return view.toDataURL('image/png')
    };
    window.drawTypes=()=>{
      const kinds=new Set();
      for(const [key,T] of Object.entries(MOBS)){
        kinds.add(T.m);
        const m=mkMob(key,10,11,10,60);m.moving=1;m.walk=2;m.atkT=.45*m.atkDur;
        art.begin();IO.n=IS.n=IA.n=IF.n=0;CUR=IO;drawMob(m,2);
        check(!MS.sp,'stack '+key);
        check(Array.from(art.pool.values()).some(g=>g.used&&g.list[0].decor),'unmapped or missing ornament '+key);
      }
      return {types:[...kinds],count:Object.keys(MOBS).length}
    };
    for(const race of keys){
      const h={race,x:10,y:11,z:10},s=bodyOf(h).scale;
      frameHeroPreview(h,0);
      for(const y of [0,1.9,2.12]){
        const pt=project(10,11+y*s,10);
        check(pt&&pt.x>ov.width*.52&&pt.x<ov.width&&pt.y>0&&pt.y<ov.height,'framing '+race)
      }
    }
    const r=batch(['human','nelf','hornkin']);
    check(art.sun.shadow.mapSize.x===2048&&art.sun.shadow.bias===-.0005&&art.bloom.enabled,'shadow/bloom');
    const hero=art.pool.get('Human').list[0],point=project(...hero.joints.Head.matrixWorld.elements.slice(12,15));
    check(point&&point.x>0&&point.x<ov.width&&point.y>0&&point.y<ov.height,'hero in frame');
    const single=props=>{
      art.begin();clearTailoring();IO.n=IS.n=IA.n=IF.n=0;
      drawHero({...heroState(),t:1.3,...props});
      check(!MS.sp&&Array.from(art.pool.values()).some(g=>g.used),'rig missing')
    };
    const idleArm=hero.joints.ElbowL.rotation.x,idleKnee=hero.joints.KneeL.rotation.x;
    single({k:'mage',charging:true,charge:.8,cast:.81});
    check(Math.abs(hero.joints.ElbowL.rotation.x-idleArm)>.02,'casting pose');
    single({move:1,walk:1.66});
    check(Math.abs(hero.joints.KneeL.rotation.x-idleKnee)>.02,'walking pose');
    const wearing=name=>hero.layers.some(mesh=>mesh.material.name===name&&mesh.visible&&mesh.material.visible);
    single({k:'warrior',gv:'3333333',hr:0,bd:3});
    check(wearing('Helm')&&wearing('ChestPlate')&&wearing('ShieldCloth')&&!wearing('Robe_Cloth'),'plate loadout');
    single({k:'mage',gv:'1--0---',hr:1,g:1,move:1,walk:2});
    check(wearing('Robe_Cloth')&&wearing('Long')&&!wearing('Legs')&&!wearing('Beard')&&
      !wearing('Helm')&&!wearing('ShieldCloth')&&!wearing('ChestPlate'),'caster layers after a plate wearer');
    single({k:'rogue',gv:'1--0---',hr:4,bd:0,g:0});
    check(wearing('Legs')&&wearing('Straps')&&!wearing('Long')&&!wearing('Crop')&&!wearing('Robe_Cloth'),'reset pooled outfit');
    for(const shape of ['bear','cat'])single({[shape]:true,move:.8,walk:2});
    for(const mk of Object.keys(MOUNTS))single({mk,ride:1,move:.8,walk:2});
    for(const race of keys){
      const state={...heroState(),race,sk:RACES[race].sk[0]};
      for(const k of Object.keys(CLASSES))for(const g of [0,1]){
        art.begin();clearTailoring();IO.n=IS.n=IA.n=IF.n=0;VX.n=VX.m=0;
        drawHero({...state,k,g,move:.9,walk:1.4,cast:.9,gv:'3333333'});
        check(!MS.sp,'hero stack');check(Array.from(art.pool.values()).some(group=>group.used),'GLB '+race);
        const rig=Array.from(art.pool.values()).find(group=>group.used&&group.list[0].layers.length)?.list[0];
        check(rig&&rig.collider&&!rig.collider.visible,'fitted hero '+race+' '+k);
        for(const mesh of rig.layers)check(mesh.visible===mesh.material.visible,'shadow '+mesh.name);
        for(const joint of Object.values(rig.joints))check(joint.matrixWorld.elements.every(Number.isFinite),'joints '+race+' '+k)
      }
    }
    // Exercise the real character factory and render both variants of a race
    // together. Reuse the first pool slot with the opposite gender afterward.
    const initialPlayer=P,initialCamY=camY;
    const {races:filesByRace}=await import('./fantasy.mjs');
    const spawned=[],inspected=new Set();
    const part=(actor,name)=>actor.layers.find(mesh=>mesh.material.name===name);
    const extent=(actor,name,axis)=>{
      const box=part(actor,name).geometry.boundingBox;
      return box.max[axis]-box.min[axis]
    };
    // Sample the same height band in both rest meshes. A uniform scale
    // or a color change alone must never satisfy the silhouette checks.
    function band(actor,name,lo,hi,joint){
      const mesh=part(actor,name),{position:p,skinIndex:j}=mesh.geometry.attributes;
      let radius=0,front=-Infinity,back=Infinity;
      for(let i=0;i<p.count;i++){
        const y=p.getY(i);
        if(y<lo||y>hi||joint&&!mesh.skeleton.bones[j.getX(i)].name.startsWith(joint))continue;
        radius=Math.max(radius,Math.abs(p.getX(i)));
        front=Math.max(front,p.getZ(i));back=Math.min(back,p.getZ(i))
      }
      check(Number.isFinite(front)&&Number.isFinite(back),name+' missing height band');
      return {radius,front,back}
    }
    const checkGeometry=(mesh,label)=>{
      const geo=mesh.geometry;
      if(inspected.has(geo))return;
      inspected.add(geo);
      const {position,normal,skinIndex,skinWeight,uv}=geo.attributes;
      for(const attr of [position,normal,skinIndex,skinWeight]){
        check(attr.count===position.count&&attr.array.every(Number.isFinite),label+' attributes')
      }
      check(geo.index.count%3===0&&geo.index.array.every(i=>i<position.count),label+' indices');
      check(skinIndex.array.every(i=>i<mesh.skeleton.bones.length),label+' influences');
      for(let i=0;i<position.count;i++){
        const sum=skinWeight.getX(i)+skinWeight.getY(i)+skinWeight.getZ(i)+skinWeight.getW(i);
        check(Math.abs(sum-1)<.001,label+' weights')
      }
      if(mesh.material.map){
        check(mesh.material.map.isCanvasTexture&&uv?.count===position.count&&uv.array.every(Number.isFinite),label+' paint')
      }
      for(const delta of geo.morphAttributes.position||[]){
        check(delta.count===position.count&&delta.array.every(Number.isFinite),label+' motion '+delta.name);
        if(delta.name==='settle')for(let i=0;i<delta.count;i++){
          const distance=Math.hypot(delta.getX(i),delta.getY(i),delta.getZ(i));
          check(distance<.01&&(!distance||position.getY(i)>1.01&&position.getY(i)<1.473),label+' fitted chest')
        }
      }
    };
    function channel(actor,tag,key){
      const mesh=part(actor,tag);
      const value=mesh.morphTargetInfluences?.[mesh.morphTargetDictionary?.[key]];
      check(Number.isFinite(value)&&Math.abs(value)<=1,tag+' '+key);
      return value
    }
    function checkStride(actor,state){
      const label=state.race+' '+state.g+' stride ';
      const fabric=['Legs','Kilt','KiltTrim'].map(name=>part(actor,name));
      for(const mesh of fabric){
        const geo=mesh.geometry,{skinIndex:j,skinWeight:w,position:p}=geo.attributes;
        const delta=geo.morphAttributes.position?.[0];
        check(geo.morphTargetsRelative&&delta?.count===p.count,label+mesh.name+' settling layer');
        const mixed=new Set();
        for(let i=0;i<p.count;i++){
          const distance=Math.hypot(delta.getX(i),delta.getY(i),delta.getZ(i));
          check(distance<.01&&(p.getY(i)<.854||!distance),label+' bounded offset and pinned belt');
          if(w.getX(i)>0&&w.getX(i)<1){
            for(let k=0;k<3;k++)if(w.getComponent(i,k)>0)mixed.add(mesh.skeleton.bones[j.getComponent(i,k)].name)
          }
        }
        check(['Pelvis','ThighL','ThighR'].every(b=>mixed.has(b)),label+mesh.name+' hip blend')
      }
      let peak=0,min=0,high=0,low=0;
      const pose={...state,k:'warrior',hr:1,gv:'-------'};
      for(let i=0;i<32;i++){
        single({...pose,move:1,t:2+i/30,walk:i*Math.PI/16});
        const weight=fabric[0].morphTargetInfluences[0];
        const rig=actor.joints;
        check(rig.Pelvis.position.y>.715&&rig.Pelvis.position.y<.81,label+' controlled rise');
        check(Math.abs(rig.Cape.rotation.x)<.25&&Math.abs(rig.Head.rotation.z)<.05,label+' cape and head');
        for(const suffix of ['L','R']){
          const ankle=rig['Foot'+suffix],knee=rig['Knee'+suffix];
          check(ankle.matrixWorld.elements.every(Number.isFinite)&&knee.rotation.x>=0&&knee.rotation.x<1.8,label+' smooth recovery')
        }
        const chest=channel(actor,'Tunic','settle');
        check(['Skin','Cloth','Straps','Facing'].every(tag=>channel(actor,tag,'settle')===chest),label+' chest seams');
        high=Math.max(high,chest);low=Math.min(low,chest);
        check(Math.abs(weight)<=1&&fabric.every(m=>m.morphTargetInfluences[0]===weight),label+' seam motion');
        peak=Math.max(peak,weight);min=Math.min(min,weight)
      }
      check(peak>.2&&min<-.2,label+' footfall response');
      for(let i=0;i<20;i++)single({...pose,t:2+(32+i)/30,move:0});
      check(fabric.every(m=>m.morphTargetInfluences[0]===0),label+' idle reset');
      check(high>.2&&low<-.2&&channel(actor,'Tunic','settle')===0,label+' chest response and reset');
      const seed=actor.fitting.life.seed;
      const t=3*(3.78+.38*Math.sin(seed))-2.61-seed*.71+.085;
      single({...pose,t});
      const breath=channel(actor,'Tunic','breath'),sway=channel(actor,'Long','sway');
      check(channel(actor,'Detail','blink')>.99&&channel(actor,'Iris','blink')>.99,label+' eyes close');
      single({...pose,t:t+.51});
      check(!channel(actor,'Detail','blink')&&!channel(actor,'Iris','blink'),label+' eyes reopen');
      check(channel(actor,'Tunic','breath')!==breath&&channel(actor,'Long','sway')!==sway,label+' idle motion');
      for(let i=0;i<5;i++)single({...pose,t:t+.55+i/30,move:1,walk:1.5,gv:'3333333'});
      check(!channel(actor,'Tunic','settle')&&!channel(actor,'Skin','breath')&&
        !part(actor,'ChestPlate').geometry.userData.channels,label+' rigid armor')
    }
    for(const race of keys){
      const id=filesByRace[race],states=[],height=bodyOf({race}).scale;
      for(const g of [0,1]){
        newHero({race,g,f:RACES[race].f,cls:RACES[race].cls[0],name:'Sculpt',sk:0,hc:1,hr:6,bd:0});
        check(P.g===g&&P.race===race&&[P.x,P.y,P.z,P.hp].every(Number.isFinite)&&P.hp>0,'spawn '+race+' '+g);
        check(P.y===HOMES[race].g+1&&P.x===HOMES[race].x+.5&&P.z===HOMES[race].z+3.5,'hometown '+race);
        const state=heroState();
        check(state.g===g&&state.race===race,'state '+race);
        states.push({...state,x:10+(g-.5)*1.58*height,y:11,foot:11,z:10,t:1.1,a:Math.PI/2,
          move:0,walk:0,atk:0,cast:0,ride:0})
      }
      setCamera([10,11+1.18*height,10+2.59*height],[10,11+height,10]);
      art.begin();clearTailoring();IO.n=IS.n=IF.n=IV.n=IA.n=VX.n=VX.m=0;CUR=IO;
      states.forEach(state=>drawHero(state));
      renderFrame(false);
      check(!MS.sp&&gl.getError()===0&&art.pool.get(id)?.used===2,'pair '+race);
      const [male,female]=art.pool.get(id).list;
      const pivots={};
      art.assets.get(id).scene.traverse(n=>{if(n.isBone)pivots[n.name]=n});
      for(const [g,actor] of [male,female].entries()){
        check(actor.fitting?.variant===g&&actor.pivot.visible&&actor.collider&&!actor.collider.visible,race+' variant '+g);
        check(actor.fitting.badge.parent&&actor.fitting.badge.visible,race+' badge');
        check(Object.keys(actor.joints).length===Object.keys(pivots).length,race+' joint count');
        for(const [name,joint] of Object.entries(actor.joints)){
          const orig=pivots[name];
          check(orig&&joint.position.distanceTo(orig.position)<1e-6&&joint.parent.name===orig.parent.name,race+' pivot '+name);
          check(joint.matrixWorld.elements.every(Number.isFinite),race+' pose '+name)
        }
        for(const mesh of [...actor.layers,actor.fitting.badge])checkGeometry(mesh,race+' '+mesh.name);
        for(const name of ['ChestPlate','Bracer','Robe_Cloth']){
          check(part(actor,name).material.map?.isCanvasTexture,race+' texture '+name)
        }
        spawned.push(race+(g?'/female':'/male'))
      }
      check(part(male,'Skin').skeleton!==part(female,'Skin').skeleton,race+' independent poses');
      check(part(male,'Skin').material!==part(female,'Skin').material,race+' independent costumes');
      for(const name of ['Skin','Brow','Locks','Tunic','ChestPlate','Sleeve','Bracer','Legs','Tassets']){
        const a=part(male,name).geometry.attributes.position.array,b=part(female,name).geometry.attributes.position.array;
        check(a.length!==b.length||a.some((v,i)=>Math.abs(v-b[i])>.0001),race+' vertex sculpt '+name)
      }
      check(extent(female,'Bracer','z')<extent(male,'Bracer','z')&&
        extent(female,'ShoulderPlate','x')<extent(male,'ShoulderPlate','x')&&
        extent(female,'Tassets','x')>extent(male,'Tassets','x'),race+' profile');
      for(const tag of ['Tunic','ChestPlate']){
        check(band(female,tag,1.21,1.335).front>band(male,tag,1.21,1.335).front+.055,race+' fitted '+tag);
        check(band(female,tag,.95,1.05).radius<band(male,tag,.95,1.05).radius,race+' waist '+tag)
      }
      const leg=g=>band(g,'Legs',.65,.81,'Thigh');
      check(leg(female).radius>leg(male).radius+.009&&leg(female).back<leg(male).back-.04,race+' thigh and seat');
      check(band(female,'Kilt',.70,.80).back<band(male,'Kilt',.70,.80).back-.018,race+' rear hem');
      if(race==='orc'||race==='goblin'){
        const gob=race==='goblin';
        // The Goblin skull sits lower in bind space. Measure below the
        // shared corners of the mouth, where the mandible actually tapers.
        const chin=rig=>band(rig,'Skin',1.49,gob?1.513:1.53,'Head').radius;
        for(const rig of [male,female]){
          const face=band(rig,'Skin',1.46,1.85,'Head');
          const jaw=chin(rig);
          check(gob?face.radius>.39:face.radius>.219&&face.radius<.30,race+' ear silhouette');
          check(gob?jaw<.09:jaw>(rig===male?.12:.085),race+' lower jaw');
          check(face.front>(gob?.248:.197),race+' nose projection');
          check(part(rig,'Iris').geometry.index.count>0&&part(rig,'Brow').geometry.index.count>0,race+' facial layers')
        }
        check(chin(male)>chin(female)+.018,race+' jaw taper')
      }
      const left=part(male,'ChestPlate').geometry,right=part(female,'ChestPlate').geometry;
      single(states[1]);
      check(part(male,'ChestPlate').geometry===right,race+' reuse female');
      single(states[0]);
      check(part(male,'ChestPlate').geometry===left,race+' reuse male');
      check(male.fitting.catalog.badges.size===Object.keys(CLASSES).length,race+' class insignia');
      for(const g of [0,1]){
        const state=states[g];
        single({...state,k:'warrior',g,hr:1,gv:'-------',move:1,walk:2.21});
        const fitted=male.fitting.catalog.variants[g].h;
        check(fitted.groom&&fitted.tailored,race+' hair and outfit');
        if(fitted.animal)check(fitted.mane,race+' mane');
        else if(!fitted.orc&&!fitted.gob&&(race!=='undead'||g)){
          check(fitted.portrait&&part(male,'Skin').geometry.attributes.position.count>4500,race+' face')
        }
        check(part(male,'Tunic').visible&&part(male,'Sleeve').visible&&part(male,'Legs').visible&&
          !part(male,'ChestPlate').visible&&!part(male,'Helm').visible,race+' travel clothes');
        if(!fitted.animal)check(part(male,'Long').visible&&part(male,'Sidelocks').visible,race+' long style');
        if(fitted.wolf){
          const hair=['Crop','Locks','Long','Part','Sidelocks','Pony','Crest','Curl','Braid','Knot','Spiky','Twin','Bob','Stubble','Goatee','Whiskers','Beard','Plaits'];
          for(let hr=0;hr<14;hr++){
            single({...state,k:'warrior',g,hr,bd:hr%7,gv:'-------'});
            check(part(male,'Mane').visible&&hair.every(tag=>!part(male,tag)?.visible),race+' coat only '+g+' '+hr)
          }
        }
        if(race==='ogre'){
          const jaw=band(male,'Skin',1.452,1.516,'Head');
          check(jaw.front>.204&&jaw.radius>.097,'projecting Ogre jaw '+g)
        }
        for(const [k,spec] of [['mage','arcane'],['mage','fire'],['mage','frost'],['warlock','demo'],['druid','feral']]){
          single({...state,k,g,spec,gv:'2222222',move:1,walk:2.21});
          const kit=male.fitting.layers;
          for(const key of ['mantle','cowl','cuffs','bodice','runes','jewels','veil']){
            const mesh=kit?.get(key);
            check(mesh?.visible&&mesh.skeleton===male.fitting.badge.skeleton,race+' '+spec+' fitted '+key);
            checkGeometry(mesh,race+' '+spec+' '+key)
          }
        }
        single({...state,k:'warrior',g,hr:1,gv:'-------',move:1,walk:2.21});
        check(!Array.from(male.fitting.layers.values()).some(m=>m.visible),race+' pooled outfit');
        const neck=part(male,'Skin');
        const {skinWeight:w,skinIndex:j}=neck.geometry.attributes;
        const head=neck.skeleton.bones.findIndex(b=>b.name==='Head');
        let blends=0;
        for(let i=0;i<w.count;i++)if(j.getY(i)===head&&w.getY(i)>0&&w.getY(i)<1)blends++;
        check(blends>60,race+' weighted neck');
        checkStride(male,state);
        single({...state,k:'mage',g,hr:6,gv:'1--0---',charging:true,cast:.75,charge:.8});
        check(part(male,'Robe_Cloth').visible&&part(male,'Braid').visible===(race!=='worgaen')&&!part(male,'Legs').visible,race+' casting outfit');
        single({...state,k:'warrior',g,hr:4,gv:'3333333'});
        const layers=['ShoulderTrim','HelmTrim','TassetTrim','ShinTrim','ChestTrim','CrestStone','Gold_Trim'];
        const cuts=male.fitting.catalog.variants[g].forged;
        for(const key of layers){
          const mesh=part(male,key);
          check(mesh.geometry===cuts.get(key)[0],race+' plate '+key);
          checkGeometry(mesh,race+' star '+key)
        }
        single({...state,k:'ranger',g,hr:4,gv:'3333333'});
        for(const key of layers){
          const mesh=part(male,key);
          check(mesh.geometry===cuts.get(key)[1],race+' mail '+key);
          checkGeometry(mesh,race+' fang '+key)
        }
        single({...state,k:'warrior',g,hr:4,gv:'3333333'});
        check(!part(male,'Braid').visible&&!part(male,'Long').visible&&part(male,'Helm').visible&&
          part(male,'ChestPlate').visible,race+' equipped state')
      }
    }
    // Exercise companion ownership and the actual form and pet draw paths.
    newHero({race:'orc',g:1,f:1,cls:'warlock',name:'Pact',sk:0,hc:1,hr:1,bd:0});
    P.lvl=4;P.spec='afflic';P.petCd=0;MINIONS=[];
    check(!petWant(),'early pact');
    P.lvl=5;
    const inspectRig=(key,bone)=>{
      const group=art.pool.get(key);
      check(group?.used===1,'companion render '+key);
      const actor=group.list[0];
      for(const part of Object.values(actor.joints))check(part.matrixWorld.elements.every(Number.isFinite),'companion matrix '+key);
      return actor.joints[bone].rotation.clone()
    };
    for(const [spec,kind,key] of [['afflic','nightmaw','Nightmaw'],['destro','cinderkin','Cinderkin'],['demo','veilguard','Veilguard']]){
      P.spec=spec;
      for(let i=0;i<3;i++)updPets(.016);
      const pet=petMinion();
      check(MINIONS.length===1&&pet?.pet===kind&&pet.hp===pet.maxhp&&pet.hp>0,'pact '+spec);
      art.begin();drawMinions(.41);
      const limb=kind==='nightmaw'?'LegR0':'FanL',rest=inspectRig(key,limb);
      Object.assign(pet,{move:1,walk:1.5,atkT:.43});
      art.begin();drawMinions(.89);check(!rest.equals(inspectRig(key,limb)),'pact motion '+spec)
    }
    MINIONS=[];summonPet('felguard',300,true);updPets(.016);
    check(MINIONS.length===1&&MINIONS[0].pet==='felguard'&&!petMinion(),'timed guard priority');
    MINIONS[0].t=0;updMinions(.02);updPets(.02);
    check(MINIONS.length===1&&petMinion()?.pet==='veilguard','guard expiry');
    MINIONS=[];P.petCd=20;updPets(19);check(!petMinion(),'early resummon');
    updPets(1);check(petMinion()?.pet==='veilguard','pact cooldown');
    P.cls='mage';P.spec='frost';updPets(.1);updPets(.1);
    check(petMinion()?.pet==='fairy','fairy summon');
    art.begin();drawMinions(.1);const fan=inspectRig('Lumenwing','FanR');
    art.begin();drawMinions(.28);check(!fan.equals(inspectRig('Lumenwing','FanR')),'fairy wing');
    MINIONS=[];P.cls='druid';
    for(const [shape,key] of [['bear','BriarBear'],['cat','MoonProwler']]){
      single({[shape]:true,move:0,walk:0,atk:0});
      const foot=inspectRig(key,'LegR0');
      single({[shape]:true,move:1,walk:1.6,atk:.33});
      check(!foot.equals(inspectRig(key,'LegR0')),key+' gait');
      single({bear:false,cat:false});
      check(!art.pool.get(key).used,key+' released')
    }
    P=initialPlayer;camY=initialCamY;recalc();
    console.log('Spawned and rendered',spawned.length,'heroes across',keys.length,'races');
    console.log(spawned.join(' '));
    return [keys,r]
  }
  const client=html.replace(/<link [^>]*>/g,'').replace(/  setTimeout\(\(\)=>\{try\{genWorld\(\);buildMap\(\);spawnMobs.*?\},40\);/,()=> 'window.runArt='+exercise.toString()+';');
  await page.route(host+'/?armory=0',r=>r.fulfill({contentType:'text/html',body:client}));
  await page.goto(host+'/?armory=0');
  const [keys,render]=await page.evaluate(files=>window.runArt(files),files);
  console.log(keys.length,'races',files.length,'assets');
  const capture=async(name,data)=>{
    if(process.env.PREVIEW_DIR){
      const {writeFile}=await import('node:fs/promises');
      await writeFile(process.env.PREVIEW_DIR+'/'+name+'.png',Buffer.from(data.split(',')[1],'base64'))
    }
  };
  await capture('line',render);
  for(const [label,group] of Object.entries({movement:['worgaen','emberelf','dwarf'],demons:['felguard','fimp','rfelguard'],forms:['ogre','lumari','goblin']})){
    await capture(label,await page.evaluate(names=>window.drawBatch(names,1.9),group))
  }
  console.log(await page.evaluate(()=>window.drawTypes()));
  await capture('dragon',await page.evaluate(()=>window.drawDragon()));
  await capture('stomach',await page.evaluate(()=>window.drawRaid()));
  assert.deepEqual(errors,[]);
}finally{await browser.close();server.kill()}
