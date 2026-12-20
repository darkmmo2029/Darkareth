import {chromium} from 'playwright';
import {readFile,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import assert from 'node:assert/strict';
const port=4327,host='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['server.js'],{cwd:new URL('../',import.meta.url),env:{...process.env,PORT:String(port),DATA_FILE:'artifacts/unused.json'}});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try{
 const page=await browser.newPage({viewport:{width:1024,height:650}}),errors=[];
 page.on('pageerror',e=>{errors.push(e.message);console.log(e.stack.slice(0,530))});
 page.on('console',m=>{if(['error','warning','log'].includes(m.type())){console.log(m.text().slice(0,370));if(m.type()==='error'||/GL_INVALID|GL Error|Failed to load|Armory/.test(m.text()))errors.push(m.text().slice(0,160))}});
 const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
 async function exercise(){
  await artReady;if(!art?.wardrobe)throw Error('No optional renderer');
  resize();dayT=110;computeEnv();lightEnv();SET.shadows=true;SET.bloom=true;
  genWorld();for(const ch of chunks)ch.dirty=false;
  newHero({race:'human',f:0,cls:'warrior',name:'Test',g:0,sk:0,hc:1,hr:1});
  started=true;Object.assign(P,{x:10,y:11,z:10,lvl:60});recalc();P.hp=maxHp();
  await Promise.all(['Human','Orc','Goblin','Imp'].map(k=>art.load(k)));
  const state=heroState();console.log('initial flag',state.flag);
  const check=(x,s)=>{if(!x)throw Error(s)};
  // Test the saved roster path independently from the in-world pawn.
  const snap={roster,selId,creating,preview};
  try{
   creating=false;selId='preview-test';
   for(const [spec,wt] of [['arms','greataxe'],['fury','greatsword'],['fury','sword'],['','greataxe']]){
    const weapon={s:'weapon',c:'warrior',q:3,n:'Iron Test',u:'iron-test-4',wt,il:32};
    const hero={id:selId,race:'ogre',f:1,cls:'warrior',spec,g:1,sk:0,hc:0,hr:0,eq:{weapon}};
    roster={heroes:[hero],last:selId};
    updatePreview();
    $('tryKit').querySelector('[data-show="2"]').click();
    check(fittingView.zoom===2,'portrait');
    $('tryKit').querySelector('[data-swing]').click();tryPose(.3,.3);
    check(preview.atk>0&&fittingView.zoom===0,'attack preview');
    const opts=heroOpts(preview);
    check(opts.held===wt,'roster '+spec+' equipped '+wt+' showed '+opts.held);
    check(opts.wd===wdOf(weapon)&&opts.wq===weapon.q,'lost roster weapon detail');
    check(!!opts.twoH===(wt!=='sword')&&!opts.shield,'wrong hand configuration');
    showInspect({name:'Test',race:'ogre',k:'warrior',lvl:32,wt},[{s:'weapon',q:3,n:weapon.n,il:32}]);
    check($('pBody').querySelector('img').src===iconOf(weapon),'wrong inspect icon '+wt);
   }
   roster.heroes[0].eq={};updatePreview();
   check(heroOpts(preview).gear.q[0]===-1,'empty roster weapon slot');
   creating=true;updatePreview();check(preview.wd===0&&!preview.wt,'new character inherited a weapon');
  }finally{
   ({roster,selId,creating,preview}=snap)
  }
  const originalHeld=held;
  try{
   const hand={tool:'w',arm:'#aa8855',skin:'#aa8855',wq:3,bob:0,atk:0,cast:0};
   let called;
   held=(kind,q,o)=>{called=[kind,q,o.wd];originalHeld(kind,q,o)};
   CUR=IV;
   for(const kind of ['sword','greatsword','greataxe','axe','mace','staff','wood','dark','bonestaff','runeblade','bow',null]){
    for(let wd=0;wd<6;wd++){
     called=null;IV.n=0;
     drawViewmodel({...hand,held:kind,wd,atk:wd/6,bowD:wd/6,variant:wd%2});
     check(kind?called?.[0]===kind&&called[1]===3&&called[2]===wd:!called,'first-person weapon '+kind+' '+wd);
     check(MS.sp===0,'first-person transform stack')
    }
   }
  }finally{held=originalHeld;CUR=IO;IV.n=0}
  const info=art.wardrobe.info;
  async function batch(names,render=false){
   const frame=()=>{
    setCamera([10,12.31,14.92],[10,12.04,10]);art.begin();IO.n=IS.n=IF.n=IV.n=IA.n=VX.n=VX.m=0;clearTailoring();CUR=IO;
    names.forEach(([race,k,g,gv,phase],i)=>{
     const x=10+(i-(names.length-1)/2)*1.81;
     if(RACES[race])drawHero({...state,x,race,k,sk:RACES[race].sk[0],g,hc:'#4b3345',gv:gv||'4444444',a:Math.PI/2+.12,walk:phase||0,move:phase?1:0,t:1,charging:k==='mage',cast:k==='mage'?1:0});
     else{const m=mkMob(race,x,11,10,60);m.a=Math.PI/2+.11;m.moving=0;drawMob(m,1.3)}
     check(MS.sp===0,'stack')
    })
   };
   frame();await Promise.all(info.requests);const prev=info.hits;frame();
   check(info.hits-prev===names.length,'bad hits '+JSON.stringify(names)+' got '+(info.hits-prev));
   for(const x of art.scene.children.filter(n=>n.visible&&n.name.startsWith('Armory_'))){
    x.traverse(n=>{if(n.isBone)check(n.matrixWorld.elements.every(Number.isFinite),'joint');if(n.name==='Collision')check(!n.visible,'collider')})
   }
   if(render){renderFrame(false);check(!gl.getError(),'gl');return view.toDataURL('image/jpeg',.92)}
  }
  const line=await batch([['ogre','warrior',0],['lumari','mage',1],['goblin','warlock',0]],true);
  const mobs1=await batch([['bandw'],['fimp'],['trogg']],true);
  await batch([['bandc'],['cultist']]);
  const jobs=['warrior','mage','druid','reaper','necro','ranger','shaman','cleric','warlock','rogue'];
  for(const [i,race]of Object.keys(RACES).entries())await batch([[race,jobs[i%10],0,'4444444',1.24],[race,jobs[(i+3)%10],1,'0--0---',1.75]]);
  const {armory}=await import('/fantasy.mjs');
  const T=await import('/three-runtime.mjs');
  const kit=armory(T);
  const pawn=(race,job,f,type,gv='3333333',spec='')=>{
   const h=heroOpts({...state,race,k:job,g:f,gv,spec,wt:type});
   return kit.make({race,job,f,weapon:h.held,shield:!!h.shield,slots:h.gear.q})
  };
  for(const type of ['greataxe','greatsword']){
   const item=validItem({...P.eq.weapon,wt:type},'warrior');
   check(item?.wt===type,'lost weapon '+type);
   const a=await pawn('ogre','warrior',0,item.wt,'3333333',type==='greataxe'?'arms':'fury');
   check(a.tool===type&&!a.shield,'two-handed weapon selection');
   for(let i=0;i<=24;i++){
    kit.pose(a,{atk:1-i/24,t:i/24,move:.3,walk:2,run:1});
    a.pivot.updateMatrixWorld(true);
    const hand=a.j.focus.worldToLocal(a.j.second.getWorldPosition(new T.Vector3()));
    check(Math.hypot(hand.x,hand.y)<.002&&hand.z<0&&hand.z>-.36,'swing grip '+hand.toArray());
   }
   for(const walk of [0,1.5,3,-1]){
    kit.pose(a,{walk,move:1});a.pivot.updateMatrixWorld(true);
    const grip=a.j.focus.worldToLocal(a.j.second.getWorldPosition(new T.Vector3()));
    check(Math.hypot(grip.x,grip.y)<.002&&grip.z<0&&grip.z>-.36,'offhand grip '+grip.toArray())
   }
  }
  const unarmed=await pawn('human','warrior',1,'','---0---');
  check(!unarmed.shield&&!unarmed.j.focus.children.length,'empty weapon slot');
  const expected={warrior:'sword',rogue:'dagger',ranger:'bow',druid:'wood',mage:'staff',necro:'bonestaff',shaman:'axe',reaper:'runeblade',cleric:'mace',warlock:'dark'};
  const v=new T.Vector3();let poses=0,drift=0;
  for(const [i,race]of Object.keys(RACES).entries())for(const f of [0,1]){
   const job=jobs[(i+f)%10],a=await pawn(race,job,f,expected[job]);
   check(a.tool===expected[job],race+' '+job+' type');
   check(a.j.focus.children.length>0||a.tool==='bow',job+' missing weapon mesh');
   check(!!a.j.second.children.length===['bow','dagger'].includes(a.tool),'offhand '+job);
   const boots=a.root.getObjectByName((f?'Female':'Male')+'_Ranger_Feet_Boots');
   const pos=boots.geometry.attributes.position,indices=[];
   for(let i=0;i<pos.count;i++)if(pos.getY(i)<.045)indices.push(i);
   let last=null;
   for(let frame=0;frame<48;frame++){
    const walk=(frame-24)*Math.PI/12;
    kit.pose(a,{t:frame/24,walk,variant:frame%2,run:frame>=24?1:0,move:frame<24?1:(frame%8)/7,strafe:frame<24?0:1.22,cast:frame>37?1:0,bowD:frame>37?1:0,atk:frame>28&&frame<37?(37-frame)/9:0});
    a.pivot.updateMatrixWorld(true);
    let low=Infinity;
    for(const k of indices)low=Math.min(low,boots.getVertexPosition(k,v).applyMatrix4(boots.matrixWorld).y);
    drift=Math.max(drift,Math.abs(low));
    check(Math.abs(low)<.012,race+' foot '+f+' '+frame+' '+low);
    const head=a.j.Head.getWorldPosition(v).y;
    if(last&&frame<24)check(Math.abs(head-last)<.062,'stride snap '+race);
    last=head;
    if(a.tool==='bow'&&frame>37)check(a.j.arrow.visible,'arrow missing');
    a.pivot.traverse(n=>{if(n.isBone)check(n.matrixWorld.elements.every(Number.isFinite),'joint '+n.name)});
    poses++
   }
  }
  const paths=[];
  for(const [job,weapon] of Object.entries(expected)){
   const a=await pawn('human',job,0,weapon,'5555555');
   const points=[];
   for(const p of [1,.77,.48,.23,0]){
    kit.pose(a,{t:0,atk:p,bowD:weapon==='bow'?Math.sin(p*Math.PI):0});
    a.pivot.updateMatrixWorld(true);
    const hand=weapon==='bow'?a.j.second:a.j.focus;
    points.push(new T.Vector3(0,0,.5).applyMatrix4(hand.matrixWorld));
   }
   check(points[0].distanceTo(points[4])<.005,weapon+' return to guard');
   check(points[0].distanceTo(points[2])>.05,weapon+' static attack');
   if(weapon==='bow'){
    kit.pose(a,{t:1,release:.9});
    check(!a.j.arrow.visible,'nocked arrow remained after release')
   }
   paths.push(points.map(q=>q.toArray().map(x=>x.toFixed(3)).join(',')).join('/'));
  }
  check(new Set(paths).size>=6,'Expected distinct attacks');
  console.log('Checked '+poses+' poses. Largest absolute sole error '+drift.toFixed(5));
  check(!info.failed,'fallback');return [line,mobs1,JSON.stringify(info)]
 }
 const client=html.replace(/<link [^>]*>/g,'').replace(/  setTimeout\(\(\)=>\{try\{genWorld\(\);buildMap\(\);spawnMobs.*?\},40\);/,()=> 'window.tryArmory='+exercise.toString()+';');
 // Expose the private factory only inside this local Playwright page.
 const moduleCode=await readFile(new URL('../fantasy.mjs',import.meta.url),'utf8');
 await page.route('**/fantasy.mjs*',r=>r.fulfill({contentType:'text/javascript',body:moduleCode+'\nexport {armory};'}));
 await page.route(host+'/',r=>r.fulfill({contentType:'text/html',body:client}));await page.goto(host+'/');
 const [line,mobs,log]=await page.evaluate(()=>window.tryArmory());
 if(process.env.PREVIEW_DIR)await writeFile(process.env.PREVIEW_DIR+'/armory.jpg',Buffer.from(line.split(',')[1],'base64'));if(process.env.PREVIEW_DIR)await writeFile(process.env.PREVIEW_DIR+'/mobs.jpg',Buffer.from(mobs.split(',')[1],'base64'));
 console.log(log);assert.deepEqual(errors,[]);console.log('PASS')
}finally{await browser.close();server.kill()}
