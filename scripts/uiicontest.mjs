// 批四介面小圖示（v1.115.0；npm run uiicontest；會開瀏覽器）
//
// 涵蓋的程式：js/uiicons.js（由 docs/design-icons-1211/v3/final/build-module.mjs 從 16 個定案 SVG 產生）、
//   js/app.js（首頁層兩格 tabItem、頁首右上 setTop 的 action.icon）、js/daterange.js（日期鈕）、
//   js/views/trip.js、flights.js、stays.js、plan.js、settings.js、home.js、import.js 裡換掉的那幾處、css/style.css（.ui-ic、.ui-ic-lead）
// 來由：Yolin 2026-12-12 09:17 選 B 方向、09:47「三項都選1」（飛機 1、住宿 1 飯店大樓、行程 1 月曆），
//   協調者轉述：換進 App、深淺主題都要對、交通方式維持 emoji、補測試（每處都換到、尺寸、深色白邊、不殘留舊 emoji）。
//
// 驗什麼（編號 UInn 兩位數：突變的 expect 比訊息開頭）。UI03 先跑一次；其餘和紙、深色各一輪（從設定頁的主題鈕切）：
//   UI01、UI02（名字都有登記、舊原文不殘留）是掃全部程式檔的靜態檢查，在 scripts/uiiconscan.mjs（掃描型另一支：放這裡會悶住 affected 的放大器 D）
//   UI03 每一個圖示（uiIcon 真的產生的 svg）：48×48 的畫布，最先畫的是奶油白粗外框（#fffaf0／#fffaf2，算過 transform 的實際寬 ≥ 7 個畫布單位），
//        墨線畫在它上面——深色主題靠這圈看得到輪廓
//   UI10 首頁層兩格：我的旅程＝行李箱、設定＝齒輪；亮著那格 30px、另一格 26px；沒有吉祥物頭像
//   UI11 設定頁「進階設定」：齒輪 20px＋字；點一下變「收起進階設定」、圖示還在；再點一下回「進階設定」、圖示還在
//   UI12 設定頁「用邀請連結加入旅伴的旅程」：連結圖示
//   UI13 首頁「用邀請連結加入旅伴的旅程」：連結圖示
//   UI20 主頁（還沒出發）：頁首右上「設定」是齒輪（22px）；航班倒數＝飛機、待買＝購物袋、每天的行程＝地圖、找附近＝找附近圖示（都 20px）
//   UI21 行程分頁：最上面一排四顆＝飛機／飯店／購物袋／月曆（24px；2026-12-24 起，原本是旅途資訊三列＋下面一顆「調整每天的行程」）；起飛那天的航班行＝飛機；今晚住＝飯店
//   UI22 航班頁的航班卡＝飛機 24px；住宿頁的住宿卡＝飯店 24px（都從行程分頁上面那一排點進去）
//   UI23 調整行程頁「匯出成文字」＝往外傳
//   UI24 旅程設定：「把任務分享給旅伴」＝連結、「做成行程海報」＝海報
//   UI30 建旅程頁的日期鈕：沒選之前＝月曆 24px；選好日期之後（鈕重畫）照樣是月曆
//   UI31 匯入行程表的「拍照片或從相簿選」＝相機 28px
//   每一處同時驗：字裡沒有那 13 個舊表情符號、圖示是 aria-hidden、畫出來的寬高等於設定的 px（±0.5）
// 每一條斷言不管前面成不成都會印（等不到的畫面記成 ✗、不丟例外）：突變執行器要「項數跟原樣一樣」才算跑滿。
// 不打真網路（共用慣例 §5.6）：外站一律當場回 503。資料用 store 造（造狀態，不是被測的路）；換頁一律點畫面上的分頁、卡、按鈕。
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { clickText, userClick } from './userclick.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let pass = 0;
const yes = (cond, msg) => { if (cond) { pass++; console.log('✓ ' + msg); } else { console.log('✗ ' + msg); process.exitCode = 1; } };
const J = (x) => JSON.stringify(x);

// ---------------- 瀏覽器 ----------------
const WEB = 5893;
const ORIGIN = `http://localhost:${WEB}`;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1400);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
const soft = (p) => p.then(() => true, () => false);
const tap = (page, sel, text) => clickText(page, sel, text).then(() => true, (e) => { console.log('  [點不到]', e.message); return false; });
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const plus = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };

