// Run with node tests/world-upgrade.mjs after installing Playwright and Chromium.
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
});
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 640 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'log') console.log(m.text()) });
  // Inject only in this disposable page so tests use the real renderer and combat functions.
  const scenario = function () {
  resize();dayT=118;computeEnv();newHero({race:'human',f:0,cls:'warrior',name:'Test',g:0,sk:0,hc:1,hr:1});started=true;
  const check=(ok,msg)=>{if(!ok)throw Error(msg)};
  const a=mkMob('wolf',52,12,50,4),b=mkMob('boar',49,12,50,4);
  P.x=50;P.y=12;P.z=50;P.a=Math.PI;mobs=[b,a];target=a;foe=b;
  const hits=[];hitEnemy=(e,dmg)=>hits.push(e);
  meleeSwing(3);check(hits.length===1&&hits[0]===a,'wrong melee');
  hits.length=0;a.x=80;check(!needTarget(20,false)&&rangedPick(20)===false&&target===a,'out of range switch');
  meleeSwing(3);check(!hits.length,'out of range melee');
  a.x=62;b.x=54;set(55,13,50,3);set(55,12,50,3);check(!rangedPick(20),'line of sight');set(55,13,50,0);set(55,12,50,0);
  check(rangedPick(20)===a,'failed focus');shoot('frost',5,20);
  for(let j=0;j<45;j++){a.z+=.067;updProjs(1/30)}
  check(hits.length===1&&hits[0]===a,'moving target or interception');
  hits.length=0;P.res=100;const id=CLASSES.mage.ab.find(k=>ABIL[k].k==='bolt');check(!!id,'ability missing');
  useAbility(0,id);if(castBar)updCast(5);for(let j=0;j<60;j++)updProjs(1/30);
  check(hits.includes(a),'selected spell '+id);
  setCamera([50,14,40],[50,13,50]);target=null;
  const q=project(b.x,b.y+.43,b.z),rect=ov.getBoundingClientRect();
  clickSelect(rect.left+q.x*rect.width/ov.width,rect.top+q.y*rect.height/ov.height,false);check(target===b,'click');
  console.log('combat passed',id);
  const test=(fn,key)=>{IS.n=IO.n=IA.n=0;clearTailoring();CUR=IO;MS.reset();fn();
    for(const B of [IS,IO,IA,...tailoring.values()])check(B.a.subarray(0,B.n*21).every(Number.isFinite),'nonfinite '+key)};
  for(const k of Object.keys(NPCLOOK)){
    const n={x:51,z:50,y:12,a:0,k:k.slice(0,-1),f:+k.slice(-1)};
    test(()=>drawNPC(n,1.1),k)
  }
  console.log('npc passed',Object.keys(NPCLOOK).length);
  for(const k of Object.keys(MOBS)){
    const m=mkMob(k,51,12,50,5);
    test(()=>drawMob(m,1.6),k)
  }
  console.log('mob passed',Object.keys(MOBS).length);
  for(const k of ['ember','barrow','cathedral','frost','gaol','pit','throne']){
    INST={kind:'dun',dun:k};let triangles=0;
    for(let cx=0;cx<11;cx++)for(let cz=2;cz<8;cz++){
      const v=[],i=[];landmarkMesh(cx,cz,v,i);triangles+=i.length/3;
      check(v.every(Number.isFinite)&&i.every(n=>n<v.length/11),'dungeon '+k)
    }
    console.log(k,triangles)
  }
  return true
  };
  const client = html.replace(/<link [^>]*>/g,'').replace(
    /  setTimeout\(\(\)=>\{try\{genWorld\(\);buildMap\(\);spawnMobs.*?\},40\);/,
    () => 'window.runQA = ' + scenario.toString() + ';'
  );
  assert.notEqual(client, html);
  await page.evaluate(() => {window.__DRK_TEST = true});
  await page.setContent(client);
  assert.equal(await page.evaluate(() => window.runQA()), true);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
