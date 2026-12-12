// 批四介面小圖示的靜態掃描（v1.115.0；npm run uiiconscan；秒級、不開瀏覽器、掃描型——在底線與 SCAN_ONLY）
//
// 為什麼另外一支：它讀整個 js/ 目錄；放在會開瀏覽器的 uiicontest 裡，affected 會把整個 js/ 算成 uiicontest 涵蓋，悶住放大器 D
// （v1.115.0 第一次跑 affectedtest 的 T12 就紅在這裡）。掃描型一律在底線、每版照跑（同 placeicontest）。
// 畫面上的每一處、尺寸、深淺主題在 scripts/uiicontest.mjs。
//
//   UI01 程式裡每一個 uiIcon('名字')／iconText('名字') 的名字都在 js/uiicons.js 的 ICON 裡（打錯字在畫面上是直接丟例外、整頁畫不出來）
//        前置：登記 15 個、數到的呼叫 ≥ 40 個；對照組：一段寫錯名字的合成程式碼必須被抓到
//   UI02 換掉的那幾處，舊的「表情符號＋字」原文在 js/ 裡一處都不剩（登記制：下面 OLD 的每一條；母體 ≥ 30 條）
//        對照組：一段含舊原文的合成程式碼必須被抓到
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let pass = 0;
const yes = (cond, msg) => { if (cond) { pass++; console.log('✓ ' + msg); } else { console.log('✗ ' + msg); process.exitCode = 1; } };
const J = (x) => JSON.stringify(x);

const NAMES = (fs.readFileSync(path.join(ROOT, 'js/uiicons.js'), 'utf8').match(/^const ICON = \{([\s\S]*?)^\};/m)?.[1] || '')
  .split('\n').map((l) => l.match(/^ {2}([a-zA-Z]+): '/)?.[1]).filter(Boolean);
const jsFiles = [];
const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) jsFiles.push(p); } };
walk(path.join(ROOT, 'js'));
const CALL = /\b(?:uiIcon|iconText)\(\s*'([^']*)'/g;
const callNames = (src) => [...src.matchAll(CALL)].map((m) => m[1]);
const ctrlBad = callNames("x(uiIcon('planee', 20)); y(...iconText('gear', 'a'));").filter((n) => !NAMES.includes(n));
const calls = jsFiles.filter((f) => !f.endsWith('uiicons.js')).flatMap((f) => callNames(fs.readFileSync(f, 'utf8')).map((n) => ({ f: path.relative(ROOT, f), n })));
const badCalls = calls.filter((c) => !NAMES.includes(c.n));
console.log(`掃了 js/ 底下 ${jsFiles.length} 支 .js`);
yes(NAMES.length === 15 && calls.length >= 40 && badCalls.length === 0 && ctrlBad.length === 1 && ctrlBad[0] === 'planee',
  `UI01 每一個 uiIcon／iconText 的名字都有登記（登記 ${NAMES.length} 個、呼叫 ${calls.length} 處、沒登記的 ${J(badCalls)}；對照組抓到 ${J(ctrlBad)}）`);

// 換掉的那幾處的舊原文（登記制：docs/design-icons-1211/README.md 的表；交通方式、畫布上的字、<option>、說明文字不在這裡）
const OLD = ["'✈️ 航班'", '`✈️ 航班・', '`✈️ ${no}起飛', "'✈️'),", "'🏨 住宿'", '`🏨 今晚住', "'🏨'),", "'🛒 待買清單'", '`🛒 待買還有',
  "'📅 調整每天的行程'", "'drb-icon' }, '📅'", "'📅 ' + fmtDates", "'🗺️ 每天的行程'", "'qc-map-ic' }, '🗺️'", "'🗺️ 打開地圖'", "'🗺️ 地圖'",
  "'🗺️ 做成行程海報", "big('📷'", "num('📷'", "num('📍'", '`📍 自動找出景點位置', "'📍 我現在的位置'", "'🔍 搜尋'", '`🔍 用 Google 找',
  "'🔍 用 Google 再查一次'", "'🔍 改用 Google 的結果'", "'🔗 把任務分享給旅伴'", "'🔗 用邀請連結加入旅伴的旅程'", "'🔗 旅伴給你邀請連結了嗎？'",
  "'🔗 產生分享網址", "'📲 把 TripQuest 放到主畫面'", "'ig-banner-ic' }, '📲'", "'📲 iPhone 請先把", "'📲 順便把 App", "'📤 傳給家人'",
  "'📤 存成圖片", "'📤 匯出成文字'", "icon: '⚙️'", "tabItem('⚙️'", "'⚙️ 進階設定'", "'⚙️ 收起進階設定'", "tabItem('🗺️'", "'🅿️ 找附近", "'stay-addr' }, '📍 '"];
const leftIn = (src) => OLD.filter((o) => src.includes(o));
const ctrlOld = leftIn("h('button', {}, '🔍 搜尋');");
const left = jsFiles.flatMap((f) => leftIn(fs.readFileSync(f, 'utf8')).map((o) => `${path.relative(ROOT, f)}：${o}`));
yes(OLD.length >= 30 && left.length === 0 && ctrlOld.length === 1,
  `UI02 換掉的那幾處沒有殘留舊的表情符號原文（登記 ${OLD.length} 條、殘留 ${J(left)}；對照組抓到 ${ctrlOld.length} 條）`);

// UI03（v1.116.1）：畫面檔交給 setTop 的 action.icon 不准是「圖示名字」字串——要直接給 uiIcon(...) 畫好的節點。
// 實機 12-12：換版空窗時舊 app.js（還不認得圖示名字）配上新 trip.js，頁首露出「gear 設定」；給節點的話新舊 app.js 都畫得出來。
// 母體：js/views 底下每一個 `action: { icon: …` ；前置 ≥ 3（trip.js 三處）；對照組：一段寫成名字字串的合成程式碼必須被抓到。
const ACT = /action:\s*\{\s*icon:\s*('[^']*'|[^,}]+)/g;
const actIcons = (src) => [...src.matchAll(ACT)].map((m) => m[1].trim());
const isNameStr = (v) => /^'[a-zA-Z]+'$/.test(v) && NAMES.includes(v.slice(1, -1));
const ctrlAct = actIcons("setTop({ action: { icon: 'gear', label: 'x' } });").filter(isNameStr);
const acts = jsFiles.filter((f) => f.includes(`${path.sep}views${path.sep}`))
  .flatMap((f) => actIcons(fs.readFileSync(f, 'utf8')).map((v) => ({ f: path.relative(ROOT, f), v })));
const badAct = acts.filter((a) => isNameStr(a.v));
yes(acts.length >= 3 && badAct.length === 0 && ctrlAct.length === 1,
  `UI03 頁首右上的圖示一律給畫好的節點、不給名字字串（數到 ${acts.length} 處、給名字的 ${J(badAct)}；對照組抓到 ${ctrlAct.length}）`);

console.log(`\n${pass} 項通過${process.exitCode ? '，有失敗' : ''}`);
