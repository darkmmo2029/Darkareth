// Exercise the shipped inline client inside a disposable WebGL2 page.
import {chromium} from 'playwright';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
function exercise(){
  const check=(ok,what)=>{if(!ok)throw Error(what)};
  resize();dayT=110;computeEnv();genWorld();buildMap();started=true;
  newHero({race:'ogre',f:1,cls:'warrior',name:'Tester',g:0,sk:0,hc:1,hr:1});
  P.lvl=60;recalc();P.hp=maxHp();window.__T={};
  enterInstance('dun','eye');
  const eye=mobs.find(m=>m.t==='oldeye'),maw=mobs.find(m=>m.t==='oldmaw'),flesh=mobs.filter(m=>m.t==='flesh');
  const floor=()=>check(P.y===11&&P.onGround&&P.vy===0&&!collides(P.x,P.y,P.z)&&collides(P.x,P.y-.02,P.z)&&camY===11,'grounding '+JSON.stringify([P.x,P.y,P.z,P.vy]));
  const outside=()=>{floor();check(!P.isDevoured&&!inStomach(P)&&!acidTick&&!P.buffs.digestiveAcid&&Math.hypot(P.x-RAIDC.x,P.z-RAIDC.z)<20,'exit')};
  check(!devourMe(),'entry before p2');
  Object.assign(P,{x:98.5,y:11,z:80.5});eye.dead=true;updRaid(.05);check(!maw.dormant&&stomachTargets().length===2,'wake');
  maw.state='chase';maw.tgt=P;P.pitch=.2;P.dash={tg:maw};castBar={};P.chan={};P.vy=-22;camDist=23;
  RAID.dev=.01;updRaid(.02);
  check(P.isDevoured&&!P.dash&&!castBar&&!P.chan,'automatic devour');floor();
  check(bots.every(b=>!inStomach(b)),'excluded bots');
  const oldPos=P.x;check(!devourMe()&&oldPos===P.x,'double enter');
  bots[0].dead=true;bots[0].rt=0;updBots(.05);check(!inStomach(bots[0]),'bot respawn');
  const first=target;cycleTarget(false);check(first&&target&&target!==first&&target.t==='flesh','tab');cycleTarget(false);
  const p=project(...eCenter(target)),rect=ov.getBoundingClientRect();
  check(p&&pickAny(rect.x+p.x*rect.width/ov.width,rect.y+p.y*rect.height/ov.height)?.e===target,'click target');
  const hp=P.hp;updRaid(.92);check(P.hp===hp,'early acid');updRaid(.1);check(P.hp<hp,'acid tick');
  for(const race of Object.keys(RACES)){
    P.race=race;
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6;
      Object.assign(P,{x:STOM.x,y:11,z:STOM.z,a,pitch:i%2?.8:-.95});
      physics(.05,-Math.cos(a)*22,-Math.sin(a)*22,false);
      camUpdate(.016,2);
      check(inStomach(P)&&!collides(P.x,P.y,P.z)&&!solidAt(...CAM.eye)&&CAM.eye.every(Number.isFinite),'wall/camera '+race+i)
    }
  }
  P.y=-30;confineStomach();floor();P.race='ogre';P.pitch=0;
  Object.assign(P,{x:STOM.x,y:11,z:STOM.z});P.buffs.digestiveAcid=4;P.buffs.stone=3;
  for(let cycle=0;cycle<3;cycle++){
    for(const f of flesh){
      check(!f.dead&&f.hp>0&&enemies().includes(f),'available tentacle '+cycle);
      hurtMob(f,f.maxhp+5,P);updRaid(.016);
      if(f===flesh[0])check(P.isDevoured&&target===flesh[1],'second target')
    }
    outside();check(P.buffs.stone===3&&maw.weak===18&&RAID.wk,'weakness '+cycle);
    for(let i=0;i<361;i++)updRaid(.05);
    check(stomachTargets().length===2&&!RAID.wk&&!maw.weak&&RAID.dev>15,'reset '+cycle);
    for(let i=0;i<321;i++)updRaid(.05);
    check(P.isDevoured,'repeat devour '+cycle);floor();
  }
  P.z=STOM.padZ;acidTick=.001;const before=P.hp;updRaid(.016);outside();check(P.hp===before&&!maw.weak,'escape before acid');
  net.myPeer='test';maw.rp='leader';
  const msg={dv:['test',1],wk:0};recvExtra(maw,msg);check(P.isDevoured,'first network event');
  throwOut(P);recvExtra(maw,msg);outside();
  recvExtra(maw,{dv:['test',3],wk:0});check(P.isDevoured,'next network event');
  recvExtra(maw,{wk:15});updRaid(.01);outside();
  recvExtra(maw,{dv:['test',2],wk:0});outside();
  // Exercise the full snapshot reader with a rearm sent after the Devour event.
  net.room={};INST.grp='raid';const remote={peer:'leader',ii:'raid',x:100,z:80};
  const packet=(m,oc,extra)=>[m.ix,Math.round(m.x*10),110,Math.round(m.z*10),0,m.maxhp,oc,1,0,extra];
  const send=mb=>recvMobs(remote,{mv:mobV(),mb});
  const serial=100+Math.max(...flesh.map(f=>f.oc||0));
  for(const f of flesh){f.dead=true;f.own=false;f.hp=0}
  const dev=packet(maw,serial,{dv:['test',4],wk:0});
  send([dev,...flesh.map(f=>packet(f,serial,0))]);
  check(P.isDevoured&&stomachTargets().length===2,'same snapshot Devour and rearm');
  throwOut(P);send([dev]);outside();
  send([[flesh[0].ix,0,0,0,0,0,serial-1,-1,0,0]]);
  check(stomachTargets().length===2,'stale death after rearm');
  send([packet(maw,serial,{dv:['test',5],wk:0})]);check(P.isDevoured,'second snapshot');
  send([packet(maw,serial,{wk:17})]);updRaid(.016);outside();
  send([packet(maw,serial,{wk:0})]);
  for(const f of flesh){f.rp=null;f.own=true}
  maw.own=true;maw.rp=null;RAID.wk=false;
  check(mobStates().slice(0,3).every(s=>[maw,...flesh].includes(mobs[s[0]])),'priority');
  net.room=null;INST.grp='';
  devourMe();RAID.inside=29.99;updRaid(.03);outside();
  devourMe();maw.dead=true;updRaid(.016);outside();
  maw.dead=false;P.hp=1;devourMe();acidTick=0;updRaid(.02);
  check(dead&&!P.isDevoured&&acidTick===0,'acid death');
  INST.rt=0;updInst(.05);check(!dead&&!inStomach(P),'respawn');
  P.x=98;P.z=80;devourMe();check(P.isDevoured,'last entry');exitInstance();
  check(!INST&&!P.isDevoured&&acidTick===0,'leave');
  return {races:Object.keys(RACES).length,cycles:3,roomSweeps:Object.keys(RACES).length*12}
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try{
  const page=await browser.newPage({viewport:{width:960,height:640}});
  const errors=[];page.on('pageerror',e=>{console.error(e);errors.push(e.message)});
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  const client=html.replace(/<link [^>]*>/g,'').replace(/  setTimeout\(\(\)=>\{try\{genWorld\(\);buildMap\(\);spawnMobs.*?\},40\);/,()=> 'window.testEye='+exercise.toString()+';');
  await page.setContent(client);
  console.log(await page.evaluate(()=>window.testEye()));
  assert.deepEqual(errors,[])
}finally{await browser.close()}
