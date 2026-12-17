// v1.139.0 守夜檢測第二批修正的測試（npm run fixes139test；在 test:chain 裡）。
// 涵蓋的程式：js/ui.js js/views/trip.js js/autolegs.js js/itinerary.js js/views/plan.js js/stays.js js/flights.js js/outbox.js js/share.js
//   sw.js js/views/expenses.js js/views/sos.js js/views/quest.js js/views/stays.js js/views/flights.js
// GX1 改旅伴名字不清電話；GX2 自動查交通不蓋掉剛選的；GX3 行程文字匯入；GX4 加減天數的日期；GX5 視窗開著時旅伴改了行程；
// GX6 住宿航班只送改過的欄位、連點只存一筆；GX7 藏著的「怎麼去」不擋更新；GX8 航班抵達改了要重畫；GX9 求助頁的國家；
// GX10 斷線後改過的要從頭送；GX11 開 App 往回多拉一段；GX12 移除後再匯入；GX13 訊號不通時開得起來；
// GX14 記帳漏填不關視窗；GX15 任務頁照片會不會同步照實寫；GX16 取消分享不再下載；GX17 求助頁可以一直重新查詢；GX18 選照片慢慢回來不當成取消。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { parseItinerary, fromRows, fmtTime } from '../js/itinerary.js';
import { runAutoLegs } from '../js/autolegs.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let pass = 0, fail = 0;
const J = (x) => JSON.stringify(x);
const yes = (c, m, x) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (x === undefined ? '' : '｜' + (typeof x === 'string' ? x : J(x)))); } };

