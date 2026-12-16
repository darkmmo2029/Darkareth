// Run with node tests/dune-wind.mjs after installing Playwright and Chromium.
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
  check(P.eq.weapon.wt==='dagger'&&heroOpts(heroState()).held==='dagger','rogue weapon');
  const old=heroSnap();
  const weapon=old.eq.weapon,damage=weapon.dmg;
  weapon.wt='sword';weapon.n='Worn Blade';
  loadHero(JSON.parse(JSON.stringify(old)));
  check(P.eq.weapon.dmg===damage&&P.eq.weapon.n==='Worn Daggers','legacy equipment');
  check(iconOf(P.eq.weapon)!==iconOf({...P.eq.weapon,wt:'sword'}),'weapon icon');
  check(starterGear('warrior').weapon.wt==='sword','warrior weapon');
  const original=held;let knives=0;
  held=(kind,...args)=>{if(kind==='dagger')knives++;original(kind,...args)};
  CAM.eye=[P.x,P.y+1,P.z+4];drawHero(heroState());check(knives===2,'dual wield');held=original;
  for(const k of Object.keys(CLASSES))for(let i=0;i<8;i++){
    const t=i/8;
    IS.n=IO.n=IF.n=IA.n=0;
    drawHero({...heroState(),k,walk:2*Math.PI*t,move:1,atk:i<4?1-t*2:0,cast:i>=4?1:0,charge:i>=4?t:0});
    for(const b of [IS,IO,IF,IA])check(b.a.subarray(0,b.n*21).every(Number.isFinite),'pose '+k)
  }
  const V=[],I=[];
  smoothSurface(432,336,V,I);
  let samples=0;
  for(let j=0;j<I.length;j+=3){
    const avg=k=>(V[I[j]*11+k]+V[I[j+1]*11+k]+V[I[j+2]*11+k])/3;
    const x=avg(0),z=avg(2),y=avg(1),h=surfAt(x|0,z|0);
    if(get(x|0,h,z|0)!==9)continue;
    check(Math.abs(smoothY(x,z,h+1)-y)<.0001,'mesh contact');
    samples++
  }
  check(samples>100,'dune samples');
  Object.assign(P,{x:436.5,z:342.5,y:surfAt(436,342)+1,onGround:true,vy:0});
  for(let i=0;i<220;i++){
    physics(.016,.057,0,false);
    const h=surfAt(P.x|0,P.z|0);
    if(h>=0&&P.onGround&&Math.abs(P.y-h-1)<=1)
      check(Math.abs(playerFootY()-smoothY(P.x,P.z,h+1))<.001,'step contact');
  }
  check(P.x>446,'walk across sand');
  physics(.016,0,0,true);check(playerFootY()===P.y,'jump');
  CAM.eye=[109.5,16,454.5];CAM.fwd=[.9,-.23,.44];
  for(const boost of [0,1,2]){
    BOOSTL=boost;for(const b of meadow.bands)b.n=0;
    drawLife(1);
    const b=meadow.bands[2];
    let far=0;
    for(let i=0;i<b.n;i++)far=Math.max(far,Math.hypot(b.data[8*i]-109.5,b.data[8*i+2]-454.5));
    check(far>grassRange()-1&&far<=grassRange()+.001,'grass range '+boost);
    console.log('range',boost,far)
  }
  console.log('mesh samples',samples,'classes',Object.keys(CLASSES).length);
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