// 頁面裡照「選擇器＋字」找一個元素，讀它的圖示：哪一個、幾 px、aria-hidden、字裡有沒有舊表情符號
const probe = (page, sel, text) => page.evaluate((s, t) => {
  const OLDEM = /[✈⚙\u{1F3E8}\u{1F6D2}\u{1F4C5}\u{1F5FA}\u{1F4F7}\u{1F4CD}\u{1F50D}\u{1F517}\u{1F4F2}\u{1F4E4}\u{1F17F}]/u;
  const el = [...document.querySelectorAll(s)].find((x) => x.textContent.includes(t) && x.getClientRects().length);
  if (!el) return null;
  const ics = [...el.querySelectorAll('.ui-ic')];
  const ic = ics[0];
  const svg = ic && ic.querySelector('svg');
  const r = svg ? svg.getBoundingClientRect() : null;
  return { n: ics.length, icon: ic ? ic.dataset.icon : '', w: r ? Math.round(r.width * 10) / 10 : 0, h: r ? Math.round(r.height * 10) / 10 : 0,
    hidden: !!ic && ic.getAttribute('aria-hidden') === 'true', emoji: OLDEM.test(el.textContent), text: el.textContent.trim() };
}, sel, text);
// 一處的完整判定：有那一個圖示、px 對、aria-hidden、字裡沒有舊表情符號
const okIcon = (p, icon, px) => !!p && p.n === 1 && p.icon === icon && Math.abs(p.w - px) <= 0.5 && Math.abs(p.h - px) <= 0.5 && p.hidden && !p.emoji;
const show = (p) => (p ? `${p.icon || '沒圖示'} ${p.w}px「${p.text.slice(0, 18)}」${p.emoji ? '有舊表情符號' : ''}` : '找不到');

async function toHome(page) {
  for (let k = 0; k < 5; k++) {
    const where = await page.evaluate(() => location.hash);
    if (where === '#/' || where === '' || where === '#/settings') break;
    const hit = await userClick(page, await page.$('#backBtn'), '頁首的返回鍵');
    if (!hit.ok) break;
    await soft(page.waitForFunction((w) => location.hash !== w, { timeout: 10000 }, where));
    await sleep(300);
  }
  if (!await tap(page, 'a.tab', '我的旅程')) return false;
  return soft(page.waitForFunction(() => (location.hash === '#/' || location.hash === '') && document.querySelector('.trip-card'), { timeout: 15000 }));
}

