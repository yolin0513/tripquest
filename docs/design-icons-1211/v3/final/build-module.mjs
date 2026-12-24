// 把 v3/final/ 的 16 個定案 SVG（第 16 個「記一筆」2026-12-24 加） 產生成 js/uiicons.js（App 讀的那一份；之後要改圖就改 SVG 再跑一次）。
// 用法（repo 根目錄）：node docs/design-icons-1211/v3/final/build-module.mjs
// 母體檢查：NAMES 的每一個都要有檔、資料夾裡每一個 .svg 都要在 NAMES 裡；有不准用的元素就停、不寫檔。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..', '..');
const NAMES = {
  '01-plane': 'plane', '02-hotel': 'hotel', '03-bag': 'bag', '04-calendar': 'calendar', '05-map': 'map',
  '06-poster': 'poster', '07-camera': 'camera', '08-pin': 'pin', '09-search': 'search', '10-link': 'link',
  '11-phone-add': 'phoneAdd', '12-share': 'share', '13-gear': 'gear', '14-suitcase': 'suitcase', '15-nearby': 'nearby',
  '16-receipt': 'receipt',   // 2026-12-24 主頁「記一筆」
};
const files = fs.readdirSync(HERE).filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4)).sort();
const bad = [];
for (const f of files) if (!NAMES[f]) bad.push('沒登記：' + f);
for (const f of Object.keys(NAMES)) if (!files.includes(f)) bad.push('少了：' + f);
const out = [];
for (const f of Object.keys(NAMES)) {
  if (!files.includes(f)) continue;
  const s = fs.readFileSync(path.join(HERE, f + '.svg'), 'utf8');
  const m = s.match(/<svg\b[^>]*viewBox="0 0 48 48"[^>]*>([\s\S]*)<\/svg>/);
  if (!m) { bad.push('不是 48×48 的 svg：' + f); continue; }
  const inner = m[1].replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').replace(/> </g, '><').trim();
  if (/<script|<image|href=|<style|<text|<foreignObject|\bid=|\bclass=|\bon[a-z]+=|['`\\]|\$\{/i.test(inner)) bad.push('有不准用的東西：' + f);
  out.push(`  ${NAMES[f]}: '${inner}',`);
}
if (bad.length) { console.log('✗ ' + bad.join('；')); process.exit(1); }
console.log(`數到 ${out.length} 個圖示（應有 ${Object.keys(NAMES).length} 個）`);

const src = `// 介面小圖示（批四，v1.115.0）：取代按鈕、列表裡的系統表情符號（換了哪幾處見 docs/design-icons-1211/README.md 的表）。
// Yolin 2026-12-12 定案：方向 B「帶吉祥物點綴」——奶油白／淡色填色＋墨線、外圈奶油白邊（深色主題上看得到輪廓）；
// 航班、住宿（飯店大樓）、調整行程（月曆）三個是 Codex 只看文字需求重畫的候選 1；相機、齒輪在 20px 看不清，我手調過。
// 提案、草稿、對照圖：docs/design-icons-1211/。**正本是 docs/design-icons-1211/v3/final/*.svg，本檔由
// docs/design-icons-1211/v3/final/build-module.mjs 產生**——要改圖改 SVG、再跑一次，不要直接改這裡。
// 交通方式（🚶🚆🚌🚘⛵）照舊用表情符號（js/legs.js；以前的決定）。
// 原創：Codex 自己定座標畫的（它說沒參考現成圖示——它的說法、無法證實），吉祥物元素取自 App 自己的角色。
// 一律 aria-hidden：意思由旁邊的字講。輸入全是本檔的常數字串，不接任何外來資料。
// 圖裡沒有 id：同一頁放幾十個也不會互相指錯。

const NS = 'http://www.w3.org/2000/svg';

const ICON = {
${out.join('\n')}
};

export const UI_ICON_NAMES = Object.freeze(Object.keys(ICON));

// 一個圖示：<span class="ui-ic ui-ic-名字"><svg …/></span>；px＝畫面上的寬高（按鈕、列表裡跟字並排是 20）。
// lead＝後面緊接著字：加 ui-ic-lead，右邊留一點空（取代原本「表情符號＋空格」的那個空格）
export function uiIcon(name, px = 20, lead = false) {
  const inner = ICON[name];
  if (!inner) throw new Error('沒有這個介面圖示：' + name);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', String(px));
  svg.setAttribute('height', String(px));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.innerHTML = inner;
  const span = document.createElement('span');
  span.className = 'ui-ic ui-ic-' + name + (lead ? ' ui-ic-lead' : '');
  span.setAttribute('aria-hidden', 'true');
  span.dataset.icon = name;
  span.append(svg);
  return span;
}

// 字的前面放一個圖示：回傳 [圖示, 字]，直接當 h() 的子節點
export function iconText(name, text, px = 20) {
  return [uiIcon(name, px, true), text];
}
`;
fs.writeFileSync(path.join(ROOT, 'js', 'uiicons.js'), src);
console.log('✓ 寫好 js/uiicons.js');
