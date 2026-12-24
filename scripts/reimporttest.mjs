// v1.147.0 重新匯入行程表的測試（npm run reimporttest；在 test:chain 裡）。
// 涵蓋的程式：js/reimport.js js/store.js js/itinerary.js js/itinexport.js js/quests/generate.js js/views/import.js js/views/plan.js css/style.css
//
//   RI01～RI02 入口：「調整行程」最下面、匯出的下一顆；連按兩下只開一個視窗
//   RI10～RI15 主要流程：清單怎麼標、留著的只動第幾天／順序／時間、新加的、移除的（照片一張不刪）、換完的卡、復原
//   RI20～RI22 復原：App 關掉再開還在、換完又改過要先問、過一天就收掉
//   RI30～RI33 匯出再匯回來＝沒動；只貼後面幾天；沒寫第幾天；天數變多
//   RI40～RI47 清單上動手：取消移除、全部留著、取消勾選一列、改名字、清掉時間、一個都沒勾、旅伴剛好改了、名字剛打完就按
//   RI52～RI54 寫入：途中旅伴的更新、寫不進去、一次寫完（名字怎麼算一樣、當天先後不用開瀏覽器，在 itintest 第 18 節）
//   RI60～RI63 空的旅程、舊的一頁不再跟著重畫、窄螢幕（含三個欄位不截字）
// 突變見 tools/mutations/reimport1222.json。
//
// 都從畫面上的按鈕走進去（RI52、RI54 除外：要的情境畫面上造不出來，直接叫那幾支）。資料全是合成的；外站請求一律回 503。
// 每一條斷言不管前面成不成都會印（等不到就記成 ✗、不丟例外）：突變執行器要項數跟原樣一樣才算跑滿。
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { clickText } from './userclick.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 5897, BASE = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const J = (x) => JSON.stringify(x);
const yes = (c, m, x) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (x === undefined ? '' : '｜' + (typeof x === 'string' ? x : J(x)))); } };
const soft = (p, dflt = null) => p.then((v) => v, () => dflt);
const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const md = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getMonth() + 1}/${d.getDate()}`; };

const web = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

async function open(W = 390, H = 780, theme = 'washi') {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.setBypassServiceWorker(true);
  page.on('pageerror', (e) => { fail++; console.log('✗ pageerror ' + e.message); });
  await page.setRequestInterception(true);
  page.on('request', async (r) => {
    try {
      if (r.url().startsWith(BASE) || /^(data|blob):/.test(r.url())) return await r.continue();
      return await r.respond({ status: r.method() === 'OPTIONS' ? 204 : 503, headers: cors, body: '' });
    } catch { /* 頁面關了 */ }
  });
  await page.evaluateOnNewDocument((theme) => {
    try { if (!localStorage.getItem('tripquest.prefs')) localStorage.setItem('tripquest.prefs', JSON.stringify({ theme })); } catch { /* noop */ }
    window.__toasts = [];
    addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('toast');
      if (el) new MutationObserver(() => { if (el.textContent) window.__toasts.push(el.textContent); }).observe(el, { childList: true, characterData: true, subtree: true });
    });
  }, theme);
  await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await page.evaluate(async () => { (await import('./js/sync.js')).setConfig({ mode: 'local', url: '' }); });
  return { ctx, page };
}
const wait = (page, fn, ms = 5000, ...a) => soft(page.waitForFunction(fn, { timeout: ms, polling: 50 }, ...a).then(() => true), false);
const go = async (page, hash, sel, ms = 300) => { await page.evaluate((h) => { location.hash = h; }, hash); const ok = await soft(page.waitForSelector(sel, { timeout: 8000 }).then(() => true), false); await sleep(ms); return ok; };
const press = async (page, sel, text) => {
  if (!await wait(page, (s, t) => [...document.querySelectorAll(s)].some((x) => x.getClientRects().length && x.textContent.includes(t)), 4000, sel, text)) return false;
  return clickText(page, sel, text, { pause: 40 }).catch((e) => { console.log(`  （沒按到：${e.message}）`); return false; });   // 後面的斷言會紅；這一行講是為什麼
};
const toasts = (page) => page.evaluate(() => window.__toasts.splice(0).join('｜'));
const shut = (page) => page.evaluate(() => { document.getElementById('modalRoot').replaceChildren(); document.getElementById('toast').hidden = true; });   // 上一段的提示也收掉：入口是整頁最後一顆，還沒消失的提示會蓋住它
const views = (page) => page.evaluate(() => document.querySelectorAll('.modal-overlay').length);

// 一趟行程。spots：[{ name, day, startMin, stayMin, quests, photos, … }]；照片都拍在那一站的第一個任務上
const mkTrip = (page, o) => page.evaluate(async (o) => {
  const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
  const g = uuid(), t = uuid(), m = uuid(), m2 = uuid(), spots = {}, quests = {};
  await s.put({ id: g, type: 'group', name: '範例', syncSecret: 'e'.repeat(32) });
  await s.put({ id: m, type: 'member', groupId: g, displayName: '甲' });
  await s.put({ id: m2, type: 'member', groupId: g, displayName: '乙' });
  await s.put({ id: t, type: 'trip', groupId: g, title: o.title || '範例小旅行', region: o.region || '範例', country: '', allowWiki: false, startDate: o.start, endDate: o.end });
  let order = 0;
  for (const { quests: qn = 0, photos = 0, key, ...x } of o.spots) {
    const id = uuid(), k = key || x.name; spots[k] = id; quests[k] = [];
    await s.put({ id, type: 'spot', tripId: t, emoji: '📍', order: order++, day: 1, source: 'custom', ...x });
    for (let i = 0; i < Math.max(qn, photos ? 1 : 0); i++) { const q = uuid(); quests[k].push(q); await s.put({ id: q, type: 'quest', tripId: t, spotId: id, title: `拍下第 ${i + 1} 樣`, kind: 'thing', order: i }); }
    for (let i = 0; i < photos; i++) await s.put({ id: uuid(), type: 'submission', tripId: t, questId: quests[k][0], memberId: m, photoHash: 'h' + i, thumbHash: 't' + i, takenAt: Date.now() - i * 60000 });
  }
  s.setActiveMember(t, m);
  return { g, t, m, m2, spots, quests };
}, o);
const plan = async (page, t) => { await shut(page); await go(page, '#/settings', '.page', 50); const ok = await go(page, `#/trip/${t}/plan`, '.plan-reimport', 250); await toasts(page); return ok; };

