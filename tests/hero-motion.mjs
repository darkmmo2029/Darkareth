// Run with node tests/hero-motion.mjs after installing Playwright and Chromium.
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
  resize();dayT=118;computeEnv();genWorld();buildMap();started=true;
  const check=(ok,msg)=>{if(!ok)throw Error(msg)};
  newHero({race:'human',f:0,cls:'rogue',name:'Test',g:0,sk:0,hc:1,hr:1});
  CAM.eye=[P.x,P.y+1,P.z+3];
  for(let i=0;i<=41;i++){
    const phase=2*Math.PI*i/100,p=motionPose({},0,phase,1);
    const {hip,knee,ankle}=stepPose(phase,1,1,p.drop,0);
    check(Math.abs(.42*Math.cos(hip)+.29*Math.cos(hip+knee)+p.drop-.71)<.002,'foot height');
    check(Math.abs(hip+knee+ankle)<.001,'flat ankle')
  }
  const walk=motionPose({},0,0,1);
  const arm=s=>armPose({hero:true},walk,s,0,0,0);
  check(arm(1).pitch>arm(-1).pitch,'opposite arm leads');
  const render=h=>{
    clearTailoring();IS.n=IO.n=IF.n=IA.n=VX.n=VX.m=0;CUR=IO;
    drawHero(h);
    check(!MS.sp,'unbalanced matrix stack');
    for(const b of [IS,IO,IF,IA,...tailoring.values()])
      check(b.a.subarray(0,b.n*21).every(Number.isFinite),'pose '+h.race+' '+h.k)
  };
  let count=0;
  for(const [race,R] of Object.entries(RACES))for(const g of [0,1])for(const k of Object.keys(CLASSES)){
    P.eq=starterGear(k);P.cls=k;
    const h={...heroState(),race,sk:R.sk[0],g,gv:'3333333',t:1.2};
    for(const pose of [{move:1,walk:1.9},{air:.88},{atk:.73},{atk:.42,variant:1},{charging:true,charge:.7,cast:1},{cast:.87}]){
      render({...h,...pose});count++
    }
  }
  P.eq=starterGear('mage');P.cls='mage';
  castBar={spell:1,t:.45,dur:1,col:'#6fefff'};
  render(heroState());check(VX.n===2,'one palm effect');
  const here=VX.a.slice(0,3);
  castBar=null;P.chan={c:'#6fefff'};
  check(heroState().charging,'maintain channel');
  render(heroState());
  check(VX.n===2&&here.some((v,i)=>Math.abs(VX.a[i]-v)>.1),'hand moves on extension');
  console.log('checked',count,'poses',Object.keys(RACES).length,'races',Object.keys(CLASSES).length,'classes');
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
