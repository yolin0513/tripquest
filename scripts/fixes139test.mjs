// v1.139.0 守夜檢測第二批修正的測試（npm run fixes139test；在 test:chain 裡）。
// 涵蓋的程式：js/ui.js js/views/trip.js js/autolegs.js js/itinerary.js js/views/plan.js js/stays.js js/flights.js js/outbox.js js/share.js
//   sw.js js/views/expenses.js js/views/sos.js js/views/quest.js js/views/stays.js js/views/flights.js
// GX1 改旅伴名字不清電話；GX2 自動查交通不蓋掉剛選的；GX3 行程文字匯入；GX4 加減天數的日期；GX5 視窗開著時旅伴改了行程；
// GX6 住宿航班只送改過的欄位、連點只存一筆；GX7 藏著的「怎麼去」不擋更新；GX8 航班抵達改了要重畫；GX9 求助頁的國家；
// GX10 斷線後改過的要從頭送；GX11 開 App 往回多拉一段；GX12 移除後再匯入；GX13 訊號不通時開得起來；
// GX14 記帳漏填不關視窗；GX15 任務頁照片會不會同步照實寫；GX16 取消分享不再下載；GX17 求助頁可以一直重新查詢；GX18 選照片慢慢回來不當成取消。
// HX1 停止分享位置後 GPS 才回來；HX2 緊急聯絡人按取消不動；HX3 標記連點兩個人；HX4 刪掉的照片檔案清掉、不上傳；HX5 立即同步講實話；
// HX6 加入途中按「先不要」；HX7 沒網路、連結不完整馬上講；HX8 照片牆即時補上；HX9 備份補抓大圖、講缺幾張；HX10 原始檔只算這支手機有的；HX11 頁面壞掉講出來；
// HX12 同名的別處景點不套景點庫；HX13 回顧的天數、公里、天氣；HX14 圖下載失敗下次再補、同名別處的頁不採用；HX15 查地名有一步沒問到不記 30 天；HX16 貼座標經度在前；
// HX17 景點設定只送改過的、改名清掉舊圖；HX18 看照片按標記不留空的返回；HX19 刪景點後返回；HX20 加入、海報翻頁、留言連點。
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
  const ride = ['11:00 巴士到金閣寺', '10:00 新幹線前往京都', '淺草寺→地鐵→晴空塔', '公車 100號', '10:00 電車'].map(name1);
  yes(J(ride) === J(['金閣寺', '京都', '淺草寺/晴空塔', '', '']), 'GX3i 行首寫怎麼去的剝掉；整段只有交通工具的不算景點', ride);
  const days = (t) => { const r = parseItinerary(t); return [r.items.map((i) => i.name + i.day), r.warnings.some((w) => /沒有讀到景點/.test(w))]; };
  const gap = days('第1天\n09:00 甲地\n第2天\n第3天\n09:00 丙地');
  yes(J(gap) === J([['甲地1', '丙地3'], true]), 'GX3c 中間一天沒有景點：那天留空並講出來，後面的不往前擠', gap);
  const both = days('第1天\n09:00 甲地\n第2天\n9/13\n09:00 乙地');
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
const srv = { push: [], failAt: -1, since: [], seq: 1000, pull: null, put: [], blob: null };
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
    } else if (u.includes('sync.example/pull')) { srv.since.push(Number(new URL(u).searchParams.get('since'))); a = srv.pull ? await srv.pull() : json({ records: [], seq: srv.seq, more: false }); }
    else if (u.includes('sync.example/blob/')) {
      if (r.method() === 'PUT') { srv.put.push(u.split('/blob/')[1].split('?')[0]); a = json({ ok: true }); } else a = r.method() === 'GET' && srv.blob ? srv.blob(u) : { status: 404, headers: cors, body: '' };
    }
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
    // 兩下都按在同一份畫面上（不等它重畫）：重畫會把進頁時那一份換新，就測不到「拿舊的比」
    const e1 = await page.evaluate(async (t) => {
      const S = await import('./js/store.js'), b = (w) => [...document.querySelectorAll('.plan-day-tools button')].find((x) => x.textContent.includes(w));
      const sub = b('減一天'); b('加一天').click();
      for (let i = 0; i < 20 && S.get(t).endDate !== '2024-03-04'; i++) await new Promise((r) => setTimeout(r, 5));
      const e = S.get(t).endDate; (b('減一天') || sub).click(); return e;
    }, T.t);
    await sleep(400);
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
    await page.evaluate(() => document.querySelector('.modal-overlay')?.click()); await sleep(250);
    const s2 = await page.evaluate(() => document.querySelector('.modal-overlay input')?.value);
    yes(s1 === '範例晚餐', 'GX14 金額沒填就按儲存：視窗留著，打好的品名還在', s1);
    yes(s2 === '範例晚餐', 'GX14b 手滑點到視窗外面：也不會關掉', s2);
    yes(/乙/.test(payer), 'GX14c 付款人預設是這支手機的人', payer);
    await page.evaluate(() => [...document.querySelectorAll('.numpad-key')].find((k) => k.textContent === '5')?.click());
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
      await new Promise((r) => setTimeout(r, 400));             // 存檔自己也會排一次，等它排完，下面只送一輪
      const e = await db.outboxGet('push:' + g); if (e) await db.outboxPut({ ...e, nextAt: 0 });
      await o.drain({ force: true });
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

  // ---------- HX：v1.141.0 ----------
  {
    const { ctx, page } = await open();
    const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
    const T = await mk(page, { start: day(-1), end: day(1), secret: true });
    const tp = () => page.evaluate(() => document.getElementById('toast').textContent);

    // HX1：GPS 1.2 秒才回來，中間按停止
    const h1 = await page.evaluate(async (T) => {
      const S = await import('./js/store.js'), P = await import('./js/pos.js');
      S.setActiveMember(T.t, T.m);
      navigator.geolocation.getCurrentPosition = (ok) => setTimeout(() => ok({ coords: { latitude: 25.1, longitude: 121.6, accuracy: 10 }, timestamp: Date.now() }), 1200);
      navigator.geolocation.watchPosition = (ok) => { setTimeout(() => ok({ coords: { latitude: 25.1, longitude: 121.6, accuracy: 10 }, timestamp: Date.now() }), 1200); return 1; };
      await P.setSharing(T.t, true);
      const on = P.positionsOf(T.t).size;
      const p = P.updateNow(T.t, { force: true, high: true });
      await new Promise((r) => setTimeout(r, 300));
      await P.setSharing(T.t, false);
      const off = P.positionsOf(T.t).size;
      await p; await new Promise((r) => setTimeout(r, 300));
      return { on, off, after: P.positionsOf(T.t).size };
    }, T);
    yes(h1.on === 1 && h1.off === 0, 'HX1 前置：開了有位置、停了就沒有', h1);
    yes(h1.after === 0, 'HX1b 停止分享之後 GPS 才回來：不再送出去', h1);

    // HX2
    await page.evaluate(async () => { await (await import('./js/emergency.js')).setContacts([{ name: '丙', phone: '0900-000-003', relation: '' }]); });
    await go(page, '#/settings', '.contact-row');
    const contacts = () => page.evaluate(async () => (await import('./js/emergency.js')).getContacts());
    const edit = async (name, act) => {
      await page.evaluate(() => document.querySelector('.contact-row .btn-soft').click());
      await page.waitForSelector('.modal-overlay input');
      const n = await page.evaluate((name) => { const i = document.querySelectorAll('.modal-overlay input'); i[0].value = name; return i.length; }, name);
      await btn(page, '.modal-overlay button', act); await sleep(300);
      return n;
    };
    const n2 = await edit('丙改', '取消'); const c1 = await contacts();
    await edit('丙新', '儲存'); const c2 = await contacts();
    yes(n2 === 3 && J(c1[0]) === J({ name: '丙', phone: '0900-000-003', relation: '' }), 'HX2 緊急聯絡人：一個視窗三格，按取消什麼都不動', { n2, c1 });
    yes(c2[0].name === '丙新' && c2[0].phone === '0900-000-003', 'HX2b 只改名字：電話還在', c2);

    // HX3、HX4、HX9、HX10：兩張照片
    const P2 = await page.evaluate(async (T) => {
      const S = await import('./js/store.js'), db = await import('./js/db.js');
      const out = [];
      for (const k of ['aa', 'bb']) {
        for (const x of ['p', 't', 'o']) await db.putBlob({ hash: k + x, blob: new Blob([k + x], { type: 'image/jpeg' }), bytes: 3, kind: x === 'o' ? 'original' : 'photo' });
        out.push((await S.addSubmission({ tripId: T.t, questId: T.q, memberId: T.m, photoHash: k + 'p', thumbHash: k + 't', originalHash: k + 'o', originalBytes: 3, takenAt: Date.now(), w: 1, h: 1, bytes: 3 })).id);
      }
      return out;
    }, T);
    await page.evaluate(async (T, id) => { (await import('./js/phototag.js')).openTagger(T.t, id); }, T, P2[0]);
    await page.waitForSelector('.tagger-chips .tagger-chip');
    await page.evaluate(() => { const c = document.querySelector('.tagger-chips').querySelectorAll('.tagger-chip'); c[0].click(); c[1].click(); });
    await sleep(500);
    const tag = await page.evaluate(async (id) => { const S = await import('./js/store.js'); return S.photoTag(S.getRaw(id)).subjectIds.length; }, P2[0]);
    await page.evaluate(() => document.querySelector('.tagger-close').click());
    yes(tag === 2, 'HX3 標記照片：很快點兩個人，兩個都記到', tag);

    const sum = await page.evaluate(async (T) => { const x = await import('./js/photoexport.js'), db = await import('./js/db.js'); await db.deleteBlob('bbo'); return x.exportSummary(T.t, new Set(await db.allBlobKeys())).withOriginal; }, T);
    await go(page, `#/trip/${T.t}/album`, '.page');
    await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /匯出.*照片/.test(b.textContent))?.click());
    await page.waitForSelector('.modal-overlay', { timeout: 5000 }).catch(() => {});
    const ask = await page.evaluate(() => document.getElementById('modalRoot').textContent);
    await btn(page, '.modal-overlay button', '取消');
    yes(sum === 1 && /1 張有原始檔/.test(ask) && /1 張沒有原始檔/.test(ask), 'HX10 匯出照片：原始檔只算這支手機真的有的', { sum, ask: ask.slice(0, 80) });

    await page.evaluate(async (g) => { const db = await import('./js/db.js'); for (const h of ['aap', 'aat', 'bbp', 'bbt']) await db.outboxPut({ id: `blob:${g}:${h}`, op: 'blob', groupId: g, hash: h, tries: 0, nextAt: 0 }); }, T.g);   // 四個檔都排著等上傳
    await page.evaluate(async (id) => { await (await import('./js/store.js')).deleteSubmission(id); }, P2[0]);
    const keys = await page.evaluate(async () => (await (await import('./js/db.js')).allBlobKeys()).filter((k) => /^(aa|bb)/.test(k)).sort());
    yes(J(keys) === J(['bbp', 'bbt']), 'HX4 刪掉的照片：檔案也從手機清掉，別張的不動', keys);

    srv.pull = null; srv.put.length = 0;
    await page.evaluate(async (T) => {
      (await import('./js/sync.js')).setConfig({ mode: 'lan', url: 'http://sync.example' });
      const o = await import('./js/outbox.js'); await o.drain({ force: true }); await o.idle();
    }, T);
    yes(srv.put.includes('bbp') && !srv.put.some((x) => x.startsWith('aa')), 'HX4b 刪掉的照片還沒上傳：不再傳上去，別張照傳', srv.put);

    // HX9：大圖不在手機、伺服器有
    const bundle = (has) => { srv.blob = has ? () => ({ status: 200, headers: cors, contentType: 'image/jpeg', body: 'bbp' }) : null; return page.evaluate(async (T) => {
      const db = await import('./js/db.js'); await db.deleteBlob('bbp');
      let rep = null; const b = await (await import('./js/share.js')).exportBundle(T.t, { onReport: (r) => { rep = r; } });
      return { rep, has: 'bbp' in JSON.parse(await b.text()).blobs };
    }, T); };
    const b1 = await bundle(false), b2 = await bundle(true);
    yes(b1.rep.missing === 1 && !b1.has, 'HX9 備份時大圖抓不到：算得出缺幾個', b1);
    yes(b2.rep.missing === 0 && b2.has, 'HX9b 大圖在伺服器上：備份時抓回來放進去', b2);

    // HX5
    const syncBtn = async () => { await go(page, '#/settings', '.contact-row'); await btn(page, 'button', '立即同步一次'); await sleep(1500); return tp(); };
    const s1 = await syncBtn();
    srv.pull = async () => ({ status: 500, headers: cors, body: '' });
    const s2 = await syncBtn();
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false }));
    const s3 = await syncBtn();
    yes(/同步完成/.test(s1) && /還沒傳完/.test(s2) && /沒有網路/.test(s3), 'HX5 立即同步：成功、伺服器連不上、沒網路，三種講的不一樣', { s1, s2, s3 });

    // HX7、HX6
    const join = (o) => page.evaluate(async (o) => {
      const t0 = Date.now(); const sh = await import('./js/share.js'), { uuid } = await import('./js/ids.js');
      try { await sh.joinInvite({ kind: 'sync', short: true, groupId: uuid(), secret: 'cd'.repeat(16), url: '', tripPrefix: '' }, o.cancel ? { cancelled: () => window.__c } : {}); return { m: 'OK' }; } catch (e) { return { m: e.message, ms: Date.now() - t0 }; }
    }, o);
    srv.pull = async () => ({ status: 404, headers: cors, body: '' });
    const j1 = await join({});
    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true }));
    srv.pull = async () => ({ status: 403, headers: cors, body: '' });
    const j2 = await join({});
    yes(/沒有網路/.test(j1.m) && j1.ms < 3000, 'HX7 沒網路時加入：馬上講，不叫旅伴重傳', j1);
    yes(/連結不完整/.test(j2.m) && j2.ms < 3000, 'HX7b 連結少了字：馬上講，不等 40 秒', j2);
    const gid = 'f0000000-0000-4000-8000-000000000001';
    srv.pull = async () => { await sleep(1500); return json({ records: [{ id: gid, type: 'group', name: '範例丁', createdAt: 1, updatedAt: 1 }, { id: gid.replace(/1$/, '2'), type: 'trip', groupId: gid, title: '範例丁行程', createdAt: 1, updatedAt: 1 }], seq: 5, more: false }); };
    const url6 = `#/join?g=${Buffer.from(gid.replace(/-/g, ''), 'hex').toString('base64url')}&k=${'cd'.repeat(16)}&t=f0000000`;
    const join6 = async (leave) => {
      await go(page, '#/', '.page'); await go(page, url6, '.join-progress');
      await btn(page, 'button', '加入這個旅程') || await btn(page, 'button', '直接加入');
      await sleep(300); await leave(); await sleep(2600);
      return page.evaluate(async (g) => ({ h: location.hash, modal: document.querySelectorAll('.modal-overlay').length, in: !!(await import('./js/store.js')).get(g) }), gid);
    };
    const l1 = await join6(() => btn(page, 'button', '先不要'));
    const l2 = await join6(() => page.evaluate(() => { location.hash = '#/settings'; }));
    yes(!l1.in && l1.modal === 0 && !/trip/.test(l1.h), 'HX6 加入途中按「先不要」：真的不加入', l1);
    yes(l2.in && l2.modal === 0 && l2.h === '#/settings', 'HX6b 加入途中去了別頁：照樣加入，但不把人拉走、不跳視窗', l2);
    srv.pull = null;

    // HX8
    await go(page, `#/trip/${T.t}/people`, '.page');
    const count = () => page.evaluate(() => (document.querySelector('.page').textContent.match(/(\d+) 張照片/) || [])[1]);
    const k1 = await count();
    await page.evaluate(async (T) => { const { uuid } = await import('./js/ids.js'); await (await import('./js/store.js')).importRecords([{ id: uuid(), type: 'submission', tripId: T.t, questId: T.q, memberId: T.m2, photoHash: 'cc', thumbHash: 'cc', createdAt: Date.now() }], { merge: true }); }, T);
    await sleep(800);
    const k2 = await count();
    yes(k1 === '1' && k2 === '2', 'HX8 照片牆開著，旅伴的新照片進來就補上', { k1, k2 });

    // HX11
    const broke = await page.evaluate(async () => {
      const r = await import('./js/router.js');
      r.route('/hx11', async () => { throw new Error('壞'); });
      location.hash = '#/hx11'; await new Promise((x) => setTimeout(x, 500));
      return document.querySelector('.page-broken')?.textContent || document.querySelector('.page')?.textContent.slice(0, 40);
    });
    yes(/這一頁打不開/.test(broke), 'HX11 頁面壞掉：講出來，不停在上一頁', broke);
    await ctx.close();
  }
  {
    const { ctx, page } = await open();
    const T = await mk(page, {});
    srv.pull = null; srv.blob = null;
    await page.evaluate(async (T) => { const { uuid } = await import('./js/ids.js'); await (await import('./js/store.js')).put({ id: uuid(), type: 'submission', tripId: T.t, questId: T.q, memberId: T.m2, photoHash: 'ee', thumbHash: 'ee', createdAt: 1 }); localStorage.setItem('tripquest.wall.' + T.t, JSON.stringify({ mode: 'feed' })); }, T);
    await go(page, `#/trip/${T.t}/people`, '.fi-comment-add input');
    const draft = await page.evaluate(async (T) => {
      const { uuid } = await import('./js/ids.js'), S = await import('./js/store.js');
      const i = document.querySelector('.fi-comment-add input'); if (!i) return 'no input';
      i.value = '打到一半'; i.blur();
      const id = uuid(); await S.importRecords([{ id, type: 'submission', tripId: T.t, questId: T.q, memberId: T.m2, photoHash: 'dd', thumbHash: 'dd', createdAt: Date.now() + 1 }], { merge: true });
      await new Promise((r) => setTimeout(r, 900));
      return document.querySelector('.fi-comment-add input')?.value;
    }, T);
    yes(draft === '打到一半', 'HX8b 留言打到一半時旅伴的新照片進來：字還在', draft);
    const b3 = await page.evaluate(async (T) => {   // 五張大圖都抓不到：試三張就停
      const S = await import('./js/store.js'), { uuid } = await import('./js/ids.js'), ids = [];
      for (let i = 0; i < 5; i++) { const id = uuid(); ids.push(id); await S.put({ id, type: 'submission', tripId: T.t, questId: T.q, memberId: T.m2, photoHash: 'zz' + i, thumbHash: 'zz' + i, createdAt: 5 + i }); }
      let rep = null, tries = 0; await (await import('./js/share.js')).exportBundle(T.t, { onReport: (r) => { rep = r; }, onProgress: () => { tries++; } });
      return { tries, missing: rep.missing };
    }, T);
    yes(b3.tries === 3 && b3.missing >= 5, 'HX9c 備份時連三張抓不到：不再一張一張等，其餘算進缺的', b3);
    await ctx.close();
  }
  {
    const { ctx, page } = await open();
    const T = await mk(page, { start: '2024-03-01', end: '2024-03-05' });

    // HX12
    const g12 = await page.evaluate(async (t) => {
      const g = await import('./js/quests/generate.js');
      const n = async (x) => (await g.matchPlace(x))?.name || null;
      const one = async (it) => { const r = await g.generateForTrip({ tripId: t, items: [{ day: 1, ...it }] }); return r.spots[0].source === 'curated' ? r.quests.length > 0 : r.quests.length; };
      return { other: [await n('鹿港龍山寺'), await n('鳳山龍山寺')], own: [await n('京都清水寺'), await n('台北龍山寺')], local: [await n('艋舺龍山寺'), await n('台北九份老街'), await n('埔里日月潭')],
        base: await one({ name: '清水寺' }), far: await one({ name: '清水寺', at: { lat: 24.2, lng: 120.6 } }), near: await one({ name: '清水寺', at: { lat: 34.9949, lng: 135.785 } }),
        addrFar: await one({ name: '清水寺', addr: '台中市某區某路 1 號' }), addrOk: await one({ name: '清水寺', addr: '日本京都市東山區' }), addrDist: await one({ name: '小樽運河', addr: '日本北海道小樽市港町' }), addrIsle: await one({ name: '沖繩美麗海水族館', addr: '日本沖繩縣國頭郡本部町石川' }) };
    }, T.t);
    yes(J(g12.other) === J([null, null]) && g12.own.every(Boolean), 'HX12 名字結尾相同的別處景點不套景點庫；前面是自己的地區才算', g12);
    yes(g12.base === true && g12.near === true && g12.far === 0, 'HX12b 同名、但挑的那一筆在別的城市：不套、不出題', g12);
    yes(g12.addrOk === true && g12.addrDist === true && g12.addrIsle === true && g12.addrFar === 0, 'HX12c Google 那一筆的地址在別的城市：不套、不出題', g12);

    yes(g12.local.every(Boolean), 'HX12d 前面是當地的叫法（艋舺、埔里、台北的九份）：還是同一個地方', g12.local);

    // HX13
    const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    const r13 = await page.evaluate(async (T, days) => {
      const S = await import('./js/store.js'), R = await import('./js/recap.js');
      const real = window.fetch; let mode = 'null', urls = [];
      window.fetch = async (u, o) => {
        if (!/open-meteo/.test(String(u))) return real(u, o);
        const q = new URL(u).searchParams; urls.push(String(u));
        const past = Number(q.get('past_days') || 0);
        const time = q.get('start_date') ? ['2024-03-01', '2024-03-02', '2024-03-03', '2024-03-04', '2024-03-05'] : Array.from({ length: past + 16 }, (_, i) => new Date(Date.now() + (i - past) * 86400000).toISOString().slice(0, 10));
        const v = (x) => time.map((_, i) => (mode === 'null' || (mode === 'part' && i === 4) ? null : x + i));
        return new Response(JSON.stringify({ daily: { time, temperature_2m_max: v(20), temperature_2m_min: v(10), precipitation_sum: v(0) } }), { status: 200 });
      };
      const out = {};
      for (const k of ['null', 'part', 'full']) { mode = k; out[k] = (await R.buildRecap(T.t)).weather; }
      const all = await R.buildRecap(T.t);
      await S.patch(T.sp2, { lat: null, lng: null });
      const sp3 = '00000000-0000-4000-8000-00000000a013';       // 另外兩站有位置，照算會給一個偏少的數字
      await S.put({ id: sp3, type: 'spot', tripId: T.t, name: '丙・遠的', day: 2, order: 1, lat: 25.2, lng: 121.7 });
      const miss = await R.buildRecap(T.t);
      await S.remove(sp3);
      await S.patch(T.t, { startDate: days[0], endDate: days[1] });
      const now = (await R.buildRecap(T.t)).weather;
      await S.patch(T.t, { startDate: '2024-03-01', endDate: '2024-03-05' }); await S.patch(T.sp2, { lat: 25.05, lng: 121.51 });
      window.fetch = real;
      return { ...out, days: all.dayCount, km: all.distanceKm, kmMiss: miss.distanceKm, wxMiss: !!miss.weather, now };
    }, T, [day(-4), day(0)]);
    yes(r13.days === 5 && r13.km > 0 && r13.kmMiss === 0 && r13.wxMiss, 'HX13 回顧：天數照日期算；有一站沒位置就不給公里數、天氣照給', r13);
    yes(r13.null === null && r13.part === null && r13.full && r13.full.hi === 24, 'HX13b 回顧的天氣：缺任何一天就不寫，齊了才寫', r13);
    yes(r13.now && r13.now.days === 5, 'HX13c 旅程最後一天看回顧：前幾天的天氣也算進來', r13.now);

    // HX14、HX15、HX16
    const r14 = await page.evaluate(async (T) => {
      const S = await import('./js/store.js'), E = await import('./js/enrich.js'), G = await import('./js/geocode.js'), { uuid } = await import('./js/ids.js');
      const real = window.fetch; let img = 503, far = false, wiki = 'fail', calls = 0;
      const bytes = new Uint8Array(3000).fill(7);
      window.fetch = async (u, o) => {
        u = String(u); const js = (x, s = 200) => new Response(JSON.stringify(x), { status: s, headers: { 'content-type': 'application/json' } });
        if (u.startsWith(location.origin)) return real(u, o);
        calls++;
        if (/img\.example/.test(u)) return img === 200 ? new Response(new Blob([bytes], { type: 'image/jpeg' })) : new Response('', { status: img });
        if (/nominatim/.test(u)) return js([]);
        if (/opensearch/.test(u)) { if (wiki === 'fail') throw new Error('timeout'); return js(['x', ['範例機場']]); }
        if (/rest_v1/.test(u)) return js({ title: '範例機場', coordinates: { lat: 42.7, lon: 141.6 } });
        if (/w\/api\.php/.test(u) && /titles=/.test(u)) return js({ query: { pages: [{ title: '範例寺', thumbnail: { source: 'https://img.example/a.jpg' }, extract: '範例介紹。', coordinates: [far ? { lat: 35, lon: 135 } : { lat: 25.06, lon: 121.52 }] }] } });
        return js({ query: { pages: [], search: [] } });
      };
      const add = async (name, at = {}) => { const id = uuid(); await S.put({ id, type: 'spot', tripId: T.t, name, day: 1, order: 9, ...at }); return id; };
      const a = await add('範例寺一');
      await E.enrichSpot(S.getRaw(a)); const down = { no: !!S.getRaw(a)._noHero, v: S.getRaw(a)._enrichV || 0 };
      img = 200; await E.enrichSpot(S.getRaw(a)); const up = !!S.getRaw(a).heroHash, src = S.getRaw(a).geoSrc;
      far = true; const b = await add('範例寺二', { lat: 25.06, lng: 121.52 }); await E.enrichSpot(S.getRaw(b)); const fb = S.getRaw(b);
      const c = await add('範例寺三'); await E.enrichSpot(S.getRaw(c)); const fc = S.getRaw(c);
      const g1 = await G.geocodeSearch('範例新千', {}); wiki = 'ok'; const g2 = await G.geocodeSearch('範例新千', {});
      const n = calls; const g3 = await G.geocodeSearch('範例新千', {});
      for (const id of [a, b, c]) await S.remove(id);
      window.fetch = real;
      return { down, up, src, far: { lat: fb.lat ?? null, blurb: fb.blurb || '', hero: !!fb.heroHash }, city: { lat: fc.lat ?? null, blurb: fc.blurb || '', hero: !!fc.heroHash }, geo: [g1.length, g2.length, g3.length, calls - n],
        paste: ['121.767, 24.677', '24.677, 121.767', '25.0330 121.5654', '-33.8568, 151.2153'].map((x) => { const p = G.parseCoordInput(x); return p && [p.lat, p.lng]; }) };
    }, T);
    yes(!r14.down.no && !r14.down.v && r14.up, 'HX14 示意圖下載失敗：不記成沒有圖，下次補得到', r14);
    yes(r14.src === 'wiki' && r14.far.lat === 25.06 && !r14.far.blurb && !r14.far.hero, 'HX14b 查到的是別的城市同名的地方：介紹、圖都不採用', r14.far);
    yes(r14.city.lat === 35 && !!r14.city.blurb && r14.city.hero, 'HX14c 行程的下一個城市（這一站還沒有位置、離其他站很遠）：位置、介紹、圖照樣補', r14.city);
    yes(J(r14.geo) === J([0, 1, 1, 0]), 'HX15 查地名時維基沒回：不記住，下次查得到；查到的照樣記住', r14.geo);
    yes(J(r14.paste) === J([[24.677, 121.767], [24.677, 121.767], [25.033, 121.5654], [-33.8568, 151.2153]]), 'HX16 貼座標：經度在前也讀得對', r14.paste);

    // HX17
    await patch(page, T.sp, { heroHash: 'h17', blurb: '舊介紹', _enrichV: 99 });
    const sent = []; const spy = (r) => { if (/wikipedia|wikimedia/.test(r.url())) sent.push(r.url()); };
    page.on('request', spy);
    await go(page, `#/trip/${T.t}/spot/${T.sp}`, '.spot-stay');
    await patch(page, T.sp, { startMin: 840 });                  // 頁面開著，旅伴改成 14:00
    await page.evaluate(() => { document.querySelector('.page input[type="text"]').value = '丙・碼頭'; });
    await btn(page, 'button', '儲存'); await sleep(900);
    const s17 = await rec(page, T.sp);
    page.off('request', spy);
    yes(s17.name === '丙・碼頭' && s17.startMin === 840, 'HX17 景點設定只改名字：旅伴剛改的時間還在', s17);
    yes(!s17.heroHash && !s17.blurb && sent.length === 0, 'HX17b 改名：舊地方的圖和介紹清掉；關掉示意圖時不對外查', { h: s17.heroHash, b: s17.blurb, sent });

    // HX18、HX20c
    await page.evaluate(async (T) => {
      const S = await import('./js/store.js'), db = await import('./js/db.js'); S.setActiveMember(T.t, T.m);
      await db.putBlob({ hash: 'zz', blob: new Blob(['zz'], { type: 'image/jpeg' }), bytes: 2, kind: 'photo' });
      await S.addSubmission({ tripId: T.t, questId: T.q, memberId: T.m, photoHash: 'zz', thumbHash: 'zz', takenAt: Date.now(), w: 1, h: 1, bytes: 2 });
    }, T);
    await go(page, '#/', '.page'); await go(page, `#/trip/${T.t}/people`, '.page');
    const view = () => page.evaluate(async (T) => { const S = await import('./js/store.js'); window.__tag = 0; (await import('./js/viewer.js')).openViewer(T.t, S.submissionsOfTrip(T.t), 0, { onTag: () => { window.__tag++; } }); }, T);
    await view(); await page.waitForSelector('.pv');
    await page.evaluate(() => { const f = document.querySelector('.pv-cadd .field'); f.value = '好看'; const b = document.querySelector('.pv-cadd .btn'); b.click(); b.click(); });
    await sleep(500);
    const cm = await page.evaluate(async (T) => { const S = await import('./js/store.js'); return S.commentsOf(S.submissionsOfTrip(T.t)[0].id).length; }, T);
    yes(cm === 1, 'HX20c 留言連點兩下：只送一則', cm);
    await page.evaluate(() => document.querySelector('.pv-tag').click()); await sleep(500);
    const v18 = await page.evaluate(() => ({ tag: window.__tag, open: !!document.querySelector('.pv'), st: !!(history.state && history.state.tqViewer) }));
    yes(v18.tag === 1 && !v18.open && !v18.st, 'HX18 看照片按標記：開啟時多的那一筆歷史有退掉，返回不會空按', v18);

    await page.evaluate(() => history.back()); await sleep(500);
    yes(await page.evaluate(() => location.hash) === '#/', 'HX18b 標記完按返回：一次就離開這一頁');

    // HX20
    await go(page, `#/trip/${T.t}/findspot`, '.page');
    await btn(page, 'button', '手動'); await page.waitForSelector('.modal-overlay input[type="text"]');
    const before = await page.evaluate(async (t) => (await import('./js/store.js')).spotsOf(t).length, T.t);
    await page.evaluate(() => { const i = document.querySelector('.modal-overlay input[type="text"]'); i.value = '丁・攤子'; const b = [...document.querySelectorAll('.modal-overlay .fs-panel .btn-primary')].pop(); b.click(); b.click(); });
    await sleep(1500);
    const after = await page.evaluate(async (t) => (await import('./js/store.js')).spotsOf(t).length, T.t);
    yes(after === before + 1, 'HX20 加入景點連點兩下：只加一站', { before, after });

    await go(page, `#/trip/${T.t}/itinposter`, '.ip-seg');
    await page.evaluate(() => { const b = document.querySelectorAll('.ip-seg')[1].querySelectorAll('button'); b[b.length - 1].click(); });
    await page.waitForFunction(() => !document.querySelector('.pager').hidden, { timeout: 15000 });
    await sleep(800);
    const p20 = await page.evaluate(async () => {
      const b = document.querySelectorAll('.pager-btn')[1]; for (let i = 0; i < 12; i++) b.click();
      await new Promise((r) => setTimeout(r, 2500));
      return { page: document.querySelector('.poster-canvas').dataset.page, lbl: document.querySelector('.pager-lbl').textContent, toast: document.getElementById('toast').textContent };
    });
    yes(Number(p20.page) >= 1 && !/畫不出來/.test(p20.toast) && p20.lbl, 'HX20b 海報翻頁連點：停在最後一張，不會畫不出來', p20);

    // HX19：行程表 → 景點設定 → 刪除 → 退回行程表，再按返回就離開行程表
    await go(page, `#/trip/${T.t}/people`, '.page'); await go(page, `#/trip/${T.t}/plan`, '.page'); await go(page, `#/trip/${T.t}/spot/${T.sp2}`, '.spot-stay');
    const h0 = await page.evaluate(() => history.length);
    await btn(page, 'button', '刪除這個景點'); await page.waitForSelector('.modal-overlay');
    await btn(page, '.modal-overlay button', '刪掉'); await sleep(900);
    const at1 = await page.evaluate(() => location.hash);
    await page.evaluate(() => history.back()); await sleep(700);
    const at2 = await page.evaluate(() => location.hash);
    yes(/plan$/.test(at1) && /people$/.test(at2), 'HX19 刪掉景點回到調整行程，再按返回就離開，不會空按一下', { at1, at2, h0 });
    await ctx.close();
  }
} catch (e) { fail++; console.log('✗ 測試中斷 ' + (e && e.stack || e)); } finally {
  await browser.close(); web.kill();
}
console.log(`\n${pass} 項通過、${fail} 項失敗（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
