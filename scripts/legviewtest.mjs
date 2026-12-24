// 交通方式的畫面測試（npm run legviewtest；在 test:chain 裡）。
// 涵蓋的程式：js/legs.js js/daymap.js js/realmap.js js/routeart.js js/views/trip.js js/views/plan.js css/style.css
// 從一次性的 _legshots（被 .gitignore 擋）搬進來：2026-11-05 Dispatch——今天做的畫面只被不會自動跑的腳本驗過，
// 明天任何改動弄壞它都不會有東西紅。截圖與「實際大小輪廓」那段留在一次性腳本，這支只放斷言。
// 驗什麼：時間軸兩站之間的設定列（不預選、真實點擊設定、存 legFrom＋_f.leg）、播放游標依段換圖示
// （夾著沒座標的站＝圓點）、重排（走「調整每天的行程」的 ▼ 按鈕）與刪站後舊選擇不套用＋沒動到的那段仍在；
// 選項格子（2026-11-11 A 方案：名字一律一行、15 種寬度×字級）與「點寫著搭車的那一格 → 存 car」；
// 背景寫入不收起打開的選項、收起來時補重畫（2026-11-11 守夜）。
// v1.87.0（Yolin 看 v1.86.0 實機）：「怎麼去」只在行程分頁——任務頁沒有「怎麼去」也沒有地圖（零），
//   全部的設定都在行程分頁做；行程分頁那一天是行程內容在上、可以播放的路線圖在最下面（二之二）。
// 不打真網路（共用慣例 §5.6；v1.87.0 補上——之前維基、路線服務的請求照樣放出去）：
//   圖磚攔成本機合成格線；其他外站一律當場回 404（跟維基查不到那一條同一種回應：只寫「查過了」的旗標、不推高 updatedAt）。
//   這支原本 flaky 的根因就在這裡：背景補維基圖片寫 heroHash → 任務頁的簽章變了 → 整頁重畫、點到一半的節點被換掉。
// 已知捷徑：刪站用 store.remove（畫面上的刪站在景點設定頁，這支沒走）。
// 突變實測（2026-11-05，在 _legshots 上）：拿掉 js/legs.js 的 legFrom 比對 → 正好紅重排兩條＋刪站一條。
// 資料是合成的（日期 2024 年、店名自編）。第 1 天 5 站：甲 → 乙 → 丙（沒座標）→ 丁 → 戊。
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { blankTextScan } from './blanktext.mjs';
const { LEG_ART, LEG_MODES } = await import(new URL('../js/legs.js', import.meta.url));
import fs from 'node:fs';
import path from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5781;
const ORIGIN = `http://localhost:${WEB}`;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(900);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
let pass = 0, fail = 0;
const yes = (c, m, x) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (x ? '｜' + x : '')); } };
const J = (x) => JSON.stringify(x);
const SPOTS = [
  [1, '甲・車站', '10:00', 24.754, 121.758],
  [1, '乙・博物館', '11:30', 24.869, 121.835],
  [1, '丙・巷口小店', '13:00', null, null],
  [1, '丁・溫泉公園', '15:00', 24.826, 121.770],
  [1, '戊・夜市', '19:00', 24.677, 121.770],
];
// 行程分頁裡打開的那一天（v1.87.0 起「怎麼去」只在這裡；選擇器一律從 .itin-page 開頭，跑到任務頁就什麼都量不到）
const DC = '.itin-page .daycollapse.open';
// 八（v1.87.1「約幾點到」）的另一趟：一天 6 站，名字自編、座標合成（彼此相隔幾公里，不會被當成跨區）。
// [名字, 自己填的幾點到, 停留分鐘, lat, lng]
const ETA = [
  ['子・老街口', '10:00', 180, 24.600, 121.700],
  ['丑・河濱公園', '', 60, 24.640, 121.720],
  ['寅・小書店', '', 30, 24.680, 121.740],
  ['卯・茶屋', '16:00', 30, 24.720, 121.760],
  ['辰・漁港', '', 0, 24.760, 121.780],
  ['巳・夜市口', '', 0, 24.800, 121.800],
];
// 相鄰兩站的合成車程（秒）：40、16、10、25、12 分；不相鄰的隨便給（用不到）
const ETA_SEC = [2400, 960, 600, 1500, 720];
let osrmFake = 0;
const tables = [];                                          // 向路線服務問過幾分鐘的每一次（網址裡就是座標），第九節用
// 路線服務的 /table：座標全是這一趟的才回合成的矩陣（其他照舊 404——原本那一趟的行為不變）
function fakeTable(pathname) {
  const pts = decodeURIComponent(pathname.split('/').pop() || '').split(';').map((s) => s.split(',').map(Number));
  const idx = pts.map(([lng, lat]) => ETA.findIndex((e) => Math.abs(e[3] - lat) < 1e-9 && Math.abs(e[4] - lng) < 1e-9));
  if (!idx.length || idx.some((i) => i < 0)) return null;
  const sec = (a, b) => (a === b ? 0 : Math.abs(a - b) === 1 ? ETA_SEC[Math.min(a, b)] : 3000);
  return JSON.stringify({ code: 'Ok', durations: idx.map((a) => idx.map((b) => sec(a, b))) });
}

// v1.134.0 吉祥物交通圖示（js/legs.js LEG_ART）跟離線清單（sw.js SHELL_ASSETS）要一致：少列一張，那一張離線就是破圖；
// 多列一張不存在的，Service Worker 預快取整個失敗、新版裝不起來。圖檔要真的在、是 PNG、每張不超過 12 KB。
// legArtCheck(表, 離線清單裡 media/legs 底下的路徑, 讀檔) → 問題清單（空的＝沒問題）
function legArtCheck(art, shell, read) {
  const P = [];
  const want = Object.values(art);
  for (const k of LEG_MODES) if (!art[k]) P.push(`表上沒有 ${k}`);
  for (const k of Object.keys(art)) if (!LEG_MODES.includes(k)) P.push(`表上多了不認得的 ${k}`);
  if (new Set(want).size !== want.length) P.push('表上有兩種方式用同一張圖');
  for (const v of want) if (!shell.includes(v)) P.push(`${v} 不在 SHELL_ASSETS`);
  for (const u of shell) if (!want.includes(u)) P.push(`SHELL_ASSETS 的 ${u} 不在表上`);
  for (const v of want) {
    let b = null;
    try { b = read(v); } catch { b = null; }
    if (!b) { P.push(`${v} 讀不到檔`); continue; }
    if (!(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)) P.push(`${v} 不是 PNG`);
    if (b.length > 12 * 1024) P.push(`${v} 超過 12 KB（${b.length}）`);
  }
  return P;
}
{
  const swText = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const blk = swText.slice(swText.indexOf('const SHELL_ASSETS'), swText.indexOf('];', swText.indexOf('const SHELL_ASSETS')));
  const shell = blk.split('\n').map((l) => l.trim()).filter((l) => l.startsWith("'./media/legs/")).map((l) => l.slice(1, l.indexOf("'", 1)));
  const read = (v) => fs.readFileSync(path.join(ROOT, v));
  const real = legArtCheck(LEG_ART, shell, read);
  yes(blk.length > 0 && shell.length === LEG_MODES.length && real.length === 0, `LA0 吉祥物交通圖示：表上 ${Object.keys(LEG_ART).length} 張、離線清單 ${shell.length} 張，兩邊一致、檔都在`, real.join('；'));
  // 對照組（合成）：每一種壞法各自要被點名
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
  const A2 = { walk: './media/legs/walk.png', train: './media/legs/train.png', bus: './media/legs/bus.png', car: './media/legs/car.png', boat: './media/legs/boat.png', plane: './media/legs/plane.png', other: './media/legs/other.png' };
  const S2 = Object.values(A2);
  const ctl = [
    ['原樣', legArtCheck(A2, S2, () => png), ''],
    ['離線清單少一張', legArtCheck(A2, S2.slice(1), () => png), '不在 SHELL_ASSETS'],
    ['離線清單多一張', legArtCheck(A2, [...S2, './media/legs/x.png'], () => png), '不在表上'],
    ['檔不見了', legArtCheck(A2, S2, (v) => { if (v.endsWith('boat.png')) throw new Error('x'); return png; }), 'boat.png 讀不到檔'],
    ['不是 PNG', legArtCheck(A2, S2, () => Buffer.from('GIF89a')), '不是 PNG'],
    ['太大', legArtCheck(A2, S2, () => Buffer.concat([png, Buffer.alloc(13 * 1024)])), '超過 12 KB'],
    ['表上少一種', legArtCheck({ ...A2, boat: undefined }, S2, () => png), '表上沒有 boat'],
    ['兩種同一張', legArtCheck({ ...A2, boat: A2.bus }, S2, () => png), '同一張圖'],
  ];
  const bad = ctl.filter(([, got, want]) => (want === '' ? got.length !== 0 : !got.some((g) => g.includes(want))));
  yes(bad.length === 0, `LA0 對照組：${ctl.length} 種（原樣不報、其餘各自被點名）`, bad.map(([n, got]) => `${n}→${got.join('／') || '沒報'}`).join('；'));
}

const page = await browser.newPage();
const stable = async (sel) => {
  for (let k = 0; k < 6; k++) {
    await page.evaluate((q) => { window.__p = document.querySelector(q); }, sel);
    await sleep(1800);
    if (await page.evaluate((q) => !!window.__p && window.__p === document.querySelector(q), sel)) return;
  }
};
const legs = () => page.evaluate((dc) => [...document.querySelectorAll(`${dc} .tl-leg`)].map((li) => ({
  spot: li.dataset.spot, mode: li.dataset.mode, text: li.querySelector('.tl-leg-btn').textContent.trim(),
  unset: li.querySelector('.tl-leg-btn').classList.contains('is-unset'),
  on: [...li.querySelectorAll('.tl-leg-opt.is-on')].map((b) => b.dataset.mode),
})), DC);
// 行程分頁的站名：「📍 甲・車站」→ 拿掉最前面的表情符號
const names = () => page.evaluate((dc) => [...document.querySelectorAll(`${dc} .tl-item .itin-stop`)].map((e) => e.textContent.replace(/^\S+\s/, '')), DC);
const ext = new Map();   // 攔下的外站請求（主機 → 次數），結尾印出來
// 第八段點「怎麼去」與選項的點法：先捲到畫面中間再點（使用者也是看得到才點）。
// puppeteer 的 click 只在元素不在畫面內時才捲；整顆在畫面內、卻落在固定的底部分頁列後面時，點正中間會點到分頁列。
// 實例：v1.87.1 15:27 八之六第一次跑；2026-11-14 v1.88.0 全套與單跑——海報按鈕插在時間軸上面、時間軸往下移，
//   八之二原本用 page.click 點「子→丑 怎麼去」，網址變成 #/trip/…/people（分頁列「照片」那一格）、後面四條讀到空的。
// 點之前記下那一顆正中間被什麼蓋住、捲到中間後再記一次（說明行，不判定；八之二、五、六各印一行）。
// 一～七段的點法沒改：v1.88.0 全套時那幾段都過了，改了要另外重跑守那幾段的 17 條突變（同一類寫法的盤點見 STATUS）。
const coverOf = (el) => el.evaluate((e) => {
  const r = e.getBoundingClientRect();
  const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!t) return null;                                  // 正中間不在畫面內
  if (e === t || e.contains(t)) return '';              // 沒被蓋住
  const host = t.closest('[id]');
  const word = (t.closest('a, button')?.textContent || '').replace(/\s+/g, '').slice(0, 8);   // 例：分頁列的哪一格
  return (host ? `#${host.id} ` : '') + (t.getAttribute('class') || t.tagName.toLowerCase()) + (word ? `「${word}」` : '');
});
const tapCentered = async (el) => {
  const before = await coverOf(el);
  await el.evaluate((e) => e.scrollIntoView({ block: 'center' }));
  const after = await coverOf(el);
  await el.click();
  return { before, after };
};
const coverTxt = (what, c) => `${what}${c.before === null ? '原本不在畫面內' : c.before ? `被「${c.before}」蓋住` : '沒被蓋住'}`
  + (c.after ? `（捲到中間後仍被「${c.after}」蓋住）` : c.after === null ? '（捲到中間後仍不在畫面內）' : '');
