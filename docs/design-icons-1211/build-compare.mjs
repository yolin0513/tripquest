// 產生 compare.html（左：現在的表情符號；右：codex/ 的草稿），再用 puppeteer 截和紙、深色兩張。
// 用 App 自己的 css/style.css，按鈕與卡片的樣子跟 App 一樣。只讀 codex/*.svg，不動 App 的檔。
// 用法（在 repo 根目錄）：node docs/design-icons-1211/build-compare.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const require = createRequire(path.join(ROOT, 'package.json'));

const ITEMS = [
  ['01-plane', '✈️', '航班', '・2 段'],
  ['02-bed', '🏨', '住宿', '・3 間'],
  ['03-bag', '🛒', '待買清單', '・5 項沒買'],
  ['04-calendar', '📅', '調整每天的行程', ''],
  ['05-map', '🗺️', '每天的行程', ''],
  ['06-poster', '🗺️', '做成行程海報（圖片／PDF）', ''],
  ['07-camera', '📷', '拍照片或從相簿選', ''],
  ['08-pin', '📍', '我現在的位置', ''],
  ['09-search', '🔍', '搜尋', ''],
  ['10-link', '🔗', '把任務分享給旅伴', ''],
  ['11-phone-add', '📲', '把 TripQuest 放到主畫面', ''],
  ['12-share', '📤', '存成圖片 / 傳給家人', ''],
  ['13-gear', '⚙️', '進階設定', ''],
  ['14-suitcase', '🗺️', '我的旅程', ''],
  ['15-nearby', '🅿️', '找附近：停車場・廁所・便利商店', ''],
];

const svgs = {};
const missing = [];
for (const [f] of ITEMS) {
  const p = path.join(HERE, 'codex', f + '.svg');
  if (!fs.existsSync(p)) { missing.push(f); continue; }
  const s = fs.readFileSync(p, 'utf8');
  if (/<script|<image|href=|<style|<text/i.test(s)) throw new Error(f + '.svg 有不准用的元素');
  svgs[f] = s.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?xml[^>]*>/, '').trim();
}
if (missing.length) { console.log('✗ 少了：' + missing.join('、')); process.exit(1); }

const ic = (f, px) => `<span class="ic" style="width:${px}px;height:${px}px">${svgs[f]}</span>`;
const rows = ITEMS.map(([f, emo, label, sub]) => `
  <div class="pair">
    <div class="col"><button class="btn btn-soft btn-block"><span class="emo">${emo}</span> ${label}${sub ? `<small>${sub}</small>` : ''}</button></div>
    <div class="col"><button class="btn btn-soft btn-block">${ic(f, 20)} ${label}${sub ? `<small>${sub}</small>` : ''}</button></div>
    <div class="sizes">${ic(f, 18)}${ic(f, 28)}${ic(f, 48)}</div>
  </div>`).join('');

const page = (theme) => `<!DOCTYPE html><html lang="zh-Hant"${theme ? ` data-theme="${theme}"` : ''}><head><meta charset="utf-8">
<link rel="stylesheet" href="../../css/style.css">
<style>
  body { padding: 14px; margin: 0; }
  h1 { font-size: 17px; margin: 0 0 4px; }
  .note { font-size: 12px; color: var(--text-dim, var(--text)); opacity: .8; margin: 0 0 10px; }
  .head, .pair { display: grid; grid-template-columns: 1fr 1fr 118px; gap: 8px; align-items: center; margin-bottom: 6px; }
  .head div { font-size: 12px; font-weight: 700; }
  .btn { justify-content: flex-start; gap: 6px; min-height: 44px; font-size: 15px; text-align: left; }
  .btn small { opacity: .7; font-weight: 400; margin-left: 2px; }
  .emo { font-size: 18px; line-height: 1; }
  .ic { display: inline-flex; flex: none; color: var(--text); }
  .ic svg { width: 100%; height: 100%; display: block; }
  .sizes { display: flex; gap: 8px; align-items: flex-end; }
</style></head><body>
<h1>批四草稿：系統表情符號 → 手繪線稿（${theme === 'washi' ? '和紙主題' : '深色主題'}）</h1>
<p class="note">左：現在；中：換成草稿；右：同一個圖示 18／28／48px。只是提案，App 還沒改。</p>
<div class="head"><div>現在</div><div>草稿</div><div>18／28／48</div></div>
${rows}
</body></html>`;

fs.writeFileSync(path.join(HERE, 'compare.html'), page('washi'));
fs.writeFileSync(path.join(HERE, 'compare-dark.html'), page(''));  // 截完即刪

const puppeteer = require('puppeteer');
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
try {
  for (const [html, png] of [['compare.html', 'compare-light.png'], ['compare-dark.html', 'compare-dark.png']]) {
    const page = await browser.newPage();
    await page.setViewport({ width: 600, height: 900, deviceScaleFactor: 2 });
    // 不打真網路（App 的 css 會引 Google 字型）
    await page.setRequestInterception(true);
    page.on('request', (r) => (r.url().startsWith('file:') || r.url().startsWith('data:') ? r.continue() : r.respond({ status: 503, body: '' })));
    await page.goto(pathToFileURL(path.join(HERE, html)).href, { waitUntil: 'load' });
    const h = await page.evaluate(() => document.body.scrollHeight);
    await page.setViewport({ width: 600, height: h, deviceScaleFactor: 2 });
    await page.screenshot({ path: path.join(HERE, png) });
    console.log('✓ ' + png + '（' + h + 'px 高）');
  }
} finally { await browser.close(); fs.rmSync(path.join(HERE, 'compare-dark.html'), { force: true }); }