// 從最下面那顆按進去、選「直接打字」、貼上、讀到確認清單
async function paste(page, text) {
  const a = await press(page, '.plan-reimport', '匯入行程表');
  const b = await press(page, '.imp-src', '直接打字');
  await soft(page.waitForSelector('textarea.mono', { timeout: 4000 }));
  await page.evaluate((v) => { const ta = [...document.querySelectorAll('textarea.mono')].pop(); if (ta) { ta.value = v; ta.dispatchEvent(new Event('input', { bubbles: true })); } }, text);
  const c = await press(page, '.modal-actions .btn', '讀讀看');
  const d = await wait(page, () => !!document.querySelector('.imp-wrap'), 5000);
  await sleep(150);
  return a && b && c && d;
}
const okBtn = (page) => press(page, '.modal-actions .btn', '就這樣');
const swap = async (page) => { const a = await okBtn(page); const b = await wait(page, () => !!document.querySelector('.plan-redone') && !document.querySelector('.modal-overlay'), 6000); await sleep(300); return a && b; };
const undo = async (page) => { const a = await press(page, '.plan-redone button', '復原'); const b = await wait(page, () => !document.querySelector('.plan-redone'), 4000); await sleep(300); return a && b; };

// 確認清單現在的樣子
const sheet = (page) => page.evaluate(() => {
  const tx = (e) => (e ? e.textContent : '');
  const q = (s) => document.querySelector(s);
  return {
    title: tx([...document.querySelectorAll('.modal-title')].pop()), sum: tx(q('.imp-sum')), notes: [...document.querySelectorAll('.imp-note p')].map(tx).join(''),
    gone: q('.imp-gone') && !q('.imp-gone').hidden ? tx(q('.imp-gone-h b')) : '', goneP: tx(q('.imp-gone > p')), goneBtn: tx(q('.imp-gone-h button')),
    out: [...document.querySelectorAll('.imp-gone-row')].map((r) => [tx(r.querySelector('.imp-gone-t b')), tx(r.querySelector('.imp-gone-t .sm')), tx(r.querySelector('.imp-tag'))].join('/')),
    rows: [...document.querySelectorAll('.imp-row')].map((r) => { const v = (s) => (r.querySelector(s) || {}).value || ''; return `${tx(r.querySelector('.imp-tag'))} ${v('.imp-name')} ${v('.imp-day-sel')} ${v('.imp-time')} ${v('.imp-stay')}`.trim(); }),
    was: Object.fromEntries([...document.querySelectorAll('.imp-row')].filter((r) => !r.querySelector('.imp-was').hidden).map((r) => [r.querySelector('.imp-name').value, tx(r.querySelector('.imp-was'))])),
    warn: Object.fromEntries([...document.querySelectorAll('.imp-row')].filter((r) => !r.querySelector('.imp-warn').hidden).map((r) => [r.querySelector('.imp-name').value, tx(r.querySelector('.imp-warn'))])),
  };
});
const rowDo = (page, name, sel, how, value) => page.evaluate((name, sel, how, value) => {
  const r = [...document.querySelectorAll('.imp-row')].find((x) => x.querySelector('.imp-name').value === name), e = r && r.querySelector(sel);
  if (!e) return false;
  if (how === 'click') e.click(); else { e.value = value; e.dispatchEvent(new Event(how, { bubbles: true })); }
  return true;
}, name, sel, how, value);
const goneTick = (page, name) => page.evaluate((name) => { const r = [...document.querySelectorAll('.imp-gone-row')].find((x) => x.querySelector('b').textContent === name); if (r) r.querySelector('input').click(); return !!r; }, name);

// 這趟的每一筆紀錄（含墓碑）；比對時不看時間戳
const snap = (page, t) => page.evaluate(async (t) => { const s = await import('./js/store.js'); return Object.fromEntries(s.exportRecords({ all: true }).filter((r) => r.tripId === t || r.id === t).map((r) => [r.id, JSON.parse(JSON.stringify({ ...r, deleted: !!r.deleted }))])); }, t);
const SKIP = ['updatedAt', 'deviceId', '_f'];
const diff = (a, b) => {
  const out = {};
  for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[id] || {}, y = b[id] || {};
    const ks = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !SKIP.includes(k) && J(x[k] ?? null) !== J(y[k] ?? null)).sort();
    if (ks.length) out[id] = ks;
  }
  return out;
};
const touched = (a, b) => Object.keys(b).filter((id) => !a[id] || a[id].updatedAt !== b[id].updatedAt);       // 有寫過的（就算寫的跟原本一樣）
const order = (page, t) => page.evaluate(async (t) => { const s = await import('./js/store.js'); return s.spotsOf(t).map((x) => `${x.day} ${x.name}`); }, t);
const wall = async (page, t) => { await go(page, `#/trip/${t}/people`, '.page', 900); return page.evaluate(() => document.querySelectorAll('.pg-cell').length); };