// ---------- 不用瀏覽器的 ----------
{
  const name1 = (line) => { const r = parseItinerary('第1天\n' + line); return r.items.map((i) => i.name).join('/'); };
  const got = ['09:00 台北捷運象山站', '10:00 JR塔展望台', '11:00 地鐵博物館'].map(name1);
  yes(J(got) === J(['台北捷運象山站', 'JR塔展望台', '地鐵博物館']), 'GX3 地名裡有捷運、JR、地鐵：整個名字留著', got);
  const strip = ['09:00 淺草寺（搭地鐵銀座線 約20分鐘）', '10:00 搭地鐵到清水寺', '11:00 金閣寺 公車約30分鐘'].map(name1);
  yes(J(strip) === J(['淺草寺', '清水寺', '金閣寺']), 'GX3b 真的在寫交通的：照樣剝掉（對照）', strip);
  const days = (t) => { const r = parseItinerary(t); return [r.items.map((i) => i.name + i.day), r.warnings.some((w) => /沒有讀到景點/.test(w))]; };
  const gap = days('第1天\n09:00 甲地\n第2天\n第3天\n09:00 丙地');
  yes(J(gap) === J([['甲地1', '丙地3'], true]), 'GX3c 中間一天沒有景點：那天留空並講出來，後面的不往前擠', gap);
  const both = days('第1天\n9/12\n09:00 甲地\n第2天\n9/13\n09:00 乙地');
  yes(J(both) === J([['甲地1', '乙地2'], false]), 'GX3d 「第 2 天」下一行又寫日期：還是同一天', both);
  const blank = days('9/12\n09:00 甲地\n9/13\n9/14\n09:00 丙地');
  yes(J(blank) === J([['甲地1', '丙地3'], true]), 'GX3e 只寫日期、中間那天是空的：照日期算', blank);
  const ai = fromRows([{ day: 2, name: '甲地', start: '09:00' }, { day: 4, name: '丙地', start: '09:00' }]).items.map((i) => i.day);
  yes(J(ai) === J([1, 3]), 'GX3f AI 讀回來的也一樣：從第 1 天起算、空的那天留著', ai);
  const tm = ['凌晨12:30 甲地', '2:00 pm 乙地', '12:15 am 丙地', '12:30 pm 丁地'].map((l) => fmtTime(parseItinerary('第1天\n' + l).items[0].startMin));
  yes(J(tm) === J(['00:30', '14:00', '00:15', '12:30']), 'GX3g 凌晨 12 點半、寫在後面的 pm／am 讀得對', tm);
  const bk = parseItinerary('第1天\n09:00 （備案）\n10:00 步行10分鐘\n11:00 甲地');
  const back = [bk.items.map((i) => i.name), bk.unparsed];
  yes(J(back) === J([['(備案)', '甲地'], ['10:00 步行10分鐘']]), 'GX3h 名字被清光時退回原文；整行只寫怎麼走的照舊不算景點', back);
}
{
  const a = { id: 'a', day: 1, order: 0 }, b = { id: 'b', day: 1, order: 1 };
  const run = async (now) => {
    const w = [];
    await runAutoLegs('t', { spots: [a, b], pidOf: (s) => 'p' + s.id, legs: async () => ({ ok: true, leg: { walk: 12, car: 5, transit: null } }),
      patch: async (id, ch) => { w.push(ch); }, departOf: () => null, now });
    return w;
  };
  const free = await run((id) => ({ a, b }[id]));
  const taken = await run((id) => (id === 'b' ? { ...b, legFrom: 'a', legMode: 'train', legMin: 25 } : a));
  yes(free.length === 1 && free[0].legMode === 'walk', 'GX2 前置：沒人選過時會自動填', free);
  yes(taken.length === 1 && !('legMode' in taken[0]) && !('legMin' in taken[0]) && taken[0].legAutoFrom === 'a', 'GX2b 查的時候使用者已經自己選了：不蓋掉，只記查過', taken);
}
{
  // sw.js 的導覽：訊號不通（fetch 一直不回）時幾秒內用存著的那一份；會通的用網路的
  const on = {};
  const ctx = vm.createContext({ self: { addEventListener: (k, f) => { on[k] = f; }, location: { origin: 'http://x', href: 'http://x/sw.js' }, registration: { scope: 'http://x/' }, skipWaiting() {}, clients: {} },
    caches: { match: async () => 'CACHED', open: async () => ({}) }, URL, Promise, setTimeout, clearTimeout, console, fetch: null, Response, Request, Headers });
  ctx.location = ctx.self.location;
  ctx.URL = class extends URL { constructor(u, b) { super(u, b || 'http://x/'); } };
  vm.runInContext(fs.readFileSync(ROOT + 'sw.js', 'utf8'), ctx);
  const nav = async (f) => { ctx.fetch = f; let p; on.fetch({ request: { method: 'GET', url: 'http://x/', mode: 'navigate' }, respondWith: (q) => { p = q; } });
    const t0 = Date.now(); const r = await Promise.race([p, sleep(6000).then(() => 'HANG')]); return [r, Date.now() - t0]; };
  const hang = await nav(() => new Promise(() => {}));
  const okNet = await nav(async () => 'NET');
  const off = await nav(async () => { throw new Error('offline'); });
  yes(hang[0] === 'CACHED' && hang[1] < 5000, `GX13 有訊號但不通：${hang[1]}ms 就用存著的那一份打開`, hang);
  yes(okNet[0] === 'NET' && off[0] === 'CACHED', 'GX13b 網路會通用網路的、離線用存著的（對照）', { okNet, off });
}

