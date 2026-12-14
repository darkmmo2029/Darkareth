import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PNG } from 'pngjs';
import { chromium } from 'playwright';

const baseURL = process.env.DRAKARETH_TEST_URL || 'http://127.0.0.1:4173/';
const failures = [];
console.log('[Drakareth smoke] launching Chromium for', baseURL);
const browser = await chromium.launch({
  headless: true,
  args: [
    '--no-sandbox',
    '--enable-webgl',
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--disable-dev-shm-usage'
  ]
});

try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1
  });
  const page = await context.newPage();
  await page.addInitScript(() => { window.__DRK_TEST = true; });
  page.on('pageerror', error => failures.push(error.stack || error.message));
  const response = await page.goto(baseURL, {
    waitUntil: 'domcontentloaded',
    timeout: 60000
  });
  assert.ok(response && response.ok(), 'Drakareth index.html did not return HTTP 200');
  console.log('[Drakareth smoke] page returned HTTP', response.status());

  // Wait for the actual app boot outcome, not merely an element that may stay hidden.
  await page.waitForFunction(() => {
    const title = document.getElementById('title');
    const loading = document.getElementById('loading');
    return (title && !title.hidden) ||
      (loading && /needs WebGL2|Something went wrong/i.test(loading.textContent || ''));
  }, { timeout: 90000 }).catch(async () => {
    const status = await page.locator('#loading').textContent().catch(() => '');
    await fs.mkdir('artifacts', { recursive: true });
    await page.screenshot({ path: 'artifacts/boot-timeout.png', fullPage: true }).catch(() => {});
    throw new Error('World boot timed out. Loading status: ' + status +
      '\\nBrowser errors:\\n' + failures.join('\\n'));
  });
  console.log('[Drakareth smoke] app boot reached creator screen');
  const loadingStatus = await page.locator('#loading').textContent().catch(() => '');
  assert.doesNotMatch(loadingStatus, /needs WebGL2|Something went wrong/i,
    'Game boot reported an error: ' + loadingStatus);
  await page.locator('#title').waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForFunction(() => {
    const canvas = document.getElementById('view');
    return canvas && canvas.width > 0 && canvas.height > 0 &&
      document.getElementById('loading').hidden;
  }, { timeout: 10000 });

  const initial = await page.evaluate(() => {
    const canvas = document.getElementById('view');
    const gl = canvas && canvas.getContext('webgl2');
    return {
      titleVisible: !document.getElementById('title').hidden,
      createViewVisible: !document.getElementById('createView').hidden,
      webgl2: !!gl,
      canvasWidth: canvas ? canvas.width : 0,
      canvasHeight: canvas ? canvas.height : 0
    };
  });
  assert.equal(initial.titleVisible, true, 'Title/character creation screen did not appear');
  assert.equal(initial.createViewVisible, true, 'New-player creator did not appear');
  assert.equal(initial.webgl2, true, 'WebGL2 context did not initialize');
  assert.ok(initial.canvasWidth >= 640 && initial.canvasHeight >= 360,
    'WebGL canvas has an unexpectedly small drawing buffer');

  // Exercise the creator's native change handlers without depending on overlay click hitboxes.
  const setRadio = async selector => page.locator(selector).evaluate(el => {
    el.checked = true;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await setRadio('#facPick input[name="fac"][value="1"]');
  await setRadio('#racePick input[name="race"][value="goblin"]');
  await setRadio('#classPick input[name="cls"][value="mage"]');
  await page.waitForTimeout(1200);

  const selected = await page.evaluate(() => ({
    raceChecked: document.querySelector('#racePick input[name="race"]:checked')?.value,
    classChecked: document.querySelector('#classPick input[name="cls"]:checked')?.value,
    info: document.getElementById('raceInfo')?.innerText || ''
  }));
  assert.equal(selected.raceChecked, 'goblin', 'Goblin race selection did not stick');
  assert.equal(selected.classChecked, 'mage', 'Mage class selection did not stick');
  assert.match(selected.info, /Goblin/i, 'Goblin racial info was not updated');
  assert.match(selected.info, /Mage/i, 'Mage class info was not updated');
  console.log('[Drakareth smoke] race/class selection passed:', selected.raceChecked, selected.classChecked);

  // The test-only context flag preserves the WebGL drawing buffer, so read the
  // actual canvas pixels without asking Playwright to screenshot a live render loop.
  const canvasShot = await page.evaluate(() => {
    const canvas = document.getElementById('view');
    const gl = canvas.getContext('webgl2');
    gl.finish();
    return canvas.toDataURL('image/png');
  });
  const canvasBuffer = Buffer.from(canvasShot.split(',')[1], 'base64');
  const png = PNG.sync.read(canvasBuffer);
  let lit = 0, varied = 0, previous = -1;
  for (let i = 0; i < png.data.length; i += 4 * 16) {
    const v = (png.data[i] << 16) | (png.data[i + 1] << 8) | png.data[i + 2];
    if (v > 0x080808) lit++;
    if (v !== previous) varied++;
    previous = v;
  }
  const pixels = {
    width: png.width,
    height: png.height,
    sampledPixels: Math.ceil(png.data.length / 64),
    lit,
    varied,
    screenshotBytes: canvasBuffer.length
  };
  assert.ok(pixels.screenshotBytes > 5000, 'Canvas screenshot is unexpectedly small');
  assert.ok(pixels.lit > 20, 'Presented canvas appears blank');
  assert.ok(pixels.varied > 10, 'Presented canvas has too little visual variation');
  console.log('[Drakareth smoke] creator canvas pixel check passed:', pixels);

  await fs.mkdir('artifacts', { recursive: true });
  await fs.writeFile('artifacts/goblin-mage-preview.png', canvasBuffer);
  await fs.writeFile('artifacts/goblin-mage-creator-state.json', JSON.stringify(selected, null, 2));

  // Create a disposable test hero and enter the world, exercising the actual game start.
  await page.locator('#hName').fill('SmokeGoblinMage');
  await page.locator('#createView').evaluate(form => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
  await page.locator('#hud').waitFor({ state: 'visible', timeout: 30000 });
  console.log('[Drakareth smoke] entered world and HUD is visible');
  await page.waitForFunction(() => {
    const title = document.getElementById('title');
    const hud = document.getElementById('hud');
    return title && title.hidden && hud && !hud.hidden;
  }, { timeout: 10000 });
  await page.waitForTimeout(2500);
  const worldDataUrl = await page.evaluate(() => {
    const canvas = document.getElementById('view');
    const gl = canvas.getContext('webgl2');
    gl.finish();
    return canvas.toDataURL('image/png');
  });
  await fs.writeFile('artifacts/goblin-mage-in-world.png', Buffer.from(worldDataUrl.split(',')[1], 'base64'));

  if (failures.length) {
    throw new Error('Browser page errors:\\n' + failures.join('\\n'));
  }

  console.log(JSON.stringify({
    result: 'PASS',
    initial,
    selected,
    pixels,
    screenshots: [
      'artifacts/goblin-mage-preview.png',
      'artifacts/goblin-mage-creator-state.json',
      'artifacts/goblin-mage-in-world.png'
    ]
  }, null, 2));
} finally {
  await browser.close();
}
