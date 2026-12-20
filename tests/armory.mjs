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
  check(!info.failed,'fallback');return [line,mobs1,JSON.stringify(info)]
 }
 const client=html.replace(/<link [^>]*>/g,'').replace(/  setTimeout\(\(\)=>\{try\{genWorld\(\);buildMap\(\);spawnMobs.*?\},40\);/,()=> 'window.tryArmory='+exercise.toString()+';');
 await page.route(host+'/',r=>r.fulfill({contentType:'text/html',body:client}));await page.goto(host+'/');
 const [line,mobs,log]=await page.evaluate(()=>window.tryArmory());
 if(process.env.PREVIEW_DIR)await writeFile(process.env.PREVIEW_DIR+'/armory.jpg',Buffer.from(line.split(',')[1],'base64'));if(process.env.PREVIEW_DIR)await writeFile(process.env.PREVIEW_DIR+'/mobs.jpg',Buffer.from(mobs.split(',')[1],'base64'));
 console.log(log);assert.deepEqual(errors,[]);console.log('PASS')
}finally{await browser.close();server.kill()}