const PORT = 5841, BASE = `http://localhost:${PORT}`;
const web = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const json = (o, status = 200) => ({ status, contentType: 'application/json', headers: cors, body: J(o) });
// 假的同步伺服器：push 收到什麼、第幾次要失敗；pull 的 since
const srv = { push: [], failAt: -1, since: [], seq: 1000 };
let geoCountry = '', overpass = null;
async function open() {
  const ctx = await browser.createBrowserContext();
  await ctx.overridePermissions(BASE, ['geolocation']);
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.emulateTimezone('Asia/Taipei');
  await page.setGeolocation({ latitude: 35.68, longitude: 139.76 });
  await page.setBypassServiceWorker(true);
  page.on('pageerror', (e) => { fail++; console.log('✗ pageerror ' + e.message); });
  await page.setRequestInterception(true);
  page.on('request', async (r) => {
    const u = r.url();
    if (u.startsWith(BASE) || /^(data|blob):/.test(u)) return r.continue().catch(() => {});
    if (r.method() === 'OPTIONS') return r.respond({ status: 204, headers: cors }).catch(() => {});
    let a = null;
    if (u.includes('sync.example/push')) {
      const recs = JSON.parse(r.postData() || '{}').records || [];
      if (srv.push.length === srv.failAt) { srv.failAt = -1; a = { status: 500, headers: cors, body: '' }; } else { srv.push.push(recs); a = json({ ok: true, merged: [] }); }
    } else if (u.includes('sync.example/pull')) { srv.since.push(Number(new URL(u).searchParams.get('since'))); a = json({ records: [], seq: srv.seq, more: false }); }
    else if (/interpreter/.test(u)) a = overpass;
    else if (u.includes('nominatim') && geoCountry) a = json({ display_name: '範例地址', address: { country_code: geoCountry, country: 'x' } });
    return r.respond(a || { status: 503, headers: cors, body: '' }).catch(() => {});
  });
  await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await page.evaluate(async () => { (await import('./js/sync.js')).setConfig({ mode: 'local', url: '' }); });
  return { ctx, page };
}
const mk = (page, o = {}) => page.evaluate(async (o) => {
  const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
  const g = uuid(), t = uuid(), m = uuid(), m2 = uuid(), sp = uuid(), sp2 = uuid(), q = uuid();
  await s.put({ id: g, type: 'group', name: '範例', ...(o.secret ? { syncSecret: 'ab'.repeat(16) } : {}) });
  await s.put({ id: m, type: 'member', groupId: g, displayName: '甲', phone: '0900-000-001' });
  await s.put({ id: m2, type: 'member', groupId: g, displayName: '乙', phone: '' });
  await s.put({ id: t, type: 'trip', groupId: g, title: '範例小旅行', region: '範例', allowWiki: false, country: o.country || '', startDate: o.start || '2024-03-01', endDate: o.end || '2024-03-03' });
  await s.put({ id: sp, type: 'spot', tripId: t, name: '甲・車站', emoji: '📍', day: 1, order: 0, lat: 25.04, lng: 121.5 });
  await s.put({ id: sp2, type: 'spot', tripId: t, name: '乙・公園', emoji: '📍', day: 2, order: 0, lat: 25.05, lng: 121.51 });
  await s.put({ id: q, type: 'quest', tripId: t, spotId: sp, title: '拍下站牌', kind: 'thing', order: 0 });
  return { g, t, m, m2, sp, sp2, q };
}, o);
const rec = (page, id) => page.evaluate(async (id) => (await import('./js/store.js')).get(id), id);
const patch = (page, id, ch) => page.evaluate(async (id, ch) => { await (await import('./js/store.js')).patch(id, ch); }, id, ch);
const btn = (page, sel, text) => page.evaluate((sel, text) => { const b = [...document.querySelectorAll(sel)].filter((x) => x.getClientRects().length && x.textContent.trim().includes(text)).pop(); if (b) b.click(); return !!b; }, sel, text);
const modalOpen = (page) => page.evaluate(() => document.querySelectorAll('.modal-overlay').length);
const go = async (page, hash, sel) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForSelector(sel, { timeout: 10000 }); await sleep(400); };