const FOUR = () => ({ region: '台北', start: iso(-1), end: iso(2), spots: [
  { name: '甲地公園', day: 1, startMin: 540, stayMin: 60, quests: 2, photos: 3, lat: 25.05, lng: 121.5, googlePlaceId: 'ChIJsynthetic0001', note: '帶水', important: true },
  { name: '乙地市場', day: 1, startMin: 660, quests: 1, photos: 1 },
  { name: '丙地咖啡', day: 1 },
  { name: '丁地神社', day: 2, startMin: 600, stayMin: 90, quests: 2, photos: 2 },
  { name: '戊地展望台', day: 2 },
  { name: '己地溫泉', day: 3, startMin: 900, quests: 1, photos: 1 },
  { name: '庚地車站', day: 4 },
] });
const NEW = ['第1天', '09:00 甲地公園', '13:00 龍山寺', '第2天', '11:00 乙地市場 停留2小時', '戊地展望台', '第3天', '15:00 己地溫泉'].join('\n');

try {
  // ================= 入口 =================
  const { page } = await open();
  const A = await mkTrip(page, FOUR());
  await plan(page, A.t);
  const foot = await page.evaluate(() => { const b = [...document.querySelectorAll('.page button.btn-block')]; const i = b.findIndex((x) => x.textContent.includes('匯出成文字')); return [i >= 0, i >= 0 && b[i + 1] ? b[i + 1].textContent : '', i >= 0 && b[i + 2] ? b[i + 2].textContent : '']; });
  const opened = await press(page, '.plan-reimport', '重新匯入行程表');
  await wait(page, () => !!document.querySelector('.imp-src'), 4000);
  const src = await page.evaluate(() => { const m = document.querySelector('.modal-card'); return m ? m.textContent : ''; });
  yes(foot[0] && foot[1] === '重新匯入行程表' && foot[2] === '' && opened && src.startsWith('重新匯入行程表') && src.includes('留著照片和任務'), 'RI01 「調整行程」最下面、「匯出成文字」的下一顆就是「重新匯入行程表」；點開先講名字一樣的會留著照片和任務', { foot, src: src.slice(0, 60) });
  await plan(page, A.t);
  await page.evaluate(() => { const b = document.querySelector('.plan-reimport'); if (b) { b.click(); b.click(); } });
  await wait(page, () => !!document.querySelector('.modal-overlay'), 4000); await sleep(400);
  const twice = await views(page);
  await press(page, '.modal-actions .btn', '取消'); await sleep(200);
  const again = await press(page, '.plan-reimport', '重新匯入行程表'); await wait(page, () => !!document.querySelector('.modal-overlay'), 4000);
  yes(twice === 1 && again && (await views(page)) === 1, 'RI02 連按兩下只開一個視窗；取消之後再按打得開', { twice, again });

  // ================= 主要流程 =================
  await plan(page, A.t);
  const before = await snap(page, A.t);
  const photos0 = await wall(page, A.t);
  await plan(page, A.t);
  const read1 = await paste(page, NEW);
  const s1 = await sheet(page);
  const wantRows = ['留 甲地公園 1 09:00 60', '新 龍山寺 1 13:00', '留 乙地市場 2 11:00 120', '留 戊地展望台 2', '留 己地溫泉 3 15:00'];
  yes(read1 && s1.title === '確認一下再換' && J(s1.rows) === J(wantRows) && s1.sum === '留 4 個・新加 1 個・移除 3 個' && s1.gone === '會移除 3 個'
    && J(s1.out) === J(['丙地咖啡/第 1 天/移除', '丁地神社/第 2 天・2 張照片/移除', '庚地車站/第 4 天/移除']) && s1.goneP.includes('2 張照片不會刪') && J(s1.was) === J({ 乙地市場: '原本第 1 天 11:00' }),
  'RI10 確認清單：每一列標「留」或「新」、講原本在哪一天；新行程沒有的列在最上面、寫幾張照片；沒寫停留的帶原本的', s1);
  const swapped = await swap(page);
  const after = await snap(page, A.t), d1 = diff(before, after), id = A.spots;
  const keep = [id['甲地公園'], id['乙地市場'], id['戊地展望台'], id['己地溫泉']];
  const wrote = touched(before, after);
  yes(swapped && J(d1[id['乙地市場']]) === J(['day', 'endTime', 'order', 'startTime', 'stayMin']) && J(d1[id['戊地展望台']]) === J(['order'])
    && !d1[id['甲地公園']] && !d1[id['己地溫泉']] && !wrote.includes(id['甲地公園']) && !wrote.includes(id['己地溫泉'])
    && after[id['乙地市場']].day === 2 && after[id['乙地市場']].stayMin === 120 && after[id['乙地市場']].startMin === 660
    && keep.every((k) => Object.values(after).filter((r) => r.spotId === k && !r.deleted).length === Object.values(before).filter((r) => r.spotId === k).length),
  'RI11 留著的：只改第幾天、順序、停留，任務與其他欄位都在；沒有變的那兩站一筆都沒寫', d1);
  const fresh = Object.values(after).find((r) => r.type === 'spot' && r.name === '龍山寺') || {};
  const lined = await order(page, A.t);
  yes(fresh.day === 1 && fresh.startMin === 780 && !fresh.row && Object.values(after).filter((r) => r.type === 'quest' && r.spotId === fresh.id && !r.deleted).length > 0
    && J(lined) === J(['1 甲地公園', '1 龍山寺', '2 乙地市場', '2 戊地展望台', '3 己地溫泉']), 'RI12 新加的排在對的那一天、對的先後；內建資料庫認得的照樣出任務', { lined, fresh: [fresh.day, fresh.startMin] });
  const outs = ['丙地咖啡', '丁地神社', '庚地車站'].map((n) => id[n]);
  const subsSame = Object.values(before).filter((r) => r.type === 'submission').every((r) => J(r) === J(after[r.id]));
  const photos1 = await wall(page, A.t);
  yes(outs.every((k) => after[k].deleted) && A.quests['丁地神社'].length === 2 && A.quests['丁地神社'].every((k) => after[k].deleted) && subsSame && photos0 === 7 && photos1 === 7,
    'RI13 移除的：景點和它的任務收掉；照片的紀錄一筆都沒動，「照片」分頁一張不少', { photos0, photos1, subsSame });
  await plan(page, A.t);
  const card = await page.evaluate(() => { const c = document.querySelector('.plan-redone'), tip = document.querySelector('.plan-tip'); return { text: c ? c.textContent : '', first: !!c && c.previousElementSibling === tip }; });
  yes(card.first && card.text.startsWith('✓ 已換成新的行程表') && card.text.includes('留 4 個・新加 1 個・移除 3 個') && card.text.includes('2 張照片，都還在「照片」') && card.text.endsWith('復原'), 'RI14 換完：最上面一張卡講留、新加、移除幾個，照片還在哪裡，旁邊就是「復原」', card);
  const undone = await undo(page);
  const back1 = await snap(page, A.t), t1 = await toasts(page);
  const left1 = diff(before, back1);
  yes(undone && Object.keys(left1).every((k) => !before[k]) && Object.keys(back1).filter((k) => !before[k]).every((k) => back1[k].deleted) && t1.includes('已復原'), 'RI15 復原：每一筆都跟換之前一樣，新加的收掉；卡片收起來', { left1, t1 });

  // ================= 復原還在不在 =================
  // 從這裡起每一段都用自己的一趟（同樣的 7 站）：前一段紅了，不會連累後面的
  const newTrip = async () => { const x = await mkTrip(page, FOUR()); await plan(page, x.t); return { ...x, was: await snap(page, x.t) }; };
  const reopen = async (t) => { await page.goto('about:blank'); await page.goto(`${BASE}/#/trip/${t}/plan`, { waitUntil: 'networkidle0' }); return soft(page.waitForSelector('.plan-reimport', { timeout: 8000 })); };
  const T20 = await newTrip();
  await paste(page, NEW); await swap(page); await reopen(T20.t);
  const still = await page.evaluate(() => !!document.querySelector('.plan-redone'));
  const undone2 = await undo(page);
  const back2 = await snap(page, T20.t);
  yes(still && undone2 && Object.keys(diff(T20.was, back2)).every((k) => !T20.was[k]), 'RI20 App 關掉再打開：卡片還在，按「復原」一樣回得去', { still, undone2 });
  const T21 = await newTrip();
  await paste(page, NEW); await swap(page);
  const extraPhoto = await page.evaluate(async (t, m) => {
    const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
    const sp = s.spotsOf(t), nw = sp.find((x) => x.name === '龍山寺'), old = sp.find((x) => x.name === '己地溫泉');
    await s.patch(old.id, { startMin: 1000 });
    const q = s.questsOf(nw.id)[0]; const id = uuid();
    await s.put({ id, type: 'submission', tripId: t, questId: q.id, memberId: m, photoHash: 'n', thumbHash: 'n', takenAt: Date.now() });
    return id;
  }, T21.t, T21.m);
  await sleep(300);
  const mid0 = await snap(page, T21.t);
  await press(page, '.plan-redone button', '復原'); await sleep(300);
  const ask = await page.evaluate(() => { const c = [...document.querySelectorAll('.modal-card')].pop(); return c ? c.textContent : ''; });
  await press(page, '.modal-actions .btn', '取消'); await sleep(300);
  const noMove = Object.keys(diff(mid0, await snap(page, T21.t))).length === 0 && await page.evaluate(() => !!document.querySelector('.plan-redone'));
  await press(page, '.plan-redone button', '復原'); await press(page, '.modal-actions .btn', '復原');
  await wait(page, () => !document.querySelector('.plan-redone'), 4000); await sleep(300);
  const back3 = await snap(page, T21.t);
  yes(ask.includes('改過 1 個景點') && ask.includes('拍了 1 張照片') && ask.includes('照片不會刪') && noMove && back3[extraPhoto] && !back3[extraPhoto].deleted && Object.keys(diff(T21.was, back3)).every((k) => !T21.was[k]),
    'RI21 換完之後又改過、又拍了照：復原前先問、講改了什麼；取消就不動；復原之後那張照片還在', { ask: ask.slice(0, 80), noMove });
  const T22 = await newTrip();
  await paste(page, NEW); await swap(page);
  const had = await page.evaluate((t) => { const k = 'tripquest.reimport.' + t, u = JSON.parse(localStorage.getItem(k)); if (!u) return false; u.at -= 25 * 3600000; localStorage.setItem(k, JSON.stringify(u)); return true; }, T22.t);
  await reopen(T22.t);
  const late = await page.evaluate((t) => [!!document.querySelector('.plan-redone'), localStorage.getItem('tripquest.reimport.' + t)], T22.t);
  yes(had && !late[0] && late[1] === null, 'RI22 過了一天：卡片收掉、手機裡記的也清掉', { had, late });

  // ================= 各種貼法 =================
  const odd = await mkTrip(page, { start: iso(3), end: iso(7), spots: [
    { name: '第二天早餐', day: 1, startMin: 480 }, { name: '7-11', day: 1 }, { name: '85度C', day: 1, startMin: 600, stayMin: 30 }, { name: '甲店｜全市最好吃的甜點 甜點推薦', day: 1 },
    { name: '1.5倍速咖啡', day: 2 }, { name: '12:00咖啡', day: 2, startMin: 780 }, { name: '橋上、橋下', day: 2 }, { name: '合成旅館', key: '旅館2', day: 2, startMin: 1200, stayMin: 600 },
    { name: '合成旅館', key: '旅館4', day: 4, startTime: '20:00', endTime: '21:30' }, { name: '夜市宵夜', day: 4, startMin: 30 },
  ] });
  await plan(page, odd.t);
  const text = await page.evaluate(async (t) => (await import('./js/itinexport.js')).exportItineraryText(t), odd.t);
  const oddBefore = await snap(page, odd.t);
  await paste(page, text);
  const s2 = await sheet(page);
  await okBtn(page); await sleep(700);
  const t2 = await toasts(page), oddAfter = await snap(page, odd.t);
  const cardless = await page.evaluate(() => !document.querySelector('.plan-redone') && !document.querySelector('.modal-overlay'));
  yes(s2.rows.length === 10 && s2.rows.every((r) => r.startsWith('留 ')) && s2.sum === '留 10 個' && !s2.gone && !Object.keys(s2.was).length && t2.includes('沒有東西要改') && !touched(oddBefore, oddAfter).length && cardless,
    'RI30 匯出成文字、原封不動貼回來（名字裡有天數、時刻、頓號，還有同名兩站）：全部是「留」，按下去講沒有東西要改，一筆都沒寫', { s2, t2, n: touched(oddBefore, oddAfter).length });

  const T31 = await newTrip();
  await paste(page, '第3天\n08:00 合成新地方\n10:00 己地溫泉\n第4天\n09:00 庚地車站');
  const s3 = await sheet(page); await swap(page);
  const b1 = await snap(page, T31.t), l3 = await order(page, T31.t), w3 = touched(T31.was, b1), first5 = ['甲地公園', '乙地市場', '丙地咖啡', '丁地神社', '戊地展望台'];
  yes(s3.sum === '留 7 個・新加 1 個' && s3.gone === '5 個都留著' && s3.notes.includes('只寫了第 3、4 天') && first5.every((n) => !w3.includes(T31.spots[n])) && b1[T31.spots['己地溫泉']].startMin === 600 && b1[T31.spots['庚地車站']].startMin === 540
    && J(l3.slice(5)) === J(['3 合成新地方', '3 己地溫泉', '4 庚地車站']), 'RI31 只貼後面兩天：前兩天先留著、講一聲，換完一個字都沒動；新加的排在早一點的位置', { sum: s3.sum, gone: s3.gone, notes: s3.notes, l3 });
  const T32 = await newTrip();
  await paste(page, '丁地神社\n合成新地方');
  const s4 = await sheet(page); await swap(page);
  const l4 = await order(page, T32.t);
  yes(s4.rows.includes('留 丁地神社 2 10:00 90') && s4.rows.includes('新 合成新地方 1') && s4.gone === '6 個都留著' && s4.notes.includes('看不出是不是整份行程') && l4.length === 8 && l4.includes('2 丁地神社') && l4.includes('1 合成新地方'),
    'RI32 沒寫第幾天：現有的留在原本那一天、時間照舊，新的先放第 1 天；沒列到的先留著', { rows: s4.rows, notes: s4.notes, l4 });
  const T33 = await newTrip();
  await paste(page, NEW + '\n第6天\n09:00 合成新地方');
  const s5 = await sheet(page); await swap(page);
  const b5 = await snap(page, T33.t); await undo(page); const b6 = await snap(page, T33.t);
  yes(s5.sum.includes(`回程日會改成 ${md(4)}`) && s5.notes.includes('第 4、5 天沒有讀到景點') && b5[T33.t].endDate === iso(4) && b6[T33.t].endDate === iso(2), 'RI33 新行程比較多天：先講回程日會改成哪天，換完就延長；復原會改回來', { sum: s5.sum, notes: s5.notes, end: b5[T33.t].endDate, back: b6[T33.t].endDate });

  // ================= 清單上動手 =================
  const T40 = await newTrip();
  await paste(page, NEW);
  await goneTick(page, '丙地咖啡'); await goneTick(page, '庚地車站');
  const s6 = await sheet(page); await swap(page);
  const l6 = await order(page, T40.t), c1 = await snap(page, T40.t);
  yes(s6.sum === '留 6 個・新加 1 個・移除 1 個' && s6.gone === '移除 1 個，留著 2 個' && J(s6.out.map((x) => x.split('/').pop())) === J(['留著', '移除', '留著'])
    && J(l6) === J(['1 甲地公園', '1 丙地咖啡', '1 龍山寺', '2 乙地市場', '2 戊地展望台', '3 己地溫泉', '4 庚地車站']) && !touched(T40.was, c1).includes(T40.spots['庚地車站']),
  'RI40 「會移除」裡取消勾選的：留在原本那一天、跟在原本的前一站後面；整天沒寫到的那一天不動', { sum: s6.sum, gone: s6.gone, l6 });
  const B = await newTrip();                 // RI41～RI45 只看清單，或自己復原
  await paste(page, NEW);
  await press(page, '.imp-gone-h button', '全部留著'); const s7 = await sheet(page);
  await press(page, '.imp-gone-h button', '全部移除'); const s8 = await sheet(page);
  yes(s7.sum === '留 7 個・新加 1 個' && s7.gone === '3 個都留著' && s7.goneBtn === '全部移除' && s8.sum === '留 4 個・新加 1 個・移除 3 個' && s8.goneBtn === '全部留著', 'RI41 「全部留著」一次取消全部，再按一次變回全部移除', { s7: [s7.sum, s7.gone, s7.goneBtn], s8: [s8.sum, s8.goneBtn] });

  await plan(page, B.t);
  await paste(page, await page.evaluate(async (t) => (await import('./js/itinexport.js')).exportItineraryText(t), B.t));
  const jump = await page.evaluate(async () => {
    const r = [...document.querySelectorAll('.imp-row')].find((x) => x.querySelector('.imp-name').value === '己地溫泉');
    if (!r) return null;
    r.scrollIntoView({ block: 'center' }); await new Promise((f) => setTimeout(f, 80));
    const y0 = r.getBoundingClientRect().top; r.querySelector('.imp-chk').click(); await new Promise((f) => setTimeout(f, 80));
    return { move: Math.round(r.getBoundingClientRect().top - y0), group: document.querySelector('.imp-gone').getBoundingClientRect().height, tag: r.querySelector('.imp-tag').textContent };
  });
  const s9 = await sheet(page); await rowDo(page, '己地溫泉', '.imp-chk', 'click'); const s10 = await sheet(page);
  yes(jump && jump.tag === '移除' && Math.abs(jump.move) <= 1 && jump.group > 80 && s9.sum === '留 6 個・移除 1 個' && s9.out[0] === '己地溫泉/第 3 天・1 張照片/移除' && s10.sum === '留 7 個' && !s10.gone,
    'RI42 取消勾選一列「留」：那一列就標「移除」、統計跟著變；上面多出一組，手指看著的那一列不跳', { jump, s9: s9.sum, s10: s10.sum });

  await plan(page, B.t);
  await paste(page, '第1天\n09:00 甲地公園\n合成新地方');
  const typed = await soft((async () => {
    const hd = await page.evaluateHandle(() => { const i = [...document.querySelectorAll('.imp-name')].find((x) => x.value === '合成新地方'); i.__me = 1; i.scrollIntoView({ block: 'center' }); i.focus(); i.select(); return i; });
    const w0 = await sheet(page);
    await hd.asElement().type('乙地市場', { delay: 20 }); await sleep(500);
    return { was: w0.rows[1], me: await page.evaluate(() => !!(document.activeElement && document.activeElement.__me)), now: (await sheet(page)).rows, out: (await sheet(page)).out.map((x) => x.split('/')[0]) };
  })());
  yes(typed && typed.was === '新 合成新地方 1' && typed.now[1] === '留 乙地市場 1 11:00' && typed.me && !typed.out.includes('乙地市場') && typed.out.includes('丙地咖啡'), 'RI43 把名字改成現有的那一站：停手之後標籤變「留」、時間帶原本的，正在打字的那一格沒有被換掉', typed);

  await plan(page, B.t);
  await paste(page, '第1天\n09:00 甲地公園\n第2天\n丁地神社\n晚上 己地溫泉');
  await rowDo(page, '甲地公園', '.imp-time', 'change', '');
  const s11 = await sheet(page); await swap(page); const c2 = await snap(page, B.t);
  yes(s11.rows[0] === '留 甲地公園 1  60' && c2[B.spots['甲地公園']].startMin === null && c2[B.spots['丁地神社']].startMin === 600 && c2[B.spots['丁地神社']].stayMin === 90 && c2[B.spots['己地溫泉']].startMin === 900 && c2[B.spots['己地溫泉']].day === 2 && (s11.warn['己地溫泉'] || '').includes('先用原本的'),
    'RI44 時間：行程表沒寫的、只寫「晚上」的沿用原本的；自己清掉的就真的清掉', { rows: s11.rows, warn: s11.warn });

  await paste(page, '第1天\n09:00 甲地公園');
  await rowDo(page, '甲地公園', '.imp-chk', 'click'); await okBtn(page); await sleep(200);
  const n45 = await views(page), t45 = await toasts(page);
  yes(n45 === 1 && t45.includes('一個景點都沒勾'), 'RI45 一個都沒勾就按「就這樣換」：講一聲、視窗留著，不會整趟清掉', { n45, t45 });

  const T46 = await newTrip();
  await paste(page, NEW);
  const focus = await page.evaluate(() => document.activeElement.className);
  await page.evaluate(async (k) => { await (await import('./js/store.js')).patch(k, { name: '旅伴改過的名字' }); }, T46.spots['戊地展望台']);
  await okBtn(page); await sleep(300);
  const n46 = await views(page), t46 = await toasts(page), s12 = await sheet(page);
  await swap(page); const l12 = await order(page, T46.t);
  yes(n46 === 1 && t46.includes('再看一次') && s12.rows.includes('新 戊地展望台 2') && s12.out.includes('旅伴改過的名字/第 2 天/移除') && l12.includes('2 戊地展望台') && !l12.includes('2 旅伴改過的名字'),
    'RI46 清單開著的時候旅伴改了行程：按下去先重新比對、請你再看一次，再按才換', { n46, t46, rows: s12.rows, out: s12.out });
  await newTrip(); await paste(page, NEW);
  await page.evaluate(() => { const i = [...document.querySelectorAll('.imp-name')].find((x) => x.value === '龍山寺'); i.value = '丙地咖啡'; i.dispatchEvent(new Event('input', { bubbles: true })); [...document.querySelectorAll('.modal-actions .btn')].find((b) => b.textContent === '就這樣換').click(); });
  await sleep(200);
  const n47 = await views(page), s13 = await sheet(page);
  yes(n47 === 1 && s13.rows.includes('留 丙地咖啡 1 13:00') && s13.sum === '留 5 個・移除 2 個', 'RI47 名字剛打完就按「就這樣換」：先比對完、讓你看到結果，不會拿舊的比對去換', { n47, rows: s13.rows, sum: s13.sum });

  // ================= 寫入 =================
  const T52 = await newTrip();
  const mid = await page.evaluate(async (B) => {
    const s = await import('./js/store.js'), R = await import('./js/reimport.js');
    const row = (name, day, startMin = null) => ({ name, day, startMin, stayMin: null, include: true });
    const p = R.applyReimport(B.t, [row('甲地公園', 1, 540), row('己地溫泉', 3, 900), row('合成新地方', 1, 1000)], () => false);
    s.patch(B.spots['己地溫泉'], { day: 1 });                 // 正在產生新站的那一下，旅伴把它搬走了
    const n = await p;
    return { n, day: s.get(B.spots['己地溫泉']).day, names: s.spotsOf(B.t).map((x) => `${x.day} ${x.name}`) };
  }, T52);
  yes(mid.day === 3 && J(mid.names) === J(['1 甲地公園', '1 合成新地方', '3 己地溫泉']), 'RI52 正在產生新站的那一下旅伴的更新剛好進來：照最新的重算，換完跟行程表一樣', mid);

  const T53 = await newTrip(), f0 = T53.was;
  await paste(page, NEW);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put; window.__put = put; window.__bad = 0;
    IDBObjectStore.prototype.put = function (v) { const r = put.call(this, v); if (this.name === 'records' && !window.__bad) { window.__bad = 1; const tx = this.transaction; queueMicrotask(() => tx.abort()); } return r; };
  });
  await okBtn(page); await sleep(900);
  const f1 = await snap(page, T53.t), t53 = await toasts(page);
  const f2 = await page.evaluate(async (t) => { IDBObjectStore.prototype.put = window.__put; const r = await (await import('./js/db.js')).allRecords(); return { bad: window.__bad, card: !!document.querySelector('.plan-redone'), db: Object.fromEntries(r.filter((x) => x.tripId === t || x.id === t).map((x) => [x.id, { ...x, deleted: !!x.deleted }])) }; }, T53.t);
  yes(f2.bad === 1 && t53.includes('沒有換成功') && !touched(f0, f1).length && Object.keys(f0).length === Object.keys(f1).length && !touched(f0, f2.db).length && !f2.card, 'RI53 手機寫不進去（例如空間滿了）：講一聲，行程還是原本的樣子，不會只換一半', { t53, mem: touched(f0, f1).length, db: touched(f0, f2.db).length, card: f2.card });

  const T54 = await newTrip();
  const once = await page.evaluate(async (B) => {
    const s = await import('./js/store.js'), R = await import('./js/reimport.js'), db = await import('./js/db.js'), sync = await import('./js/sync.js');
    sync.setConfig({ mode: 'cloud', url: 'https://worker.test' });
    const q0 = (await db.outboxAll()).filter((e) => e.id === 'push:' + B.g).length;
    let n = 0; const off = s.subscribe(() => { n++; });
    const row = (name, day, startMin = null) => ({ name, day, startMin, stayMin: null, include: true });
    await R.applyReimport(B.t, [row('己地溫泉', 1, 540), row('甲地公園', 2, 600), row('合成新地方', 3)], () => false);
    off(); const q1 = (await db.outboxAll()).filter((e) => e.id === 'push:' + B.g).length;
    for (const e of await db.outboxAll()) await db.outboxDelete(e.id);
    sync.setConfig({ mode: 'local', url: '' });
    return { n, q0, q1 };
  }, T54);
  yes(once.n === 1 && once.q0 === 0 && once.q1 === 1, 'RI54 一次寫完：畫面只通知一次（不會重畫幾十次），也排進同步、旅伴收得到', once);

  // ================= 空的旅程、舊的一頁、窄螢幕 =================
  const E = await mkTrip(page, { region: '台北', start: iso(5), end: iso(6), spots: [] });
  await plan(page, E.t);
  const eb = await page.evaluate(() => (document.querySelector('.plan-reimport') || {}).textContent);
  await paste(page, '第1天\n14:00 合成新地方\n09:00 故宮博物院 停留2小時\n第2天\n合成咖啡');
  const s14 = await sheet(page); await sleep(500); await swap(page);
  const e1 = await page.evaluate(async (t) => (await import('./js/store.js')).spotsOf(t).map((x) => [x.day, x.name, x.startMin ?? '', x.stayMin ?? ''].join(' ').trim()), E.t);
  const ec = await page.evaluate(() => (document.querySelector('.plan-redone') || {}).textContent || '');
  await undo(page); const e2 = await order(page, E.t);
  yes(eb === '匯入行程表' && s14.title === '確認一下再建立' && s14.sum.startsWith('要建立 3 個景點') && !s14.gone && J(e1) === J(['1 國立故宮博物院 540 120', '1 合成新地方 840', '2 合成咖啡']) && ec.startsWith('✓ 已匯入行程表') && e2.length === 0,
    'RI60 還沒有景點的旅程：叫「匯入行程表」，跟建旅程時一樣的確認畫面；天、先後、時間都對，也能復原', { eb, title: s14.title, sum: s14.sum, e1, e2 });

  const T61 = await newTrip();
  await page.evaluate(() => { const c = document.createElement.bind(document); window.__made = 0; document.createElement = (...a) => { window.__made++; return c(...a); }; });
  const cost = async (min) => { await sleep(600); return page.evaluate(async (k, min) => { window.__made = 0; await (await import('./js/store.js')).patch(k, { startMin: min }); await new Promise((r) => setTimeout(r, 900)); return window.__made; }, T61.spots['丁地神社'], min); };
  const m0 = await cost(601);
  await plan(page, T61.t); await paste(page, NEW); await swap(page); await undo(page); const m1 = await cost(602);
  yes(m0 > 100 && m1 < m0 * 1.5, 'RI61 換完、復原都會重畫這一頁：舊的那一份不再跟著算（旅伴改一站，只重畫一份）', { m0, m1 });

  const { page: nar } = await open(320, 640, 'dark');
  const N = await mkTrip(nar, FOUR());
  await plan(nar, N.t);
  const nb = await soft(nar.evaluate(() => { const b = document.querySelector('.plan-reimport'); const r = b.getBoundingClientRect(); return { h: Math.round(r.height), over: b.scrollWidth > b.clientWidth + 1 }; }), {});
  await paste(nar, NEW); const nf = await nar.evaluate(() => document.activeElement.className);
  await goneTick(nar, '丙地咖啡'); await sleep(100);
  const lay = await nar.evaluate(() => {
    const body = document.querySelector('.modal-body'), box = body.getBoundingClientRect();
    const all = [...document.querySelectorAll('.imp-gone button, .imp-gone-row, .imp-row button, .imp-row select, .imp-row input:not(.imp-chk), .imp-row .imp-chk-w')];
    return { over: body.scrollWidth - body.clientWidth, n: all.length, small: all.filter((e) => { const r = e.getBoundingClientRect(); return r.height < 43.5 || r.width < 37.5; }).map((e) => e.className), out: all.filter((e) => { const r = e.getBoundingClientRect(); return r.right > box.right + 1 || r.left < box.left - 1; }).map((e) => e.className) };
  });
  // 第幾天、幾點、停留那三格：放得下字嗎（字寬用同一個字型量；下拉的箭頭算 24px）、排成幾行、時間那格右邊有沒有圖示佔位置
  const cells = () => nar.evaluate(() => {
    const [d, t, s] = document.querySelectorAll('.imp-row')[0].querySelectorAll('.imp-r2 > *'), c = document.createElement('canvas').getContext('2d');
    const room = (e, text, used) => { const cs = getComputedStyle(e); c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return Math.round(e.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - used - c.measureText(text).width); };
    t.scrollIntoView({ block: 'center' });
    const y = (e) => e.getBoundingClientRect().top, r = t.getBoundingClientRect();
    return { day: room(d, '第1天', 24), time: room(t, '上午 10:00', 0), stay: room(s, '1.5 小時', 24), line: [d, t, s].map((e) => (y(e) > y(d) + 4 ? 2 : 1)).join(''), box: [r.right - 34, r.top + 10, 28, r.height - 20].map(Math.round) };
  });
  const w320 = await soft(cells(), {});
  // 那兩小塊各有幾種顏色（一種＝空白）：時間那格的最右邊，與寫著時間的地方（對照）。整個畫面截下來再裁，截圖的 clip 是照整頁算的、背後那頁一捲就歪掉
  const [ink, inkText] = await soft(nar.evaluate(async (b64, [x, y, w, h]) => {
    const i = new Image(); i.src = 'data:image/png;base64,' + b64; await i.decode();
    const c = document.createElement('canvas'); c.width = i.width; c.height = i.height;
    const g = c.getContext('2d'); g.drawImage(i, 0, 0);
    return [x, x - 100].map((at) => new Set(new Uint32Array(g.getImageData(at, y, w, h).data.buffer)).size);
  }, await nar.screenshot({ encoding: 'base64' }), w320.box || []), []);
  await nar.setViewport({ width: 360, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(200);
  const w360 = await soft(cells(), {});
  await nar.setViewport({ width: 320, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(200);
  await swap(nar);
  const cardN = await soft(nar.evaluate(() => { const c = document.querySelector('.plan-redone'), b = c && c.querySelector('button'); return c ? { over: c.scrollWidth > c.clientWidth + 1, h: Math.round(b.getBoundingClientRect().height) } : null; }));
  yes(nb.h >= 44 && !nb.over && lay.n > 20 && lay.over <= 0 && !lay.small.length && !lay.out.length && cardN && !cardN.over && cardN.h >= 44 && focus.includes('imp-wrap') && nf.includes('imp-wrap'),
    'RI62 320 寬、深色：入口、清單、換完的卡都不超出，點得到的都夠大；一打開不會有框線落在「全部留著」上', { nb, lay, cardN, focus, nf });
  yes(w360.line === '111' && [w360.day, w360.time, w360.stay].every((v) => v >= 0) && w320.line === '112' && [w320.day, w320.time, w320.stay].every((v) => v >= 0) && inkText > 1 && ink === 1,
    'RI63 清單每一列的第幾天、幾點、停留：360 寬三格一排、字都放得下；320 寬停留換到下一行，不會截成「上午 1」', { w360, w320, ink, inkText });
} catch (e) {
  fail++; console.log('✗ 例外：' + (e && e.stack || e));
} finally {
  await browser.close().catch(() => {});
  web.kill();
}
console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
