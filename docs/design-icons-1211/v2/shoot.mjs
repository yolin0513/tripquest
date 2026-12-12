// 截圖小工具：開 python http.server（repo 根目錄），把 v2/ 底下指定的頁面截成 PNG。不打真網路。
// 用法（repo 根目錄）：node docs/design-icons-1211/v2/shoot.mjs ref.html:ref-mascots.png [a.html:a.png ...]
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const puppeteer = require('puppeteer');
const PORT = 5291;
const ORIGIN = `http://localhost:${PORT}`;
const web = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
try {
  for (const pair of process.argv.slice(2)) {
    const [html, png] = pair.split(':');
    const page = await browser.newPage();
    page.on('pageerror', (e) => { console.log('✗ pageerror', html, e.message); process.exitCode = 1; });
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.url().startsWith(ORIGIN) || r.url().startsWith('data:') ? r.continue() : r.respond({ status: 503, body: '' })));
    await page.setViewport({ width: 940, height: 900, deviceScaleFactor: 2 });
    await page.goto(`${ORIGIN}/docs/design-icons-1211/v2/${html}`, { waitUntil: 'load' });
    await page.waitForSelector('body[data-ready]', { timeout: 15000 });
    const w = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().width) + 32);
    const h = await page.evaluate(() => document.body.scrollHeight);
    await page.setViewport({ width: Math.min(w, 940), height: h, deviceScaleFactor: 2 });
    await page.screenshot({ path: path.join(HERE, png) });
    console.log(`✓ ${png}（${h}px 高）`);
  }
} finally { await browser.close(); web.kill(); }
