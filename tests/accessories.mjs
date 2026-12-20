// Run with node tests/accessories.mjs after installing Playwright and Chromium.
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
  const previous=JSON.parse(localStorage.getItem(RKEY));
  if(previous){
    const h=previous.heroes[0];
    check(validHero(h),'roster');
    loadHero(h);
    check(ACC.every(k=>P.eq[k]?.u===h.eq[k]?.u&&P.eq[k]?.acc),'equipped after browser reload');
    check(P.bag.length===3&&P.bag.every(i=>i.acc),'bag after browser reload');
    check(P.eq.trink2.use.k==='shield'&&G.fx.cdr>=.075,'powers after browser reload');
    openBags();buildHotbar();
    roster=previous;
    check(writeLocal(),'snapshot');
    localStorage.setItem(RKEY,'{partial');
    check(loadRoster().heroes[0].id===h.id,'recover corrupt roster');
    localStorage.removeItem(RKEY);
    check(loadRoster().heroes[0].eq.trink2.u===h.eq.trink2.u,'recover missing roster with gear');
    roster.heroes=[];writeLocal(true);
    localStorage.removeItem(RKEY);
    check(loadRoster().heroes.length===0,'deleted character must stay deleted');
    return true
  }
  newHero({race:'human',f:0,cls:'rogue',name:'Test',g:0,sk:0,hc:1,hr:1});
  P.lvl=50;P.bag=[];
  const make=(s,k)=>makeAcc(50,s,3,P.cls,Math.random,k);
  for(const it of [make('neck'),make('ring'),make('ring'),make('trinket','sands'),make('trinket','wardcharm')]){
    P.bag.push(it);equip(it)
  }
  P.bag.push(make('neck'),make('ring'),make('trinket','smoke'));
  const round=x=>JSON.parse(JSON.stringify(x));
  const old=round(heroSnap()),stats=JSON.stringify(G.fx);
  const sig=i=>i&&JSON.stringify([i.u,i.n,i.s,i.c,i.v,i.q,i.il,i.sell,i.tk,i.use,i.fx,i.fxd,...['sta','agi','str','int'].map(k=>i.st[k])]);
  for(let i=0;i<3;i++){
    loadHero(round(heroSnap()));
    for(const k of ACC)check(sig(P.eq[k])===sig(old.eq[k]),'lost '+k);
    check(P.bag.map(sig).join()===old.bag.map(sig).join(),'bag contents');
    check(JSON.stringify(G.fx)===stats,'passive effects');
    check(hotSlots().some(x=>x.k==='t2'&&x.ic===P.eq.trink2),'trinket button')
  }
  useTrinket(2);check(P.absorb>0&&cds.tr2===120,'ward shield');
  unequip('ring2');loadHero(round(heroSnap()));
  check(!P.eq.ring2&&P.bag.some(it=>it.u===old.eq.ring2.u),'unequip');
  const wrong=round(old);wrong.eq.neck=wrong.eq.trink1;wrong.eq.trink2.tk='bad';
  loadHero(wrong);check(!P.eq.neck&&!P.eq.trink2,'invalid saves');
  let count=0;
  for(const c of Object.keys(CLASSES)){
    for(const [tk,T] of Object.entries(TRINKETS)){
      if(T.cls&&!T.cls.includes(c))continue;
      for(const q of [2,3,4]){
        const it=makeAcc(51,'trinket',q,c,Math.random,tk);
        check(sig(validItem(round(it)))===sig(it),'restore '+tk+' '+c);
        check(iconOf(it).startsWith('data:image/'),'icon');count++
      }
    }
    for(const level of BRACKETS.filter(l=>l>=15)){
      const stock=accShop(level,c),ts=stock.filter(i=>i.tk);
      check(new Set(ts.map(i=>i.tk)).size>=5&&ts.some(i=>i.use)&&ts.some(i=>i.fx),'variety '+c+level)
    }
  }
  for(const kind of ['pve','pvp']){
    const it=setItem(kind,'chest',P.cls,50),out=validItem(round(it));
    check(out.set===it.set&&out.setn===it.setn&&out[kind]===it[kind],'set power');
  }
  loadHero(old);shopTab='buy';openShop();
  check(VG[0].s==='neck'&&VG[1].s==='ring'&&VG.filter(x=>x.tk).length===6,'shop');
  openBags();save();
  check(JSON.parse(localStorage.getItem(RKEY)).heroes.length===1,'saved');
  console.log('Accessory checks passed',count,'trinket variants');
  return true
  };
  const client = html.replace(/<link [^>]*>/g,'').replace(
    /  setTimeout\(\(\)=>\{try\{genWorld\(\);buildMap\(\);spawnMobs.*?\},40\);/,
    () => 'window.runQA = ' + scenario.toString() + ';'
  );
  assert.notEqual(client, html);
  await page.addInitScript(() => {window.__DRK_TEST = true});
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({contentType:'text/html',body:client}) : route.abort());
  await page.goto('https://accessories.test/');
  assert.equal(await page.evaluate(() => window.runQA()), true);
  await page.reload();
  assert.equal(await page.evaluate(() => window.runQA()), true);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
