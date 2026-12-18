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
        check(art.pool.get('Vaelgrim').used&&baseline.every((x,j)=>Math.abs(x-m.headM[j])<.00001),'breath socket '+state)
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
        check(Array.from(art.pool.values()).some(g=>g.used),'unmapped '+key);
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
    return [keys,r]
  }
  const client=html.replace(/<link [^>]*>/g,'').replace(/  setTimeout\(\(\)=>\{try\{genWorld\(\);buildMap\(\);spawnMobs.*?\},40\);/,()=> 'window.runArt='+exercise.toString()+';');
  await page.route(host+'/',r=>r.fulfill({contentType:'text/html',body:client}));
  await page.goto(host+'/');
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
