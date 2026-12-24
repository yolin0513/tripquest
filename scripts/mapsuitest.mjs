// 地圖代理：從畫面進去（npm run mapsuitest；規格 docs/SPEC_Google地圖代理.md §5、§8）
//
// mapsclienttest 只驗 js/mapsproxy.js 這一層；這支開瀏覽器、從使用者真的會按的地方進去：
//   旅程設定的「地圖加值」卡、主頁的「找附近」、緊急求助頁。
// 做法：
//   · 瀏覽器所有請求都經 puppeteer 攔截。同步伺服器（https://worker.test）的 /maps/* 交給**真的 workers/worker.mjs**
//     （假 D1＝node:sqlite 載入真的 schema.sql；上游 Google 換成假的 fetch），其餘同步路徑回 503（這支不驗同步）。
//   · Overpass、Routes（貼金鑰時的測試）在攔截裡回合成資料；其他對外請求一律擋下並記錄——**斷言瀏覽器一個 Google 請求都沒有發**。
//   · **不打真的 Google、不用任何真金鑰**（測試金鑰執行時拼出來）。
// 兩支「手機」＝兩個瀏覽器 context（各自的 localStorage、IndexedDB、device id）：開行程者 A、旅伴 B。
// 會開瀏覽器＝重負載，開跑前要許可。
//
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（U01…）給突變的 expect 當錨點；最後一行「N 項通過…」。

import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5661;
const ORIGIN = `http://localhost:${WEB}`;
let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = (x) => JSON.stringify(x);

// ---------- 假 D1（同 mapsworkertest）----------
const db = new DatabaseSync(':memory:');
db.exec(fs.readFileSync(ROOT + 'workers/schema.sql', 'utf8'));
const d1 = {
  prepare(sql) {
    let args = [];
    const norm = (a) => a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
    const st = {
      bind(...a) { args = norm(a); return st; },
      async first() { const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
      async all() { return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }; },
      async run() { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    };
    return st;
  },
  async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; },
};

// ---------- 合成資料 ----------
const rand = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'[b % 64]).join('');
const KEY = 'AI' + 'za' + rand(35);
const G = 'grpUiSynth01', S = rand(22), TRIP = 'tripUiSynth01';
const C = { lat: 24.677, lng: 121.7669 };
db.prepare('INSERT INTO groups (id, secret, seq, created_at) VALUES (?, ?, 0, 0)').run(G, S);
db.prepare('INSERT INTO records (group_id, id, seq, type, updated_at, device_id, json) VALUES (?, ?, 1, ?, 0, ?, ?)')
  .run(G, TRIP, 'trip', 'd', JSON.stringify({ id: TRIP, type: 'trip' }));
const env = { DB: d1, MAPS_KEK: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64') };
const keyRow = () => db.prepare('SELECT cap_day FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, TRIP);
// U15 用的第二趟（伺服器 D1 裡已經有這趟、還沒開共用）
const TRIP2 = 'tripUiSynth02';
db.prepare('INSERT INTO records (group_id, id, seq, type, updated_at, device_id, json) VALUES (?, ?, 2, ?, 0, ?, ?)')
  .run(G, TRIP2, 'trip', 'd', JSON.stringify({ id: TRIP2, type: 'trip' }));
const keyRow2 = () => db.prepare('SELECT cap_day FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, TRIP2);

// ---------- 假的上游 Google（Worker 用 globalThis.fetch 打的）----------
const upCalls = [];
let upMode = 'ok';
let searchMode = 'ok';
const realFetch = globalThis.fetch;
const gOk = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (!u.includes('googleapis.com')) return realFetch(url, init);
  const body = init.body ? JSON.parse(String(init.body)) : {};
  upCalls.push({ url: u, body });
  if (u.endsWith('/places:searchText')) {
    // 2026-12-09 #2：搜尋景點（search）。同名的學校評論少、度假村評論多——Worker 要依評論數排序，畫面要把 Google 的放最上面
    if (String(body.textQuery || '').includes('合成星野')) {
      if (searchMode === 'fail') return new Response('{"error":{"code":500,"status":"INTERNAL"}}', { status: 500, headers: { 'content-type': 'application/json' } });
      return gOk({ places: [
        { id: 'ChIJuiStar00001', displayName: { text: '合成北野學校' }, formattedAddress: '合成市 1 號', types: ['school'], userRatingCount: 3 },
        { id: 'ChIJuiStar00002', displayName: { text: '合成星野度假村' }, formattedAddress: '合成市 2 號', types: ['lodging'], userRatingCount: 900, rating: 4.36 },
      ] });
    }
    // U30（2026-12-11 北海道神宮被標到旭川）：Google 回的地址在「合成札市」
    if (String(body.textQuery || '').includes('合成神宮')) {
      const two = String(body.textQuery).includes('二');
      return gOk({ places: [{ id: two ? 'ChIJuiShrine002' : 'ChIJuiShrine001', displayName: { text: two ? '合成神宮二' : '合成神宮' },
        formattedAddress: two ? '日本〒000-0000 北海道合成函市元町1' : '日本〒000-0000 北海道合成札市中央區宮ヶ丘1', userRatingCount: 800 }] });
    }
    return gOk({ places: [{ id: 'ChIJuiTest00001', displayName: { text: body.textQuery || 'x' } }] });
  }
  if (u.endsWith('/places:searchNearby') && body.rankPreference === 'POPULARITY') {
    // 推薦景點（recommend，v1.108）：熱門前 20 拿回來；故意不照評論數給，Worker 要自己重排
    const ty = (body.includedTypes || []).join(',');
    const tag = ty.includes('cafe') ? '咖啡' : ty.includes('restaurant') ? '美食' : ty.includes('shopping_mall') ? '購物' : '景點';
    return gOk({ places: [
      { id: 'ChIJuiRecA' + tag.length + '001', displayName: { text: '合成' + tag + '小店' }, shortFormattedAddress: '合成路 5 號', types: ['x'], userRatingCount: 40, rating: 4.1 },
      { id: 'ChIJuiRecB' + tag.length + '002', displayName: { text: '合成' + tag + '名店' }, shortFormattedAddress: '合成路 6 號', types: ['x'], userRatingCount: 5200, rating: 4.62 },
    ] });
  }
  if (u.endsWith('/places:searchNearby')) {
    if (upMode === 'fail') return new Response('{"error":{"code":500,"status":"INTERNAL"}}', { status: 500, headers: { 'content-type': 'application/json' } });
    const ty = (body.includedTypes || []).join(',');
    const name = ty.includes('police') ? '合成警局G' : ty.includes('pharmacy') ? '合成藥局G' : ty.includes('hospital') ? '合成醫院G'
      : ty.includes('parking') ? '合成停車場G' : '合成地點G';
    return gOk({ places: [{ id: 'ChIJuiNear' + rand(6), displayName: { text: name }, shortFormattedAddress: '合成路 1 號',
      location: { latitude: C.lat + 0.001, longitude: C.lng + 0.001 }, currentOpeningHours: { openNow: true } }] });
  }
  if (u.includes('/places/ChIJuiNbSpot001')) return gOk({ id: 'ChIJuiNbSpot001', location: { latitude: C.lat + 0.02, longitude: C.lng + 0.02 } });   // U05c
  return new Response('no', { status: 404 });
};
const nearbyTypes = () => upCalls.filter((c) => c.url.endsWith('/places:searchNearby')).map((c) => (c.body.includedTypes || []).join(','));

const worker = (await import(new URL('../workers/worker.mjs', import.meta.url))).default;

// ---------- 合成 OSM（Overpass）----------
const el = (id, dLat, dLng, tags) => ({ type: 'node', id, lat: C.lat + dLat, lon: C.lng + dLng, tags });
const OSM = [
  el(1, 0.001, 0.001, { amenity: 'parking', name: '合成停車場OSM', parking: 'surface' }),
  el(2, 0.002, 0.001, { amenity: 'police', name: '合成警局OSM' }),
  el(3, 0.003, 0.001, { amenity: 'hospital', name: '合成醫院OSM', emergency: 'yes' }),
  el(4, 0.001, 0.002, { amenity: 'pharmacy', name: '合成藥局OSM' }),
];
function overpassFor(q) {
  // 找附近（生活類）一次只查一類；緊急求助一次查三類——照查詢裡出現的選擇器挑
  const want = ['parking', 'police', 'hospital', 'pharmacy'].filter((a) => q.includes(`amenity=${a}`));
  return { elements: OSM.filter((e) => want.includes(e.tags.amenity)) };
}

// ---------- 攔截 ----------
const blocked = [];          // 擋下的對外請求（不含本機與合成的端點）
const geoHits = [];          // 免費地圖（合成的 geo.test＝Nominatim）收到的查詢 {who, q}
let overFail = false;         // U04b：合成 OSM 整個不回（504）
let overDelay = 0;            // U04c：合成 OSM 慢幾毫秒才回
let overHits = 0;            // 合成 OSM 被問了幾次（U05c）
let syncLive = false;
let push429 = false;         // U27：新群組的 POST /push 回 429（跟 Worker 的 LIMITS.newgroup 一樣），不靠分鐘邊界
let fail404Once = false;     // U26：下一個 PUT /maps/key 先回 404（伺服器還不認得這個群組），驗自動重推重開
let claudeHits = 0;          // U23：瀏覽器測 Claude 金鑰的次數        // U21 才打開：同步請求真的送到 Worker
let routesHits = 0;          // 貼金鑰時的直連測試（合成的 routes.test）
const mapsReqs = [];         // 瀏覽器送到同步伺服器 /maps/* 的請求 {ctx, method, path, op, body}
async function wire(page, who) {
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    const u = req.url();
    try {
      if (u.startsWith(ORIGIN)) return req.continue();
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (u.startsWith('https://worker.test/')) {
        const p = new URL(u).pathname;
        if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: cors });
        // 同步本身（/sync…）平常回 503：這支只驗地圖代理，不讓同步改動畫面。U21 要「建好就開共用」才打開（syncLive），新行程才推得上 D1
        if (!p.startsWith('/maps/') && !syncLive) return req.respond({ status: 503, headers: cors, body: '{}' });
        const body = req.postData() || undefined;
        let op = '';
        try { op = body ? (JSON.parse(body).op || '') : ''; } catch { /* noop */ }
        mapsReqs.push({ who, method: req.method(), path: p, op, body: body || '' });
        if (push429 && p === '/push' && req.method() === 'POST' && new URL(u).searchParams.get('g') !== G) {
          return req.respond({ status: 429, headers: { ...cors, 'content-type': 'application/json', 'retry-after': '60' }, body: JSON.stringify({ error: 'rate limited', message: '同步太頻繁，請等一下再試。' }) });
        }
        if (fail404Once && p === '/maps/key' && req.method() === 'PUT') {
          fail404Once = false;
          return req.respond({ status: 404, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ error: 'unknown group' }) });
        }
        const res = await worker.fetch(new Request(u, { method: req.method(), headers: req.headers(), body }), env, {});
        const hdr = {}; res.headers.forEach((v, k) => { hdr[k] = v; });
        const txt = await res.text();
        mapsReqs[mapsReqs.length - 1].status = res.status;
        if (res.status >= 400 && p.startsWith('/maps')) mapsReqs[mapsReqs.length - 1].err = txt.slice(0, 120);
        return req.respond({ status: res.status, headers: { ...cors, ...hdr }, body: txt });
      }
      if (/overpass/.test(u)) {
        overHits++;
        if (overFail) return req.respond({ status: 504, headers: cors, body: 'gateway timeout' });
        if (overDelay) await sleep(overDelay);
        return req.respond({ status: 200, headers: { ...cors, 'content-type': 'application/json' },
          body: JSON.stringify(overpassFor(decodeURIComponent(req.postData() || ''))) });
      }
      if (u.startsWith('https://geo.test/')) {
        geoHits.push({ who, q: new URL(u).searchParams.get('q') || '' });
        // U30：免費地圖對「合成神宮…」第一筆回別的市的美術館（離行程中心比較近），第二筆才是合成札市的神宮
        if ((new URL(u).searchParams.get('q') || '').includes('合成神宮')) {
          return req.respond({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([
            { lat: String(C.lat + 0.01), lon: String(C.lng + 0.01), display_name: '合成道立旭美術館, 神楽, 合成旭市, 北海道', category: 'tourism', type: 'museum', address: {} },
            { lat: String(C.lat + 1), lon: String(C.lng + 1), display_name: '合成神宮, 宮ケ丘, 中央区, 合成札市, 北海道', category: 'amenity', type: 'place_of_worship', address: {} }]) });
        }
        return req.respond({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify([
          { lat: String(C.lat), lon: String(C.lng), display_name: '合成北野OSM, 合成市', category: 'amenity', type: 'school', address: {} }]) });
      }
      if (u.startsWith('https://api.anthropic.com/')) {      // U23：測 Claude 金鑰（aiTestKey）用的合成回應
        if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: cors });
        claudeHits++;
        return req.respond({ status: 200, headers: { ...cors, 'content-type': 'application/json' },
          body: JSON.stringify({ content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 1, output_tokens: 1 } }) });
      }
      if (u.startsWith('https://routes.test/')) {
        routesHits++;
        return req.respond({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: '{}' });
      }
      blocked.push(u.slice(0, 80));
      return req.abort();
    } catch (e) { console.log('  [intercept]', e.message); try { req.abort(); } catch { /* noop */ } }
  });
}

const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1500);
// www.google.com 解析到不存在的位址：U32 點「🗺️ 地圖」會開新分頁，不准真的連到 Google（打真網路的測試不進 npm test）
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--host-resolver-rules=MAP www.google.com ~NOTFOUND'] });