try {
  {
    const { ctx, page } = await open();
    const T = await mk(page, { country: '' });

    // GX1
    await go(page, `#/trip/${T.t}/settings`, '.member-row');
    const form = async (act, name) => {
      await page.evaluate(() => [...document.querySelectorAll('.member-row')].find((r) => /甲/.test(r.textContent)).querySelector('.btn-soft').click());
      await page.waitForSelector('.modal-overlay input');
      const v = await page.evaluate((name) => { const i = [...document.querySelectorAll('.modal-overlay input')]; const was = i.map((x) => x.value); if (name != null) i[0].value = name; return was; }, name);
      await btn(page, '.modal-overlay button', act); await sleep(300);
      return v;
    };
    const w1 = await form('取消', '甲改');
    const r1 = await rec(page, T.m);
    yes(J(w1) === J(['甲', '0900-000-001']) && r1.displayName === '甲' && r1.phone === '0900-000-001', 'GX1 改旅伴：名字電話在同一個視窗，按取消什麼都不動', { w1, r1 });
    await form('儲存', '甲新');
    const r2 = await rec(page, T.m);
    yes(r2.displayName === '甲新' && r2.phone === '0900-000-001', 'GX1b 只改名字：電話還在', r2);
    await form('儲存', '');
    yes(await modalOpen(page) === 1 && (await rec(page, T.m)).displayName === '甲新', 'GX1c 名字清空按儲存：視窗留著、沒有存');
    await btn(page, '.modal-overlay button', '取消'); await sleep(200);

    // GX4
    await go(page, `#/trip/${T.t}/plan`, '.plan-day-tools');
    await btn(page, '.plan-day-tools button', '加一天'); await sleep(300);
    const e1 = (await rec(page, T.t)).endDate;
    await btn(page, '.plan-day-tools button', '減一天'); await sleep(400);
    if (await modalOpen(page)) { await page.evaluate(() => [...document.querySelectorAll('.modal-overlay button')].pop().click()); await sleep(300); }
    const e2 = (await rec(page, T.t)).endDate;
    yes(e1 === '2024-03-04' && e2 === '2024-03-03', 'GX4 加一天再減一天：結束日回到原來那天', { e1, e2 });

    // GX5
    await page.evaluate(async () => { (await import('./js/ui.js')).promptDialog('範例'); });
    await sleep(200);
    await patch(page, T.sp, { name: '旅伴改過的名字' });
    await sleep(500);
    const has = () => page.evaluate(() => document.querySelector('.plan-list').textContent.includes('旅伴改過的名字'));
    const h1 = await has();
    await btn(page, '.modal-overlay button', '取消'); await sleep(800);
    yes(!h1 && await has(), 'GX5 視窗開著時旅伴改了行程：先不動畫面，關掉視窗就補上', { h1 });

    // GX6
    const g6 = await page.evaluate(async (t) => {
      const s = await import('./js/store.js'), st = await import('./js/stays.js'), fl = await import('./js/flights.js');
      const a = await st.saveStay(t, { name: '範例飯店', checkIn: '2024-03-01', checkOut: '2024-03-02', address: '', note: '' });
      const f = await fl.saveFlight(t, { flightNo: 'XX 1', depDate: '2024-03-01', depTime: '09:00', depPlace: '', arrDate: '', arrTime: '', arrPlace: '', note: '' });
      const a0 = { ...s.get(a.id) }, f0 = { ...s.get(f.id) };                       // 打開表單時看到的
      await s.patch(a.id, { checkIn: '2024-03-02', checkOut: '2024-03-03' });       // 這段時間旅伴改好日期
      await s.patch(f.id, { depDate: '2024-03-02', depTime: '10:00' });
      await st.saveStay(t, { ...a0, note: '訂房代號' }, a0);
      await fl.saveFlight(t, { ...f0, note: '靠窗' }, f0);
      const x = s.get(a.id), y = s.get(f.id);
      await st.saveStay(t, { ...x, checkIn: '2024-03-01' }, { ...x });
      return { x: [x.note, x.checkIn, x.checkOut], y: [y.note, y.depDate, y.depTime], z: [s.get(a.id).checkIn, s.get(a.id).checkOut], f: f.id };
    }, T.t);
    yes(J(g6.x) === J(['訂房代號', '2024-03-02', '2024-03-03']), 'GX6 我只改住宿備註：旅伴剛改好的日期還在', g6.x);
    yes(J(g6.y) === J(['靠窗', '2024-03-02', '10:00']), 'GX6b 航班也一樣', g6.y);
    yes(J(g6.z) === J(['2024-03-01', '2024-03-03']), 'GX6c 真的改了日期：照樣存進去（對照）', g6.z);
    const twice = async (path, sel, key, type) => {
      await go(page, `#/trip/${T.t}/${path}`, sel);
      const n0 = await page.evaluate(async (t) => (await import('./js/store.js')).exportRecords().filter((r) => r.type === t && !r.deleted).length, type);
      await page.evaluate((path) => [...document.querySelectorAll('button')].find((b) => b.getClientRects().length && /^＋ 加/.test(b.textContent.trim())).click(), path);
      await page.waitForSelector(`input[data-k="${key}"]`);
      await page.evaluate((key) => {
        const i = document.querySelector(`input[data-k="${key}"]`); i.value = '連點 1'; i.dispatchEvent(new Event('input', { bubbles: true }));
        const f = i.closest('form'); f.requestSubmit(); f.requestSubmit();
      }, key);
      await sleep(600);
      return (await page.evaluate(async (t) => (await import('./js/store.js')).exportRecords().filter((r) => r.type === t && !r.deleted).length, type)) - n0;
    };
    const d1 = await twice('stays', '.page', 'name', 'stay'), d2 = await twice('flights', '.page', 'flightNo', 'flight');
    yes(d1 === 1 && d2 === 1, 'GX6d 儲存連點兩下：住宿、航班都只多一筆', { d1, d2 });

    // GX7／GX8
    await go(page, `#/trip/${T.t}/itinerary`, '.itin-seg');
    await btn(page, '.itin-seg button', '行程'); await page.waitForSelector('.itin-day', { timeout: 8000 });   // 結束的旅程預設在「回顧」那一格
    await page.evaluate(() => { const d = document.createElement('div'); d.style.display = 'none'; d.innerHTML = '<div class="tl-leg-pick">x</div>'; document.body.append(d); });
    await patch(page, T.sp, { name: '又改了一次' }); await sleep(900);
    yes(await page.evaluate(() => document.querySelector('.page').textContent.includes('又改了一次')), 'GX7 別天藏著的「怎麼去」沒收：旅伴的更新照樣出現');
    await patch(page, g6.f, { arrDate: '2024-03-02', arrTime: '13:57' }); await sleep(900);
    yes(await page.evaluate(() => document.querySelector('.page').textContent.includes('13:57')), 'GX8 旅伴補上航班抵達時間：行程頁自己更新');

    // GX14
    await page.evaluate(async (T) => { (await import('./js/store.js')).setActiveMember(T.t, T.m2); }, T);
    await go(page, `#/trip/${T.t}/expenses`, '.page');
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '記一筆' || b.textContent.includes('記一筆')).click());
    await page.waitForSelector('.modal-overlay .numpad');
    await page.evaluate(() => { document.querySelector('.modal-overlay input').value = '範例晚餐'; });
    const payer = await page.evaluate(() => [...document.querySelectorAll('.modal-overlay .form-field')].find((f) => f.getAttribute('aria-label') === '誰付的').querySelector('.on')?.textContent || '');
    await btn(page, '.modal-overlay button', '儲存'); await sleep(250);
    const s1 = await page.evaluate(() => document.querySelector('.modal-overlay input')?.value);
    await page.evaluate(() => document.querySelector('.modal-overlay').click()); await sleep(250);
    const s2 = await page.evaluate(() => document.querySelector('.modal-overlay input')?.value);
    yes(s1 === '範例晚餐', 'GX14 金額沒填就按儲存：視窗留著，打好的品名還在', s1);
    yes(s2 === '範例晚餐', 'GX14b 手滑點到視窗外面：也不會關掉', s2);
    yes(/乙/.test(payer), 'GX14c 付款人預設是這支手機的人', payer);
    await page.evaluate(() => [...document.querySelectorAll('.numpad-key')].find((k) => k.textContent === '5').click());
    await btn(page, '.modal-overlay button', '儲存'); await sleep(400);
    const ex = await page.evaluate(async () => (await import('./js/store.js')).exportRecords().filter((r) => r.type === 'expense').map((r) => [r.title, r.amount]));
    yes(!await modalOpen(page) && J(ex) === J([['範例晚餐', 5]]), 'GX14d 補上金額再存：存成一筆（對照）', ex);

    // GX15
    const cap = () => page.evaluate(() => [...document.querySelectorAll('.form-hint')].map((e) => e.textContent).join('｜'));
    await go(page, `#/quest/${T.q}`, '.quest-focus');
    const c1 = await cap();
    await patch(page, T.g, { syncSecret: 'cd'.repeat(16) });
    await go(page, '#/', '.page'); await go(page, `#/quest/${T.q}`, '.quest-focus');
    const c2 = await cap();
    yes(/只存這支手機/.test(c1) && !/只存這支手機/.test(c2) && /同步給/.test(c2), 'GX15 任務頁：有同步的行程說照片會給旅伴，沒有的才說只在這支手機', { c1, c2 });

    // GX16
    const sh = await page.evaluate(async () => {
      const { nativeShare } = await import('./js/share.js'); const out = [];
      for (const n of ['AbortError', 'NotAllowedError']) {
        Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { throw new DOMException('x', n); } });
        out.push(await nativeShare({ title: 'x', text: 'y' }));
      }
      return out;
    });
    yes(!!sh[0] && sh[1] === false, 'GX16 自己取消分享：不再接著下載；分享壞掉才改用下載', sh);
    await ctx.close();
  }

  // ---------- GX9 求助頁 ----------
  {
    const { ctx, page } = await open();
    await mk(page, { country: 'KR' });
    const T = await mk(page, { country: '' });
    const tel = () => page.evaluate(() => { const b = document.querySelector('.sos-tel'); return [b.dataset.country, b.querySelector('h3').textContent, [...b.querySelectorAll('a')].map((a) => a.getAttribute('href')).join(',')]; });
    geoCountry = '';
    await go(page, `#/trip/${T.t}/sos`, '.sos-tel h3'); await sleep(1200);
    const a = await tel();
    yes(a[0] !== 'KR' && !/韓國/.test(a[1]), 'GX9 這趟沒設國家：不拿別趟的國家（韓國）當答案', a);
    geoCountry = 'jp';
    await page.evaluate(() => { localStorage.removeItem('tripquest.geocache'); });
    await page.setGeolocation({ latitude: 34.7, longitude: 135.5 });
    await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('.sos-tel h3'); await sleep(1500);
    const b = await tel();
    yes(b[0] === 'JP' && /日本/.test(b[1]) && /110/.test(b[2]) && /119/.test(b[2]), 'GX9b 定位查到人在日本：電話馬上換成日本的', b);
    // GX17
    const near = () => page.evaluate(() => ({ t: document.querySelector('.page.sos').textContent, b: document.querySelectorAll('.sos-again').length }));
    await page.waitForSelector('.sos-again', { timeout: 9000 }).catch(() => {});
    const n1 = await near();
    overpass = json({ elements: [{ type: 'node', id: 1, lat: 34.701, lon: 135.501, tags: { amenity: 'police', name: '範例派出所' } }] });
    await btn(page, '.sos-again', '重新查詢'); await sleep(1200);
    const n2 = await near();
    await btn(page, '.sos-again', '重新查詢'); await sleep(1200);
    const n3 = await near();
    yes(/查不到附近設施/.test(n1.t) && n1.b === 1, 'GX17 附近查不到：也有「重新查詢」可以按', { b: n1.b });
    yes(/範例派出所/.test(n2.t) && n2.b === 1 && /範例派出所/.test(n3.t) && n3.b === 1, 'GX17b 按了就更新，按鈕還在、可以再按', { b2: n2.b, b3: n3.b });

    // GX18
    const pick18 = async () => {
      await page.evaluate(() => { document.getElementById('modalRoot').replaceChildren(); window.__r = 'WAIT'; import('./js/views/import.js').then((m) => m.default({})).then((v) => { window.__r = v; }); });
      await page.waitForSelector('.imp-src');
      const [ch] = await Promise.all([page.waitForFileChooser(), btn(page, '.imp-src', '拍照片')]);
      await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await sleep(1300);
      return ch;
    };
    const ch = await pick18();
    const wait = await page.evaluate(() => window.__r);
    await ch.accept([ROOT + 'icons/icon-192.png']); await sleep(600);
    const t18 = await page.evaluate(() => document.getElementById('modalRoot').textContent);
    yes(wait === 'WAIT' && /照片需要文字辨識/.test(t18), 'GX18 回到 App 後過一陣子照片才到：照樣接著辨識，不當成取消', { wait, t18: t18.slice(0, 40) });
    const c2 = await pick18(); await c2.cancel(); await sleep(500);
    yes(await page.evaluate(() => window.__r) === null, 'GX18b 真的按取消：馬上收掉（對照）');
    await ctx.close();
  }

  // ---------- GX10～GX12 同步 ----------
  {
    const { ctx, page } = await open();
    const T = await mk(page, { secret: true });
    const first = await page.evaluate(async (T) => {
      const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
      for (let i = 0; i < 170; i++) await s.put({ id: uuid(), type: 'buy', tripId: T.t, text: '東西 ' + i });
      return s.exportGroup(T.g).map((r) => r.id).sort()[3];
    }, T);
    srv.failAt = 1;                                             // 第一塊送到、第二塊斷線
    await page.evaluate(async (g) => {
      (await import('./js/sync.js')).setConfig({ mode: 'lan', url: 'http://sync.example' });
      await (await import('./js/db.js')).metaSet('seq:' + g, 900);
      const o = await import('./js/outbox.js'); await o.enqueuePush(g); await o.drain({ force: true });
    }, T.g);
    const mid = srv.push.length;
    const part = await page.evaluate(async (g) => (await (await import('./js/db.js')).outboxGet('push:' + g))?.pushed, T.g);
    yes(mid === 1 && part === 80, 'GX10 前置：送了一塊就斷線，記得送到第 80 筆', { mid, part });
    await page.evaluate(async (id, g) => {
      const db = await import('./js/db.js'), s = await import('./js/store.js'), o = await import('./js/outbox.js');
      await s.patch(id, { note139: '斷線後改的' }); await o.enqueuePush(g);
      const e = await db.outboxGet('push:' + g); if (e) await db.outboxPut({ ...e, nextAt: 0 });
      await o.drain({ force: true }); await o.idle(); await o.drain({ force: true });
    }, first, T.g);
    const sent = srv.push.slice(mid).flat().some((r) => r.id === first && r.note139 === '斷線後改的');
    yes(sent, 'GX10b 斷線後改了已經送過的那一段：重送時帶到（不是從第 80 筆接著送）', srv.push.map((x) => x.length));
    yes(srv.since[0] === 600, 'GX11 開 App 第一次同步：往回多拉 300，補上別人同時寫入時漏掉的', srv.since.slice(0, 4));
    const n = srv.since.length;
    await page.evaluate(async () => { await (await import('./js/outbox.js')).drain({ force: true }); });
    yes(srv.since.length > n && srv.since[srv.since.length - 1] === 1000, 'GX11b 之後每一輪照游標拉，不重複多拉', srv.since);

    await page.evaluate(async () => { (await import('./js/sync.js')).setConfig({ mode: 'local', url: '' }); });
    const r12 = await page.evaluate(async (T) => {
      const s = await import('./js/store.js'), sh = await import('./js/share.js');
      const blob = await sh.exportBundle(T.t);
      await s.forgetGroup(T.g);
      const gone = !s.get(T.t);
      const id = await sh.importBundle(new File([blob], 'x.json'));
      return { gone, id, back: !!s.get(T.t), spots: s.spotsOf(T.t).length };
    }, T);
    yes(r12.gone && r12.back && r12.spots === 2, 'GX12 剛從這支手機移除的旅程，馬上匯入備份：回得來', r12);
    await ctx.close();
  }
} catch (e) { fail++; console.log('✗ 測試中斷 ' + (e && e.stack || e)); } finally {
  await browser.close(); web.kill();
}
console.log(`\n${pass} 項通過、${fail} 項失敗（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
