import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const art = await readFile(new URL('../desert-rift.webp', import.meta.url));
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader']
});
try {
  const page = await browser.newPage({ viewport: {width: 1280, height: 720} });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('drakareth-settings', JSON.stringify({gfx:'console',fpsCap:30}));
  });
  function scenario() {
    const initial = [FPSCAP, RS, GFXV];
    started = true;
    const state = () => [BOOSTL, SMQ, RS];
    let now = 100;
    boostTick(now);
    function simulate(seconds, fps) {
      for(let i=0;i<seconds;i++) {
        for(let j=1;j<=fps;j++) boostTick(now+j*1000/fps);
        now+=1000;
      }
      return state();
    }
    const slow = simulate(2, 10);
    const recovered = simulate(20, 30);
    SET.boost=false;
    applyGfx(false);
    const off = simulate(4, 10);
    showLoading('The Riftlands');
    return {initial,slow,recovered,off};
  }
  const client = html.replace(/<link [^>]*>/g,'').replace(
    /  setTimeout\(\(\)=>\{try\{genWorld\(\);buildMap\(\);spawnMobs.*?\},40\);/,
    () => 'window.runQA = ' + scenario.toString() + ';'
  );
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname;
    if(path==='/') return route.fulfill({contentType:'text/html', body:client});
    if(path==='/desert-rift.webp') return route.fulfill({contentType:'image/webp', body:art});
    return route.abort();
  });
  await page.goto('https://drakareth.test/');
  for(const selector of ['#loading', '.lsArt']) {
    assert.match(await page.locator(selector).evaluate(el=>getComputedStyle(el).backgroundImage), /desert-rift\.webp/);
  }
  await page.evaluate(async () => {
    const img=new Image();
    img.src='desert-rift.webp';
    await img.decode();
  });
  assert.deepEqual(await page.evaluate(()=>window.runQA()), {
    initial:[30,.85,.82], slow:[2,0,.85], recovered:[0,1,.85], off:[0,1,.85]
  });
  assert.equal(await page.locator('#loadScr').isVisible(),true);
  if(process.env.PREVIEW_PATH) await page.screenshot({path:process.env.PREVIEW_PATH});
  await page.locator('#loadScr').waitFor({state:'hidden',timeout:10000});
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
}
