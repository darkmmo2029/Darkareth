// Run with node tests/origins.mjs after installing Playwright and Chromium.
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
  for(const [race,R] of Object.entries(RACES)){
   newHero({race,f:R.f,cls:'rogue',name:'Test',g:0,sk:0,hc:1,hr:1,dye:4,frame:3});
   const h=HOMES[race];
   console.log(race,h.n,P.x,P.y,P.z,zoneAt(P.x,P.z));
   check(townAt(P.x,P.z)===h&&!collides(P.x,P.y,P.z)&&get(h.x,h.g,h.z+3),'bad spawn '+race);
   TOWNNPC=townNpcs([h]);
   const q=availQuests()[0];check(q.id===h.id,'intro quest');
   P.quests.a.push({id:q.id,p:0});talkNpc=TOWNNPC.find(n=>n.k===q.k);
   check(talkNpc&&talkNpc.town===q.id,'local NPC');
   questEvent('talk',q.k);check(questState(q)==='ready','quest target');
   for(const n of TOWNNPC){IS.n=0;IO.n=0;CAM.eye=[n.x,n.y+1,n.z+1];drawNPC(n,1.2)}
   for(const id of Object.keys(VICON))if(id.startsWith('ab_')||id.startsWith('main_'))check(iconOf(id).startsWith('data:image/'),'icon '+id);
   const s=JSON.parse(JSON.stringify(heroSnap()));loadHero(s);
   check(questState(q)==='ready'&&P.frame===3&&P.dye===4&&P.x===s.x&&P.z===s.z,'save');
   for(const spec of SPECS.rogue){P.spec=spec.k;P.lvl=60;recalc();check([...abList(),...cabList()].every(x=>ABIL[x])&&Number.isFinite(meleeDmg()),'spec');hud()}
  }
  const a=mkMob('wolf',P.x,P.y,P.z-1.8,4);mobs=[a];target=a;P.res=100;const hits=[];hitEnemy=(e,dmg)=>hits.push(dmg);
  for(let i=0;i<3;i++){cds.a1=0;useAbility(0)}useAbility(1);console.log('hits',hits,P.tempo);check(hits.length===4&&hits[3]>2*hits[0]&&!P.tempo,'tempo');
  for(const dun of ['toll','glassway','cinder','silent']){
    INST={kind:'dun',dun};const D=DUNGEONS[dun];D.gen();const L=mkDunMobs(D.min);
    check(!collides(D.start.x,D.start.y,D.start.z)&&L.some(m=>m.t===D.mid)&&L.some(m=>m.t===D.final),'instance '+dun);
    check(!L.some(m=>collides(m.x,m.y,m.z)),'blocked enemy '+dun);console.log(dun,L.length);
    mobs=L;L.forEach((m,i)=>m.ix=i);bots=mkDunAllies([]);Object.assign(P,D.start);
    const boss=L.find(m=>m.t===D.final);boss.tgt=P;boss.state='chase';
    updRaid(.01);RR.t[boss.ix].cd=0;updRaid(.01);check(RR.warns.length===1,'no warning '+dun);
    const b=bots[0];Object.assign(RR.warns[0],{x:b.x,z:b.z});updBots(.05);
    check(Number.isFinite(b.x+b.z),'dodge '+dun);
  }
  INST=null;const realm=genRealm();INST={kind:'realm'};check(REALMTOWNS.length===4&&realm.mobs.length>240,'Rift');console.log('realm',realm.mobs.length,REALMTOWNS.length);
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
