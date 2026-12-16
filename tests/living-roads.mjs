// Run with node tests/living-roads.mjs after installing Playwright and Chromium.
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
  resize();dayT=110;computeEnv();genWorld();buildDecor();townDecor();rebuildDecor();newHero({race:'orc',f:1,cls:'rogue',name:'Test',g:0,sk:0,hc:1,hr:1});started=true;P.lvl=60;recalc();P.hp=maxHp();
  const check=(ok,msg)=>{if(!ok)throw Error(msg)};
  for(const h of Object.values(HOMES)){
    const x=h.x,z=h.z-8,V=[],I=[];
    landmarkMesh(x>>4,z>>4,V,I);
    check(V.every(Number.isFinite)&&I.every(i=>i<V.length/11),'invalid portal '+h.n);
    check(V.filter((v,i)=>i%11===5&&v===49).length===40,'missing portal '+h.n);
    check(decor.some(d=>d.k==='counter'&&Math.hypot(x-d.x,z-d.z)<10),'goods '+h.n)
  }
  const failures=[];
  for(const [dun,D] of Object.entries(DUNGEONS)){
    INST={kind:'dun',dun};D.gen();Object.assign(P,D.start);RR=null;
    bots=mkDunAllies([]);mobs=mkDunMobs(D.min);target=mobs[0];
    for(const b of bots)check(safeStep(b.x,b.z),'spawn '+dun);
    for(let j=0;j<12;j++)updBots(.05);
    check(bots.every(b=>!b.tgt),'early pull in '+dun);
    const end=mobs.find(m=>m.t===D.final),route=bgPath(P.x,P.z,end.x,end.z,partyGrid());
    if(!route?.length){failures.push(dun+' missing route');continue}
    const b=bots[0];
    let t=0;
    for(;t<1600&&Math.hypot(b.x-end.x,b.z-end.z)>2;t++)moveBot(b,end.x,end.z,.05);
    console.log(dun,route.length,t,Math.round(b.x),Math.round(b.z),Math.round(end.x),Math.round(end.z));
    const tank=bots.find(b=>b.tank),healer=bots.find(b=>b.healer);
    if(tank&&healer){
      Object.assign(b,D.start);b.route=[];b.planIn=0;
      const m=mobs[0],other=mobs[1];
      m.state=other.state='chase';m.tgt=healer;other.tgt=tank;
      Object.assign(m,{x:P.x+2,z:P.z});Object.assign(other,{x:P.x+3,z:P.z});
      target=other;
      check(partyFocus(tank,[m,other])===m,'tank rescue '+dun);
      check(partyFocus(healer,[m,other])===other,'focus '+dun);
      m.frozen=3;check(!foesOf(tank).includes(m),'crowd control '+dun);
      P.hp=maxHp()*.21;healer.hcd=0;
      updBots(.05);check(P.hp>maxHp()*.21,'heal '+dun);
    }
    if(t>=1600)failures.push(dun+' stuck');
  }
  check(!failures.length,failures.join(' '));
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