async function round(page, theme, tag) {
  // 切主題（設定頁的主題鈕）
  const toSet = await tap(page, 'a.tab', '設定') && await soft(page.waitForSelector('.theme-seg button', { timeout: 10000 }));
  const th = toSet && await tap(page, '.theme-seg button', theme === 'washi' ? '淺色（和紙）' : '深色')
    && await soft(page.waitForFunction((w) => (w ? document.documentElement.dataset.theme === 'washi' : document.documentElement.dataset.theme === undefined), { timeout: 5000 }, theme === 'washi'));
  yes(th, `${tag} 前置：這一輪的主題對了（${theme}）`);

  // UI11 進階設定：點兩次
  const a0 = await probe(page, 'button', '進階設定');
  const t1 = await tap(page, 'button', '進階設定');
  const a1 = await probe(page, 'button', '收起進階設定');
  const t2 = t1 && await tap(page, 'button', '收起進階設定');
  const a2 = await probe(page, 'button', '進階設定');
  yes(okIcon(a0, 'gear', 20) && a0.text === '進階設定' && t1 && okIcon(a1, 'gear', 20) && a1.text === '收起進階設定' && t2 && okIcon(a2, 'gear', 20) && a2.text === '進階設定',
    `${tag} UI11 設定頁「進階設定」點開、收起都還是齒輪（${show(a0)} → ${show(a1)} → ${show(a2)}）`);
  const j = await probe(page, '.page button', '用邀請連結加入旅伴的旅程');
  yes(okIcon(j, 'link', 20), `${tag} UI12 設定頁「用邀請連結加入」是連結圖示（${show(j)}）`);

  // UI10 首頁層兩格（現在在設定頁：設定亮著）
  const tabs = () => page.evaluate(() => [...document.querySelectorAll('#tabbar .tab')].map((a) => {
    const svg = a.querySelector('.ti .ui-ic svg');
    return { label: a.textContent.replace(/[^一-龥]/g, ''), ic: a.querySelector('.ti .ui-ic')?.dataset.icon || '', px: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
      on: a.classList.contains('active'), mc: !!a.querySelector('.ti-mc') };
  }));
  const onSet = await tabs();
  const home = await toHome(page);
  const onHome = await tabs();
  const tabOk = (ts, onLabel) => ts.length === 2 && ts[0].label === '我的旅程' && ts[0].ic === 'suitcase' && ts[1].label === '設定' && ts[1].ic === 'gear'
    && ts.every((t) => !t.mc && t.px === (t.label === onLabel ? 30 : 26) && t.on === (t.label === onLabel));
  yes(home && tabOk(onSet, '設定') && tabOk(onHome, '我的旅程'), `${tag} UI10 首頁層兩格是行李箱、齒輪，亮著 30px、另一格 26px（設定頁 ${J(onSet)}；首頁 ${J(onHome)}）`);
  const hj = await probe(page, 'button', '用邀請連結加入旅伴的旅程');
  yes(okIcon(hj, 'link', 20), `${tag} UI13 首頁「用邀請連結加入」是連結圖示（${show(hj)}）`);

  // UI20 主頁（還沒出發）
  const inTrip = await tap(page, '.trip-card', 'U圖示旅程') && await soft(page.waitForSelector('.trip-home', { timeout: 15000 }));
  await soft(page.waitForFunction(() => document.querySelector('.th-flight') && document.querySelector('.th-plan'), { timeout: 10000 }));
  const top = await page.evaluate(() => {
    const b = document.getElementById('topActionBtn');
    const ic = b && b.querySelector('.ui-ic');
    const svg = ic && ic.querySelector('svg');
    return b && !b.hidden ? { icon: ic ? ic.dataset.icon : '', px: svg ? Math.round(svg.getBoundingClientRect().width) : 0, text: b.textContent.trim(), aria: b.getAttribute('aria-label') } : null;
  });
  const fl = await probe(page, '.th-flight', '航班・');
  const by = await probe(page, '.th-buy', '待買還有');
  const pl = await probe(page, '.th-plan .th-sec-t', '每天的行程');
  const nb = await probe(page, '.th-tools button', '找附近');
  yes(inTrip && !!top && top.icon === 'gear' && top.px === 22 && top.text === '設定' && top.aria === '旅程設定'
    && okIcon(fl, 'plane', 20) && okIcon(by, 'bag', 20) && okIcon(pl, 'map', 20) && okIcon(nb, 'nearby', 20),
    `${tag} UI20 主頁：頁首設定＝齒輪 22px（${J(top)}）、航班（${show(fl)}）、待買（${show(by)}）、每天的行程（${show(pl)}）、找附近（${show(nb)}）`);

  // UI21 行程分頁
  const itin = await tap(page, '#tabbar .tab', '行程') && await soft(page.waitForSelector('#itin-pane-plan .itin-quick', { timeout: 15000 }));
  const r1 = await probe(page, '.itin-quick .th-q', '航班');
  const r2 = await probe(page, '.itin-quick .th-q', '住宿');
  const r3 = await probe(page, '.itin-quick .th-q', '待買');
  const fx = await probe(page, '.itin-flight', '起飛');
  const st = await probe(page, '.itin-stay-night', '今晚住');
  const ed = await probe(page, '.itin-quick .itin-edit', '調整行程');
  yes(itin && okIcon(r1, 'plane', 24) && okIcon(r2, 'hotel', 24) && okIcon(r3, 'bag', 24) && okIcon(ed, 'calendar', 24) && okIcon(fx, 'plane', 20) && okIcon(st, 'hotel', 20),
    `${tag} UI21 行程分頁：上面一排四顆——航班（${show(r1)}）、住宿（${show(r2)}）、待買（${show(r3)}）、調整行程（${show(ed)}）；起飛那行（${show(fx)}）、今晚住（${show(st)}）`);

  // UI22 航班頁、住宿頁（從上面那一排點進去）
  const goFl = await tap(page, '.itin-quick .th-q', '航班') && await soft(page.waitForSelector('.fl-card .fl-ic', { timeout: 15000 }));
  const fc = await probe(page, '.fl-card', 'ZZ');
  const back1 = await userClick(page, await page.$('#backBtn'), '返回');
  await soft(page.waitForSelector('#itin-pane-plan .itin-quick', { timeout: 15000 }));
  const goSt = await tap(page, '.itin-quick .th-q', '住宿') && await soft(page.waitForSelector('.stay-ic', { timeout: 15000 }));
  const sc = await probe(page, '.stay-head', '合成飯店');
  const sa = await probe(page, '.stay-addr', '合成市示範路');
  const back2 = await userClick(page, await page.$('#backBtn'), '返回');
  await soft(page.waitForSelector('#itin-pane-plan .itin-quick', { timeout: 15000 }));
  yes(goFl && okIcon(fc, 'plane', 24) && back1.ok && goSt && okIcon(sc, 'hotel', 24) && okIcon(sa, 'pin', 18) && back2.ok,
    `${tag} UI22 航班卡＝飛機 24px（${show(fc)}）、住宿卡＝飯店 24px（${show(sc)}）、住宿地址＝定位針 18px（${show(sa)}）`);

  // UI23 調整行程頁
  const goPlan = await tap(page, '.itin-quick .itin-edit', '調整行程') && await soft(page.waitForFunction(() => /\/plan$/.test(location.hash), { timeout: 15000 }));
  await soft(page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('匯出成文字')), { timeout: 15000 }));
  const ex = await probe(page, 'button', '匯出成文字');
  yes(goPlan && okIcon(ex, 'share', 20), `${tag} UI23 調整行程頁「匯出成文字」＝往外傳（${show(ex)}）`);
  const back3 = await userClick(page, await page.$('#backBtn'), '返回');
  await soft(page.waitForFunction(() => !/\/plan$/.test(location.hash), { timeout: 10000 }));

  // UI24 旅程設定（頁首右上）
  const g = back3.ok && await userClick(page, await page.$('#topActionBtn'), '頁首的旅程設定');
  const goTs = !!g && g.ok && await soft(page.waitForSelector('.page.form .itin-poster-btn', { timeout: 15000 }));
  const sh = await probe(page, 'button', '把任務分享給旅伴');
  const po = await probe(page, '.itin-poster-btn', '做成行程海報');
  yes(goTs && okIcon(sh, 'link', 20) && okIcon(po, 'poster', 20), `${tag} UI24 旅程設定：分享（${show(sh)}）、海報（${show(po)}）`);

  // UI30／UI31 建旅程頁
  const backHome = await toHome(page);
  const goNew = backHome && await tap(page, 'button', '建立新旅程') && await soft(page.waitForSelector('.date-range-btn', { timeout: 15000 }));
  const d0 = await probe(page, '.date-range-btn', '點這裡選日期');
  const open = goNew && await userClick(page, await page.$('.date-range-btn'), '日期鈕');
  const cal = !!open && open.ok && await soft(page.waitForSelector('.cal-card .cal-cell', { timeout: 10000 }));
  // 點一格月曆就整張重畫：每點一次都重新找格子
  const day = async (i) => { const ds = await page.$$('.cal-card .cal-cell:not(.cal-blank):not([disabled])'); return ds.length > i ? userClick(page, ds[i], `第 ${i + 1} 格`) : { ok: false }; };
  let picked = false;
  if (cal) {
    const a = await day(9); await sleep(250);
    const b = await day(11); await sleep(250);
    picked = a.ok && b.ok && await tap(page, '.cal-card button', '完成')
      && await soft(page.waitForFunction(() => document.querySelector('.date-range-btn.has-val') && !document.querySelector('.cal-card'), { timeout: 8000 }));
  }
  const d1 = await probe(page, '.date-range-btn', '更改');
  yes(goNew && okIcon(d0, 'calendar', 24) && picked && okIcon(d1, 'calendar', 24),
    `${tag} UI30 建旅程頁日期鈕：選之前（${show(d0)}）、選好之後重畫（${picked ? show(d1) : '沒選成'}）`);
  const imp = await tap(page, 'button.cr-import', '匯入現有行程表') && await soft(page.waitForSelector('.imp-src', { timeout: 8000 }));
  const cam = await probe(page, '.imp-src', '拍照片或從相簿選');
  yes(imp && okIcon(cam, 'camera', 28), `${tag} UI31 匯入行程表「拍照片或從相簿選」＝相機 28px（${show(cam)}）`);
  if (imp) { await page.keyboard.press('Escape'); await sleep(200); await page.evaluate(() => document.querySelector('.modal-overlay')?.click()); await sleep(300); }
  await toHome(page);
}