async function phone(who, seed) {
  const ctx = await browser.createBrowserContext();
  await ctx.overridePermissions(ORIGIN, ['geolocation']);
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844 });
  await page.setGeolocation({ latitude: C.lat, longitude: C.lng });
  await page.evaluateOnNewDocument(() => {
    window.__TQ_OVERPASS_ENDPOINT = 'https://overpass.test/api/interpreter';
    window.__TQ_ROUTES_ENDPOINT = 'https://routes.test/directions';
    window.__TQ_GEO_ENDPOINT = 'https://geo.test/search';
    window.__TQ_TILE_URL = location.origin + '/__no_tiles__/{z}/{x}/{y}.png';
  });
  page.on('pageerror', (e) => console.log(`  [${who} pageerror]`, e.message));
  await wire(page, who);
  await page.goto(ORIGIN + '/', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');
  await page.evaluate(async (o) => {
    const sync = await import('./js/sync.js');
    sync.setConfig({ mode: 'cloud', url: 'https://worker.test' });
    const s = await import('./js/store.js');
    await s.put({ id: o.G, type: 'group', name: '合成群組', syncSecret: o.S });
    await s.put({ id: o.TRIP, type: 'trip', groupId: o.G, title: '合成行程', region: '宜蘭', allowWiki: false, ...o.extra });
    const { uuid } = await import('./js/ids.js');
    await s.put({ id: uuid(), type: 'spot', tripId: o.TRIP, name: '合成景點', day: 1, order: 0, lat: o.C.lat, lng: o.C.lng });
  }, { G, S, TRIP, C, extra: seed || {} });
  return page;
}
const go = (page, sub) => page.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP}/${sub}`);
const tripOf = (page) => page.evaluate(async (t) => (await import('./js/store.js')).get(t), TRIP);
// 點一下：元素不在就回 false、不丟例外——前一步該出現的鈕沒出現時，後面的斷言照樣跑完、各自紅（不讓整支在中途崩掉）
const tap = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (e) e.click(); return !!e; }, sel);
const wait = (page, sel, ms) => page.waitForSelector(sel, { timeout: ms }).then(() => true, () => false);
const countMaps = (who, pred = () => true) => mapsReqs.filter((r) => r.who === who && pred(r)).length;

// 緊急求助：等附近設施畫完（OSM 那份或 Google 那份）。sos-near-name 出現＝不是空白
async function sosLoaded(page, wantProxy) {
  await page.waitForFunction((w) => {
    const names = document.querySelectorAll('.sos-near-name');
    if (!names.length) return false;
    return w === undefined ? true : (!!document.querySelector('.sos-proxy') === w);
  }, { timeout: 15000 }, wantProxy).catch(() => {});
  await sleep(300);
  return page.evaluate(() => ({
    proxy: !!document.querySelector('.sos-proxy'),
    groups: [...document.querySelectorAll('.sos-near-group')].map((g) => ({
      head: g.querySelector('.sos-near-head')?.textContent || '',
      names: [...g.querySelectorAll('.sos-near-name')].map((n) => n.textContent),
      google: g.querySelectorAll('.sos-g').length,
    })),
    text: document.querySelector('.sos-section:last-of-type')?.textContent || document.body.textContent,
    back: !!document.querySelector('.sos-proxy-back'),
  }));
}
const group = (st, label) => st.groups.find((g) => g.head.includes(label)) || { names: [], google: 0 };

try {
  // ================= 開行程者 A：還沒開共用 =================
  const A = await phone('A');

  // U01 沒開時畫面不變：找附近、緊急求助一個 /maps 請求都不送
  await go(A, 'nearby');
  await A.waitForSelector('.nl-card', { timeout: 15000 });
  await sleep(500);
  const nb0 = await A.evaluate(() => ({
    names: [...document.querySelectorAll('.nl-name')].map((x) => x.textContent),
    proxy: !!document.querySelector('.nl-proxy, .nl-proxy-osm, .nl-proxy-back'),
  }));
  yes(nb0.names.some((n) => n.includes('合成停車場OSM')) && !nb0.proxy && countMaps('A') === 0,
    'U01 沒開共用：找附近是地圖資料、沒有 Google 的字與鈕、/maps 請求 0 個', J({ nb0, maps: countMaps('A') }));
  await go(A, 'sos');
  const s0 = await sosLoaded(A);
  yes(!s0.proxy && group(s0, '警察').names.some((n) => n.includes('合成警局OSM')) && !s0.back && countMaps('A') === 0,
    'U01 沒開共用：緊急求助是地圖資料、沒有「改用 Google」、/maps 請求 0 個', J({ s0, maps: countMaps('A') }));

  // U02 地圖加值卡：沒金鑰時只有「貼上」；貼上＝一個動作開啟全行程共用（14:41 的 2a）
  await go(A, 'settings');
  await A.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('貼上 Google 金鑰')), { timeout: 10000 });
  yes(await A.evaluate(() => !document.querySelector('.mp-enable')), 'U02 還沒有金鑰：沒有「開啟」鈕（要先貼金鑰）');
  await A.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('貼上 Google 金鑰')).click());
  await A.waitForSelector('.modal-card input', { timeout: 12000 });
  await A.type('.modal-card input', KEY);
  const saveLabel = await A.evaluate(() => document.querySelector('.modal-card .btn-primary')?.textContent || '');
  yes(saveLabel.includes('開啟共用'), 'U02 雲端同步且還沒共用：貼金鑰的按鈕寫明會一起開啟共用', saveLabel);
  await tap(A, '.modal-card .btn-primary');
  await A.waitForSelector('.mp-off', { timeout: 15000 }).catch(() => {});
  const tA = await tripOf(A);
  const cardA = await A.evaluate(() => ({
    off: !!document.querySelector('.mp-off'), cap: document.querySelector('.mp-cap')?.textContent || '',
    resolve: !!document.querySelector('.mp-resolve'),
  }));
  yes(countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key') === 1 && !!keyRow() && tA.mapsShared === true,
    'U02 貼上金鑰一個動作：PUT 一次、伺服器有那一列、行程旗標 mapsShared 開了', J({ put: countMaps('A', (r) => r.method === 'PUT'), row: keyRow(), shared: tA.mapsShared }));
  yes(cardA.off && cardA.resolve && keyRow()?.cap_day === 300 && cardA.cap.includes('300'),
    'U02 開了之後卡上有「關閉」、P1 鈕，共用每天上限顯示預設 300', J(cardA));
  await A.waitForFunction(() => (document.querySelector('.mp-cap')?.textContent || '').includes('今天用了'), { timeout: 8000 }).catch(() => {});
  const capT = await A.evaluate(() => document.querySelector('.mp-cap')?.textContent || '');
  yes(/今天用了 \d+ \/ 300 次/.test(capT) && capT.includes('早上 8 點歸零'), 'U02b 卡上寫今天用了幾次／上限、幾點歸零（Yolin 2026-12-17 第 1 點）', capT);

  // U03 找附近：Google 優先、每筆標 Google、可切回地圖資料
  await go(A, 'home'); await go(A, 'nearby');
  await A.waitForSelector('.nl-proxy', { timeout: 15000 }).catch(() => {});
  const nb1 = await A.evaluate(() => ({
    count: document.querySelector('.nl-proxy')?.textContent || '',
    names: [...document.querySelectorAll('.nl-name')].map((x) => x.textContent),
    gchips: [...document.querySelectorAll('.nl-chip')].filter((c) => c.textContent === 'Google').length,
    osmBtn: !!document.querySelector('.nl-proxy-osm'),
  }));
  yes(nb1.count.includes('Google') && nb1.names.some((n) => n.includes('合成停車場G')) && !nb1.names.some((n) => n.includes('合成停車場OSM')) && nb1.gchips >= 1 && nb1.osmBtn,
    'U03 共用開著：找附近先列 Google 的（不合併）、每筆標 Google、有切回地圖資料的鈕', J(nb1));
  await tap(A, '.nl-proxy-osm');
  await A.waitForSelector('.nl-proxy-back', { timeout: 5000 }).catch(() => {});
  const nb2 = await A.evaluate(() => ({ names: [...document.querySelectorAll('.nl-name')].map((x) => x.textContent), back: !!document.querySelector('.nl-proxy-back') }));
  yes(nb2.names.some((n) => n.includes('合成停車場OSM')) && nb2.back, 'U03 按「回到地圖資料」：列 OSM 的、有「改用 Google」', J(nb2));

  // U04 緊急求助：警局、藥局 Google；醫院一律 OSM、不送 Google（統籌先定、待 Yolin 確認）
  const before = nearbyTypes().length;
  await go(A, 'sos');
  const s1 = await sosLoaded(A, true);
  const types = nearbyTypes().slice(before);
  yes(s1.proxy && group(s1, '警察').google >= 1 && group(s1, '藥局').google >= 1,
    'U04 共用開著：緊急求助的警局、藥局是 Google 的、標 Google', J(s1.groups));
  yes(group(s1, '醫院').google === 0 && group(s1, '醫院').names.some((n) => n.includes('合成醫院OSM')) && !types.some((t) => t.includes('hospital')) && types.length === 2,
    'U04 醫院不送 Google：醫院那一類是 OSM、上游 nearby 只有警局與藥局兩個', J({ hosp: group(s1, '醫院'), types }));

  // U04b（v1.144.0，Yolin 12-18：Google 的醫院都是診所牙醫、沒有用）：地圖資料的伺服器沒回 → 醫院不問 Google，寫「這次沒查到」、
  // 有「重新查詢」與開 Google 地圖找急診的連結；警局藥局照樣是 Google
  const sosFresh = async (wantName = true) => {
    await A.evaluate(() => { localStorage.removeItem('tripquest.nearby'); location.hash = '#/'; });
    await sleep(300);
    await go(A, 'sos');
    return sosLoaded(A, true);
  };
  const hospBox = () => A.evaluate(() => {
    const g = [...document.querySelectorAll('.sos-near-group')].find((x) => (x.querySelector('.sos-near-head')?.textContent || '').includes('醫院'));
    return { none: g?.querySelector('.sos-none')?.textContent || '', wait: g?.querySelector('.sos-wait')?.textContent || '', er: g?.querySelector('.sos-erlink')?.getAttribute('href') || '',
      names: [...(g?.querySelectorAll('.sos-near-name') || [])].map((n) => n.textContent), again: !!document.querySelector('.sos-again') };
  });
  overFail = true;
  const b4b = nearbyTypes().length;
  const s4b = await sosFresh();
  await A.waitForSelector('.sos-none', { timeout: 10000 }).catch(() => {});
  const h4b = await hospBox();
  yes(s4b.proxy && group(s4b, '警察').google >= 1 && h4b.none.includes('這次沒查到') && !h4b.none.includes('附近沒有資料') && h4b.again
    && h4b.er.includes('google.com/maps/search/') && !h4b.names.length && !nearbyTypes().slice(b4b).some((t) => t.includes('hospital')),
    'U04b 地圖資料沒回應：醫院寫「這次沒查到」（不寫附近沒有、不拿 Google 的診所充數）、有重新查詢與找急診的連結；警局照樣在', J({ h4b, types: nearbyTypes().slice(b4b) }));
  // 按「改看地圖資料」：查不到的畫面要有「重新查詢」「改用 Google 的結果」與找急診的連結，按了回得去
  await tap(A, '.sos-proxy-osm');
  await A.waitForSelector('.sos-proxy-back', { timeout: 15000 }).catch(() => {});
  const dead = await A.evaluate(() => ({ back: !!document.querySelector('.sos-proxy-back'), again: !!document.querySelector('.sos-again'), proxy: !!document.querySelector('.sos-proxy'), er: !!document.querySelector('.sos-erlink') }));
  await tap(A, '.sos-proxy-back');
  const s4b2 = await sosLoaded(A, true);
  yes(dead.back && dead.again && dead.er && !dead.proxy && s4b2.proxy && group(s4b2, '警察').google >= 1,
    'U04b 改看地圖資料也查不到：有「重新查詢」「改用 Google 的結果」與找急診的連結，按了警局回來', J({ dead, g: s4b2.groups }));
  overFail = false;
  // U04c 地圖資料很慢（4 秒才回）：Google 的警局先出來、醫院那欄寫「還在查」，回來之後補上 OSM 的醫院
  overDelay = 4000;
  const s4c = await sosFresh();
  const h4c0 = await hospBox();
  await A.waitForFunction(() => [...document.querySelectorAll('.sos-near-name')].some((n) => n.textContent.includes('合成醫院OSM')), { timeout: 15000 }).catch(() => {});
  const h4c1 = await hospBox();
  overDelay = 0;
  yes(s4c.proxy && group(s4c, '警察').google >= 1 && h4c0.wait.includes('還在查') && !h4c0.names.length
    && h4c1.names.some((n) => n.includes('合成醫院OSM')) && !h4c1.wait,
    'U04c 地圖資料慢：警局先出來、醫院寫「還在查」，回來之後補上醫院', J({ h4c0, h4c1 }));
  // 對照：地圖資料正常時醫院是 OSM 的、不問 Google
  const b4d = nearbyTypes().length;
  const s4d = await sosFresh();
  yes(group(s4d, '醫院').names.some((n) => n.includes('合成醫院OSM')) && !nearbyTypes().slice(b4d).some((t) => t.includes('hospital')),
    'U04d 地圖資料正常：醫院是 OSM 的、沒有問 Google', J({ h: group(s4d, '醫院'), types: nearbyTypes().slice(b4d) }));

  // U04e（v1.145.0）找附近在等的時候：字旁邊是拿放大鏡的小張吉祥物（不是轉圈）、圖載得到；查到之後就不見
  overDelay = 2500;
  await A.evaluate(() => {
    localStorage.removeItem('tripquest.nearlife'); location.hash = '#/';
    window.__busySeen = null;
    new MutationObserver(() => {
      const b = document.querySelector('.nl-loading .busy-ico');
      if (b && !window.__busySeen) window.__busySeen = { kind: b.dataset.kind, src: b.getAttribute('src'), spin: !!document.querySelector('.nl-loading .spinner'), text: b.parentElement.textContent };
    }).observe(document.body, { childList: true, subtree: true });
  });
  await sleep(300);
  await go(A, 'nearby');
  await A.waitForSelector('.nl-card', { timeout: 15000 }).catch(() => {});
  overDelay = 0;
  const bz = await A.evaluate(async () => {
    const s = window.__busySeen || {};
    const im = new Image(); im.src = s.src || 'x';
    await new Promise((r) => { im.onload = r; im.onerror = r; });
    return { ...s, w: im.naturalWidth, left: !!document.querySelector('.nl-loading') };
  });
  yes(bz.kind === 'lens' && bz.w > 0 && bz.spin === false && String(bz.text).includes('正在找附近的') && !bz.left,
    'U04e 找附近等待中：字旁邊是放大鏡那張忙碌小圖（載得到、沒有轉圈），查到就收掉', J(bz));

  // ================= 旅伴 B：零設定 =================
  const B = await phone('B', { mapsShared: true, createdByDevice: 'devOtherSynth' });
  await go(B, 'settings');
  await B.waitForSelector('.mp-mate', { timeout: 10000 }).catch(() => {});
  const cardB = await B.evaluate(() => ({
    mate: !!document.querySelector('.mp-mate'),
    enable: !!document.querySelector('.mp-enable'), off: !!document.querySelector('.mp-off'),
    paste: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('貼上 Google 金鑰')),
    cap: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('調整上限')),
  }));
  yes(cardB.mate && !cardB.enable && !cardB.off && !cardB.paste && !cardB.cap,
    'U05 旅伴零設定：卡上只有「建立者已開啟」一句，沒有金鑰、開關、上限', J(cardB));
  await go(B, 'nearby');
  await B.waitForSelector('.nl-proxy', { timeout: 15000 }).catch(() => {});
  const nbB = await B.evaluate(() => [...document.querySelectorAll('.nl-name')].map((x) => x.textContent));
  const bq = mapsReqs.filter((r) => r.who === 'B' && r.path === '/maps/q');
  yes(nbB.some((n) => n.includes('合成停車場G')) && bq.length >= 1 && bq.every((r) => r.op === 'nearby' && !r.body.includes('"owner"')),
    'U05 旅伴沒貼任何金鑰：找附近照樣拿到 Google 的；送出的只有 nearby、不帶管理碼', J({ nbB, bq: bq.map((r) => r.op) }));
  // U05b（v1.116.1）：廁所的地圖資料查不到（合成 OSM 沒有廁所）→ 改列 Google 的便利商店當備援，標明「通常可以借廁所」
  const ty0 = nearbyTypes().length;
  await B.evaluate(() => [...document.querySelectorAll('.nl-cat')].find((x) => x.textContent.includes('廁所'))?.click());
  await B.waitForSelector('.nl-toilet-alt', { timeout: 15000 }).catch(() => {});
  const tB = await B.evaluate(() => ({
    alt: document.querySelector('.nl-toilet-alt')?.textContent || '', count: document.querySelector('.nl-proxy')?.textContent || '',
    names: [...document.querySelectorAll('.nl-name')].map((x) => x.textContent),
  }));
  const tyT = nearbyTypes().slice(ty0);
  yes(tB.alt.includes('便利商店') && tB.alt.includes('借廁所') && tB.count.includes('便利商店') && tB.names.length >= 1 && J(tyT) === J(['convenience_store']),
    'U05b 廁所查不到：改列 Google 的便利商店、標明通常可以借廁所（上游只查了便利商店一次）', J({ tB, tyT }));
  // U05c（v1.136.0，Yolin 2026-12-17：「目前位子中沒有從GOOGLE加入的景點」）：只有 place ID、沒有座標的站也列；
  // 選它就向 Google 取座標、只問 Google，一次都不送 OSM；廁所照樣講明為什麼改列便利商店
  await go(B, 'home');
  await B.evaluate(async (t) => { await (await import('./js/store.js')).put({ id: 'spotU05c', type: 'spot', tripId: t, name: '合成谷歌站', day: 1, order: 9, googlePlaceId: 'ChIJuiNbSpot001' }); }, TRIP);
  await go(B, 'nearby');
  await B.evaluate(() => [...document.querySelectorAll('.nl-cat')].find((x) => x.textContent.includes('停車場'))?.click());   // 2026-12-24 起記得上次看的是廁所（U05b），先換回停車場
  await B.waitForSelector('.nl-proxy', { timeout: 15000 }).catch(() => {});
  const opt = await B.evaluate(() => [...document.querySelectorAll('.nl-center option')].map((o) => o.textContent));
  const ov0 = overHits, co0 = mapsReqs.filter((r) => r.who === 'B' && r.op === 'coords').length;
  await B.select('.nl-center', 'spotU05c');
  await B.waitForFunction(() => document.querySelector('.nl-centerline')?.textContent.includes('以「合成谷歌站」') && document.querySelector('.nl-proxy'), { timeout: 15000 }).catch(() => {});
  const nG = await B.evaluate(() => ({ line: document.querySelector('.nl-centerline')?.textContent || '', names: [...document.querySelectorAll('.nl-name')].map((x) => x.textContent), osmBtn: !!document.querySelector('.nl-proxy-osm') }));
  await B.evaluate(() => [...document.querySelectorAll('.nl-cat')].find((x) => x.textContent.includes('廁所'))?.click());
  await B.waitForSelector('.nl-toilet-alt', { timeout: 15000 }).catch(() => {});
  const altG = await B.evaluate(() => document.querySelector('.nl-toilet-alt')?.textContent || '');
  const coN = mapsReqs.filter((r) => r.who === 'B' && r.op === 'coords').length - co0;
  yes(opt.some((x) => x.includes('合成谷歌站')) && nG.line === '以「合成谷歌站」為中心' && nG.names.some((x) => x.includes('合成停車場G')) && coN === 1,
    'U05c 找附近的選單有用 Google 加入的站；選它就取座標、找到附近的停車場', J({ opt, nG, coN }));
  yes(nG.names.length >= 1 && ov0 >= 1 && overHits === ov0 && !nG.osmBtn && altG.includes('用 Google 加入的'),
    'U05d 中心是 Google 的座標：一次都不送 OSM（前面目前位置送過）、沒有「回到地圖資料」；廁所講明原因', J({ ov0, overHits, osmBtn: nG.osmBtn, altG }));
  await go(B, 'home');
  await B.evaluate(async () => { await (await import('./js/store.js')).remove('spotU05c'); });
  await go(B, 'nearby');
  await B.waitForSelector('.nl-proxy', { timeout: 15000 }).catch(() => {});
  // U05b 多用了一次這趟的每分鐘額度（20 次），不清掉的話後面 U18 那一分鐘會撞到 429 minute（實測）——跟 U18 前清 mapsput 同一種做法
  await env.DB.prepare("DELETE FROM rl WHERE k LIKE 'mapsmin:%'").run();

  // ================= A 關閉 =================
  await go(A, 'home'); await go(A, 'settings');
  await wait(A, '.mp-off', 10000);
  await tap(A, '.mp-off');
  await A.waitForSelector('.mp-enable', { timeout: 10000 }).catch(() => {});
  const tA2 = await tripOf(A);
  yes(countMaps('A', (r) => r.method === 'DELETE') === 1 && !keyRow() && tA2.mapsShared === false && await A.evaluate(() => !!document.querySelector('.mp-enable')),
    'U06 按「關閉」：DELETE 一次、伺服器那一列刪了、旗標關了、卡上回到「開啟」', J({ del: countMaps('A', (r) => r.method === 'DELETE'), row: keyRow(), shared: tA2.mapsShared }));

  // U07 旅伴那台還沒同步到旗標：緊急求助送了、被回「沒開」→ 退回地圖資料、講原因、不空白
  await go(B, 'home'); await go(B, 'sos');
  await sleep(1500);
  const sB = await sosLoaded(B, false);
  yes(!sB.proxy && group(sB, '警察').names.some((n) => n.includes('合成警局OSM')) && group(sB, '醫院').names.some((n) => n.includes('合成醫院OSM')),
    'U07 共用已關、旅伴旗標還沒更新：緊急求助退回地圖資料，三類都有、不空白', J(sB.groups));

  // U08 Google 那邊壞了（上游 500）：緊急求助照樣是地圖資料、不空白
  await go(A, 'home'); await go(A, 'settings');
  await wait(A, '.mp-enable', 10000);
  await tap(A, '.mp-enable');
  await A.waitForSelector('.mp-off', { timeout: 15000 }).catch(() => {});
  yes(!!keyRow() && (await tripOf(A)).mapsShared === true, 'U08 前置：A 已有金鑰時按「開啟」一下就重新開了');
  upMode = 'fail';
  await go(A, 'home'); await go(A, 'sos');
  await sleep(1500);
  const sF = await sosLoaded(A, false);
  yes(!sF.proxy && group(sF, '警察').names.some((n) => n.includes('合成警局OSM')) && group(sF, '藥局').names.some((n) => n.includes('合成藥局OSM')),
    'U08 Google 回錯誤：緊急求助是地圖資料、不空白', J(sF.groups));

  // ================= 2026-12-09 Yolin 實機回報 #2：搜尋景點預設用 Google =================
  // U10 開行程者、共用開著：按「搜尋」就先問 Google（不用另外按鈕）、Google 的放最上面、依評論數排序；這一次沒有問免費地圖
  const findOn = async (page, q) => {
    await go(page, 'home'); await go(page, 'findspot?day=1');
    await page.waitForSelector('.fs-bar input', { timeout: 10000 });
    await sleep(300);                                                        // findspot 先問 mapsproxy 決定要不要用 Google
    await page.evaluate((v) => { const i = document.querySelector('.fs-bar input'); i.value = v; }, q);
    await tap(page, '.fs-bar button');
    await page.waitForFunction(() => !!document.querySelector('.fs-results .fs-row, .fs-results .empty, .fs-results .fs-gnote'), { timeout: 15000 }).catch(() => {});
    await sleep(300);
    return readFind(page);
  };
  const readFind = (page) => page.evaluate(() => ({
      names: [...document.querySelectorAll('.fs-results .fs-name')].map((x) => x.textContent),
      ghead: !!document.querySelector('.fs-results .fs-ghead'),
      note: document.querySelector('.fs-results .fs-gnote')?.textContent || '',
      gBtn: !!document.querySelector('.fs-results .fs-google'),
      osmBtn: !!document.querySelector('.fs-results .fs-osm'),
      why: document.querySelector('.fs-gwhy')?.textContent || '',
      meta: [...document.querySelectorAll('.fs-results .fs-grow .fs-meta')].map((x) => x.textContent),
    }));
  searchMode = 'ok';
  const sq0 = upCalls.filter((c) => c.url.endsWith('/places:searchText') && String(c.body.textQuery).includes('合成星野')).length;
  const geo0 = geoHits.length;
  const fA = await findOn(A, '合成星野');
  const sq1 = upCalls.filter((c) => c.url.endsWith('/places:searchText') && String(c.body.textQuery).includes('合成星野')).length;
  yes(fA.ghead && fA.names[0] === '合成星野度假村' && fA.names[1] === '合成北野學校' && sq1 - sq0 === 1,
    'U10 共用開著、開行程者：按搜尋就先問 Google、結果在最上面、評論多的排第一', J({ fA, up: sq1 - sq0 }));
  yes(fA.meta[0] && fA.meta[0].includes('★4.4') && fA.meta[1] && !fA.meta[1].includes('★'),
    'U10 Google 的列顯示 ★ 評分（取一位小數）；沒有評分的那列不寫 ★（不顯示 0）', J(fA.meta));
  yes(!fA.gBtn && fA.osmBtn && geoHits.length === geo0,
    'U10 預設走 Google 時不再有「用 Google 找」那顆鈕、改成「改用免費地圖找」；這一次沒有問免費地圖', J({ fA, geo: geoHits.length - geo0 }));

  // U22（2026-12-10 Yolin 11:34 第 5 點）：住宿表單「住哪裡」旁有「用 Google 找」（開行程者、共用開著）→ 一次 search、點一列填正式名稱與地址、存下 placeId
  await go(A, 'home'); await go(A, 'stays');
  await A.waitForSelector('.stay-add, .btn-primary', { timeout: 10000 }).catch(() => {});
  await A.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('加一間住宿'))?.click());
  await A.waitForSelector('.stay-google', { timeout: 8000 }).catch(() => {});
  const sq22 = countMaps('A', (r) => r.op === 'search');
  await A.evaluate(() => { const i = document.querySelector('.stay-form input[data-k="name"]'); i.value = '合成星野'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.stay-google')?.click(); });
  await A.waitForSelector('.stay-grow', { timeout: 10000 }).catch(() => {});
  const g22 = await A.evaluate(() => [...document.querySelectorAll('.stay-grow .fs-name')].map((x) => x.textContent));
  await A.evaluate(() => [...document.querySelectorAll('.stay-grow')].find((b) => b.textContent.includes('合成星野度假村'))?.click());
  await A.evaluate(() => {
    // 入住、退房是月曆按鈕＋隱藏欄（js/daterange.js datePickField）：設隱藏欄的值、發 change 就同步回表單
    const set = (k, v) => { const i = document.querySelector(`.stay-form input[data-k="${k}"]`); i.value = v; i.dispatchEvent(new Event('change', { bubbles: true })); };
    set('checkIn', '2031-01-01'); set('checkOut', '2031-01-03');
  });
  await sleep(1200);                                                     // 選了之後查座標（免費地圖）要一點時間
  const f22 = await A.evaluate(() => ({ name: document.querySelector('.stay-form input[data-k="name"]')?.value, addr: document.querySelector('.stay-form input[data-k="address"]')?.value }));
  await A.evaluate(() => document.querySelector('.stay-form button[type=submit]')?.click());
  await sleep(800);
  const r22 = await A.evaluate(async (tid) => { const s = await import('./js/store.js'); return s.exportRecords().filter((r) => r.type === 'stay' && r.tripId === tid).map((r) => ({ name: r.name, address: r.address, placeId: r.placeId, lat: r.lat, lng: r.lng })); }, TRIP);
  yes(countMaps('A', (r) => r.op === 'search') === sq22 + 1 && g22.includes('合成星野度假村') && f22.name === '合成星野度假村' && f22.addr === '合成市 2 號'
      && r22.some((x) => x.name === '合成星野度假村' && x.placeId === 'ChIJuiStar00002' && x.lat == null && x.lng == null),
    'U22 住宿「用 Google 找」：一次 search、點一列填正式名稱與地址、存下的住宿帶 placeId、不存座標（2026-12-11 起位置交給 Google 的 place ID，不再問免費地圖）', J({ search: countMaps('A', (r) => r.op === 'search') - sq22, g22, f22, r22 }));
  // U22b（2026-12-11 Yolin 定案「住宿的座標改用 Google」）：這間住宿的導航連結帶著 Google 的 place ID（Google 地圖照它定位）
  const u22b = await A.evaluate(async (tid) => {
    const { staysOf, stayMapUrl } = await import('./js/stays.js');
    const s = staysOf(tid).find((x) => x.name === '合成星野度假村');
    return s ? { dir: stayMapUrl(s, 'dir'), search: stayMapUrl(s, 'search'), plain: stayMapUrl({ name: '合成無 ID 旅館' }, 'dir') } : null;
  }, TRIP);
  yes(!!u22b && u22b.dir.includes('destination_place_id=ChIJuiStar00002') && u22b.dir.includes('destination=') && u22b.search.includes('query_place_id=ChIJuiStar00002')
      && !u22b.plain.includes('place_id'),
    'U22b 住宿的 Google 地圖連結帶 place ID（導航、查詢兩種；沒有 place ID 的照名稱查）', J(u22b));

  // U22c（Yolin 2026-12-17 第 4 點：「現在找飯店沒辦法用Google 查詢，但我猜可能是因為沒有用量了嗎？」）：今天額度用完時鈕還在、按了講明原因與幾點恢復
  await A.evaluate(async (tid) => { (await (await import('./js/mapsproxy.js')).live())._off.set(tid, 'quota'); }, TRIP);
  await go(A, 'home'); await go(A, 'stays');
  await A.waitForSelector('.stay-addbtn', { timeout: 10000 }).catch(() => {});   // 頁面還沒畫好就按會按空
  await A.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('加一間住宿'))?.click());
  await A.waitForSelector('.stay-google', { timeout: 8000 }).catch(() => {});
  const sq22c = countMaps('A', (r) => r.op === 'search');
  await A.evaluate(() => { const i = document.querySelector('.stay-form input[data-k="name"]'); if (!i) return; i.value = '合成星野'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('.stay-google')?.click(); });
  await A.waitForSelector('.stay-gwhy', { timeout: 8000 }).catch(() => {});
  const why22 = await A.evaluate(() => ({ btn: !!document.querySelector('.stay-google'), why: document.querySelector('.stay-gwhy')?.textContent || '' }));
  await A.evaluate(async (tid) => { (await (await import('./js/mapsproxy.js')).live())._off.delete(tid); }, TRIP);
  yes(why22.btn && why22.why.includes('次數用完了') && why22.why.includes('早上 8 點') && why22.why.includes('手動輸入') && !why22.why.includes('免費的地圖') && countMaps('A', (r) => r.op === 'search') === sq22c,
    'U22c 今天額度用完：住宿的「用 Google 找」還在、按了寫明次數用完與恢復時間、不送請求', J(why22));

  // U11 Google 失敗（上游 500）：退回免費地圖、講出原因、留一顆「用 Google 找」可以重試
  searchMode = 'fail';
  await findOn(A, '合成星野');
  // 免費地圖的列先出來、講原因那一句後到：等到那一句出來再讀（沒出來就照樣讀、照樣紅）
  await A.waitForFunction(() => document.querySelector('.fs-results .fs-gnote'), { timeout: 8000 }).catch(() => {});
  const fF = await readFind(A);
  yes(fF.note.includes('Google 查詢暫時不能用') && fF.names.includes('合成北野OSM') && fF.gBtn && geoHits.length > geo0,
    'U11 Google 搜尋失敗：退回免費地圖的結果、上面一句講原因、可以再按「用 Google 找」', J({ fF, geo: geoHits.length - geo0 }));
  searchMode = 'ok';

  // U12 旅伴（共用開著、沒有管理碼）：v1.104 起（Yolin 2026-12-10）按搜尋也先問 Google——送一次 search、不帶管理碼
  // 用一支新的旅伴手機（C）：B 在 U07 被回過「沒開」，這次畫面已記住「關了」，不是這裡要驗的情境
  const Cp = await phone('C', { mapsShared: true, createdByDevice: 'devOtherSynth' });
  const bq0 = countMaps('C');
  const fB = await findOn(Cp, '合成星野');
  const cq = mapsReqs.filter((r) => r.who === 'C' && r.op === 'search').map((r) => { try { return JSON.parse(r.body); } catch { return {}; } });
  yes(cq.length === 1 && !('owner' in cq[0]) && fB.ghead && fB.names[0] === '合成星野度假村' && !fB.why,
    'U12 旅伴搜尋景點：先問 Google（一次 search、不帶管理碼）、Google 的在最上面、沒有「為什麼用免費地圖」那句', J({ fB, cq, maps: countMaps('C') - bq0 }));
  // U16 旅伴從 Google 的列加入：存 googlePlaceId（Google 的 ID），placeId 不寫（placeId 只放景點庫編號，§0-9）
  const addG = await Cp.evaluate(() => {
    const row = [...document.querySelectorAll('.fs-results .fs-grow')].find((r) => r.querySelector('.fs-name')?.textContent === '合成星野度假村');
    const b = row && row.querySelector('.fs-add');
    if (!b) return false;
    b.click();
    const go = [...row.querySelectorAll('.fs-panel .btn')].find((x) => x.textContent.includes('加入'));
    if (!go) return false;
    go.click(); return true;
  });
  let madeG = null;
  for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
    madeG = await Cp.evaluate(async (tid) => {
      const s = await import('./js/store.js');
      const sp = s.spotsOf(tid).find((x) => x.name === '合成星野度假村');
      return sp ? { gp: sp.googlePlaceId, pid: sp.placeId === undefined ? '(沒有)' : sp.placeId, src: sp.source || '' } : null;
    }, TRIP);
    if (madeG) break; await sleep(200);
  }
  yes(addG && madeG && madeG.gp === 'ChIJuiStar00002' && madeG.pid === '(沒有)',
    'U16 旅伴從 Google 的列加入：存 googlePlaceId、placeId 不寫', J({ addG, madeG }));

  // U19 旅伴從 Google 的列加入一個景點庫也有的地方（小樽運河）：名字對到景點庫 → 存成景點庫那一筆（placeId＝景點庫編號、有任務），
  // Google 的 ID 另存 googlePlaceId——v1.103 以前這一步會把景點庫編號蓋成 Google 的 ID
  const fO = await findOn(Cp, '小樽運河');
  const addO = await Cp.evaluate(() => {
    const row = [...document.querySelectorAll('.fs-results .fs-grow')].find((r) => r.querySelector('.fs-name')?.textContent === '小樽運河');
    const b = row && row.querySelector('.fs-add');
    if (!b) return false;
    b.click();
    const go = [...row.querySelectorAll('.fs-panel .btn')].find((x) => x.textContent.includes('加入'));
    if (!go) return false;
    go.click(); return true;
  });
  let madeO = null;
  for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
    madeO = await Cp.evaluate(async (tid) => {
      const s = await import('./js/store.js');
      const sp = s.spotsOf(tid).find((x) => x.name === '小樽運河');
      return sp ? { src: sp.source || '', pid: sp.placeId, gp: sp.googlePlaceId || null, q: s.questsOf(sp.id).length } : null;
    }, TRIP);
    if (madeO && madeO.q > 0) break; await sleep(200);
  }
  yes(fO.ghead && addO && madeO && madeO.src === 'curated' && madeO.pid === 'sap-otaru' && madeO.gp === 'ChIJuiTest00001' && madeO.q > 0,
    'U19 Google 的列加入景點庫也有的地方：placeId 留景點庫編號、googlePlaceId 存 Google 的、有拍照任務', J({ ghead: fO.ghead, addO, madeO }));

  // U28 推薦景點（v1.108；SPEC_簡化排行程 §0-7、§11.3；Yolin 2026-12-11 09:25「做」）——旅伴 C 從找景點空白狀態的入口進去：
  // 打開不查、點一類才送一次 recommend（不帶管理碼、中心是那一站的座標）、名店（評論多）在前；切類別再切回來不重查；從列加入存 googlePlaceId
  await go(Cp, 'home'); await go(Cp, 'findspot');
  const recLink = await wait(Cp, '.fs-reclink', 10000);
  const rq0 = countMaps('C', (r) => r.op === 'recommend');
  await tap(Cp, '.fs-reclink');
  const recOpen = await wait(Cp, '.fs-rec .fs-rec-cats button', 5000);
  await sleep(300);
  const rq1 = countMaps('C', (r) => r.op === 'recommend');
  await tap(Cp, '.fs-rec-cats button[data-cat="cafe"]');
  await wait(Cp, '.fs-rec-list .fs-grow', 8000);
  const u28 = await Cp.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const sel = document.querySelector('.fs-rec-stop');
    const sp = s.spotsOf(tid).find((x) => x.id === sel?.value);
    return { names: [...document.querySelectorAll('.fs-rec-list .fs-grow .fs-name')].map((e) => e.textContent),
      meta: document.querySelector('.fs-rec-list .fs-grow .fs-meta')?.textContent || '',
      head: document.querySelector('.fs-rec-list .fs-ghead')?.textContent || '',
      cats: [...document.querySelectorAll('.fs-rec-cats button')].map((b) => b.textContent),
      center: sp ? { lat: sp.lat, lng: sp.lng } : null };
  }, TRIP);
  const rqs = mapsReqs.filter((r) => r.who === 'C' && r.op === 'recommend').map((r) => { try { return JSON.parse(r.body); } catch { return {}; } });
  const rb = rqs[rqs.length - 1] || {};
  yes(recLink && recOpen && rq1 === rq0 && rqs.length === rq0 + 1 && rb.args?.cat === 'cafe' && !('owner' in rb)
      && !!u28.center && rb.args.lat === u28.center.lat && rb.args.lng === u28.center.lng,
    'U28 推薦景點：空白狀態有入口、打開不查，點「咖啡」才送一次 recommend（旅伴不帶管理碼、中心是選的那一站）', J({ recLink, recOpen, before: rq1 - rq0, sent: rqs.length - rq0, rb, center: u28.center }));
  yes(u28.names[0] === '合成咖啡名店' && u28.names[1] === '合成咖啡小店' && u28.meta.includes('5200 則評論') && u28.meta.includes('★4.6')
      && u28.cats.join(',') === '景點,美食,咖啡,購物' && u28.head.includes('附近的咖啡'),
    'U28 推薦景點的清單：評論多的在前、顯示評分與評論數；類別只有景點、美食、咖啡、購物（沒有夜景）', J(u28));
  // U32b 推薦景點的每一列也有「🗺️ 地圖」：帶那一家的 place ID、開新分頁、在加入下面
  const u32b = await Cp.evaluate(() => [...document.querySelectorAll('.fs-rec-list .fs-grow')].map((r) => {
    const a = r.querySelector('.fs-gmap'), add = r.querySelector('.fs-add');
    let u = null; try { u = a ? new URL(a.href) : null; } catch { u = null; }
    const ra = a && a.getBoundingClientRect(), rd = add && add.getBoundingClientRect();
    return { name: r.querySelector('.fs-name')?.textContent || '', target: a?.getAttribute('target') || '', pid: u?.searchParams.get('query_place_id') || '', q: u?.searchParams.get('query') || '',
      h: ra ? Math.round(ra.height) : 0, under: !!(ra && rd) && ra.top >= rd.bottom - 1 };
  }));
  yes(u32b.length >= 2 && u32b.every((x) => x.target === '_blank' && x.pid.length >= 10 && x.q === x.name && x.h >= 44 && x.under) && new Set(u32b.map((x) => x.pid)).size === u32b.length,
    'U32b 推薦景點的每一列也有「🗺️ 地圖」：各帶自己那一家的 place ID、開新分頁、在加入下面', J(u32b));
  // U31 推薦景點的選擇區（2026-12-11 下午 Yolin「天數及分類太醜，天數多會很亂」）：天數是一個下拉（選項＝有座標景點的那幾天）、
  // 不再有一排天數膠囊；四個類別是一列等寬的分段鈕（同一列、寬度一樣、彼此不重疊、字不折行）；選中的只有「咖啡」一顆、
  // 底色跟沒選的不同，沒選的字是一般墨色（不是連結的藍）；天數、中心站、類別三塊上下不重疊。390 寬與 320 寬各量一次
  const u29m = () => Cp.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const daysWithPos = [...new Set(s.spotsOf(tid).filter((x) => x.lat != null && x.lng != null).map((x) => x.day || 1))].sort((a, b) => a - b);
    const daySel = document.querySelector('.fs-rec .fs-rec-day');
    const stop = document.querySelector('.fs-rec .fs-rec-stop');
    const row = document.querySelector('.fs-rec .fs-rec-cats');
    const bs = row ? [...row.querySelectorAll('button')] : [];
    const rs = bs.map((b) => b.getBoundingClientRect());
    const lines = bs.map((b) => { const r = document.createRange(); r.selectNodeContents(b); return [...r.getClientRects()].filter((q) => q.width > 0).length; });
    const ink = (() => { const e = document.createElement('span'); e.style.color = 'var(--text)'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; })();
    const on = bs.filter((b) => b.getAttribute('aria-checked') === 'true');
    const off = bs.filter((b) => b.getAttribute('aria-checked') !== 'true');
    const boxes = [daySel?.closest('label'), stop?.closest('label'), row].map((e) => (e ? e.getBoundingClientRect() : null));
    return {
      vw: innerWidth, isSelect: daySel?.tagName === 'SELECT', opts: daySel ? [...daySel.options].map((o) => o.textContent) : [], daysWithPos,
      chips: document.querySelectorAll('.fs-rec .fs-rec-days, .fs-rec-cats .chip, .fs-rec > button.chip').length, seg: !!row && row.classList.contains('seg'),
      n: bs.length, sameRow: rs.every((r) => Math.abs(r.top - rs[0].top) < 1), widths: rs.map((r) => Math.round(r.width)),
      apart: rs.every((r, i) => i === 0 || rs[i - 1].right <= r.left + 0.5), lines,
      on: on.map((b) => b.dataset.cat), onBg: on[0] ? getComputedStyle(on[0]).backgroundColor : '', offBg: off.map((b) => getComputedStyle(b).backgroundColor),
      offColor: off.map((b) => getComputedStyle(b).color), ink,
      stacked: boxes.every(Boolean) && boxes[0].bottom <= boxes[1].top + 0.5 && boxes[1].bottom <= boxes[2].top + 0.5,
    };
  }, TRIP);
  const u29ok = (m) => m.isSelect && m.opts.length === m.daysWithPos.length && m.opts.length > 0 && m.opts.every((t, i) => t.includes(`第 ${m.daysWithPos[i]} 天`))
    && m.chips === 0 && m.seg && m.n === 4 && m.sameRow && Math.max(...m.widths) - Math.min(...m.widths) <= 1 && m.apart && m.lines.every((k) => k === 1)
    && m.on.length === 1 && m.on[0] === 'cafe' && m.offBg.every((c) => c !== m.onBg) && m.offColor.every((c) => c === m.ink) && m.stacked;
  const u29a = await u29m();
  await Cp.setViewport({ width: 320, height: 700 });
  await sleep(300);
  const u29b = await u29m();
  await Cp.setViewport({ width: 390, height: 844 });
  await sleep(200);
  yes(u29ok(u29a) && u29ok(u29b) && u29b.vw === 320,
    'U31 推薦景點的選擇區：天數是下拉（沒有膠囊）、類別一列四格等寬不重疊不折行、選中的一顆底色不同、沒選的是墨色、三塊上下不重疊（390、320 寬）', J({ u29a, u29b }));
  await tap(Cp, '.fs-rec-cats button[data-cat="food"]');
  await wait(Cp, '.fs-rec-list .fs-grow', 8000);
  await sleep(300);
  await tap(Cp, '.fs-rec-cats button[data-cat="cafe"]');
  await sleep(500);
  const rq3 = countMaps('C', (r) => r.op === 'recommend');
  const back = await Cp.evaluate(() => [...document.querySelectorAll('.fs-rec-list .fs-grow .fs-name')].map((e) => e.textContent));
  const foot = await Cp.evaluate(() => document.querySelector('.fs-rec-foot')?.textContent || '');
  yes(rq3 === rq0 + 2 && back[0] === '合成咖啡名店' && foot.includes('用了 2 次'),
    'U28b 切到「美食」再切回「咖啡」：咖啡不重查（這次畫面的記憶體），總共兩次、畫面寫用了 2 次', J({ sent: rq3 - rq0, back, foot }));
  const addR = await Cp.evaluate(() => {
    const row = [...document.querySelectorAll('.fs-rec-list .fs-grow')].find((r) => r.querySelector('.fs-name')?.textContent === '合成咖啡名店');
    const b = row && row.querySelector('.fs-add');
    if (!b) return false;
    b.click();
    const go = [...row.querySelectorAll('.fs-panel .btn')].find((x) => x.textContent.includes('加入'));
    if (!go) return false;
    go.click(); return true;
  });
  let madeR = null;
  for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
    madeR = await Cp.evaluate(async (tid) => {
      const s = await import('./js/store.js');
      const sp = s.spotsOf(tid).find((x) => x.name === '合成咖啡名店');
      return sp ? { gp: sp.googlePlaceId || null } : null;
    }, TRIP);
    if (madeR) break; await sleep(200);
  }
  yes(addR && madeR && madeR.gp === 'ChIJuiRecB2002', 'U28c 從推薦的列加入：跟搜尋結果同一條路、存 googlePlaceId', J({ addR, madeR }));
  // 第二個入口：調整行程頁一顆「看推薦景點」→ 直接打開推薦（這時還沒點類別：不查）
  await go(Cp, 'home'); await go(Cp, 'plan');
  const planBtn = await wait(Cp, '.plan-rec', 8000);
  const rq4 = countMaps('C', (r) => r.op === 'recommend');
  await tap(Cp, '.plan-rec');
  const viaPlan = await wait(Cp, '.fs-rec .fs-rec-cats button', 8000);
  await sleep(300);
  yes(planBtn && viaPlan && countMaps('C', (r) => r.op === 'recommend') === rq4,
    'U28d 調整行程頁有「看推薦景點」：點了直接打開推薦、還沒點類別不查', J({ planBtn, viaPlan, sent: countMaps('C', (r) => r.op === 'recommend') - rq4 }));
  // 開行程者那台：recommend 帶管理碼（Worker 才不算成旅伴的 20 次）
  const ra0 = countMaps('A', (r) => r.op === 'recommend');
  const ownR = await A.evaluate(async (o) => { const mp = await (await import('./js/mapsproxy.js')).live(); const r = await mp.recommend(o.TRIP, 'sight', o.C.lat, o.C.lng); return { ok: r.ok, n: (r.results || []).length }; }, { TRIP, C });
  const ab = mapsReqs.filter((r) => r.who === 'A' && r.op === 'recommend').map((r) => { try { return JSON.parse(r.body); } catch { return {}; } }).pop() || {};
  yes(ownR.ok && ownR.n === 2 && countMaps('A', (r) => r.op === 'recommend') === ra0 + 1 && typeof ab.owner === 'string' && ab.owner.length > 8,
    'U28e 開行程者那台的 recommend 帶管理碼', J({ ownR, owner: typeof ab.owner }));
  // U31b 天數多的時候（前置：這趟有 3 天有座標的景點——這裡先放兩站到第 2、3 天，量完拿掉）：天數下拉的選項＝那 3 天、照順序，
  // 仍然只有一個下拉、只佔一列（不像以前的膠囊那樣折成好幾行）。從調整行程頁的「看推薦景點」同一條網址進（?rec=1），只打開、不點類別（不查）
  const extraIds = await Cp.evaluate(async (o) => {
    const s = await import('./js/store.js'); const { uuid } = await import('./js/ids.js');
    const ids = [uuid(), uuid()];
    await s.put({ id: ids[0], type: 'spot', tripId: o.TRIP, name: '合成第二天', day: 2, order: 50, lat: o.C.lat + 0.01, lng: o.C.lng });
    await s.put({ id: ids[1], type: 'spot', tripId: o.TRIP, name: '合成第三天', day: 3, order: 51, lat: o.C.lat + 0.02, lng: o.C.lng });
    return ids;
  }, { TRIP, C });
  await go(Cp, 'home'); await go(Cp, 'findspot?rec=1');
  // 上一頁（U28d 打開的那一份）也有同一個下拉：新的一頁還沒換上來時一等就中，接著量就量到換頁的空檔（2026-12-23 電腦忙的時候紅過）。
  // 所以反覆量到天數對了為止；等滿 8 秒還不對就拿最後一次的去比，照樣紅
  const read31b = () => Cp.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const daysWithPos = [...new Set(s.spotsOf(tid).filter((x) => x.lat != null && x.lng != null).map((x) => x.day || 1))].sort((a, b) => a - b);
    const sel = document.querySelectorAll('.fs-rec .fs-rec-day');
    const lab = sel[0] && sel[0].closest('label'), fld = sel[0] && sel[0].getBoundingClientRect();
    return { daysWithPos, n: sel.length, opts: sel[0] ? [...sel[0].options].map((o) => o.textContent) : [], h: fld ? Math.round(fld.height) : 0,
      oneRow: !!lab && [...lab.children].every((c) => c.getBoundingClientRect().height < 80) };
  }, TRIP);
  let u31b = await read31b();
  for (const t0 = Date.now(); u31b.opts.length !== u31b.daysWithPos.length && Date.now() - t0 < 8000;) { await sleep(150); u31b = await read31b(); }
  await Cp.evaluate(async (ids) => { const s = await import('./js/store.js'); for (const id of ids) await s.remove(id); }, extraIds);
  yes(u31b.daysWithPos.length >= 3 && u31b.n === 1 && u31b.opts.length === u31b.daysWithPos.length && u31b.opts.every((t, i) => t.startsWith(`第 ${u31b.daysWithPos[i]} 天`)) && u31b.oneRow,
    'U31b 天數多（3 天有景點）：天數仍是一個下拉、選項就是那幾天、照順序、只佔一列', J(u31b));
  // U30（2026-12-11 Yolin 實機：北海道神宮被標到旭川的美術館）：從 Google 的列加入時，免費地圖第一筆是別的市（比較近）、
  // 第二筆才是 Google 地址那個市 → 存第二筆的座標；Google 地址的市在免費地圖一筆都沒有（合成神宮二）→ 這站沒有座標，不拿別市那筆湊
  const addOne = async (q, nm) => {
    await findOn(Cp, q);
    const ok = await Cp.evaluate((n) => {
      const row = [...document.querySelectorAll('.fs-results .fs-grow')].find((r) => r.querySelector('.fs-name')?.textContent === n);
      const b = row && row.querySelector('.fs-add'); if (!b) return false; b.click();
      const go = [...row.querySelectorAll('.fs-panel .btn')].find((x) => x.textContent.includes('加入')); if (!go) return false; go.click(); return true;
    }, nm);
    let sp = null;
    for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
      sp = await Cp.evaluate(async (o) => { const s = await import('./js/store.js'); const x = s.spotsOf(o.tid).find((y) => y.name === o.nm); return x ? { lat: x.lat ?? null, lng: x.lng ?? null, gp: x.googlePlaceId || '' } : null; }, { tid: TRIP, nm });
      if (sp) break; await sleep(200);
    }
    return { ok, sp };
  };
  // v1.114（第 6 點）：有開 Google 的行程（這一趟開了共用），Google 加入的景點**不再**拿名字去免費地圖查座標（條款 3.2.3(a)(c)），
  // 只存 place ID；畫面只說一句「已加入『某某』」。原本 U30 守的「挑對的市」那條路只剩沒開 Google 的行程會走（那種行程沒有 Google 的列）。
  const g30a = geoHits.length;
  const u30 = await addOne('合成神宮', '合成神宮');
  const q30 = geoHits.slice(g30a).map((x) => x.q);
  // 等提示換成這一站的再讀（2026-12-23）：資料一進記憶體 addOne 就回來了，提示要等寫進手機才出現（晚 4～8 ms），太早讀會讀到上一句
  await Cp.waitForFunction(() => (document.getElementById('toast')?.textContent || '').includes('合成神宮'), { timeout: 3000 }).catch(() => {});
  const t30 = await Cp.evaluate(() => document.getElementById('toast')?.textContent || '');
  yes(u30.ok && u30.sp && u30.sp.lat == null && u30.sp.gp && !q30.some((q) => q.includes('合成神宮')) && t30 === '已加入「合成神宮」',
    'U30 有開 Google 的行程：Google 加入的景點不拿名字去查免費地圖、只存 place ID，畫面只說「已加入『合成神宮』」', J({ ...u30, q30, t30 }));
  const u30b = await addOne('合成神宮二', '合成神宮二');
  yes(u30b.ok && u30b.sp && u30b.sp.lat == null && u30b.sp.gp === 'ChIJuiShrine002',
    'U30b Google 地址的市在免費地圖的候選裡都沒有：這站沒有座標（存 place ID），不拿別市那筆湊', J(u30b));

  // U17 旅伴今天 20 次用完（Worker 回 429 mate）：退回免費地圖、講出是「你今天的 20 次」；這次畫面之後的搜尋不再先問 Google
  // （直接在假 D1 預置這支手機的旅伴計數：連按 21 次會先撞到每分鐘 20 次那一層）
  const devC = cq[0] && cq[0].deviceId;
  db.prepare('INSERT INTO rl (k, n, win) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET n = excluded.n, win = excluded.win')
    .run('mapsmate:' + G + '|' + TRIP + '|' + devC, 20, Math.floor(Date.now() / 86400000));
  const sC0 = countMaps('C', (r) => r.op === 'search');
  const fM = await findOn(Cp, '合成星野');
  const sC1 = countMaps('C', (r) => r.op === 'search');
  // 同一個畫面再搜一次（findOn 會重開頁面＝新的一次畫面，所以這裡直接在同一頁按）
  await Cp.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '合成星野二'; });
  await tap(Cp, '.fs-bar button');
  await sleep(1200);
  const sC2 = countMaps('C', (r) => r.op === 'search');
  yes(!!devC && sC1 - sC0 === 1 && fM.note.includes('旅伴每人每天 20 次') && fM.names.includes('合成北野OSM') && !fM.ghead,
    'U17 旅伴 20 次用完：送了一次、被擋，退回免費地圖並講明是旅伴每人每天 20 次', J({ fM, sent: sC1 - sC0, devC: !!devC }));
  const note2 = await Cp.evaluate(() => document.querySelector('.fs-results .fs-gnote')?.textContent || '');
  yes(sC2 === sC1 && note2.includes('旅伴每人每天 20 次'), 'U17 被旅伴上限擋下之後，再搜尋不再送 search（零請求），照樣講明原因', J({ sC1, sC2, note2 }));


  // ================= 貼上金鑰 =================
  // U13（v1.135.0，Yolin 2026-12-17：「請回復成按下按鈕後跑出貼上的視窗以及貼上按鈕」）：按「更換」（沒金鑰時是「＋ 貼上」，同一支 pasteKey）
  // → 馬上開視窗、輸入框是空的、什麼都還沒存 → 按「📋 貼上」填進去 → 按儲存才測試並存好
  await A.browserContext().overridePermissions(ORIGIN, ['geolocation', 'clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  await go(A, 'home'); await go(A, 'settings');
  await wait(A, '.mp-off', 10000);
  const pressPaste = async (clipText) => {
    await A.bringToFront();
    await A.evaluate((v) => navigator.clipboard.writeText(v), clipText);
    await A.evaluate(() => {
      const row = [...document.querySelectorAll('.setting-row')].find((r) => r.textContent.includes('Google 金鑰'));
      (row ? row.querySelector('button') : [...document.querySelectorAll('button')].find((b) => b.textContent.includes('貼上 Google 金鑰'))).click();
    });
  };
  const KEY2 = 'AI' + 'za' + rand(35);                                     // 換一把，才分得出「真的存了」
  const putB = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  const tripKey = () => A.evaluate(async (t) => ((await (await import('./js/aikeys.js')).getTripKey(t)) || {}).mapsKey || '', TRIP);
  const inModal = () => A.evaluate(() => ({ modal: !!document.querySelector('.modal-card'), val: document.querySelector('.modal-card input')?.value || '', btns: [...document.querySelectorAll('.modal-card .paste-btn')].length, status: document.querySelector('.modal-card .paste-status')?.textContent || '' }));
  const clickPaste = async () => { await A.evaluate(() => document.querySelector('.modal-card .paste-btn')?.click()); await A.waitForFunction(() => document.querySelector('.modal-card input')?.value, { timeout: 5000 }).catch(() => {}); };
  await pressPaste(KEY2);
  await A.waitForSelector('.modal-card .paste-btn', { timeout: 5000 }).catch(() => {});
  await sleep(600);
  const o1 = await inModal(), keyB = await tripKey();
  await clickPaste();
  const o2 = await inModal(), keyM = await tripKey();
  yes(o1.modal && o1.btns === 1 && o1.val === '' && o2.val === KEY2 && o2.status.includes('已貼上') && keyB !== KEY2 && keyM !== KEY2,
    'U13 按「更換」開貼上視窗（空的、有「貼上」）；按「貼上」把剪貼簿填進去；還沒按儲存就不存', J({ o1, o2: { same: o2.val === KEY2, status: o2.status } }));
  await A.evaluate(() => document.querySelector('.modal-card .btn-primary')?.click());
  let saved1 = null;
  for (const t0 = Date.now(); Date.now() - t0 < 8000;) {
    saved1 = await A.evaluate(async (t) => ((await (await import('./js/aikeys.js')).getTripKey(t)) || {}).mapsKey || '', TRIP);
    if (saved1 === KEY2) break; await sleep(200);
  }
  await sleep(600);
  const p1 = await A.evaluate(() => ({ modal: !!document.querySelector('.modal-card') }));
  const putA = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  yes(saved1 === KEY2 && !p1.modal && putA === putB + 1,
    'U13 按儲存：測試並存好、視窗關掉；這趟正在共用，伺服器那一份也跟著換（PUT 一次）', J({ same: saved1 === KEY2, ...p1, put: putA - putB }));
  await pressPaste('不是金鑰的一段字');
  await A.waitForSelector('.modal-card .paste-btn', { timeout: 5000 }).catch(() => {});
  await clickPaste();
  await A.evaluate(() => document.querySelector('.modal-card .btn-primary')?.click());
  await sleep(600);
  const p2 = await A.evaluate(() => ({ toast: document.getElementById('toast')?.textContent || '', modal: !!document.querySelector('.modal-card') }));
  yes(p2.toast.includes('不像 Google 金鑰') && !p2.modal && (await tripKey()) === KEY2,
    'U13 貼上的不是金鑰：講明不像金鑰、原本那一把不動', J(p2));

  // U14（2026-12-10 簡化排行程 §0-11）：預設走 Google 時，景點庫也有的那一塊講明「會自動出拍照任務」；
  // 從那一塊加入 → 用景點庫那一筆（source curated、placeId＝景點庫 id、有任務），不靠名字再比一次
  await A.evaluate(() => document.querySelector('.modal-actions .btn')?.click());
  searchMode = 'ok';
  const fC = await findOn(A, '小樽運河');
  const curHead = await A.evaluate(() => document.querySelector('.fs-results .fs-curhead')?.textContent || '');
  // U24（2026-12-10 12:16 定案順序 6）：Google 也找到同名的「小樽運河」→ 景點庫那筆（有「📸 有任務」貼紙）排在 Google 結果前面
  const u24 = await A.evaluate(() => {
    const rows = [...document.querySelectorAll('.fs-results .fs-row')];
    const first = rows[0];
    return { firstGoogle: first ? first.classList.contains('fs-grow') : null, firstName: first?.querySelector('.fs-name')?.textContent || '', tag: !!first?.querySelector('.fs-quest'),
      top: !!document.querySelector('.fs-results .fs-curtop'), gAfter: rows.findIndex((r) => r.classList.contains('fs-grow')) };
  });
  yes(u24.firstGoogle === false && u24.firstName === '小樽運河' && u24.tag && u24.top && u24.gAfter > 0,
    'U24 同名結果：景點庫的小樽運河（「📸 有任務」）排在 Google 結果前面', J(u24));
  // U32（2026-12-11 Yolin「每一個景點新增一個按鈕可以跳轉到Google map…看照片和評論」）：搜尋結果的每一列都有「🗺️ 地圖」、
  // 在「＋ 加入」下面（同一欄、不擠店名）、點擊區至少 44px、開新分頁；Google 的列帶 query_place_id＝那一家的 place ID，
  // 景點庫的列沒有 place ID、用「名稱＋地區」當搜尋字。點下去：開出的新分頁就是那個網址、這一頁的清單原封不動、沒有再查 Google
  const u32m = () => A.evaluate(() => [...document.querySelectorAll('.fs-results .fs-row')].map((r) => {
    const a = r.querySelector('.fs-gmap'), add = r.querySelector('.fs-add'), nm = r.querySelector('.fs-name');
    const ra = a && a.getBoundingClientRect(), rd = add && add.getBoundingClientRect(), rn = nm && nm.getBoundingClientRect();
    let u = null; try { u = a ? new URL(a.href) : null; } catch { u = null; }
    return { g: r.classList.contains('fs-grow'), name: nm?.textContent || '', has: !!a, tag: a?.tagName || '', target: a?.getAttribute('target') || '', rel: a?.getAttribute('rel') || '',
      host: u ? u.host + u.pathname : '', api: u?.searchParams.get('api') || '', q: u?.searchParams.get('query') || '', pid: u?.searchParams.get('query_place_id'),
      h: ra ? Math.round(ra.height) : 0, under: !!(ra && rd) && ra.top >= rd.bottom - 1 && Math.abs(ra.left - rd.left) < 2 && Math.abs(ra.width - rd.width) < 2,
      apart: !!(ra && rn) && ra.left >= rn.right - 1, oneLine: !!a && a.getBoundingClientRect().height < 60 && a.scrollWidth <= a.clientWidth + 1 };
  }));
  const u32 = await u32m();
  const gRows = u32.filter((x) => x.g), cRows = u32.filter((x) => !x.g);
  const okRow = (x) => x.has && x.tag === 'A' && x.target === '_blank' && x.rel.includes('noopener') && x.host === 'www.google.com/maps/search/' && x.api === '1' && x.h >= 44 && x.under && x.apart && x.oneLine;
  yes(u32.length >= 2 && gRows.length >= 1 && cRows.length >= 1 && u32.every(okRow)
      && gRows.every((x) => typeof x.pid === 'string' && x.pid.length >= 10 && x.q === x.name)
      && cRows.every((x) => x.pid === null && x.q.startsWith(x.name) && x.q.length > x.name.length),
    'U32 搜尋結果每一列都有「🗺️ 地圖」：在加入下面、≥44px、開新分頁；Google 的帶 place ID、景點庫的用名稱＋地區', J(u32));
  // 320 寬：兩顆照樣直排、店名沒被擠掉（店名那一欄至少 120px）、按鈕字不折行
  await A.setViewport({ width: 320, height: 700 });
  await sleep(300);
  const u32n = await A.evaluate(() => [...document.querySelectorAll('.fs-results .fs-row')].map((r) => Math.round(r.querySelector('.fs-main').getBoundingClientRect().width)));
  const u32s = await u32m();
  await A.setViewport({ width: 390, height: 844 });
  yes(u32s.length === u32.length && u32s.every(okRow) && u32n.every((w) => w >= 120),
    'U32 320 寬：每列的「🗺️ 地圖」照樣在加入下面、≥44px、不折行，店名那欄 ≥120px', J({ u32n, u32s }));
  // 點第一個 Google 列的「🗺️ 地圖」：新分頁的網址＝那顆的 href；原分頁清單還在（列數、店名一樣）、沒有多送一次 Google 搜尋
  const u32up0 = upCalls.filter((c) => c.url.endsWith('/places:searchText')).length;
  const u32href = await A.evaluate(() => document.querySelector('.fs-results .fs-grow .fs-gmap')?.href || '');
  const newTab = new Promise((res) => { const f = (t) => { if (t.type() === 'page' && t.url().includes('google.com/maps')) { browser.off('targetcreated', f); res(t); } }; browser.on('targetcreated', f); setTimeout(() => res(null), 8000); });
  // 沒有 target=_blank 就不點：點了會把這一頁換成 Google 地圖（測試裡解析不到、整頁壞掉，後面的項目全跑不了）——那時這一條直接紅
  await A.evaluate(() => { const a = document.querySelector('.fs-results .fs-grow .fs-gmap'); if (a && a.getAttribute('target') === '_blank') a.click(); });
  const tab = await newTab;
  const tabUrl = tab ? tab.url() : '';
  if (tab) { try { const tp = await tab.page(); await tp?.close(); } catch {} }
  await A.bringToFront(); await sleep(400);
  const u32after = await A.evaluate(() => ({ hash: location.hash, names: [...document.querySelectorAll('.fs-results .fs-name')].map((x) => x.textContent) }));
  yes(!!u32href && tabUrl === u32href && u32after.names.join('|') === u32.map((x) => x.name).join('|') && u32after.hash.includes('findspot')
      && upCalls.filter((c) => c.url.endsWith('/places:searchText')).length === u32up0,
    'U32 點「🗺️ 地圖」：開出的新分頁就是那個 Google 地圖網址；回來清單原封不動、沒有再查 Google', J({ u32href, tabUrl, u32after, extra: upCalls.filter((c) => c.url.endsWith('/places:searchText')).length - u32up0 }));
  yes(fC.ghead && curHead.includes('拍照任務') && fC.names.filter((n) => n === '小樽運河').length >= 2,
    'U14 Google 結果下面有「景點資料庫也有（…會自動出拍照任務）」那一塊、裡面有小樽運河', J({ fC, curHead }));
  const addC = await A.evaluate(() => {
    const row = [...document.querySelectorAll('.fs-results .fs-row')].find((r) => !r.classList.contains('fs-grow') && r.querySelector('.fs-name')?.textContent === '小樽運河');
    const b = row && row.querySelector('.fs-add');
    if (!b) return false;
    b.click();
    const go = [...row.querySelectorAll('.fs-panel .btn')].find((x) => x.textContent.includes('加入'));
    if (!go) return false;
    go.click(); return true;
  });
  let madeC = null;
  for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
    madeC = await A.evaluate(async (tid) => {
      const s = await import('./js/store.js');
      const sp = s.spotsOf(tid).find((x) => x.name === '小樽運河');
      return sp ? { id: sp.id, src: sp.source, pid: sp.placeId, gp: sp.googlePlaceId || null, q: s.questsOf(sp.id).length, mi: sp.matchInput === undefined ? '(沒有)' : sp.matchInput } : null;
    }, TRIP);
    if (madeC && madeC.q > 0) break; await sleep(200);   // 景點先存、任務後存：等到任務也寫進去
  }
  yes(addC && madeC && madeC.src === 'curated' && madeC.pid === 'sap-otaru' && madeC.q > 0,
    'U14 從景點資料庫那一塊加入小樽運河：存成景點庫那一筆（placeId sap-otaru）、有拍照任務', J({ addC, madeC }));
  // 帶景點庫 id 進去＝跟階層選擇同一條路，沒有拿名字再比一次 → matchInput 是 null（名字比對才會留下送去比對的那串字）
  yes(madeC && madeC.mi === null, 'U14 這一筆不是靠名字比對來的（matchInput＝null，跟階層選擇一樣）', J(madeC));

  // U34（v1.131.0；Yolin 2026-12-16 實機：這樣加的站在 Google 路線圖上「沒有位置」）：排在 Google 結果前面的景點庫那一筆，
  // 加入時一併帶上同名那筆 Google 結果的地點代號（有開 Google 的行程，地圖只認它）
  yes(madeC && madeC.gp === 'ChIJuiTest00001' && madeC.pid === 'sap-otaru' && madeC.q > 0,
    'U34 從「資料庫也有」加入同名的小樽運河：也帶上 Google 那一筆的地點代號（路線圖才畫得出來），景點庫編號與任務照舊', J(madeC));
  // U18 要的是「還沒有 Google 地點的景點庫景點」（v1.131.0 以前加的站就是這樣）：把剛剛帶上的那個拿掉，回到舊資料的樣子
  if (madeC && madeC.id) await A.evaluate(async (id) => { const s = await import('./js/store.js'); await s.patch(id, { googlePlaceId: '' }); }, madeC.id);

  // U18 P1「幫景點配 Google 地點」：景點庫的景點也列進來配；存進 googlePlaceId，景點庫編號 placeId 原樣不動（§0-9）
  await go(A, 'home'); await go(A, 'settings');
  const hasResolve = await wait(A, '.mp-resolve', 10000);
  await tap(A, '.mp-resolve');
  const dlg = await wait(A, '.modal-card .gp-opts', 10000);
  const rows = await A.evaluate(() => [...document.querySelectorAll('.modal-card .gp-row .form-label')].map((x) => x.textContent));
  // U35（v1.132.0；Yolin 2026-12-16 實機截圖：下拉被擠成空框、像沒有資料）：每一站的候選直接攤開成按鈕、看得到店名，
  // 每顆至少 200px 寬、44px 高、字沒被裁；每一站剛好一顆打勾（預選的那間）、最後一顆是「不配」；整個清單沒有橫向溢出
  const u35 = await A.evaluate(() => {
    const card = document.querySelector('.modal-card');
    const groups = [...card.querySelectorAll('.gp-row')].map((r) => {
      const bs = [...r.querySelectorAll('.gp-opt')];
      return { n: bs.length, on: bs.filter((b) => b.classList.contains('on') && b.getAttribute('aria-checked') === 'true').length,
        onPid: bs.find((b) => b.classList.contains('on'))?.dataset.pid ?? null, last: bs[bs.length - 1]?.querySelector('.gp-name')?.textContent || '',
        names: bs.map((b) => b.querySelector('.gp-name')?.textContent || ''),
        minW: Math.min(...bs.map((b) => Math.round(b.getBoundingClientRect().width))), minH: Math.min(...bs.map((b) => Math.round(b.getBoundingClientRect().height))),
        clipped: bs.some((b) => b.scrollWidth > b.clientWidth + 1) };
    });
    return { groups, sel: card.querySelectorAll('select').length, over: card.scrollWidth > card.clientWidth + 1 };
  });
  yes(u35.groups.length >= 1 && u35.sel === 0 && !u35.over
      && u35.groups.every((g) => g.n >= 2 && g.on === 1 && g.onPid && g.last === '不配' && g.names.every((x) => x) && g.minW >= 200 && g.minH >= 44 && !g.clipped),
    'U35 確認 Google 地點：候選攤開成看得到店名的按鈕（≥200px 寬、≥44px 高、不裁字），每站預選一間、最後一顆是「不配」，沒有下拉', J(u35));
  // 點「不配」→ 那一站改成只有「不配」打勾；再點回第一間 → 換回來（後面 U18 存的就是這一間）
  const u35b = await A.evaluate(() => {
    const r = [...document.querySelectorAll('.modal-card .gp-row')].find((x) => x.querySelector('.form-label')?.textContent.includes('小樽運河'));
    if (!r) return null;
    const bs = [...r.querySelectorAll('.gp-opt')];
    const st = () => bs.map((b) => b.classList.contains('on'));
    bs[bs.length - 1].click(); const none = st();
    bs[0].click(); const first = st();
    return { none, first };
  });
  yes(u35b && u35b.none.filter(Boolean).length === 1 && u35b.none[u35b.none.length - 1] && u35b.first.filter(Boolean).length === 1 && u35b.first[0],
    'U35 點「不配」只剩它打勾，再點第一間換回來（一次只選一個）', J(u35b));
  await A.evaluate(() => [...document.querySelectorAll('.modal-actions .btn')].find((b) => b.textContent.includes('存起來'))?.click());
  let otaru = null;
  for (const t0 = Date.now(); Date.now() - t0 < 8000;) {
    otaru = await A.evaluate(async (tid) => {
      const st = await import('./js/store.js');
      const sp = st.spotsOf(tid).find((x) => x.name === '小樽運河');
      return sp ? { pid: sp.placeId, gp: sp.googlePlaceId || null } : null;
    }, TRIP);
    if (otaru && otaru.gp) break; await sleep(200);
  }
  yes(hasResolve && dlg && rows.some((x) => x.includes('小樽運河')), 'U18 P1 待配清單列出景點庫的景點（以前看 placeId 有沒有值，景點庫的從來不會列進來）', J({ errs: mapsReqs.filter((r) => r.err).slice(-3).map((r) => r.who + ' ' + r.op + ' ' + r.status + ' ' + r.err), hasResolve, dlg, rows }));
  yes(otaru && otaru.gp === 'ChIJuiTest00001' && otaru.pid === 'sap-otaru', 'U18 P1 存進 googlePlaceId、景點庫編號 placeId 不動', J(otaru));

  // U36（v1.132.0；Yolin 2026-12-16 選 B）：有開 Google 的行程，景點設定頁沒有「地圖位置」那一塊（查位置／貼座標／清除位置）——
  // 那裡查到的座標 Google 路線圖不會用；配地點統一走旅程設定。頁面其他部分照常（有「儲存」）。沒開 Google 的行程照舊有三顆：geotest 在驗。
  const sid36 = await A.evaluate(async (tid) => { const st = await import('./js/store.js'); return st.spotsOf(tid).find((x) => x.name === '小樽運河')?.id || ''; }, TRIP);
  await go(A, 'spot/' + sid36);
  await A.waitForFunction(() => [...document.querySelectorAll('.page.form button')].some((b) => b.textContent.trim() === '儲存'), { timeout: 8000 }).catch(() => {});
  const u36 = await A.evaluate(() => ({
    hash: location.hash,
    save: [...document.querySelectorAll('.page.form button')].some((b) => b.textContent.trim() === '儲存'),
    labels: [...document.querySelectorAll('.page.form .form-label')].map((x) => x.textContent.trim()),
    btns: [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((x) => /查位置|貼座標|清除位置/.test(x)),
    hint: [...document.querySelectorAll('.form-hint')].map((x) => x.textContent).filter((x) => x.includes('位置')),
  }));
  yes(!!sid36 && u36.hash.includes('/spot/') && u36.save && u36.labels.includes('停留多久') && !u36.labels.includes('地圖位置') && u36.btns.length === 0 && u36.hint.length === 0,
    'U36 有開 Google 的行程：景點設定沒有「地圖位置」那一塊（查位置／貼座標／清除位置都不在），其餘照常', J(u36));
  await go(A, 'home');

  // U15（v1.103，SPEC_簡化排行程 §13-1）：開這趟的手機有 Google 金鑰（裝置金鑰）、這趟還沒開共用 →
  // 找景點有一顆「用這支手機的 Google 金鑰為這趟開啟」；**不按就不上傳**，按了才 PUT /maps/key、共用開起來、之後搜尋先問 Google。
  // 對照：這趟不是這支手機開的 → 沒有那顆鈕（旅伴不能拿自己的金鑰替別人的行程開）。
  // 同一個群組每分鐘最多 3 次 PUT（mapsput）：U02、U08、U13（換金鑰＝重新 PUT）已經用掉，這裡清掉那一格，量的才是 U15 自己
  db.prepare("DELETE FROM rl WHERE k LIKE 'mapsput:%'").run();
  const D = await phone('D');
  const seed2 = (by) => D.evaluate(async (o) => {
    const s = await import('./js/store.js');
    const ak = await import('./js/aikeys.js');
    const { myDeviceId } = await import('./js/identity.js');
    await ak.setDeviceKey({ mapsKey: o.KEY });
    const ex = s.get(o.TRIP2);
    await s.put({ ...(ex || {}), id: o.TRIP2, type: 'trip', groupId: o.G, title: '合成行程二', region: '', allowWiki: false,
      mapsShared: false, createdByDevice: o.by === 'me' ? myDeviceId() : o.by });
    return { dev: myDeviceId(), tripKey: await ak.getMapsKey(o.TRIP2) };
  }, { KEY, TRIP2, G, by });
  const goFind2 = async () => {
    await D.evaluate(() => { location.hash = '#/'; });
    await sleep(300);
    await D.evaluate((t) => { location.hash = `#/trip/${t}/findspot?day=1`; }, TRIP2);
    await D.waitForSelector('.fs-bar input', { timeout: 10000 });
    await sleep(1200);
    return D.evaluate(() => ({
      btn: document.querySelector('.fs-genable')?.textContent || '',
      hint: document.querySelector('.fs-hint, .page .form-hint')?.textContent || '',
      why: document.querySelector('.fs-gwhy')?.textContent || '',
    }));
  };
  await seed2('devOtherSynth');
  const d0 = await goFind2();
  const put0 = countMaps('D', (r) => r.method === 'PUT' && r.path === '/maps/key');
  yes(!d0.btn && put0 === 0 && !keyRow2(),
    'U15 對照：這趟不是這支手機開的（就算這支有金鑰）→ 沒有「為這趟開啟」、沒有上傳', J({ d0, put0, row: !!keyRow2() }));
  const sd = await seed2('me');
  const d1 = await goFind2();
  const put1 = countMaps('D', (r) => r.method === 'PUT' && r.path === '/maps/key');
  yes(d1.btn.includes('為這趟開啟') && d1.why.includes('用的是免費地圖') && put1 === 0 && !keyRow2() && !sd.tripKey,
    'U15 這趟是這支手機開的、有裝置金鑰、還沒共用：講明現在用的是免費地圖、有「用這支手機的 Google 金鑰為這趟開啟」；還沒按就沒有上傳、這趟也還沒存金鑰', J({ d1, put1, row: !!keyRow2(), tripKey: !!sd.tripKey }));
  await tap(D, '.fs-genable');
  await D.waitForFunction(() => !document.querySelector('.fs-genable'), { timeout: 15000 }).catch(() => {});
  await sleep(500);
  const d2 = await D.evaluate(async (o) => {
    const s = await import('./js/store.js');
    const ak = await import('./js/aikeys.js');
    return { btn: !!document.querySelector('.fs-genable'), shared: s.get(o.TRIP2).mapsShared,
      keySame: (await ak.getMapsKey(o.TRIP2)) === o.KEY, why: document.querySelector('.fs-gwhy')?.textContent || '' };
  }, { TRIP2, KEY });
  const put2 = countMaps('D', (r) => r.method === 'PUT' && r.path === '/maps/key');
  yes(!d2.btn && put2 === 1 && keyRow2() && keyRow2().cap_day === 300 && d2.shared === true && d2.keySame && !d2.why,
    'U15 按了：PUT 一次、伺服器有這趟那一列（上限 300）、行程 mapsShared 開了、這趟存的金鑰就是這支手機的、「為什麼用免費地圖」那句拿掉', J({ d2, put2, row: keyRow2() }));
  searchMode = 'ok';
  const sq2 = countMaps('D', (r) => r.op === 'search');
  await D.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '小樽運河'; document.querySelector('.fs-bar button').click(); });
  await D.waitForFunction(() => document.querySelector('.fs-results .fs-grow'), { timeout: 15000 }).catch(() => {});
  yes(countMaps('D', (r) => r.op === 'search') === sq2 + 1 && await D.evaluate(() => !!document.querySelector('.fs-results .fs-grow')),
    'U15 開了之後按搜尋就先問 Google（一次 search、結果有 Google 那幾列），不用離開找景點', J({ search: countMaps('D', (r) => r.op === 'search') - sq2 }));

  // U20（2026-12-10 Yolin 實機）：A 在 U13 貼過 KEY2 → 這支手機記成預設；從建行程頁建一趟新的，那一趟自動有同一把（只在本機，不上傳）。
  // 之後在設定頁清掉 TRIP 的 Google 金鑰 → 預設也跟著拿掉，不會清了下一趟又自己冒出來
  const put20 = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  await A.evaluate(() => { location.hash = '#/'; });
  await sleep(300);
  await A.evaluate(() => { location.hash = '#/new'; });
  await A.waitForSelector('.form-field input', { timeout: 10000 });
  // v1.103.5 起有 Google 金鑰就建好自動開全行程共用（U21 驗）；這時同步請求還是 503、這趟推不上 D1，共用會沒開成——U20 只驗本機複製與清除
  await A.type('.form-field input', '合成新行程');
  await A.evaluate(() => [...document.querySelectorAll('.btn-big')].find((b) => b.textContent.includes('建立'))?.click());
  // v1.103.6 起建好直接進設定精靈（航班 → 住宿 → 景點）：等進到第 1 步就好（網址裡已有這趟的 id）
  await A.waitForFunction(() => location.hash.includes('/flights?setup=1'), { timeout: 15000 }).catch(() => {});
  const nt = await A.evaluate(async () => {
    const ak = await import('./js/aikeys.js');
    const tid = location.hash.split('/')[2];
    return { tid, dev: ((await ak.getDeviceKey()) || {}).mapsKey || '', trip: await ak.getMapsKey(tid) };
  });
  yes(nt.tid && nt.tid !== TRIP && nt.dev === KEY2 && nt.trip === KEY2,
    'U20 貼過 Google 金鑰的手機建新行程：新的那一趟自動有同一把金鑰', J({ tid: !!nt.tid, dev: nt.dev === KEY2, trip: nt.trip === KEY2 }));
  await A.evaluate(() => { location.hash = '#/'; });
  await sleep(300);
  await go(A, 'settings');
  await wait(A, '.key-acts', 10000);
  await A.evaluate(() => [...document.querySelectorAll('.key-acts button')].find((b) => b.textContent.includes('清除'))?.click());
  await A.waitForSelector('.modal-card', { timeout: 5000 }).catch(() => {});
  await A.evaluate(() => [...document.querySelectorAll('.modal-actions .btn')].find((b) => b.textContent.trim() === '清除')?.click());
  let cl = null;
  for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
    cl = await A.evaluate(async (o) => {
      const ak = await import('./js/aikeys.js');
      return { dev: ((await ak.getDeviceKey()) || {}).mapsKey || '', trip: await ak.getMapsKey(o.TRIP), other: await ak.getMapsKey(o.nt) };
    }, { TRIP, nt: nt.tid });
    if (!cl.trip) break; await sleep(200);
  }
  yes(cl && cl.trip === '' && cl.dev === '' && cl.other === KEY2,
    'U20 清掉這趟的 Google 金鑰：這支手機的預設也拿掉；已經複製到別趟的那一份不動', J({ trip: cl && !!cl.trip, dev: cl && !!cl.dev, other: cl && cl.other === KEY2 }));

  // U21（2026-12-10 12:16 Yolin 定案）：建行程頁不放金鑰欄位。這支手機記著 Claude 與 Google 金鑰 → 只有一行「會自動帶入…」；
  // 按「建立旅程」→ 不用勾任何東西，建好就 PUT /maps/key 一次、這趟 mapsShared 開了、AI 加值開了、兩把金鑰帶進這趟（取代 SPEC §13-1「新行程不自動上傳」）
  const CK = 'sk-' + 'ant-' + rand(30);                                   // 執行時才拼，免得推送閘當成真金鑰
  const makeTrip = async (title) => {
    await A.evaluate(() => { location.hash = '#/'; });
    await sleep(300);
    await A.evaluate(() => { location.hash = '#/new'; });
    await A.waitForSelector('.form-field input', { timeout: 10000 }).catch(() => {});
    await sleep(500);
    // 2026-12-11 10:01 Yolin 點名刪掉那一行「會自動帶入…」：hint 收的是整頁的字裡有沒有「自動帶入」（不靠 class，換了 class 照樣抓得到）
    const form = await A.evaluate(() => ({
      hint: (document.querySelector('.page')?.textContent || '').includes('自動帶入') ? '有自動帶入' : '',
      fields: document.querySelectorAll('.cr-keys, .cr-key-paste, .cr-ai-chk, .cr-maps-chk, input[type=password]').length,
    }));
    await A.type('.form-field input', title);
    await A.evaluate(() => [...document.querySelectorAll('.btn-big')].find((b) => b.textContent.includes('建立'))?.click());
    await A.waitForFunction(() => location.hash.includes('/flights?setup=1'), { timeout: 30000 }).catch(() => {});
    const tid = await A.evaluate(async (t) => { const s = await import('./js/store.js'); return location.hash.includes('/flights?setup=1') ? (s.exportRecords().filter((r) => r.type === 'trip' && r.title === t)[0] || {}).id : null; }, title);
    const st = await A.evaluate(async (o) => {
      const s = await import('./js/store.js'); const ak = await import('./js/aikeys.js');
      const tr = s.get(o.tid) || {}; const k = (await ak.getTripKey(o.tid)) || {};
      return { shared: tr.mapsShared === true, ai: tr.aiEnabled === true, claude: k.key === o.CK, maps: k.mapsKey === o.KEY, owner: !!k.mapsOwner, toast: document.getElementById('toast')?.textContent || '' };
    }, { tid, CK, KEY });
    return { form, tid, st };
  };
  await A.evaluate(async (o) => { const ak = await import('./js/aikeys.js'); await ak.setDeviceKey({ key: o.CK, mapsKey: o.KEY }); }, { CK, KEY });
  syncLive = true;
  const putU = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  const u21 = await makeTrip('合成建行程帶金鑰');
  const putU2 = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  yes(u21.form.fields === 0 && u21.form.hint === '',
    'U21 建行程頁沒有金鑰欄位、沒有勾選框，也不再寫「會自動帶入…」（2026-12-11 Yolin 點名刪；照樣自動帶入，見下一條）', J(u21.form));
  yes(u21.tid && putU2 === putU + 1 && u21.st.shared && u21.st.owner && u21.st.ai && u21.st.claude && u21.st.maps,
    'U21 按「建立旅程」：建好就自動開了全行程共用（PUT 一次、mapsShared、這支是管理者）、AI 加值開了、兩把金鑰都帶進這趟', J({ tid: !!u21.tid, put: putU2 - putU, ...u21.st }));
  // U33（v1.124.0，Yolin 2026-12-14「畫地圖的金鑰也自動匯入」）：畫地圖用的金鑰（第二把）建行程時自動帶入。
  //   真實入口：都走「建立旅程」那顆鈕（makeTrip）；伺服器是真的 Worker 程式（PUT／GET /maps/jskey）。
  //   U33a 前置＋對照：上面 U21 那一趟建的時候，這支手機沒記畫地圖的金鑰 → 沒有 PUT /maps/jskey、這趟沒有遮過的那一欄
  //   U33b 這支手機記著（旅程設定貼的時候記的；這裡直接寫預設）→ 建好就 PUT /maps/jskey 一次、帶的是那一把、伺服器拿得回同一把、畫面講了
  //   U33c 預設是空的、但這支手機開共用的另一趟貼過（v1.123.0 以前貼的只在伺服器）→ 向伺服器拿回來帶入、也補進預設
  //   U33d 使用者拿掉過（記成清過）→ 預設沒有、別趟伺服器上還有同一把也不帶
  //   U33e 預設裡那一把跟代理那一把相同（沒鎖網址）→ 不送
  // 這一段連建四趟：Worker 每個 IP 每分鐘最多建 3 個新群組（LIMITS.newgroup），每趟先清掉計數，只驗自己那一件事（2026-12-14 實測：不清的話 U33c 起推不上伺服器、開不了共用）
  const clearNewGroup = () => env.DB.prepare("DELETE FROM rl WHERE k LIKE 'newgroup:%'").run();
  const JK = 'AI' + 'za' + rand(35);                                      // 執行時才拼；跟 KEY 不同把
  const jsPut = () => countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/jskey');
  const jsLast = () => { const l = mapsReqs.filter((r) => r.who === 'A' && r.method === 'PUT' && r.path === '/maps/jskey').pop(); try { return l ? JSON.parse(l.body).key : ''; } catch { return ''; } };
  const jsState = (tid) => A.evaluate(async (t) => {
    const ak = await import('./js/aikeys.js'); const mp = await (await import('./js/mapsproxy.js')).live();
    const k = (await ak.getTripKey(t)) || {}; const d = (await ak.getDeviceKey()) || {};
    mp._jsKeys.delete(t);                                                  // 不吃這次畫面記住的：真的問伺服器
    const g = await mp.jsKey(t);
    return { mask: k.mapsJsMask || '', dev: d.mapsJsKey || '', server: g.ok ? g.key : '（' + g.reason + '）' };
  }, tid);
  const u33a = await jsState(u21.tid);
  yes(u21.tid && jsPut() === 0 && u33a.mask === '' && u33a.dev === '' && u33a.server === '（nojs）',
    'U33a 這支手機沒記畫地圖的金鑰：建行程不送 PUT /maps/jskey、這趟沒有那一把（伺服器回 nojs）', J({ put: jsPut(), ...u33a, dev: !!u33a.dev }));
  await A.evaluate(async (k) => { const ak = await import('./js/aikeys.js'); await ak.rememberDeviceMapsJsKey(k); }, JK);
  const p33b = jsPut();
  await clearNewGroup();
  const u33bT = await makeTrip('合成建行程帶畫地圖金鑰');
  const u33b = u33bT.tid ? await jsState(u33bT.tid) : {};
  yes(u33bT.tid && u33bT.st.shared && jsPut() === p33b + 1 && jsLast() === JK && u33b.server === JK && !!u33b.mask && /畫地圖的金鑰也帶入了/.test(u33bT.st.toast),
    'U33b 這支手機記著畫地圖的金鑰：建好就 PUT /maps/jskey 一次、送的是那一把、伺服器拿得回同一把、這趟有遮過的那一欄、畫面說帶入了',
    J({ tid: !!u33bT.tid, shared: u33bT.st.shared, put: jsPut() - p33b, sent: jsLast() === JK, server: u33b.server === JK, mask: !!u33b.mask, toast: u33bT.st.toast }));
  await A.evaluate(async () => { const ak = await import('./js/aikeys.js'); await ak.setTripSecretFields(ak.DEVICE_KEY_ID, { mapsJsKey: '' }); });
  const p33c = jsPut();
  await clearNewGroup();
  const u33cT = await makeTrip('合成建行程從別趟拿畫地圖金鑰');
  const u33c = u33cT.tid ? await jsState(u33cT.tid) : {};
  yes(u33cT.tid && jsPut() === p33c + 1 && jsLast() === JK && u33c.server === JK && !!u33c.mask && u33c.dev === JK,
    'U33c 預設是空的、這支手機開共用的另一趟貼過：向伺服器拿回那一把帶入新行程、也補進這支手機的預設',
    J({ tid: !!u33cT.tid, put: jsPut() - p33c, sent: jsLast() === JK, server: u33c.server === JK, mask: !!u33c.mask, dev: u33c.dev === JK }));
  await A.evaluate(async (k) => { const ak = await import('./js/aikeys.js'); await ak.forgetDeviceMapsJsKey(k); }, JK);
  const p33d = jsPut();
  await clearNewGroup();
  const u33dT = await makeTrip('合成建行程清過畫地圖金鑰');
  const u33d = u33dT.tid ? await jsState(u33dT.tid) : {};
  yes(u33dT.tid && u33dT.st.shared && jsPut() === p33d && u33d.mask === '' && u33d.dev === '' && u33d.server === '（nojs）',
    'U33d 使用者拿掉過那一把（記成清過）：新行程照樣開共用，但不帶畫地圖的金鑰（別趟伺服器上還有同一把也不拿）',
    J({ tid: !!u33dT.tid, shared: u33dT.st.shared, put: jsPut() - p33d, mask: u33d.mask, dev: !!u33d.dev, server: u33d.server === '（nojs）' }));
  await A.evaluate(async (k) => { const ak = await import('./js/aikeys.js'); await ak.rememberDeviceMapsJsKey(k); }, KEY);
  const p33e = jsPut();
  await clearNewGroup();
  const u33eT = await makeTrip('合成建行程畫地圖金鑰同代理');
  const u33e = u33eT.tid ? await jsState(u33eT.tid) : {};
  yes(u33eT.tid && u33eT.st.shared && jsPut() === p33e && u33e.mask === '' && u33e.server === '（nojs）',
    'U33e 預設裡那一把就是代理那一把（沒鎖網址）：不送上伺服器', J({ tid: !!u33eT.tid, shared: u33eT.st.shared, put: jsPut() - p33e, mask: u33e.mask, server: u33e.server === '（nojs）' }));

  // 對照：這支手機沒記任何金鑰 → 一行「AI、Google 可之後在旅程設定開啟」、不上傳、AI 加值不開
  // （2026-12-11 起預設空的會從這支手機上其他行程補，所以對照組要連其他行程的金鑰都清掉，才是真的「沒有」）
  await A.evaluate(async () => { const ak = await import('./js/aikeys.js'); await ak.wipeAllTripKeys(); });
  await clearNewGroup();
  const putU2b = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');   // 中間 U33 那幾趟各開過一次共用，這裡重新起算（2026-12-14）
  const u21b = await makeTrip('合成建行程沒金鑰');
  const putU3 = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  yes(u21b.tid && putU3 === putU2b && !u21b.st.shared && !u21b.st.ai && u21b.form.fields === 0 && u21b.form.hint === '',
    'U21 對照：手機沒記金鑰 → 建行程頁不多說（2026-12-11 提示字精簡拿掉「之後在旅程設定開啟」）、建好不上傳（沒有 PUT）、AI 加值不開', J({ tid: !!u21b.tid, put: putU3 - putU2b, hint: u21b.form.hint, ...u21b.st }));

  // U25（2026-12-11 Yolin 實機「自動匯入過去行程的金鑰」）：這支手機的預設是空的（v1.103.5 以前貼的金鑰只存在那一趟），
  // 但以前某一趟存著 Claude 與 Google 金鑰 → 建新行程照樣兩把都帶入、AI 加值開、Google 共用開
  // Worker 每個 IP 每分鐘最多建 3 個新群組（LIMITS.newgroup）：這支測試一分鐘內建好幾趟，U25、U26 各自先清掉這個計數，只驗自己那一件事
  await clearNewGroup();
  await A.evaluate(async (o) => { const ak = await import('./js/aikeys.js'); await ak.wipeAllTripKeys(); await ak.setTripKey(o.tid, { key: o.CK, mapsKey: o.KEY }); }, { tid: u21.tid, CK, KEY });
  const putP = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  const u25 = await makeTrip('合成建行程帶過去金鑰');
  const putP2 = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  yes(u25.tid && u25.form.hint === '' && u25.st.claude && u25.st.maps && u25.st.ai && u25.st.shared && putP2 === putP + 1,
    'U25 手機預設是空的、以前某一趟有金鑰：建好兩把都帶入（建行程頁不講）、AI 加值開、Google 共用開', J({ tid: !!u25.tid, hint: u25.form.hint, put: putP2 - putP, ...u25.st }));
  // U26（2026-12-11 Yolin 實機「出現 404」）：開共用的第一次 PUT 被回 404（伺服器還不認得這個群組）→ 自動再推一次同步、再開一次就成功；
  // 畫面上不出現「404」
  await clearNewGroup();
  fail404Once = true;
  const putQ = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  const u26 = await makeTrip('合成建行程第一次404');
  const putQ2 = countMaps('A', (r) => r.method === 'PUT' && r.path === '/maps/key');
  yes(u26.tid && u26.st.shared && u26.st.owner && putQ2 === putQ + 2 && !fail404Once && !u26.st.toast.includes('404'),
    'U26 第一次開共用被回 404（伺服器還沒有這個群組）：自動重推重開、第二次就開成，畫面沒有「404」', J({ tid: !!u26.tid, put: putQ2 - putQ, ...u26.st }));

  // U27（2026-12-11 根因，實測）：同一個 IP 一分鐘內建第 4 趟 → 推上同步伺服器被擋（429，LIMITS.newgroup）、這趟不在伺服器上 →
  // 開共用 404。建好時照實講（人話、沒有「404」）、不假裝開了；等計數過了再進找景點，自動再開一次就開成（不用使用者按）
  // 新群組的推送一律回 429（Worker 那邊 LIMITS.newgroup 擋下時回的就是這個）
  push429 = true;
  const u27 = await makeTrip('合成建行程被擋新群組');
  push429 = false;
  await clearNewGroup();
  await A.evaluate(async () => { (await import('./js/outbox.js')).drain({ force: true }); });
  await sleep(1500);
  await A.evaluate((tid) => { location.hash = `#/trip/${tid}/findspot?day=1`; }, u27.tid);
  let u27b = null;
  for (const t0 = Date.now(); Date.now() - t0 < 15000;) {
    u27b = await A.evaluate(async (tid) => ({ shared: (await import('./js/store.js')).get(tid)?.mapsShared === true, btn: !!document.querySelector('.fs-genable') }), u27.tid);
    if (u27b.shared) break; await sleep(300);
  }
  yes(u27.tid && !u27.st.shared && !u27.st.toast.includes('404') && u27.st.toast.includes('還沒同步到伺服器') && u27b && u27b.shared && !u27b.btn,
    'U27 一分鐘內建太多趟、推上伺服器被擋：建好時講「還沒同步到伺服器」不出現 404；之後進找景點自動再開一次就開成、鈕也收掉', J({ st: u27.st, after: u27b }));

  // U23（2026-12-10 Yolin 11:34 第 4 點）：Claude 金鑰在「旅程設定」貼上也記成這支手機的預設（以前只有匯入行程表時記），下一趟建行程就自動帶入
  // （headless 測不到 iPhone 的使用者手勢限制，那是推論）
  await A.evaluate(async (tid) => { const s = await import('./js/store.js'); await s.patch(tid, { aiEnabled: true }); }, u21b.tid);
  await A.evaluate(() => { location.hash = '#/'; }); await sleep(300);
  await A.evaluate((tid) => { location.hash = `#/trip/${tid}/settings`; }, u21b.tid);
  await A.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent.includes('貼上 Claude 金鑰')), { timeout: 10000 }).catch(() => {});
  const CK2 = 'sk-' + 'ant-' + rand(30);
  // U29（2026-12-11 10:01 Yolin：「Claude key 是否還沒有自動匯入？」）：他看到的建行程提示只寫 Google——這支手機認不出記住的 Claude 金鑰。
  // 重現其中一種（推論中最可能的一種）：以前某一趟存著 Claude 金鑰，但在另一趟按過 Claude 卡的「清除」（同一把被記成「清過」）→ 不再從以前的行程補。
  // 對照：拿掉「清過」的記號就補得到（證明是那個記號擋的，不是以前的行程根本沒有）。之後 U23 在旅程設定再貼同一把 → 照樣記成預設（「清過」不擋新貼的）。
  const u29 = await A.evaluate(async (o) => {
    const ak = await import('./js/aikeys.js');
    await ak.wipeAllTripKeys();                                            // 先清空：前面 U21／U25 各趟存的別把 Claude 金鑰不混進來
    await ak.setTripKey('tripPastSynth29', { key: o.k });                 // 以前那一趟還存著
    await ak.setDeviceKey({ key: '' });
    await ak.forgetDeviceClaudeKey(o.k);                                   // 另一趟按過「清除」
    const marked = ((await ak.getDeviceKey()) || {}).key || '';
    await ak.setTripSecretFields(ak.DEVICE_KEY_ID, { keyForgot: '' });
    const unmarked = ((await ak.getDeviceKey()) || {}).key || '';
    await ak.setDeviceKey({ key: '' });
    await ak.forgetDeviceClaudeKey(o.k);                                   // 放回 U23 之前的狀態：清過、預設空的
    const again = ((await ak.getDeviceKey()) || {}).key || '';
    return { marked: marked === o.k, unmarked: unmarked === o.k, again: again === o.k };
  }, { k: CK2 });
  yes(!u29.marked && u29.unmarked && !u29.again,
    'U29 以前的行程有 Claude 金鑰、但按過「清除」（記成清過）→ 不自動帶入；對照：沒有清過的記號就帶得進來', J(u29));
  const ch0 = claudeHits;
  await A.bringToFront();
  await A.evaluate((v) => navigator.clipboard.writeText(v), CK2);
  await A.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('貼上 Claude 金鑰'))?.click());
  await A.waitForSelector('.modal-card .paste-btn', { timeout: 5000 }).catch(() => {});
  await clickPaste();
  await A.evaluate(() => document.querySelector('.modal-card .btn-primary')?.click());
  let u23 = null;
  for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
    u23 = await A.evaluate(async (o) => { const ak = await import('./js/aikeys.js'); return { dev: (((await ak.getDeviceKey()) || {}).key === o.k), trip: (((await ak.getTripKey(o.tid)) || {}).key === o.k) }; }, { k: CK2, tid: u21b.tid });
    if (u23.dev) break; await sleep(200);
  }
  yes(claudeHits === ch0 + 1 && u23 && u23.dev && u23.trip,
    'U23 在旅程設定貼 Claude 金鑰：測一次、存進這趟、也記成這支手機的預設（下一趟建行程自動帶入；U29 把同一把記成清過，再貼照樣記住）', J({ test: claudeHits - ch0, ...u23 }));

  // U09 全程瀏覽器沒有直接打 Google 地圖的 API（字型 fonts.googleapis.com 不算）。
  // 對照：貼金鑰時那一次直連測試確實發生了、走的是合成的 routes.test——不然「0 個」可能只是那條路根本沒跑
  const MAPS_HOST = /^https:\/\/(places|routes|maps)\.googleapis\.com\//;
  yes(routesHits >= 1 && !blocked.some((u) => MAPS_HOST.test(u)), 'U09 瀏覽器沒有直接打 Google 地圖的 API（貼金鑰的測試走合成端點）',
    J({ routesHits, maps: blocked.filter((u) => MAPS_HOST.test(u)) }));
  console.log(`說明：攔下的其他對外請求 ${blocked.length} 個（反查地址等，與本測試無關）；/maps 請求 A ${countMaps('A')}、B ${countMaps('B')}；上游 nearby ${nearbyTypes().length}`);
} catch (e) {
  fail++; console.log('✗ 例外：' + (e && e.stack || e));
} finally {
  await browser.close().catch(() => {});
  web.kill();
}
console.log(`${pass} 項通過、${fail} 項失敗（共 ${pass + fail} 項）`);
process.exitCode = fail ? 1 : 0;