// 選項那一格量的是「舊點法」下的位置：舊點法點按鈕不捲（按鈕沒被蓋住時），選項就在按鈕原本的位置下面打開；
// 新點法先把按鈕捲到中間，選項跟著到中間，直接量就量不到舊點法會點到什麼（18:14 第一次單跑就是這樣：兩格都「沒被蓋住」）。
// 所以點完按鈕、捲回點之前的位置再量那一格，量完才捲到中間點。捲動只是平移，選項開著的版面不變。
// 點不到（puppeteer 丟「Node is either not clickable…」）時不讓整支停：回 ok false、寫明點不到哪一個（2026-11-18）。
//   原本例外往外丟到最外層，第八節後面的項全部不印——C 場 `js/legs.js` 兩條突變（選項名字改掉、八之二／八之五找不到那一格）
//   因此只跑 37／39、38／39 項，執行器判「沒跑完」。現在那一小節照常印自己的 ✗。
// 找不到要點的那一格時，再按一次按鈕把面板收起來、等它收好才回（2026-11-18 下午）。
//   「怎麼去」按鈕一按打開、再按收起（js/views/trip.js legRow 的 onclick）。以前找不到就直接回、面板留著開：
//   下一小節一按按鈕反而把它收起來，要點的那一格還在、但藏著，點不到 → 下一小節跟著紅
//   （H3 帳本第 1707、1709 次實測：八之五、八之六紅在「點不到『鐵路』／『公車』那一格」）。
//   這段註解原本寫成「下一小節點『怎麼去』按鈕點不到」，那是錯的——點不到的是選項，不是按鈕。
//   現在每一小節開始時面板都是收著的，小節之間不帶面板狀態。收不起來照樣回 ok false，說明裡寫收不起來（不丟例外）。
const closePick = async (spotId) => {
  const row = `${DC} .tl-leg[data-spot="${spotId}"]`;
  const open = await page.evaluate((r) => document.querySelector(`${r} .tl-leg-pick`)?.hidden === false, row);
  if (!open) return '面板本來就收著';
  const btn = await page.$(`${row} .tl-leg-btn`);
  if (!btn) return '面板開著、找不到按鈕，收不起來';
  try { await tapCentered(btn); } catch (e) { return `面板開著、按鈕點不到，收不起來（${e && e.message}）`; }
  const shut = await page.waitForFunction((r) => document.querySelector(`${r} .tl-leg-pick`)?.hidden !== false, { timeout: 3000 }, row).then(() => true, () => false);
  return shut ? '已把面板收起來' : '按了按鈕、3 秒內面板沒收起來';
};
const pickLeg = async (spotId, label) => {
  const btn = await page.$(`${DC} .tl-leg[data-spot="${spotId}"] .tl-leg-btn`);
  if (!btn) return { ok: false, cover: '找不到「怎麼去」按鈕' };
  const y0 = await page.evaluate(() => window.scrollY);
  let c1;
  try { c1 = await tapCentered(btn); } catch (e) { return { ok: false, cover: `點不到「怎麼去」按鈕（${e && e.message}）` }; }
  const opt = await page.evaluateHandle((dc, id, label) => [...document.querySelectorAll(`${dc} .tl-leg[data-spot="${id}"] .tl-leg-opt`)]
    .find((b) => b.querySelector('.tl-leg-name')?.textContent === label) || null, DC, spotId, label);
  const ok = !!(await opt.evaluate((b) => !!b));
  if (!ok) return { ok: false, cover: `${coverTxt('按鈕', c1)}、找不到「${label}」那一格（${await closePick(spotId)}）` };
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), y0);
  let c2;
  try { c2 = await tapCentered(opt.asElement()); } catch (e) { return { ok: false, cover: `${coverTxt('按鈕', c1)}、點不到「${label}」那一格（${e && e.message}）` }; }
  // v1.135.0：選完要按「儲存」才寫進去
  const sv = await page.$(`${DC} .tl-leg[data-spot="${spotId}"] .tl-leg-save`);
  try { await tapCentered(sv); } catch (e) { return { ok: false, cover: `點不到「儲存」（${e && e.message}）` }; }
  return { ok: true, cover: `${coverTxt('按鈕', c1)}、${coverTxt(`「${label}」那一格在點按鈕之前的捲動位置（＝舊點法會點的地方）`, c2)}` };
};
try {
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setBypassServiceWorker(true);
  page.on('pageerror', (e) => { fail++; console.log('✗ pageerror ' + e.message); });
  page.on('dialog', (d) => d.accept());
  await page.evaluateOnNewDocument((u) => { window.__TQ_TILE_URL = u; }, `${ORIGIN}/__tiles/{z}/{x}/{y}.png`);
  await page.setRequestInterception(true);
  page.on('request', (rq) => {
    if (!/^https?:/.test(rq.url())) return rq.continue();   // data:、blob:
    const u = new URL(rq.url());
    if (u.hostname === 'tile.openstreetmap.org') { fail++; console.log('✗ 打到真的 OSM'); return rq.abort(); }
    if (u.origin !== ORIGIN) {
      if (u.hostname === 'routing.openstreetmap.de') {
        if (u.pathname.includes('/table/')) tables.push(decodeURIComponent(u.pathname));
        const body = fakeTable(u.pathname);
        if (body) { osrmFake++; return rq.respond({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body }); }
      }
      ext.set(u.hostname, (ext.get(u.hostname) || 0) + 1);
      return rq.respond({ status: 404, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: '{}' });
    }
    if (!u.pathname.startsWith('/__tiles/')) return rq.continue();
    const [, , x, y] = u.pathname.split('/').map((s) => parseInt(s, 10));
    rq.respond({ status: 200, contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' },
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="${(x + y) % 2 ? '#e8efe6' : '#dfe8ee'}" stroke="#9aa"/></svg>` });
  });
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');
  const { tid, ids } = await page.evaluate(async (spots) => {
    const s = await import('./js/store.js');
    let k = 0; const uuid = () => `00000000-0000-4000-8000-${String(++k).padStart(12, '0')}`;
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: '家族' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '範例小旅行', region: '宜蘭', startDate: '2024-03-10', endDate: '2024-03-10' });
    let order = 0; const ids = [];
    for (const [day, name, startTime, lat, lng] of spots) {
      const sid = uuid(); ids.push(sid);
      await s.put({ id: sid, type: 'spot', tripId: tid, name, emoji: '📍', day, order: order++, startTime, ...(lat != null ? { lat, lng } : {}) });
      await s.put({ id: uuid(), type: 'quest', tripId: tid, spotId: sid, order: 0, title: `拍下 ${name}` });
    }
    return { tid, ids };
  }, SPOTS);
  const [A, B, C, D, E] = ids;
  // 進行程分頁的「行程」那一格。第一次走使用者的路（零：任務頁 → 底部「行程」→ 最上面那一排的「行程」）；
  // 之後直接開行程分頁的網址——剛剛選的那一格記在 sessionStorage，同一個分頁重開還是「行程」；萬一沒記住就再點一次。
  const openItin = async () => {
    await page.goto(`${ORIGIN}/#/trip/${tid}/itinerary`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.itin-page .itin-seg', { timeout: 10000 });
    if (await page.evaluate(() => document.getElementById('itin-pane-plan')?.hidden !== false)) {
      for (const b of await page.$$('.itin-seg button')) if ((await b.evaluate((e) => e.textContent)) === '行程') { await b.click(); break; }
    }
    await page.waitForSelector(`${DC} .tl-leg`, { timeout: 10000 });
    await stable(`${DC} .timeline`);
  };

  // 零、任務頁（v1.87.0；Yolin 看 v1.86.0 實機「任務頁不顯示移動方式，只在行程頁顯示」）：
  // 任務頁的時間軸在、5 站都在（「沒有」才有母體），但沒有任何一列「怎麼去」、也沒有當天地圖。
  await page.goto(`${ORIGIN}/#/trip/${tid}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.daycollapse.open .timeline .tl-item', { timeout: 10000 });
  await stable('.daycollapse.open .timeline');
  const task0 = await page.evaluate(() => ({
    task: !document.querySelector('.itin-page') && !!document.querySelector('#view .page .qcollapse'),
    items: document.querySelectorAll('.daycollapse.open .timeline > .tl-item').length,
    legs: document.querySelectorAll('#view .tl-leg, #view .tl-leg-btn, #view .tl-leg-route').length,
    map: document.querySelectorAll('#view .daymap').length,
  }));
  yes(task0.task && task0.items === 5 && task0.legs === 0 && task0.map === 0,
    `零 任務頁：時間軸 5 站都在，沒有「怎麼去」（${task0.legs} 列）、沒有當天地圖（${task0.map} 張）`, JSON.stringify(task0));
  for (const a of await page.$$('#tabbar a.tab')) if ((await a.evaluate((e) => e.textContent)).includes('行程')) { await a.click(); break; }
  // v1.86.0：這趟是 2024 年（已結束），行程分頁預設亮「回顧」——點最上面那一排的「行程」（使用者的路）
  await page.waitForFunction(() => /\/itinerary$/.test(location.hash) && document.querySelector('.itin-seg'), { timeout: 10000 });
  for (const b of await page.$$('.itin-seg button')) if ((await b.evaluate((e) => e.textContent)) === '行程') { await b.click(); break; }
  await page.waitForSelector(`${DC} .tl-leg`, { timeout: 10000 });
  await stable(`${DC} .timeline`);

  // 一、一進來：5 站 → 4 列，全部「還沒設定」、選項裡沒有任何一個被預選
  let L = await legs();
  yes(L.length === 4, `5 站之間有 4 列「怎麼去」（實際 ${L.length}）`);
  yes(L.length === 4 && L.every((x) => x.unset && x.mode === '' && x.text.startsWith('怎麼去：還沒設定') && x.on.length === 0),
    '一開始每一列都寫「還沒設定」、沒有預選任何一種', JSON.stringify(L.map((x) => [x.text, x.on])));
  yes(L.map((x) => x.spot).join() === [B, C, D, E].join(), '每一列掛在到達站上（乙、丙、丁、戊）');
  // 空值被印成文字（2026-11-11 Yolin 截圖：沒設定那一組的選項旁出現純文字 null）。整個行程頁掃一次，含收起來的選項。
  // 為什麼之前沒抓到：這裡本來就測了「沒設定」的狀態，但只數 .tl-leg-opt 按鈕（下面「7 個選項、沒有清除」那條）——
  // 那個 null 是按鈕旁邊的文字節點，不是按鈕，數按鈕永遠看不到它。
  const blank0 = await blankTextScan(page);
  yes(blank0.ok && blank0.texts > 0 && blank0.hits.length === 0,
    `全部沒設定時：整個行程頁沒有空值被印成文字（掃了 ${blank0.texts} 個文字節點、${blank0.attrs} 個屬性；對照樣本${blank0.ok ? '全中' : '沒中：' + blank0.broken.join('、')}）`,
    blank0.hits.slice(0, 3).map((h) => `${h.where}［${h.kind}］${h.text}`).join('；'));

  // 二、從真實入口設：點「乙」前面那一列 → 選項打開 → 點「鐵路」（代號 train；2026-11-11 前叫「電車・捷運」）
  // pickVia：點「怎麼去」按鈕打開選項（第二、六、七節用；第八節用檔頭的 pickLeg）。2026-11-18 下午改了兩處（同一族偶發：固定時間的等法、背景重畫換掉節點）：
  //   · 等法：原本點完固定等 150ms 再讀選項開了沒；改成等到開了為止、最多 3 秒（開不了照樣回 false，只是多等）。
  //     按鈕的 onclick 同步切 hidden（js/views/trip.js legRow），擋背景重畫看的也是同一個 hidden（legPickOpen）——
  //     所以「一開就回」不會讓第七節的背景寫入落在選項打開之前（讀程式的推論）。
  //   · 點法：page.click 先找到元素再點，中間背景重畫把那一列換掉就丟「Node is detached」（11-13 帳本第 1009 次原樣紅在這裡，
  //     `.logs/mutate-base.1009.log` 的堆疊在 pickVia）。被換掉就重新找、重點，最多 3 次；有重點就印一行說明（不判定）；
  //     3 次都被換掉、或別種例外，照舊往外丟。
  const pickVia = async (spotId) => {
    const row = `${DC} .tl-leg[data-spot="${spotId}"]`;
    for (let k = 1; ; k++) {
      try {
        await page.evaluate((r) => document.querySelector(r).scrollIntoView({ block: 'center' }), row);
        await page.click(`${row} .tl-leg-btn`);
        if (k > 1) console.log(`・pickVia：點的時候那一列被背景重畫換掉，重新找、第 ${k} 次才點到`);
        break;
      } catch (e) {
        if (k >= 3 || !/detached/i.test(String(e && e.message))) throw e;
      }
    }
    return page.waitForFunction((r) => document.querySelector(`${r} .tl-leg-pick`)?.hidden === false, { timeout: 3000 }, row).then(() => true, () => false);
  };
  const modeIs = (id, mode) => page.waitForFunction((dc, id, mode) => document.querySelector(`${dc} .tl-leg[data-spot="${id}"]`)?.dataset.mode === mode, { timeout: 8000 }, DC, id, mode).catch(() => {});
  // v1.135.0：選方式只改面板，按「儲存」才寫進去（先捲到中間，不被底部分頁蓋住）
  const optOf = async (id, mode) => { const b = await page.$(`${DC} .tl-leg[data-spot="${id}"] .tl-leg-opt[data-mode="${mode}"]`); if (b) await tapCentered(b); return !!b; };
  const saveLeg = async (id) => { const b = await page.$(`${DC} .tl-leg[data-spot="${id}"] .tl-leg-save`); if (b) await tapCentered(b); return !!b; };
  const recOf = (id) => page.evaluate(async (i) => { const x = (await import('./js/store.js')).get(i); return { mode: x.legMode || '', min: x.legMin ?? null, of: x.legMinOf || '' }; }, id);
  const paneOf = (id) => page.evaluate((r) => { const li = document.querySelector(r), p = li.querySelector('.tl-leg-pick');
    return { open: !p.hidden, on: [...p.querySelectorAll('.tl-leg-opt.is-on')].map((b) => b.dataset.mode).join(), edit: !p.querySelector('.tl-leg-edit').hidden,
      min: p.querySelector('.tl-leg-mininp').value, note: p.querySelector('.tl-leg-note').textContent, btn: li.querySelector('.tl-leg-btn').textContent }; }, `${DC} .tl-leg[data-spot="${id}"]`);
  const opened = await pickVia(B);
  yes(opened, '點那一列 → 七個選項打開');
  const optTexts = await page.evaluate((dc, id) => [...document.querySelectorAll(`${dc} .tl-leg[data-spot="${id}"] .tl-leg-opt`)].map((b) => b.textContent.trim()), DC, B);
  yes(optTexts.length === 7 && !optTexts.some((t) => t.includes('清除')), `沒設定時有 7 個選項、沒有「清除」（${optTexts.join('／')}）`);
  const p0 = await paneOf(B);
  await optOf(B, 'train');
  await sleep(400);
  const p1 = await paneOf(B), r1 = await recOf(B);
  yes(opened && !p0.edit && p1.open && p1.on === 'train' && p1.edit && r1.mode === '',
    `LS1 點「鐵路」：面板還開著、那一格亮起來、出現填時間與「儲存」，還沒寫進行程（${J({ before: p0.edit, p1, r1 })}）`);
  await saveLeg(B);
  await modeIs(B, 'train');
  await stable(`${DC} .timeline`);
  // 六（Yolin 2026-12-17：「每調整一次移動方式畫面都會跳掉，請調整成會停在原位」）：存之前那顆按鈕在螢幕上的高度，存完要一樣。
  // 前提：頁面真的捲下去了（scrollY > 100），不然停在最上面也會成立
  await pickVia(E);
  await optOf(E, 'bus');
  const posOf = () => page.evaluate((r) => { const b = document.querySelector(`${r} .tl-leg-btn`); return { y: Math.round(window.scrollY), top: Math.round(b.getBoundingClientRect().top), view: window.innerHeight }; }, `${DC} .tl-leg[data-spot="${E}"]`);
  // 戊是最後一段：面板收起來頁面會變短，螢幕太高時瀏覽器會把捲動位置往上夾（那是頁面到底，不是跳掉）→ 用矮一點的螢幕，下面才有東西
  await page.setViewport({ width: 390, height: 600, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const eSave = await page.$(`${DC} .tl-leg[data-spot="${E}"] .tl-leg-save`);
  await page.evaluate((r) => document.querySelector(`${r} .tl-leg-btn`).scrollIntoView({ block: 'center', behavior: 'instant' }), `${DC} .tl-leg[data-spot="${E}"]`);
  await sleep(200);
  const q0 = await posOf();
  await page.evaluate((dc) => { window.__tlPos = document.querySelector(`${dc} .timeline`); }, DC);
  // headless Chrome 不會重現 iPhone 的跳（突變「不留位置」照樣綠，2026-12-17 實測）。這裡照讀程式推論的原因模擬：
  // 重畫到一半、頁面還很短的時候量版面（日期列讀 offsetLeft），捲動位置當場被夾到頁尾。只在存的這一下裝上，量完拿掉（ST05 也用）。
  // Chrome 有時會自己把位置放回去（2026-12-24：有日期列的行程，夾到 4 之後下一格畫面又回到 670，ST05 因此沒紅），iPhone 不會 → 先關掉
  const squeeze = () => page.evaluate(() => {
    document.documentElement.style.overflowAnchor = 'none';
    const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft');
    window.__olReads = 0;
    Object.defineProperty(HTMLElement.prototype, 'offsetLeft', { configurable: true, get() {
      window.__olReads++;
      const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (window.scrollY > max) window.scrollTo({ top: max, behavior: 'instant' });
      return d.get.call(this);
    } });
    window.__olBack = () => { document.documentElement.style.overflowAnchor = ''; Object.defineProperty(HTMLElement.prototype, 'offsetLeft', d); };
  });
  const unsqueeze = () => page.evaluate(() => { window.__olBack(); return window.__olReads; });
  await squeeze();
  await eSave.evaluate((b) => b.click());              // 不用座標點：點之前 puppeteer 會自己捲，就量不到「存之前」的位置
  await modeIs(E, 'bus');
  await sleep(900);
  const q1 = await posOf();
  const reads = await unsqueeze();
  const room = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight - window.scrollY);
  const redrawnPos = await page.evaluate((dc) => window.__tlPos !== document.querySelector(`${dc} .timeline`), DC);
  yes(q0.y > 100 && room > 10 && reads > 0 && redrawnPos && Math.abs(q1.top - q0.top) <= 3 && q1.top > 0 && q1.top < q1.view,
    `LP1 按「儲存」整頁重畫之後停在原位：那顆按鈕在螢幕上的高度沒變（${J({ before: q0, after: q1, room, reads, redrawnPos })}）`);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await stable(`${DC} .timeline`);
  await stable(`${DC} .timeline`);
  L = await legs();
  const byS = Object.fromEntries(L.map((x) => [x.spot, x]));
  yes(byS[B]?.mode === 'train' && byS[B].text.includes('鐵路') && !byS[B].unset, `甲→乙 設成鐵路（train）後那一列寫「${byS[B]?.text}」`);
  yes(byS[E]?.mode === 'bus' && byS[E].text.includes('公車'), `丁→戊 設成公車（${byS[E]?.text}）`);
  yes(byS[C]?.unset && byS[D]?.unset, '沒設的兩列（乙→丙、丙→丁）仍是「還沒設定」');
  // v1.133.0（Yolin 2026-12-16：站與站中間只顯示交通方式，不再寫「甲 → 乙」）：設好的那一列，按鈕以外看得到的字裡沒有站名、沒有箭頭
  // （選項面板收著，不算）；按鈕本身照樣寫交通方式。
  // v1.134.0（Yolin 2026-12-16：「上方走路圖示及約一小時這兩個資訊整合在一起」）：那一行整個沒有了，時間的位置（.tl-leg-min）在按鈕裡面。
  // 母體：設好的兩列。看的是「按鈕與選項面板以外」看得到的字（outside）——那一行要是回來、或又寫出站名，這裡就有字。
  const lr = await page.evaluate((dc, ids) => ids.map((id) => {
    const li = document.querySelector(`${dc} .tl-leg[data-spot="${id}"]`);
    if (!li) return null;
    const outside = [...li.children].filter((c) => !c.matches('.tl-leg-btn, .tl-leg-pick')).map((c) => c.className + '｜' + c.textContent).join('；');
    const btn = li.querySelector('.tl-leg-btn');
    return { outside, kids: li.children.length, minIn: btn.querySelectorAll('.tl-leg-min').length, minAll: li.querySelectorAll('.tl-leg-min').length, btn: btn.textContent };
  }), DC, [B, E]);
  yes(lr.length === 2 && lr.every((x) => x && x.kids === 2 && x.outside === '' && !x.btn.includes('→') && !/[甲乙丙丁戊]/.test(x.btn)) && lr[0].btn.includes('鐵路') && lr[1].btn.includes('公車'),
    `LR1 設好交通方式的那一列只有一顆按鈕：按鈕外面沒有別的字、按鈕上沒有站名（${J(lr)}）`);
  yes(lr.length === 2 && lr.every((x) => x && x.minIn === 1 && x.minAll === 1),
    `LR2 時間的位置在按鈕裡面（每一列正好一個、而且在按鈕裡）（${J(lr)}）`);
  // 吉祥物圖示（js/legs.js LEG_ART）：按鈕上那一張是選的那一種、真的載得到（naturalWidth > 0，不是破圖）
  const artOf = (id) => page.evaluate(async (dc, sid) => {
    const im = document.querySelector(`${dc} .tl-leg[data-spot="${sid}"] .tl-leg-btn img.tl-leg-art`);
    if (!im) return null;
    if (!im.complete) await new Promise((r) => { im.onload = r; im.onerror = r; });
    return { src: im.getAttribute('src'), w: im.naturalWidth, alt: im.getAttribute('alt'), box: Math.round(im.getBoundingClientRect().width) };
  }, DC, id);
  const aB = await artOf(B), aE = await artOf(E);
  yes(!!aB && !!aE && aB.src === LEG_ART.train && aE.src === LEG_ART.bus && aB.w > 0 && aE.w > 0 && aB.alt === '' && aB.box >= 24,
    `LA1 按鈕上是選的那一種的吉祥物圖示、圖載得到（鐵路 ${J(aB)}、公車 ${J(aE)}）`);
  // 選項格：七種各一張、各是自己那一種、都載得到
  await pickVia(B);
  const tiles = await page.evaluate(async (dc, sid) => {
    const out = [];
    for (const b of document.querySelectorAll(`${dc} .tl-leg[data-spot="${sid}"] .tl-leg-opt[data-mode]`)) {
      const im = b.querySelector('img.tl-leg-art');
      if (im && !im.complete) await new Promise((r) => { im.onload = r; im.onerror = r; });
      out.push({ mode: b.dataset.mode, src: im ? im.getAttribute('src') : null, w: im ? im.naturalWidth : 0 });
    }
    return out;
  }, DC, B);
  yes(tiles.length === LEG_MODES.length && tiles.every((t) => t.src === LEG_ART[t.mode] && t.w > 0) && new Set(tiles.map((t) => t.src)).size === LEG_MODES.length,
    `LA2 選項格七種各有自己的吉祥物圖示、都載得到（${tiles.map((t) => `${t.mode}:${t.w}`).join('、')}）`, J(tiles));
  // 底下兩排（Yolin 2026-12-17：「輸入時間後還是需要一個儲存按鈕」）：「約 [  ] 分鐘」、「清除｜儲存」同一排，都是一般按鈕
  const rowB = `${DC} .tl-leg[data-spot="${B}"]`;
  const me = await page.evaluate((r) => {
    const row = document.querySelector(`${r} .tl-leg-edit`);
    if (!row) return null;
    const bx = (q) => { const x = row.querySelector(q); if (!x) return null; const b = x.getBoundingClientRect(); return { t: x.textContent, cls: x.className, l: b.left, r: b.right, mid: (b.top + b.bottom) / 2, h: Math.round(b.height) }; };
    const i = bx('.tl-leg-mininp'), c = bx('.tl-leg-clear'), s = bx('.tl-leg-save'), p = document.querySelector(`${r} .tl-leg-pick`).getBoundingClientRect();
    return { text: row.querySelector('.tl-leg-minedit').textContent, i, c, s, inside: !!s && s.r <= p.right && !!c && c.l >= p.left };
  }, rowB);
  yes(!!me && me.text === '約分鐘' && !!me.i && !!me.c && !!me.s && me.c.t === '清除' && me.s.t === '儲存' && Math.abs(me.c.mid - me.s.mid) <= 2 && me.s.l >= me.c.r && me.i.mid < me.s.mid
    && me.inside && [me.c, me.s].every((x) => x.cls.split(' ').includes('btn')) && me.i.h >= 44 && me.c.h >= 44 && me.s.h >= 44,
    `LM1 「約 [ ] 分鐘」下面一排「清除」「儲存」：同一排、都是一般按鈕、都 ≥ 44px、沒超出面板（${J(me)}）`);
  // 打了分鐘、離開輸入框：還沒存；按「儲存」才存，按鈕上寫出時間
  await page.click(`${rowB} .tl-leg-mininp`);
  await page.keyboard.type('25');
  await page.keyboard.press('Tab');
  await sleep(500);
  const a0 = await recOf(B), a0p = await paneOf(B);
  await saveLeg(B);
  await page.waitForFunction(async (id) => (await import('./js/store.js')).get(id).legMin === 25, { timeout: 5000 }, B).catch(() => {});
  await sleep(700);
  const am = await recOf(B), amp = await paneOf(B);
  yes(a0.min === null && a0p.open && am.min === 25 && am.of === `${A}>train` && !amp.open && amp.btn.includes('鐵路') && amp.btn.includes('約 25 分'),
    `LM2 分鐘打 25：離開輸入框還沒存，按「儲存」才存、面板收起來、按鈕寫「鐵路…約 25 分」（${J({ a0, a0p, am, amp })}）`);
  // 換方式，原本的時間不消失（Yolin 2026-12-17）；沒按儲存就收起來＝維持原本的
  await pickVia(B);
  await optOf(B, 'bus');
  await sleep(300);
  const k1 = await paneOf(B);
  await page.evaluate((r) => document.querySelector(r).scrollIntoView({ block: 'center' }), `${rowB} .tl-leg-btn`);
  await page.click(`${rowB} .tl-leg-btn`);               // 沒儲存就收起來
  await sleep(500);
  const k2 = await recOf(B), k2p = await paneOf(B);
  yes(am.min === 25 && k1.open && k1.on === 'bus' && k1.min === '25' && k1.note.includes('確認') && !k2p.open && k2.mode === 'train' && k2.min === 25 && k2p.on === 'train' && k2p.btn.includes('約 25 分'),
    `LK1 換成公車：分鐘欄照樣是 25、寫明要確認；沒按儲存就收起來 → 維持鐵路 25 分（${J({ k1, k2, k2p })}）`);
  await pickVia(B);
  await optOf(B, 'bus');
  await saveLeg(B);
  await modeIs(B, 'bus');
  await sleep(700);
  const k3 = await recOf(B), k3p = await paneOf(B);
  yes(k2.mode === 'train' && k3.mode === 'bus' && k3.min === 25 && k3.of === `${A}>bus` && k3p.btn.includes('公車') && k3p.btn.includes('約 25 分'),
    `LK2 換成公車按儲存：原本填的 25 分跟著過去、按鈕上還在（${J({ k3, btn: k3p.btn })}）`);
  // 清除：方式與時間都清掉
  await pickVia(B);
  const clr = await page.$(`${rowB} .tl-leg-clear`);
  if (clr) { await tapCentered(clr); await modeIs(B, ''); }
  await stable(`${DC} .timeline`);
  const ac = await page.evaluate(async (dc, id) => {
    const li = document.querySelector(`${dc} .tl-leg[data-spot="${id}"]`), x = (await import('./js/store.js')).get(id);
    return { legMode: x.legMode, legMin: x.legMin, unset: li.querySelector('.tl-leg-btn').classList.contains('is-unset'), art: li.querySelectorAll('.tl-leg-btn img').length };
  }, DC, B);
  yes(k3.min === 25 && ac.legMode == null && ac.legMin == null && ac.unset && ac.art === 0, `LM3 點「清除」：方式與時間都清掉、按鈕回到「還沒設定」（${J(ac)}）`);
  // 後面的小節要甲→乙是鐵路：設回去
  await pickVia(B);
  await optOf(B, 'train');
  await saveLeg(B);
  await modeIs(B, 'train');
  await stable(`${DC} .timeline`);
  const rec = await page.evaluate(async (id) => { const s = await import('./js/store.js'); const x = s.get(id); return { legFrom: x.legFrom, legMode: x.legMode, f: !!(x._f && x._f.leg) }; }, B);
  yes(rec.legFrom === A && rec.legMode === 'train' && rec.f, `存下去的是「前一站＝甲」＋電車，而且 _f.leg 有時間戳（${JSON.stringify(rec)}）`);
  const blank1 = await blankTextScan(page);
  yes(blank1.ok && blank1.texts > 0 && blank1.hits.length === 0,
    `設了兩段、兩段沒設時：整個行程頁沒有空值被印成文字（掃了 ${blank1.texts} 個文字節點、${blank1.attrs} 個屬性）`,
    blank1.hits.slice(0, 3).map((h) => `${h.where}［${h.kind}］${h.text}`).join('；'));
  // 設好的「怎麼去」在任務頁照樣不出現（設了之後才有字可以漏出去）
  await page.goto(`${ORIGIN}/#/trip/${tid}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.daycollapse.open .timeline .tl-item', { timeout: 10000 });
  const task1 = await page.evaluate(() => ({
    items: document.querySelectorAll('.daycollapse.open .timeline > .tl-item').length,
    legs: document.querySelectorAll('#view .tl-leg, #view .tl-leg-btn, #view .tl-leg-route').length,
    words: /鐵路|公車|怎麼去/.test(document.querySelector('#view .page')?.textContent || ''),
  }));
  yes(task1.items === 5 && task1.legs === 0 && !task1.words, `設了鐵路、公車之後，任務頁照樣沒有「怎麼去」（${task1.legs} 列；字面上有沒有「鐵路／公車／怎麼去」：${task1.words}）`, JSON.stringify(task1));
  await openItin();

  // 二之二（v1.87.0；Yolin 看 v1.86.0 實機）：行程分頁那一天——行程內容（時間軸、怎麼去）在上、可以播放的路線圖在最下面
  // 2026-12-11 下午起「路線圖與播放」預設收著：使用者點那一列打開（記在這支手機，後面幾段照樣開著）
  const foldWas = await page.evaluate((dc) => { const f = document.querySelector(`${dc} .itin-mapfold`); if (!f) return null; const was = f.open; if (!was) f.querySelector(':scope > summary').click(); return was; }, DC);
  await page.waitForFunction((dc) => !!document.querySelector(`${dc} .itin-mapfold[open] > .daymap`), { timeout: 8000 }, DC).catch(() => {});
  console.log(`・二之二 點之前路線圖那一列 ${foldWas === null ? '找不到' : foldWas ? '已經開著' : '收著（點開）'}`);
  const ord = await page.evaluate((dc) => {
    const inner = document.querySelector(`${dc} .dc-inner`);
    if (!inner) return null;
    // v1.109.0 起路線圖包在可收起的「路線圖與播放」裡（.itin-mapfold；2026-12-11 下午起預設收著，上面先點開）：最後一塊是那個收合、地圖在裡面
    const tl = inner.querySelector(':scope > .timeline'), fold = inner.querySelector(':scope > .itin-mapfold'), map = fold && fold.querySelector(':scope > .daymap');
    return { tl: !!tl, map: !!map, tlFirst: !!tl && inner.firstElementChild === tl, mapLast: !!map && inner.lastElementChild === fold,
      above: !!tl && !!map && tl.getBoundingClientRect().bottom <= map.getBoundingClientRect().top + 1, play: !!map && !!map.querySelector('.dm-play') };
  }, DC);
  yes(!!ord && ord.tl && ord.map && ord.tlFirst && ord.mapLast && ord.above && ord.play,
    '行程分頁那一天：時間軸在最上面、可以播放的路線圖在最下面（畫面上也是時間軸在地圖上方）', JSON.stringify(ord));
  L = await legs();
  const itinB = L.find((x) => x.spot === B), itinE = L.find((x) => x.spot === E);
  yes(L.length === 4 && itinB?.mode === 'train' && itinB.text.includes('鐵路') && itinE?.mode === 'bus',
    `重開行程分頁，設好的「怎麼去」還在：4 段、甲→乙 鐵路、丁→戊 公車（${L.map((x) => x.mode || '－').join('、')}）`);

  // 三、播放（×4）：移動中的游標——甲→乙 是電車圖示、乙→丁（中間夾著沒座標的丙）是圓點、丁→戊 是公車。
  // v1.148.0 起地圖上的游標跟行程頁的按鈕用同一套吉祥物圖示（LEG_ART；原本是 22px 的表情符號）；
  // 到站時游標收起來、那一站的編號變大（不蓋住編號）；輪到沒座標的丙時，圓點淡淡地留在上一站。
  await page.evaluate((dc) => { const el = document.querySelector(`${dc} .daymap`); window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 120, behavior: 'instant' }); }, DC);
  await sleep(400);
  await page.click(`${DC} .dm-speed`); await page.click(`${DC} .dm-speed`);
  await page.click(`${DC} .dm-play`);
  const log = [];
  for (let k = 0; k < 500; k++) {
    const x = await page.evaluate((dc) => {
      const b = document.querySelector(`${dc} .dm-player`);
      const c = document.querySelector(`${dc} .rm-cursor`), i = c.querySelector('img');
      return { phase: b.dataset.phase, step: b.dataset.step, pm: b.dataset.mode || '', src: i ? i.getAttribute('src') : '', w: i ? i.naturalWidth : 0,
        art: c.classList.contains('is-art'), dim: c.classList.contains('is-dim'), hid: c.hidden,
        now: [...document.querySelectorAll(`${dc} .ra-pin.is-now`)].map((p) => p.dataset.spots).join('；') };
    }, DC);
    log.push(x);
    if (x.phase === 'done') break;
    await sleep(30);
  }
  const mv = (n) => log.filter((x) => x.phase === 'move' && x.step === String(n));
  yes(log.at(-1).phase === 'done', `前置：播得完（記了 ${log.length} 筆）`);
  yes(mv(2).length > 0 && mv(2).every((x) => x.pm === 'train' && x.src === LEG_ART.train && x.art && !x.hid) && mv(2).at(-1).w > 0, `往乙移動中：游標是鐵路那張吉祥物圖示，圖載得到（${mv(2).length} 筆）`, JSON.stringify(mv(2).slice(0, 2)));
  yes(mv(4).length > 0 && mv(4).every((x) => x.pm === '' && x.src === '' && !x.art && !x.hid), `往丁移動中（中間夾著沒座標的丙）：游標是圓點（${mv(4).length} 筆）`, JSON.stringify(mv(4).slice(0, 2)));
  yes(mv(5).length > 0 && mv(5).every((x) => x.pm === 'bus' && x.src === LEG_ART.bus && x.art && !x.hid), `往戊移動中：游標是公車那張（${mv(5).length} 筆）`, JSON.stringify(mv(5).slice(0, 2)));
  const at4 = [[1, A], [2, B], [4, D], [5, E]].map(([n, id]) => [log.filter((x) => x.phase === 'stop' && x.step === String(n)), id]);
  yes(at4.every(([xs, id]) => xs.length > 0 && xs.every((x) => x.hid && x.now === id)), `到站時游標收起來、變大的正好是那一站（${at4.map(([xs]) => xs.length).join('、')} 筆）`, JSON.stringify(at4.map(([xs, id]) => [id, xs[0]])));
  const miss = log.filter((x) => x.phase === 'missing');
  yes(miss.length > 0 && miss.every((x) => x.step === '3' && !x.hid && x.dim && !x.art && x.now === ''), `輪到沒座標的丙：圓點變淡留在上一站、沒有哪一站變大（${miss.length} 筆）`, JSON.stringify(miss.slice(0, 2)));

  // 四、重排（真實路徑：調整每天的行程 → 乙「往後移」）：甲 丙 乙 丁 戊
  await page.goto(`${ORIGIN}/#/trip/${tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector(`.plan-row[data-id="${B}"] .plan-arrow[aria-label="往後移"]`, { timeout: 10000 });
  // 先捲到畫面中間再點（同上面第八段的理由）：2026-12-09 調整行程頁最上面多了「從景點清單挑」，
  // 乙那一列往下移、落在底部分頁列後面，page.click 點到分頁列、沒重排（受影響測試實跑抓到）
  const covB = await page.evaluate((b) => {
    const el = document.querySelector(`.plan-row[data-id="${b}"] .plan-arrow[aria-label="往後移"]`);
    const at = () => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t === el || el.contains(t) ? '本身' : (t ? t.className || t.tagName : '畫面外'); };
    const before = at();
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    return { before, after: at() };
  }, B);
  console.log(`  說明：乙「往後移」正中間在捲動前被「${covB.before}」蓋住、捲到中間後是「${covB.after}」`);
  await page.click(`.plan-row[data-id="${B}"] .plan-arrow[aria-label="往後移"]`);
  await sleep(800);
  await openItin();
  const order = await names();
  yes(order.join('，') === '甲・車站，丙・巷口小店，乙・博物館，丁・溫泉公園，戊・夜市', `前置：重排生效（${order.join('，')}）`);
  L = await legs();
  const b2 = Object.fromEntries(L.map((x) => [x.spot, x]));
  yes(b2[B]?.unset && b2[B].mode === '' && b2[B].on.length === 0, `重排後丙→乙 不套用乙原本的「電車」（寫「${b2[B]?.text}」）`);
  yes(L.filter((x) => x.mode === 'train').length === 0, '重排後畫面上沒有任何一段是電車');
  yes(b2[E]?.mode === 'bus', `對照：丁→戊 沒被動到，仍是公車（${b2[E]?.text}）`);

  // 五、刪站（丁）：戊的前一站變成乙，舊的「公車」（記的是丁）不套用
  await page.evaluate(async (id) => { const s = await import('./js/store.js'); await s.remove(id); }, D);
  await openItin();
  const order2 = await names();
  yes(!order2.includes('丁・溫泉公園') && order2.length === 4, `前置：丁已刪（${order2.join('，')}）`);
  L = await legs();
  const b3 = Object.fromEntries(L.map((x) => [x.spot, x]));
  yes(b3[E]?.unset && b3[E].mode === '', `刪掉丁之後 乙→戊 不套用舊的「公車」（寫「${b3[E]?.text}」）`);

  // 六、選項的格子（2026-11-11 Yolin 選 A：「選項內的文字及換行請整齊」；開車・計程車改名「搭車」）
  // 現在順序是 甲 丙 乙 戊；丙那一列（甲→丙）沒設定、打開有 7 格。
  // 打開用真的點擊（pickVia）。背景重畫會把打開的選項收起來（既有的時序問題，見 STATUS），這裡最多重點 3 次——
  // 「點了會打開」那件事由上面第二步那條守，這裡守的是格子本身。
  // （2026-11-11 守夜修了那個時序問題：選項開著時背景變動不重畫，由下面第七段守；重點 3 次留著、無害。）
  const openC = async () => { for (let k = 0; k < 3; k++) if (await pickVia(C)) return true; return false; };
  // 量格子：每格的名字只准一行（文字範圍的每個框同一個 top），而且整段落在格子內緣（扣框線與內距）裡。
  // 量的時候把選項區的 hidden 拿掉——換寬度、換字級時背景重畫可能把它收起來；這段量的是排版，不是開關。
  const legFit = () => page.evaluate((dc, id) => {
    const pick = document.querySelector(`${dc} .tl-leg[data-spot="${id}"] .tl-leg-pick`);
    if (!pick) return { n: 0, bad: ['找不到選項區'] };
    pick.hidden = false;
    const bad = []; let n = 0;
    for (const b of pick.querySelectorAll('.tl-leg-opt')) {
      const nm = b.querySelector('.tl-leg-name');
      if (!nm) { bad.push('有一格沒有名字'); continue; }
      n++;
      const cs = getComputedStyle(b), r = b.getBoundingClientRect();
      const L = r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft) - 0.5;
      const R = r.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight) + 0.5;
      const rg = document.createRange(); rg.selectNodeContents(nm);
      const lines = new Set([...rg.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size;
      const nr = rg.getBoundingClientRect();
      if (lines !== 1) bad.push(`「${nm.textContent}」折成 ${lines} 行`);
      if (nr.left < L || nr.right > R) bad.push(`「${nm.textContent}」超出格子（${Math.round(nr.left)}～${Math.round(nr.right)}，內緣 ${Math.round(L)}～${Math.round(R)}）`);
    }
    return { n, bad };
  }, DC, C);
  const MOB = (w) => ({ width: w, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const setFs = (v) => page.evaluate((v) => { if (v === 'm') delete document.documentElement.dataset.fs; else document.documentElement.dataset.fs = v; }, v);
  const opened6 = await openC();
  const shown = await page.evaluate((dc, id) => [...document.querySelectorAll(`${dc} .tl-leg[data-spot="${id}"] .tl-leg-opt .tl-leg-name`)].map((e) => e.textContent.trim()), DC, C);
  const WANT = ['走路', '鐵路', '公車', '搭車', '船', '飛機', '其他'];
  // 對照組：名字改成可以折行、寬度壓到 1 個字，必須量到「折成 2 行」——量法抓不到折行，下面的「都一行」就不算數。
  // 第一版用「可折行＋字放大」：名字改短（最長 2 個字）之後放大也折不了行，對照組量不到、自己報紅（2026-11-11）——
  // 對照組不能靠名字的長度，所以改成壓寬度，任何 2 個字以上的名字都一定折。
  await page.setViewport(MOB(320)); await setFs('l');
  await page.evaluate(() => { const s = document.createElement('style'); s.id = 'ctl-wrap'; s.textContent = '.tl-leg-name { white-space: normal !important; display: inline-block; width: 1em !important; }'; document.head.append(s); });
  await sleep(120);
  const ctl = await legFit();
  await page.evaluate(() => document.getElementById('ctl-wrap')?.remove());
  const ctlCaught = ctl.bad.some((x) => /折成 [2-9] 行/.test(x));
  const fitBad = []; let combos = 0;
  // 2026-11-12 拿掉 'xl'（「特大」從 App 拿掉）：5 種寬度 × 2 種字級 = 10 種
  for (const w of [320, 360, 390, 430, 440]) for (const fs of ['m', 'l']) {
    await page.setViewport(MOB(w)); await setFs(fs); await sleep(100);
    const r = await legFit(); combos++;
    if (r.n !== 7) fitBad.push(`${w}px／${fs}：只量到 ${r.n} 格（應為 7）`);
    for (const b of r.bad) fitBad.push(`${w}px／${fs}：${b}`);
  }
  await setFs('m'); await page.setViewport(MOB(390)); await sleep(150);
  yes(opened6 && shown.join('｜') === WANT.join('｜') && ctlCaught && combos === 10 && fitBad.length === 0,
    `選項格子：7 格名字照順序（${shown.join('｜')}）、${combos} 種寬度×字級每個名字都一行、都在格子裡（對照組：可折行＋壓成 1 字寬時${ctlCaught ? '量得到折行' : '量不到折行'}）`,
    [!opened6 && '選項打不開', `${fitBad.length} 處：` + fitBad.slice(0, 4).join('；'), !ctlCaught && `對照組 ${JSON.stringify(ctl.bad.slice(0, 2))}`].filter(Boolean).join('｜'));

  // 選了之後存進去的值：從畫面上寫「搭車」的那一格點（使用者看到的是字），存進去的必須是代號 car——
  // 不是字「搭車」、也不是新代號。顯示名稱和存進去的值是兩件事，改名時最容易把它們搞混。
  await openC();
  let carTile = null;
  for (const t of await page.$$(`${DC} .tl-leg[data-spot="${C}"] .tl-leg-opt`)) {
    if ((await t.$eval('.tl-leg-name', (e) => e.textContent.trim()).catch(() => '')) === '搭車') carTile = t;
  }
  if (carTile) { await carTile.click(); await saveLeg(C); }
  await modeIs(C, 'car');
  const rec6 = await page.evaluate(async (id) => { const s = await import('./js/store.js'); const x = s.get(id); return { legFrom: x.legFrom, legMode: x.legMode }; }, C);
  const btn6 = await page.$eval(`${DC} .tl-leg[data-spot="${C}"] .tl-leg-btn`, (e) => e.textContent.trim()).catch(() => '');
  yes(!!carTile && rec6.legMode === 'car' && rec6.legFrom === A && btn6.includes('搭車') && !btn6.includes('計程車'),
    `點畫面上寫「搭車」的那一格 → 存進去的是代號 car、前一站＝甲；按鈕寫「${btn6}」`, `${carTile ? '' : '找不到寫「搭車」的格子｜'}${JSON.stringify(rec6)}`);

  // 舊值：舊版客戶端存的是代號（train），不是字；改名之後不遷移資料（Dispatch 2026-11-11：只在顯示層對應，伺服器不改寫）。
  // 直接把一筆 train 寫進資料庫（不經新畫面，等於舊版手機推上來的那一筆）→ 重開頁面，那一列要寫新名字「鐵路」，
  // 不能寫舊名字、也不能變「還沒設定」（換代號就會變這樣）。丙→乙 這段現在沒設定，前一站是丙。
  await page.evaluate(async (id, from) => { const s = await import('./js/store.js'); await s.patch(id, { legFrom: from, legMode: 'train' }); }, B, C);
  await openItin();
  const old6 = await page.evaluate((dc, id) => { const li = document.querySelector(`${dc} .tl-leg[data-spot="${id}"]`); return { mode: li?.dataset.mode, text: li?.querySelector('.tl-leg-btn')?.textContent.trim() || '' }; }, DC, B);
  yes(old6.mode === 'train' && old6.text.includes('鐵路') && !old6.text.includes('電車') && !old6.text.includes('還沒設定'),
    `舊版存的 train（直接寫進資料庫）→ 畫面寫新名字（「${old6.text}」）`, JSON.stringify(old6));

  // 七、背景變動不收起打開的選項（2026-11-11 守夜第 2 項；v1.87.0 改在行程分頁）。
  // v1.87.0 起「怎麼去」只在行程分頁；行程分頁的簽章（itinSignature）本來就不含補維基圖片寫的欄位（heroHash／heroAttr）：
  //   七之一 補圖那一類寫入（甲的 heroAttr，updatedAt 照樣推高）→ 行程分頁不重畫（這一支原本 flaky 的根因：任務頁會重畫）；
  //   七之二 會讓行程分頁重畫的背景變動＝旅伴同步進來改了行程：造情境用 store.patch 甲的站名（簽章裡有、畫面上看得到；
  //          甲前面沒有「怎麼去」那一列，不會動到要量的東西）。
  //   2026-11-18 改記號：原本改甲存著的表情符號。v1.94.0 起行程頁不顯示存著的符號（從景點庫重算，對不回的寫 📍，js/views/trip.js 1021 行），
  //          改了也看不到 → 這兩條紅在「甲寫成 📍」（重畫本身有發生）。換成站名：itinSignature 有 s.name、畫面 itinStopHead 直接寫 s.name。
  //          新名字自編、互不為子字串、不含原名、對不回景點庫（對上會變圖示，names() 拿不掉開頭）。補座標只在按鈕觸發、只補沒座標的站，甲有座標。
  // 先做對照：選項關著時，改站名要讓整頁重畫（時間軸換成新節點）——不然「選項還開著」「沒重畫」可能只是根本不會重畫。
  // 現在順序是 甲 丙 乙 戊；戊那一列（乙→戊）沒設定。
  const RENAME = ['甲・改名測試一', '甲・改名測試二'];
  const bgPatch = (n, kind) => page.evaluate(async (id, n, kind, nm) => {
    const s = await import('./js/store.js'); const b = s.get(id).updatedAt || 0;
    await s.patch(id, kind === 'name' ? { name: nm[n] } : { heroAttr: `背景補圖（測試 ${n}）` });
    return s.get(id).updatedAt > b;
  }, A, n, kind, RENAME);
  const markTl = () => page.evaluate((dc) => { window.__tl7 = document.querySelector(`${dc} .timeline`); }, DC);
  const sameTl = () => page.evaluate((dc) => !!window.__tl7 && window.__tl7 === document.querySelector(`${dc} .timeline`), DC);
  const redrawn = (ms) => page.waitForFunction((dc) => !!window.__tl7 && window.__tl7 !== document.querySelector(`${dc} .timeline`), { timeout: ms }, DC).then(() => true, () => false);
  await stable(`${DC} .timeline`);
  await markTl();
  const t7 = Date.now();
  const bumped0 = await bgPatch(0, 'name');
  const redrew0 = await redrawn(6000);
  const lag7 = Date.now() - t7;
  const wait7 = Math.max(1500, lag7 * 3);
  const name0 = (await names())[0] || '';
  yes(bumped0 && redrew0 && name0 === RENAME[0], `前置：選項關著時背景改甲的站名（旅伴同步那一類）→ 整頁重畫、甲寫成「${name0}」（${lag7} 毫秒）`, JSON.stringify({ bumped0, redrew0 }));
  await stable(`${DC} .timeline`);
  await markTl();
  const bumpedH = await bgPatch(0, 'hero');
  await sleep(wait7);
  const sameH = await sameTl();
  yes(redrew0 && bumpedH && sameH, `七之一 背景補維基圖片那一類寫入（甲的 heroAttr，updatedAt 有推高）→ 行程分頁不重畫（等了 ${wait7} 毫秒＝對照組的 3 倍、至少 1.5 秒）`,
    JSON.stringify({ redrew0, bumpedH, sameH }));
  await stable(`${DC} .timeline`);
  const open7 = await pickVia(E);
  await markTl();
  const bumped1 = await bgPatch(1, 'name');
  await sleep(wait7);
  const still7 = await page.evaluate((dc, id) => { const p = document.querySelector(`${dc} .tl-leg[data-spot="${id}"] .tl-leg-pick`); return !!p && !p.hidden; }, DC, E);
  const same7 = await sameTl();
  yes(redrew0 && open7 && bumped1 && still7 && same7, `七之二 選項打開時背景改了行程（甲的站名）→ 選項還開著、沒有整頁重畫（等了 ${wait7} 毫秒）`,
    JSON.stringify({ redrew0, open7, bumped1, still7, same7 }));
  // 收起來（再點一次那一列）→ 剛才擋下的重畫要補上，不然改過的行程要等下一次別的變動才出現。
  // 要先確認上一條真的擋下了（still7、same7），不然時間軸早就換過、這條會白白成立。
  await page.click(`${DC} .tl-leg[data-spot="${E}"] .tl-leg-btn`);
  const redrew1 = await redrawn(6000);
  const name1 = (await names())[0] || '';
  yes(still7 && same7 && redrew1 && name1 === RENAME[1], `收起選項 → 剛才擋下的重畫補上（時間軸換成新節點、甲寫成「${name1}」）`, JSON.stringify({ still7, same7, redrew1 }));

  // 八、行程分頁的「約幾點到」與停留時間（v1.87.1；Yolin 看 v1.87.0 實機：第一站 10:00 到、停 3 小時，下一段設成搭車約 40 分，
  //    後面幾站沒帶出時間；第一站卡上也看不到停留時間）。另一趟（上面的 ETA）：
  //    子 10:00 停 3 小時 →(搭車 40 分)→ 丑 停 1 小時 →(16 分)→ 寅 停 30 分 →(10 分)→ 卯 自己填 16:00、停 30 分 →(25 分)→ 辰 沒設停留 →(12 分)→ 巳
  //    期望（2026-11-14 事前寫）：子「10:00」、丑「約 13:40 到」、寅「約 14:56 到」、卯照他填的「16:00」（推出來會是 15:36，不覆蓋）、
  //    辰「約 16:55 到」（從卯填的 16:00 接）、巳〔2026-12-11 改，SPEC §0-4：辰沒設停留用推算的 60 分（journey）接著推〕
  //    「約 18:07 到（上一站停留以約 1 小時推算）」（16:55＋60＋12）。原本 2026-11-14 寫的是「上一站沒設停留時間，推不出幾點到」。站卡第二行：子「停留 3 小時」、丑「停留 1 小時」、
  //    寅、卯「停留 30 分」，辰、巳沒有。子→丑那一段從畫面設（使用者的路：點「怎麼去：還沒設定」→ 搭車）；設之前丑、寅推不出來
  //    （鏈的起點那一段沒有車程），辰、巳照樣有（從卯填的時間接）。其餘四段事先寫好。
  const etaIds = await page.evaluate(async (spots, firstTrip) => {
    const s = await import('./js/store.js');
    let k = 0; const uuid = () => `00000000-0000-4000-9000-${String(++k).padStart(12, '0')}`;
    const tid = uuid();
    await s.put({ id: tid, type: 'trip', groupId: s.get(firstTrip).groupId, title: '範例時間推算', region: '宜蘭', startDate: '2024-04-01', endDate: '2024-04-01' });
    const ids = spots.map(() => uuid());
    for (let i = 0; i < spots.length; i++) {
      const [name, startTime, stayMin, lat, lng] = spots[i];
      await s.put({ id: ids[i], type: 'spot', tripId: tid, name, emoji: '📍', day: 1, order: i, lat, lng,
        ...(startTime ? { startTime } : {}), ...(stayMin ? { stayMin } : {}),
        ...(i >= 2 ? { legFrom: ids[i - 1], legMode: 'car' } : {}) });
    }
    return { tid, ids };
  }, ETA, tid);
  const etaRead = () => page.evaluate((dc) => [...document.querySelectorAll(`${dc} .timeline > .tl-item`)].map((li) => {
    const t = li.querySelector(':scope > .tl-time');
    return { t: t ? t.textContent : '', eta: !!t && t.classList.contains('tl-eta'), miss: !!t && t.classList.contains('tl-eta-miss'),
      w: t && t.textContent ? getComputedStyle(t).fontWeight : '', stay: li.querySelector('.itin-stay')?.textContent || '' };
  }), DC);
  const cellIs = (i, text) => page.waitForFunction((dc, i, text) => {
    const li = [...document.querySelectorAll(`${dc} .timeline > .tl-item`)][i];
    return !!li && li.querySelector(':scope > .tl-time')?.textContent === text;
  }, { timeout: 15000 }, DC, i, text).then(() => true, () => false);
  await page.goto(`${ORIGIN}/#/trip/${etaIds.tid}/itinerary`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.itin-page .itin-seg', { timeout: 10000 });
  if (await page.evaluate(() => document.getElementById('itin-pane-plan')?.hidden !== false)) {
    for (const b of await page.$$('.itin-seg button')) if ((await b.evaluate((e) => e.textContent)) === '行程') { await b.click(); break; }
  }
  await page.waitForSelector(`${DC} .tl-leg`, { timeout: 10000 });
  const pre8 = (await cellIs(4, '約 16:55 到')) && (await cellIs(5, '約 18:07 到（上一站停留以約 1 小時推算）'));
  const R0 = await etaRead();
  yes(pre8 && J(R0.map((x) => x.t)) === J(['10:00', '', '', '16:00', '約 16:55 到', '約 18:07 到（上一站停留以約 1 小時推算）'])
    && J(R0.map((x) => x.stay)) === J(['停留 3 小時', '停留 1 小時', '停留 30 分', '停留 30 分', '', '']),
    `八之一 子→丑還沒設怎麼去：丑、寅推不出來；卯照他填的、辰從卯接上「約 16:55 到」、巳說缺上一站的停留；站卡寫停留時間（${J(R0.map((x) => x.t))}；${J(R0.map((x) => x.stay))}）`);
  // 從畫面設子→丑＝搭車（那一列掛在丑上）：點「怎麼去：還沒設定」→ 點寫著「搭車」的那一格（點法見檔頭 pickLeg 那段：先捲到畫面中間）
  const tap2 = await pickLeg(etaIds.ids[1], '搭車');
  console.log(`・八之二 點之前：${tap2.cover}`);
  const tapped = tap2.ok;
  const got13 = (await cellIs(1, '約 13:40 到')) && (await cellIs(2, '約 14:56 到'));
  const R1 = await etaRead();
  const mins8 = await page.evaluate((dc) => [...document.querySelectorAll(`${dc} .tl-leg-min`)].map((x) => x.textContent), DC);
  const hash2 = await page.evaluate(() => location.hash);
  yes(tapped && got13 && J(R1.map((x) => x.t)) === J(['10:00', '約 13:40 到', '約 14:56 到', '16:00', '約 16:55 到', '約 18:07 到（上一站停留以約 1 小時推算）'])
    && J(mins8) === J(['約 40 分', '約 16 分', '約 10 分', '約 25 分', '約 12 分']),
    `八之二 從畫面把子→丑設成搭車 → 丑「約 13:40 到」（10:00＋停 3 小時＋40 分）、寅「約 14:56 到」，其餘不變；每段車程照畫面上寫的分鐘算（${J(R1.map((x) => x.t))}；${J(mins8)}）`,
    `點到了：${tapped}、現在的網址 ${hash2}`);
  // 使用者填的不覆蓋、推算的看得出不同：卯、子照舊是他填的那幾個字、不是推算的樣式；推算的字比他填的細；推出來的不寫進資料
  const kept = await page.evaluate(async (ids) => {
    const s = await import('./js/store.js');
    return ids.map((id) => { const r = s.get(id); return [r.startTime || '', r.startMin ?? null]; });
  }, etaIds.ids);
  const userW = R1.filter((x) => x.t && !x.eta && !x.miss).map((x) => x.w), etaW = R1.filter((x) => x.eta).map((x) => x.w);
  yes(got13 && !R1[0].eta && !R1[3].eta && R1[1].eta && R1[2].eta && R1[4].eta && R1[5].eta
    && userW.length === 2 && etaW.length === 4 && userW.every((w) => etaW.every((e) => Number(e) < Number(w)))
    && J(kept) === J([['10:00', null], ['', null], ['', null], ['16:00', null], ['', null], ['', null]]),
    `八之三 自己填的時間不被蓋掉（資料照舊、推出來的沒寫進去）、推算的「約…到」字比較細（自己填的 ${J(userW)}、推算的 ${J(etaW)}；資料 ${J(kept)}）`);
  // 八之四（2026-12-11 下午 Yolin「行程頁面不需要顯示『幫第 x 天排順序』，這個功能在調整行程裡就好」；改掉守夜那一版的「入口搬到行程分頁」）：
  // 這天 6 站、那天的內容畫出來了（前置）→ 行程分頁那天沒有排順序的按鈕、整格沒有「排順序」幾個字；
  // 按「調整每天的行程」進去 → 第 1 天那一列有「✨ 排順序」，點了出那天的建議順序（對話框，或「已經很順了」）；順序還沒改（要按套用才改）
  const optHere = await page.evaluate((dc) => {
    const body = document.querySelector(`${dc} .dc-body`);
    return { body: !!body && body.querySelectorAll('.tl-item').length, btn: !!document.querySelector('#itin-pane-plan .itin-opt'),
      text: [...document.querySelectorAll('#itin-pane-plan button')].some((b) => b.textContent.includes('排順序')) };
  }, DC);
  const order0 = await page.evaluate(async (ids) => { const s = await import('./js/store.js'); return ids.map((id) => s.get(id).order); }, etaIds.ids);
  const toPlan = await page.$('#itin-pane-plan .itin-edit').then(async (b) => { if (!b) return { ok: false, why: '沒有「調整每天的行程」' }; await b.click(); return { ok: true }; });
  const pdOpt = await page.waitForSelector('.plan-divider[data-day="1"] .pd-opt', { timeout: 10000 }).then(() => true, () => false);
  const pdText = await page.evaluate(() => document.querySelector('.plan-divider[data-day="1"] .pd-opt')?.textContent || '');
  await page.evaluate(() => document.querySelector('.plan-divider[data-day="1"] .pd-opt')?.click());
  const optSeen = await page.waitForFunction(() => {
    const m = document.querySelector('.modal-card .modal-title')?.textContent || '';
    const t = document.getElementById('toast')?.textContent || '';
    return location.hash.endsWith('/plan') && (m.includes('第 1 天的建議順序') || t.includes('已經很順')) ? (m || t) : false;
  }, { timeout: 15000 }).then((x) => x.jsonValue(), () => '');
  const order1 = await page.evaluate(async (ids) => { const s = await import('./js/store.js'); return ids.map((id) => s.get(id).order); }, etaIds.ids);
  yes(optHere.body === 6 && !optHere.btn && !optHere.text && toPlan.ok && pdOpt && pdText.includes('排順序') && !!optSeen && J(order0) === J(order1),
    '八之四 行程分頁那天（6 站）沒有排順序的按鈕；「調整每天的行程」裡第 1 天有「✨ 排順序」、點了出那天的建議順序、還沒按套用就不改順序', J({ optHere, toPlan, pdText, optSeen, order0, order1 }));
  await page.evaluate(() => [...document.querySelectorAll('.modal-card .btn')].find((b) => b.textContent.includes('先不要'))?.click());
  await page.goto(`${ORIGIN}/#/trip/${etaIds.tid}/itinerary`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.itin-page .itin-seg', { timeout: 10000 });
  if (await page.evaluate(() => document.getElementById('itin-pane-plan')?.hidden !== false)) {
    for (const b of await page.$$('.itin-seg button')) if ((await b.evaluate((e) => e.textContent)) === '行程') { await b.click(); break; }
  }
  const blank8 = await blankTextScan(page);
  yes(blank8.ok && blank8.texts > 0 && blank8.hits.length === 0,
    `八之四 推算之後整個行程頁沒有空值被印成字（掃了 ${blank8.texts} 個文字節點、${blank8.attrs} 個屬性；對照樣本${blank8.ok ? '全中' : '沒中：' + blank8.broken.join('、')}）`,
    blank8.hits.slice(0, 3).map((h) => `${h.where}［${h.kind}］${h.text}`).join('；'));
  // 八之五、八之六（v1.87.1 Dispatch 加，可推翻；2026-11-14 事前寫）：從畫面把子→丑改成鐵路、再改成公車（使用者改主意的路）。
  //   期望：丑寫「鐵路／公車沒有車程資料，之後幾站推不出幾點到」（小字那一種樣式）、寅推不出來（留白）、卯照他填的 16:00、
  //   辰從卯接上「約 16:55 到」、巳照樣缺停留；子→丑那一段不寫分鐘（不拿開車時間冒充）。還沒選怎麼去的那一段留白，八之一已經驗過（丑是空的）。
  const NODATA = '鐵路／公車沒有車程資料，之後幾站推不出幾點到';
  // 點法（先捲到畫面中間、點之前印被什麼蓋住）見檔頭 pickLeg 那段；15:27 八之六第一次跑那次的推論，由八之二那一行一起證實或推翻。
  const legSwitched = (spotId, mode) => page.waitForSelector(`${DC} .tl-leg[data-spot="${spotId}"][data-mode="${mode}"]`, { timeout: 10000 }).then(() => true, () => false);
  for (const [no, label, mode] of [['八之五', '鐵路', 'train'], ['八之六', '公車', 'bus']]) {
    const tapN = await pickLeg(etaIds.ids[1], label);
    console.log(`・${no} 點之前：${tapN.cover}`);
    const switched = tapN.ok && (await legSwitched(etaIds.ids[1], mode));
    const gotN = switched && (await cellIs(1, NODATA)) && (await cellIs(4, '約 16:55 到'));
    const RN = await etaRead();
    const minsN = await page.evaluate((dc) => [...document.querySelectorAll(`${dc} .tl-leg-min`)].map((x) => x.textContent), DC);
    const hashN = await page.evaluate(() => location.hash);
    yes(gotN && J(RN.map((x) => x.t)) === J(['10:00', NODATA, '', '16:00', '約 16:55 到', '約 18:07 到（上一站停留以約 1 小時推算）'])
      && RN[1].miss && !RN[1].eta && J(minsN) === J(['', '約 16 分', '約 10 分', '約 25 分', '約 12 分']),
      `${no} 從畫面把子→丑改成${label} → 丑寫「${NODATA}」、寅留白、卯照他填的、辰「約 16:55 到」；那一段不寫分鐘（${J(RN.map((x) => x.t))}；${J(minsN)}）`,
      `點到了：${tapN.ok}、換成${label}：${switched}、現在的網址 ${hashN}`);
  }

  // 九、從住宿出發、回住宿那兩段怎麼去（v1.150.0；js/staylegs.js，資料那一層在 legtest 的 SL、mergetest 的 LB）。另一趟四天、兩間住宿：
  //    第 1、2 晚合成甲館，第 3 晚合成乙館；第 1 天前一晚、第 4 天當晚沒有住宿。第 2 天 10:00 起三站，站與站之間的分鐘事先存好；第 3 天只有一站。
  //    日期、名字、座標都是自編的。
  await page.evaluate(async (firstTrip) => {
    const s = await import('./js/store.js'), t = 'st-trip';
    await s.put({ id: t, type: 'trip', groupId: s.get(firstTrip).groupId, title: '範例住宿', region: '宜蘭', startDate: '2031-05-01', endDate: '2031-05-04' });
    const rows = [['a1', 1], ['a2', 1, '', 0, 'a1', 10], ['b1', 2, '10:00', 60], ['b2', 2, '', 30, 'b1', 20], ['b3', 2, '', 45, 'b2', 10], ['c1', 3, '15:00'], ['d1', 4], ['d2', 4, '', 0, 'd1', 10]];
    for (const [i, [id, day, at = '', stay = 0, from = '', min = 0]] of rows.entries()) {
      await s.put({ id: `st-${id}`, type: 'spot', tripId: t, name: `合成${id}`, emoji: '📍', day, order: i, lat: 24.6 + i / 50, lng: 121.7, startTime: at, ...(stay ? { stayMin: stay } : {}),
        ...(from ? { legFrom: `st-${from}`, legMode: 'car', legMin: min, legMinOf: `st-${from}>car` } : {}) });
    }
    await s.put({ id: 'st-x', type: 'stay', tripId: t, name: '合成甲館', checkIn: '2031-05-01', checkOut: '2031-05-03', lat: 24.9, lng: 121.7, note: '' });
    await s.put({ id: 'st-y', type: 'stay', tripId: t, name: '合成乙館', checkIn: '2031-05-03', checkOut: '2031-05-04', lat: 24.95, lng: 121.7, note: '' });
  }, tid);
  const openInn = async () => {
    await page.goto('about:blank');
    await page.goto(`${ORIGIN}/#/trip/st-trip/itinerary`, { waitUntil: 'networkidle0' });
    await page.waitForSelector(`${DC} .timeline`, { timeout: 10000 });
  };
  // 點上面那一排的第 d 天；剛好碰上整頁重畫（找到之後節點被換掉）就重找一次再點
  const toDay = async (d) => {
    for (let k = 1; ; k++) {
      try { await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' })); await page.click(`.itin-page .daystrip .ds-day[data-day="${d}"]`); break; }
      catch (e) { if (k >= 3 || !/detached/i.test(String(e && e.message))) throw e; }
    }
    await page.waitForSelector(`.itin-page .daycollapse.open[data-day="${d}"] .timeline`, { timeout: 10000 });
  };
  // 打開的那一天從上到下：一站寫「站」；「怎麼去」那一列寫「上面那一行｜按鈕上的字｜下面那一行」
  const line = () => page.evaluate((dc) => [...document.querySelectorAll(`${dc} .timeline > *`)].map((li) => (li.classList.contains('tl-item') ? '站'
    : ['.tl-leg-where', '.tl-leg-btn', '.tl-leg-eta'].map((q) => (li.querySelector(q)?.textContent || '').replace('▸', '').trim()).join('｜'))), DC);
  const lineIs = async (want, ms = 8000) => { let got = null; for (const end = Date.now() + ms; Date.now() < end; await sleep(120)) { got = await line(); if (J(got) === J(want)) break; } return got; };
  const reach = () => page.evaluate((dc) => [...document.querySelectorAll(`${dc} .timeline > .tl-item`)].map((li) => li.querySelector(':scope > .tl-time')?.textContent || ''), DC);
  // 記錄：到達那一組［前一站是誰、怎麼去、幾分、自動查過的記號］、回住宿那一組［哪一間、怎麼去、幾分］；住宿的鑰匙只寫到 @
  const recs = () => page.evaluate(async () => {
    const s = await import('./js/store.js'), at = (v) => (v || '').replace(/@\w+$/, '@');
    const one = (i) => { const x = s.get(`st-${i}`); return [at(x.legFrom), x.legMode || '', x.legMin ?? null, x.legAutoFrom || '', at(x.backTo), x.backMode || '', x.backMin ?? null].join(','); };
    return { b1: one('b1'), b2: one('b2'), b3: one('b3'), c1: one('c1'), inns: J2([s.get('st-x'), s.get('st-y')]) };
    function J2(v) { return JSON.stringify(v); }
  });
  // 使用者的路：點那一列 → 點方式 → 打分鐘 → 儲存。回面板寫的字（給誰看的說明、最上面那一行）
  const setLeg = async (row, mode, min) => {
    const open = await pickVia(row), q = `${DC} .tl-leg[data-spot="${row}"]`;
    const words = await page.evaluate((r) => { const p = document.querySelector(`${r} .tl-leg-pick`); return `${p.getAttribute('aria-label')}／${p.querySelector('.tl-leg-ttl').textContent}`; }, q);
    await optOf(row, mode);
    await tapCentered(await page.$(`${q} .tl-leg-mininp`));
    await page.keyboard.type(String(min));
    await saveLeg(row);
    await modeIs(row, mode);
    return open ? words : `面板沒打開／${words}`;
  };
  const WAIT = '怎麼去：還沒設定', BACK0 = '｜回住宿：還沒設定｜';
  await openInn();
  const days = [];
  for (const d of [1, 2, 3, 4]) { await toDay(d); days.push(await line()); }
  yes(J(days) === J([
    ['站', '｜搭車約 10 分｜', '站', BACK0],
    [`合成甲館出發｜${WAIT}｜`, '站', '｜搭車約 20 分｜', '站', '｜搭車約 10 分｜', '站', BACK0],
    [`合成甲館出發｜${WAIT}｜`, '站', BACK0],
    [`合成乙館出發｜${WAIT}｜`, '站', '｜搭車約 10 分｜', '站'],
  ]), 'ST01 前一晚有住宿的那天最上面多一列「○○出發」、當晚有住宿的那天最下面多一列「回住宿」；換住宿那天各寫各的；沒住宿的那一頭沒有；一開始都是還沒設定', J(days));

  await toDay(2);
  const r0 = await recs(), t0 = await reach();
  const w1 = await setLeg('st-b1', 'car', 10);
  const day2a = await lineIs([`合成甲館出發｜搭車約 10 分｜`, '站', '｜搭車約 20 分｜', '站', '｜搭車約 10 分｜', '站', BACK0]), rA = await recs(), tA = await reach();
  yes(w1 === '住宿到第 1 站怎麼去／合成甲館 → 合成b1 怎麼去？' && day2a[0] === '合成甲館出發｜搭車約 10 分｜' && r0.b1 === ',,,,,,' && rA.b1 === 'st-x@,car,10,,,,' && rA.b2 === r0.b2 && rA.b3 === r0.b3 && rA.inns === r0.inns,
    `ST02 從住宿出發：點那一列選搭車、打 10 分、儲存 → 寫在第 1 站，不留「自動查過」的記號；別站、住宿那兩筆都沒動（${rA.b1}）`, J({ w1, day2a, r0, rA }));
  yes(J(t0) === J(['10:00', '約 11:20 到', '約 12:00 到']) && J(tA) === J(t0), `ST03 第 1 站自己填了 10:00：選了從住宿過去 10 分，後面每一站的「約幾點到」一字不變（${J(tA)}）`, J([t0, tA]));

  // 回住宿那一列在最下面：用矮一點的螢幕，存完那一列要停在原位（跟 LP1 同一個理由）
  await page.setViewport({ width: 390, height: 600, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await pickVia('back:st-b3');
  await optOf('back:st-b3', 'bus');
  await tapCentered(await page.$(`${DC} .tl-leg[data-spot="back:st-b3"] .tl-leg-mininp`));
  await page.keyboard.type('20');
  const w2 = await page.evaluate((r) => { const p = document.querySelector(`${r} .tl-leg-pick`); return `${p.getAttribute('aria-label')}／${p.querySelector('.tl-leg-ttl').textContent}`; }, `${DC} .tl-leg[data-spot="back:st-b3"]`);
  await page.evaluate((r) => document.querySelector(`${r} .tl-leg-btn`).scrollIntoView({ block: 'center', behavior: 'instant' }), `${DC} .tl-leg[data-spot="back:st-b3"]`);
  await sleep(200);
  const topOf = () => page.evaluate((r) => ({ top: Math.round(document.querySelector(`${r} .tl-leg-btn`).getBoundingClientRect().top), y: Math.round(window.scrollY) }), `${DC} .tl-leg[data-spot="back:st-b3"]`);
  const p0b = await topOf();
  await squeeze();
  await page.evaluate((r) => document.querySelector(`${r} .tl-leg-save`).click(), `${DC} .tl-leg[data-spot="back:st-b3"]`);   // 不用座標點：點之前會自己捲，就量不到「存之前」的位置
  await modeIs('back:st-b3', 'bus');
  const DAY2 = ['合成甲館出發｜搭車約 10 分｜', '站', '｜搭車約 20 分｜', '站', '｜搭車約 10 分｜', '站', '｜公車約 20 分｜約 13:05 回到住宿'];
  const day2b = await lineIs(DAY2);
  await sleep(700);
  const p1b = await topOf(), read5 = await unsqueeze(), rB = await recs();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  yes(w2 === '第 3 站到住宿怎麼去／合成b3 → 合成甲館 怎麼去？' && J(day2b) === J(DAY2) && r0.b3 === 'st-b2,car,10,,,,' && rB.b3 === 'st-b2,car,10,,st-x@,bus,20' && rB.b1 === rA.b1 && rB.inns === r0.inns,
    `ST04 回住宿：選公車、20 分 → 寫在最後一站自己的那一組，它原本怎麼來的沒動；下面寫「${(day2b.at(-1) || '').split('｜')[2]}」（12:00 到、停 45 分、再 20 分）`, J({ w2, day2b, rB }));
  yes(p0b.y > 100 && read5 > 0 && Math.abs(p1b.top - p0b.top) <= 3, `ST05 按「儲存」之後那一列停在原位（${J([p0b, p1b])}）`, J({ read5 }));

  await openInn();
  await toDay(2);
  const again = await lineIs(DAY2);
  yes(J(again) === J(DAY2), `ST06 關掉重開：兩段都還在（${J([again[0], again.at(-1)])}）`);
  // 任務代碼（給別人複製一份任務清單）裡沒有住宿：站與站之間的照樣帶，從住宿出發、回住宿的不帶出去
  const code = await page.evaluate(async () => { const sh = await import('./js/share.js'); return sh.__gunzip(await sh.makeShareCode('st-trip')); });
  const sent = JSON.parse(code).spots.filter((s) => s.day === 2).map((s) => [s.id, s.legFrom || '', s.legMode || ''].join(','));
  yes(J(sent) === J(['st-b1,,', 'st-b2,st-b1,car', 'st-b3,st-b2,car']) && !/合成甲館|st-x@|backTo|backMode/.test(code), `ST12 任務代碼：站與站之間怎麼去照樣帶，住宿那兩段不帶出去（${J(sent)}）`);

  // 只有一站的那天：去、回各存各的；清掉回程，去程還在
  await toDay(3);
  await setLeg('st-c1', 'walk', 8);
  await setLeg('back:st-c1', 'car', 15);
  const ONE = ['合成甲館出發｜走路約 8 分｜', '站', '｜搭車約 15 分｜約 16:15 回到住宿（上一站停留以約 1 小時推算）'];
  const one = await lineIs(ONE), rC = await recs();
  await pickVia('back:st-c1');
  await tapCentered(await page.$(`${DC} .tl-leg[data-spot="back:st-c1"] .tl-leg-clear`));
  const wiped = await lineIs([ONE[0], '站', BACK0]), rD = await recs();
  yes(J(one) === J(ONE) && rC.c1 === 'st-x@,walk,8,,st-y@,car,15' && J(wiped) === J([ONE[0], '站', BACK0]) && rD.c1 === 'st-x@,walk,8,,,,',
    `ST07 只有一站的那天：從甲館來、回乙館各存各的（${rC.c1}）；清掉回程，去程還在（${rD.c1}）`, J({ one, wiped }));

  // 行程、住宿改了：每一天重算是哪一間，資料不清掉，改回來就還在。用背景寫入（等於旅伴改的），這一頁不重新整理
  await toDay(2);
  const say = (id, v) => page.evaluate(async (i, x) => { const s = await import('./js/store.js'); await s.patch(i, x); }, id, v);
  const lost = ['合成甲館出發｜搭車約 10 分｜', ...DAY2.slice(1, 6), BACK0], none2 = DAY2.slice(0, 6), fresh = [`合成甲館出發｜${WAIT}｜`, ...DAY2.slice(1, 6), BACK0];
  const steps9 = [];
  const step = async (what, id, v, want) => { await say(id, v); const got = await lineIs(want); steps9.push([what, J(got) === J(want), J(got) === J(want) ? '' : J(got)]); };
  await step('整趟晚一天：當晚變成乙館', 'st-trip', { startDate: '2031-05-02', endDate: '2031-05-05' }, lost);
  await step('改回來', 'st-trip', { startDate: '2031-05-01', endDate: '2031-05-04' }, DAY2);
  await step('甲館少住一晚：當晚沒有住宿', 'st-x', { checkOut: '2031-05-02' }, none2);
  await step('改回來', 'st-x', { checkOut: '2031-05-03' }, DAY2);
  await step('甲館換成別間', 'st-x', { name: '合成丙館' }, fresh.map((x) => x.replace('甲館', '丙館')));
  await step('改回來', 'st-x', { name: '合成甲館' }, DAY2);
  await say('st-x', { note: '有早餐', address: '合成路 1 號' });
  await sleep(700);
  steps9.push(['只改備註與地址：照舊', J(await line()) === J(DAY2), '']);
  yes(steps9.length === 7 && steps9.every((x) => x[1]), `ST08 行程挪天、住宿改日期、換一間都會重算，資料不清掉，改回來就還在（${steps9.map((x) => x[0]).join('、')}）`, J(steps9));
  await step('旅伴改成走路 7 分', 'st-b3', { backMode: 'walk', backMin: 7 }, [...DAY2.slice(0, 6), '｜走路約 7 分｜約 12:52 回到住宿']);
  yes(steps9.at(-1)[1], 'ST09 旅伴改了回住宿怎麼去：不用重新整理就看得到', J(steps9.at(-1)));

  // 選了搭車但沒填分鐘：不寫分鐘、也推不出幾點回到；問路線服務的時候不帶住宿的位置（開 Google 的行程，住宿的位置是 Google 給的）
  const n9 = tables.length;
  await say('st-b3', { backMode: 'car', backMin: null });
  const bare = await lineIs([...DAY2.slice(0, 6), '｜搭車｜']);
  await say('st-b2', { legMin: null, legMinOf: null });             // 對照：站與站之間沒有存分鐘的那一段，真的有去問
  for (let i = 0; i < 60 && tables.length === n9; i++) await sleep(100);
  await sleep(600);
  const asked9 = tables.slice(n9);
  yes(bare.at(-1) === '｜搭車｜' && asked9.length > 0 && !asked9.some((u) => /24\.9(?!\d*[1-9])|24\.95/.test(u)),
    `ST10 選了搭車、沒填分鐘：不寫幾分、不寫幾點回到；向路線服務問分鐘時不帶住宿的位置（問了 ${asked9.length} 次）`, J({ bare, asked9 }));
  const blank9 = await blankTextScan(page);
  yes(blank9.ok && blank9.texts > 0 && blank9.hits.length === 0, `ST11 整頁沒有空值被印成字（掃了 ${blank9.texts} 個文字節點、${blank9.attrs} 個屬性）`, blank9.hits.slice(0, 3).map((h) => `${h.where}［${h.kind}］${h.text}`).join('；'));
} catch (e) {
  fail++; console.log('✗ 例外 ' + (e && e.stack || e));
} finally {
  await browser.close();
  web.kill();
}
// 說明行（不是判定）：攔下了哪些外站請求——不打真網路的證據；0 次也照實印
console.log(`・外站請求一律當場回 404、沒有放出去：${[...ext].map(([h, n]) => `${h}×${n}`).join('、') || '這一輪 0 次'}`);
console.log(`・路線服務：八那一趟的座標回合成車程 ${osrmFake} 次（其他照舊 404，算在上一行）`);
console.log(`\n交通方式畫面：${pass} 項通過、${fail} 項失敗`);
process.exitCode = fail ? 1 : 0;