try {
  // UI03：每一個圖示的分層（在瀏覽器裡用 DOMParser 讀 uiIcon 真的產生的 svg）
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
  await page.setRequestInterception(true);
  page.on('request', (r) => { const u = r.url(); if (u.startsWith(ORIGIN) || u.startsWith('data:') || u.startsWith('blob:')) r.continue(); else r.respond({ status: 503, body: '' }); });
  page.on('pageerror', (e) => console.log('  [頁面錯誤]', e.message));
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero', { timeout: 20000 });
  const layers = await page.evaluate(async () => {
    const m = await import('./js/uiicons.js');
    // 畫在 48 的畫布上量：每一個有描邊的形狀，照畫的順序，讀算過 transform 之後的實際線寬（畫布單位）與顏色
    const out = [];
    for (const n of m.UI_ICON_NAMES) {
      const wrap = m.uiIcon(n, 48);
      document.body.append(wrap);
      const svg = wrap.querySelector('svg');
      const base = svg.getCTM();
      const k0 = Math.hypot(base.a, base.b);
      const shapes = [...svg.querySelectorAll('path, circle, rect, ellipse, line, polyline, polygon')].map((el) => {
        const cs = getComputedStyle(el);
        const c = el.getCTM();
        return { stroke: cs.stroke, w: parseFloat(cs.strokeWidth) * Math.hypot(c.a, c.b) / k0 };
      }).filter((x) => x.stroke && x.stroke !== 'none' && x.w > 0);
      const isRim = (x) => /^rgb\(255, 250, 24[02]\)$/.test(x.stroke) && x.w >= 7;
      const isInk = (x) => x.stroke === 'rgb(62, 58, 57)';
      const firstInk = shapes.findIndex(isInk);
      out.push({ n, vb: svg.getAttribute('viewBox'), first: shapes[0] ? (isRim(shapes[0]) ? '外框' : shapes[0].stroke) : '沒有', rims: shapes.filter(isRim).length, firstInk,
        rimBeforeInk: firstInk > 0 && shapes.slice(0, firstInk).some(isRim) });
      wrap.remove();
    }
    return out;
  });
  const badL = layers.filter((l) => l.vb !== '0 0 48 48' || l.first !== '外框' || l.rims < 1 || !l.rimBeforeInk);
  yes(layers.length === 16 && badL.length === 0,
    `UI03 16 個圖示都是 48×48、最先畫的是奶油白粗外框（實際寬 ≥ 7 個畫布單位）、墨線畫在它上面（不合的 ${J(badL)}；外框數 ${layers.map((l) => l.rims).join(',')}）`);

  // 造一趟還沒出發的旅程：兩站（景點庫的）、一班第一天起飛、一間住第 1～2 晚、待買兩項（自己造的名字）
  await page.evaluate(async (D) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const { generateForTrip } = await import('./js/quests/generate.js');
    const g = uuid(), t = uuid();
    await s.put({ id: g, type: 'group', name: 'g' });
    await s.put({ id: uuid(), type: 'member', groupId: g, displayName: '小美' });
    await s.put({ id: t, type: 'trip', groupId: g, title: 'U圖示旅程', region: '台北', allowWiki: false, startDate: D.p2, endDate: D.p4 });
    const { spots, quests } = await generateForTrip({ tripId: t, region: '台北', items: [{ name: '象山', day: 1 }, { name: '龍山寺', day: 2 }] });
    for (const x of spots) await s.put(x);
    for (const x of quests) await s.put(x);
    await s.put({ id: uuid(), type: 'flight', tripId: t, flightNo: 'ZZ123', depDate: D.p2, depTime: '09:00', depPlace: '合成機場', createdAt: Date.now() });
    await s.put({ type: 'stay', tripId: t, name: '合成飯店', checkIn: D.p2, checkOut: D.p4, address: '合成市示範路 1 號', note: '' });
    await s.put({ type: 'buy', tripId: t, text: '轉接頭', done: false, doneBy: null });
    await s.put({ type: 'buy', tripId: t, text: '雨傘', done: false, doneBy: null });
  }, { p2: plus(2), p4: plus(4) });
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await soft(page.waitForSelector('.trip-card', { timeout: 20000 }));

  await round(page, 'washi', '［和紙］');
  await round(page, 'dark', '［深色］');
} catch (e) {
  yes(false, '沒跑完：' + (e && e.message));
}
await browser.close();
web.kill();
console.log(`\n${pass} 項通過${process.exitCode ? '，有失敗' : ''}`);
