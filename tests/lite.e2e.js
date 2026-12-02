// Browser test of Value Study Lite. Run from the repo root:
//   python3 -m http.server 8765 & node tests/lite.e2e.js
// It tests lite/ as served from the repository, then the packaged zip
// (built by tools/build_lite_zip.py and unpacked into OUT/lite-site).
const { chromium } = require('playwright');
const { execFileSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const BASE = process.env.BASE || 'http://localhost:8765/lite/index.html';
const OUT = process.env.OUT || path.join(ROOT, 'test-output');
const PORT = 8766; // serves the unpacked zip
fs.mkdirSync(OUT, { recursive: true });

function check(cond, msg) {
  if (!cond) throw new Error('FAIL: ' + msg);
  console.log('ok -', msg);
}

const settle = (pg) => pg.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

/** Distinct colors on the visible canvas, and whether they're all gray. */
const viewColors = (pg) => pg.evaluate(() => {
  const c = document.getElementById('view');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const set = new Set();
  let allGray = true;
  for (let i = 0; i < d.length; i += 4) {
    set.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]);
    if (d[i] !== d[i + 1] || d[i + 1] !== d[i + 2]) allGray = false;
  }
  return { count: set.size, allGray };
});

const redPixels = (pg) => pg.evaluate(() => {
  const c = document.getElementById('view');
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > d[i + 1] + 60) n++;
  return n;
});

async function makeTestImage(browser, file) {
  const pg = await browser.newPage();
  const b64 = await pg.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 400;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, 600, 0);
    g.addColorStop(0, '#102030');
    g.addColorStop(0.5, '#c08040');
    g.addColorStop(1, '#f0f0e0');
    x.fillStyle = g;
    x.fillRect(0, 0, 600, 400);
    x.fillStyle = '#2050a0';
    x.beginPath();
    x.arc(300, 200, 120, 0, Math.PI * 2);
    x.fill();
    return c.toDataURL('image/png').split(',')[1];
  });
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  await pg.close();
}

async function run(browser, url, label, img, viewport) {
  const page = await browser.newPage({ viewport, acceptDownloads: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  check(await page.isVisible('#empty'), `${label}: shows the empty state first`);
  check(await page.isDisabled('#btn-download'), `${label}: download waits for an image`);

  await page.setInputFiles('#file', img);
  await page.waitForSelector('#frame:not([hidden])');
  await settle(page);
  check(await page.isHidden('#empty'), `${label}: image replaces the empty state`);

  let c = await viewColors(page);
  check(c.count === 3 && c.allGray, `${label}: default study has 3 gray values (got ${c.count})`);
  check((await page.$$('#swatches .swatch')).length === 3, `${label}: value bar chart shows 3 bars`);

  for (const n of [2, 4, 5, 6]) {
    await page.click(`#bands-seg [data-n="${n}"]`);
    await settle(page);
    c = await viewColors(page);
    check(c.count === n, `${label}: ${n} values gives ${n} grays (got ${c.count})`);
  }

  await page.click('#bands-seg [data-n="0"]');
  await settle(page);
  check(await page.isHidden('#split-ctl'), `${label}: All hides the split choice`);
  check((await page.$$('#swatches .swatch')).length === 0, `${label}: All hides the bar chart`);
  check((await viewColors(page)).count > 6, `${label}: All shows the full range`);

  await page.keyboard.press('4');
  await page.click('#tone-seg [data-tone="color"]');
  await settle(page);
  check(!(await viewColors(page)).allGray, `${label}: Color keeps the hues`);
  await page.click('#tone-seg [data-tone="gray"]');

  await page.click('#split-seg [data-split="even"]');
  await settle(page);
  check((await page.getAttribute('#split-seg [data-split="even"]', 'aria-checked')) === 'true', `${label}: Even splits selected`);

  await page.fill('#blur', '40');
  await page.dispatchEvent('#blur', 'input');
  check((await page.textContent('#blur-out')) === '40', `${label}: squint shows its strength`);
  check((await page.textContent('#caption')).includes('squint'), `${label}: caption mentions squint`);

  check((await redPixels(page)) === 0, `${label}: no grid at first`);
  await page.check('#grid-on');
  await page.click('#grid-color-seg [data-color="red"]');
  await page.fill('#grid-cols', '4');
  await settle(page);
  check((await redPixels(page)) > 500, `${label}: red grid drawn`);
  await page.keyboard.press('g');
  await settle(page);
  check(await page.isChecked('#grid-on'), `${label}: G is ignored while typing in a field`);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('g');
  await settle(page);
  check((await redPixels(page)) === 0 && !(await page.isChecked('#grid-on')), `${label}: G turns the grid off`);
  await page.keyboard.press('g');

  await page.click('#btn-original');
  await settle(page);
  check((await page.textContent('#caption')) === 'Original', `${label}: Show original`);
  await page.keyboard.press('v');
  await settle(page);

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btn-download')]);
  const file = path.join(OUT, `lite-${label}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  check(/-4-values\.png$/.test(dl.suggestedFilename()) && fs.statSync(file).size > 1000, `${label}: downloads ${dl.suggestedFilename()}`);

  await page.reload();
  check(
    (await page.getAttribute('#bands-seg [data-n="4"]', 'aria-checked')) === 'true' && (await page.isChecked('#grid-on')),
    `${label}: settings remembered after reload`
  );
  await page.setInputFiles('#file', img);
  await page.waitForSelector('#frame:not([hidden])');
  await settle(page);
  await page.screenshot({ path: path.join(OUT, `lite-${label}.png`) });

  check(errors.length === 0, `${label}: no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await page.close();
}

(async () => {
  const img = path.join(OUT, 'lite-test-image.png');
  const zip = path.join(OUT, 'value-study-lite.zip');
  const site = path.join(OUT, 'lite-site');
  execFileSync('python3', [path.join(ROOT, 'tools', 'build_lite_zip.py'), zip], { stdio: 'inherit' });
  execFileSync('python3', ['-I', '-c', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])', zip, site]);
  const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', site], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));

  const browser = await chromium.launch();
  try {
    await makeTestImage(browser, img);
    await run(browser, BASE, 'repo', img, { width: 1300, height: 850 });
    await run(browser, `http://localhost:${PORT}/index.html`, 'zip', img, { width: 1300, height: 850 });
    await run(browser, `http://localhost:${PORT}/index.html`, 'phone', img, { width: 390, height: 844 });
    console.log('All Lite checks passed.');
  } finally {
    await browser.close();
    server.kill();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
