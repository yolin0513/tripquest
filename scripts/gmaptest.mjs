// Google 地圖當底圖（v1.112；npm run gmaptest；規格 docs/SPEC_Google地圖全面化.md 第二版）
//
// 從使用者真的會走的地方進去：行程分頁的「路線圖與播放」、總覽、旅程設定的「地圖加值」卡。
// 做法（跟 mapsuitest 同一套）：
//   · 同步伺服器（https://worker.test）的 /maps/* 交給**真的 workers/worker.mjs**（假 D1＝node:sqlite 載入真的 schema.sql；
//     上游 Google 換成假的 fetch），其餘同步路徑回 503。
//   · Maps JavaScript API 換成 window.__TQ_GMAPS_LOADER 給的**假 google.maps**（Map、OverlayView、LatLng、LatLngBounds；
//     投影照 Web Mercator 算）。**不打真的 Google、不用任何真金鑰**（測試金鑰執行時拼出來）；其他對外請求一律擋下並記錄。
//   · 免費地圖的圖磚指到本機不存在的路徑，數它被要了幾次（有開 Google 的行程必須是 0）。
// 會開瀏覽器＝重負載。
//
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（GM01…）給突變的 expect 當錨點；最後一行「N 項通過…」。

import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { encodeLine } from '../js/polyline.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5671;
const ORIGIN = `http://localhost:${WEB}`;
let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = (x) => JSON.stringify(x);

// ---------- 假 D1 ----------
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
const KEY = 'AI' + 'za' + rand(35);          // 代理那把
const JSKEY = 'AI' + 'za' + rand(35);        // 第二把（畫地圖用）
const OWNER = rand(32);
const G = 'grpGmSynth01', S = rand(22), TRIP = 'tripGmSynth01', TRIP_FREE = 'tripGmSynth02', TRIP_PID = 'tripGmSynth03', TRIP_LEG = 'tripGmSynth04', TRIP_SORT = 'tripGmSynth05';
// 排順序那一趟放在另一個群組：Worker 的 PUT /maps/key 每群組每分鐘 3 次，同一個群組再多開一趟共用，
// 後面 GM13 之前那次重開（同一分鐘內第 4 次）會被擋成 429、那趟沒開成（實際紅過 3 次：卡上 toast「要先開啟這趟的 Google 地圖共用」）
const G2 = 'grpGmSynth02', S2 = rand(22);
const C = { lat: 43.06, lng: 141.35 };
const PA = 'ChIJgmSynthA0001', PB = 'ChIJgmSynthB0001', PC = 'ChIJgmSynthC0001';
// v1.113 自動交通時間（GL 段）專用的一趟：只有這三站的 computeRoutes 有答案，別的行程的段上游回 404（只記「查過」、不帶方式、不重畫）
// GL 那趟的日期：10 天後（Worker 只收未來 100 天內的出發時間；2031 年會被照規則拿掉）
const LEGD = (() => { const d = new Date(Date.now() + 10 * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const PL1 = 'ChIJgmLegA00001', PL2 = 'ChIJgmLegB00001', PL3 = 'ChIJgmLegC00001';
// v1.116.0 排順序（GS 段）：四個 Google 地點排在一條東西向的線上，位置 0、3、1、2（每格約 1 公里）→ 照記錄的順序是來回跑
const PS = ['ChIJgmSortP0001', 'ChIJgmSortP0003', 'ChIJgmSortP0001b', 'ChIJgmSortP0002'];
// Google 的座標（上游回的）跟景點記錄裡的（免費地圖查的）故意差很多：分得出圖釘畫的是哪一份
const GC = { [PA]: { lat: C.lat + 0.001, lng: C.lng + 0.001 }, [PB]: { lat: C.lat + 0.004, lng: C.lng + 0.006 }, [PC]: { lat: C.lat + 0.02, lng: C.lng - 0.01 } };
[0, 3, 1, 2].forEach((x, i) => { GC[PS[i]] = { lat: C.lat + 0.03, lng: C.lng + 0.01 * x }; });
// v1.125.0 放大這一區（GZ 段）：排順序那一趟的第 2 天＝遠的一站（北邊約 110 公里）＋擠在 1 公里內的三站；第 3 天只有一站。
// 這五站都只有 Google 地點、記錄裡沒有 lat／lng（有開 Google 的行程用 Google 加入的站就是這樣）
const PZ = ['ChIJgmZoomFar01', 'ChIJgmZoomNearA', 'ChIJgmZoomNearB', 'ChIJgmZoomNearC', 'ChIJgmZoomDay3A'];
[[1.0, 0], [0, 0], [0.004, 0.006], [0.002, 0.010], [0.5, 0.5]].forEach(([a, b], i) => { GC[PZ[i]] = { lat: C.lat + a, lng: C.lng + b }; });
// v1.129.0 從前一晚的住宿出發（GH 段）：合成甲館在第 1 天那一帶的東邊；第 2 天第 1 站在北邊約 110 公里 → 從住宿出發是一段長距離
const PSTAY = 'ChIJgmStayHotelA';
GC[PSTAY] = { lat: C.lat + 0.03, lng: C.lng + 0.06 };
const PSTAY_FAR = 'ChIJgmStayHotelFar';
GC[PSTAY_FAR] = { lat: C.lat + 1.0, lng: C.lng + 0.015 };
// v1.148.0 甲→乙沿著路的線：先往東、再往北的直角（真的走這條線才會有這個轉角；直連線沒有）
const ROAD_AB = encodeLine([[GC[PA].lat, GC[PA].lng], [GC[PA].lat, GC[PB].lng], [GC[PB].lat, GC[PB].lng]]);
const OSMC = { lat: C.lat - 0.05, lng: C.lng + 0.05 };
const ins = db.prepare('INSERT INTO records (group_id, id, seq, type, updated_at, device_id, json) VALUES (?, ?, 1, ?, 0, ?, ?)');
db.prepare('INSERT INTO groups (id, secret, seq, created_at) VALUES (?, ?, 0, 0)').run(G, S);
for (const t of [TRIP, TRIP_FREE, TRIP_PID, TRIP_LEG]) ins.run(G, t, 'trip', 'd', JSON.stringify({ id: t, type: 'trip' }));
db.prepare('INSERT INTO groups (id, secret, seq, created_at) VALUES (?, ?, 0, 0)').run(G2, S2);
ins.run(G2, TRIP_SORT, 'trip', 'd', JSON.stringify({ id: TRIP_SORT, type: 'trip' }));
const env = { DB: d1, MAPS_KEK: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64') };

// ---------- 假的上游 Google ----------
const upCalls = [];
const realFetch = globalThis.fetch;
const gOk = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (!u.includes('googleapis.com')) return realFetch(url, init);
  upCalls.push({ url: u, mask: (init.headers || {})['X-Goog-FieldMask'] || (init.headers || {})['x-goog-fieldmask'] || '' });
  if (u.endsWith('/places:searchText')) return gOk({ places: [{ id: 'ChIJgmTestKey001', displayName: { text: 'x' } }] });   // PUT /maps/key 的金鑰測試
  if (u.endsWith('/directions/v2:computeRoutes')) {
    const b = JSON.parse(init.body || '{}');
    // v1.148.0 路線圖沿著路的線（要的是 polyline）：跟查交通時間分開記。只有「合成甲→合成乙」有路，其餘回 404（那幾段畫直連線）
    if (/polyline/.test((init.headers || {})['X-Goog-FieldMask'] || '')) {
      const from = b.origin && b.origin.placeId, to = b.destination && b.destination.placeId;
      upCalls.push({ url: u, shape: `${from}>${to}`, mode: b.travelMode });
      return from === PA && to === PB ? gOk({ routes: [{ polyline: { encodedPolyline: ROAD_AB } }] }) : new Response('no', { status: 404 });
    }
    upCalls.push({ url: u, routes: 1, mode: b.travelMode, from: b.origin && b.origin.placeId, depart: b.departureTime || '' });
    // GL16～GL18 的五站（ChIJgmLegM…）也要有答案：查不到就不寫方式、畫面沒有東西可重畫，GL17 就測不到「每查到一段重畫一次」
    if (!b.origin || (b.origin.placeId !== PL1 && !String(b.origin.placeId).startsWith('ChIJgmLegM'))) return new Response('no', { status: 404 });
    if (b.travelMode === 'WALK') return gOk({ routes: [{ duration: '2101s' }] });     // 36 分
    if (b.travelMode === 'DRIVE') return gOk({ routes: [{ duration: '600s' }] });     // 10 分
    return gOk({ routes: [{ duration: '1320s', legs: [{ steps: [{ transitDetails: { transitLine: { vehicle: { type: 'BUS' } } } }] }] }] });   // 22 分、公車
  }
  const m = u.match(/\/places\/([A-Za-z0-9_-]+)/);
  if (m && GC[m[1]]) return gOk({ id: m[1], location: { latitude: GC[m[1]].lat, longitude: GC[m[1]].lng } });
  return new Response('no', { status: 404 });
};
const coordCalls = () => upCalls.filter((c) => /\/places\/ChIJgmSynth/.test(c.url)).length;

const worker = (await import(new URL('../workers/worker.mjs', import.meta.url))).default;
async function wcall(method, path, body, t = TRIP, g = G, sec = S) {
  const res = await worker.fetch(new Request(`https://worker.test${path}?g=${g}&t=${t}`, {
    method, headers: { authorization: 'Bearer ' + sec, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  }), env, {});
  return { status: res.status, text: await res.text() };
}
const jsRow = () => db.prepare('SELECT mask FROM maps_jskeys WHERE group_id = ? AND trip_id = ?').get(G, TRIP);

// ---------- 攔截 ----------
const blocked = [];
let legDelay = 0;            // GL16：每個交通時間請求多等幾毫秒，才看得到「資料載入中」
const mapsReqs = [];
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
        if (!p.startsWith('/maps/')) return req.respond({ status: 503, headers: cors, body: '{}' });
        const body = req.postData() || undefined;
        let op = ''; try { op = body ? (JSON.parse(body).op || '') : ''; } catch { /* noop */ }
        mapsReqs.push({ who, method: req.method(), path: p, op, t: new URL(u).searchParams.get('t'), body: body || '' });
        if (op === 'legs' && legDelay) await sleep(legDelay);
        const res = await worker.fetch(new Request(u, { method: req.method(), headers: req.headers(), body }), env, {});
        const hdr = {}; res.headers.forEach((v, k) => { hdr[k] = v; });
        return req.respond({ status: res.status, headers: { ...cors, ...hdr }, body: await res.text() });
      }
      blocked.push(u.slice(0, 80));
      return req.abort();
    } catch (e) { console.log('  [intercept]', e.message); try { req.abort(); } catch { /* noop */ } }
  });
}

// 假的 google.maps（在頁面裡定義）：投影照 Web Mercator；記下載入時拿到的金鑰、建了幾張地圖
function fakeGoogle() {
  window.__gm = { keys: [], maps: 0, fail: false, cams: [] };
  const W = (lat, lng, z) => {
    const s = 256 * 2 ** z, r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    return { x: ((lng + 180) / 360) * s, y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * s };
  };
  const ll = (p) => (typeof p.lat === 'function' ? { lat: p.lat(), lng: p.lng() } : { lat: p.lat, lng: p.lng });
  class LatLng { constructor(a, b) { this._a = a; this._b = b; } lat() { return this._a; } lng() { return this._b; } }
  class LatLngBounds { constructor() { this.pts = []; } extend(p) { this.pts.push(ll(p)); return this; } }
  class Map {
    constructor(div, o) { this.div = div; this.c = ll(o.center); this.z = o.zoom; this.fns = []; div.classList.add('fake-gmap'); window.__gm.maps++; window.__gm.lastOpts = o; }
    size() { return { w: this.div.clientWidth || 340, h: this.div.clientHeight || 280 }; }
    fire() { for (const f of this.fns) f(); }
    addListener(ev, f) {
      if (ev === 'bounds_changed') this.fns.push(f);
      // 點了地圖（真的手指／滑鼠點在底圖上）：回那一點的經緯度，跟真的 Google 一樣
      if (ev === 'click') this.div.addEventListener('click', (e) => {
        const r = this.div.getBoundingClientRect(), { w, h } = this.size(), c = W(this.c.lat, this.c.lng, this.z), s = 256 * 2 ** this.z;
        const x = c.x + e.clientX - r.left - w / 2, y = c.y + e.clientY - r.top - h / 2;
        f({ latLng: new LatLng((Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / s))) * 180) / Math.PI, (x / s) * 360 - 180) });
      });
      return { remove() {} };
    }
    setCenter(p) { this.c = ll(p); this.fire(); }
    setZoom(z) { this.z = z; this.fire(); }
    moveCamera(o) { if (o.center) this.c = ll(o.center); if (Number.isFinite(o.zoom)) this.z = o.zoom; window.__gm.cams.push(this.z); this.fire(); }
    getZoom() { return this.z; }
    getCenter() { const c = this.c; return { lat: () => c.lat, lng: () => c.lng }; }
    fitBounds(b, pad = 0) {
      const { w, h } = this.size();
      let z = 18;
      for (; z > 2; z--) {
        const ws = b.pts.map((p) => W(p.lat, p.lng, z));
        const sx = Math.max(...ws.map((p) => p.x)) - Math.min(...ws.map((p) => p.x)), sy = Math.max(...ws.map((p) => p.y)) - Math.min(...ws.map((p) => p.y));
        if (sx <= w - 2 * pad && sy <= h - 2 * pad) break;
      }
      const lat = b.pts.reduce((s, p) => s + p.lat, 0) / b.pts.length, lng = b.pts.reduce((s, p) => s + p.lng, 0) / b.pts.length;
      this.z = z; this.c = { lat, lng }; this.fire();
    }
  }
  class OverlayView {
    setMap(m) { this.m = m; this.onAdd(); setTimeout(() => this.draw(), 0); }
    // m.noProj：地圖還沒準備好、拿不到投影；m.drawnZ：放大縮小的動畫途中，底圖（投影）畫到第幾級（getZoom 已經是終點）——GM24 用
    // m.snap：圖磚的寬度取整數 px，停在小數層級時畫面真正的比例跟 getZoom() 差一點點（2026-12-23 在真的 Google 底圖上量到，最多約 0.2%）——GM25 用
    getProjection() {
      const m = this.m;
      if (m.noProj) return null;
      return { fromLatLngToContainerPixel: (p) => {
        const z0 = m.drawnZ ?? m.z, lv = Math.floor(z0), z = m.snap ? lv + Math.log2(Math.round(256 * 2 ** (z0 - lv)) / 256) : z0;
        const q = ll(p), { w, h } = m.size(), a = W(q.lat, q.lng, z), c = W(m.c.lat, m.c.lng, z);
        return { x: a.x - c.x + w / 2, y: a.y - c.y + h / 2 };
      } };
    }
  }
  window.__TQ_GMAPS_LOADER = async (key) => {
    window.__gm.keys.push(key);
    if (window.__gm.fail || localStorage.getItem('gmtest.fail') === '1') throw new Error('load');
    return { Map, OverlayView, LatLng, LatLngBounds };
  };
}
// 讀地圖用（在頁面裡）。v1.148.0 新畫法：擠在一起的三站以上併成「2–4」一塊，所以問「第 n 站在哪」要連那一塊一起找（那幾站就是同一個位置）
function mapReaders() {
  const xy = (el) => { const m = el && /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el.style.transform); return m ? [Number(m[1]), Number(m[2])] : null; };
  const nsOf = (e) => (e.classList.contains('is-pill') ? e.dataset.key.slice(1).split(',') : e.dataset.n ? [e.dataset.n] : []);
  const far = (ps) => { if (!ps.length || ps.some((p) => !p)) return -1; let m = 0; for (const a of ps) for (const b of ps) m = Math.max(m, Math.hypot(a[0] - b[0], a[1] - b[1])); return Math.round(m); };
  window.__rd = {
    xy, far,
    day: (d) => document.querySelector(`.daycollapse[data-day="${d}"] .itin-mapfold .daymap`) || document.querySelector('.daycollapse.open .itin-mapfold .daymap'),
    at: (dm, n) => xy([...dm.querySelectorAll('.ra-pin')].find((e) => nsOf(e).includes(String(n)))),                 // 第 n 站
    ns: (dm) => [...dm.querySelectorAll('.ra-pin')].flatMap(nsOf).sort((a, b) => a - b),                              // 地圖上有哪幾站
    span: (dm, ns) => far(ns.map((n) => window.__rd.at(dm, n))),                                                       // 那幾站最遠差幾像素（-1＝有一站不在地圖上）
    spot: (o, id) => xy([...o.querySelectorAll('.ra-pin')].find((e) => (e.dataset.spots || '').split(',').includes(id))),   // 那一個景點在總覽的哪裡
    spots: (o) => [...o.querySelectorAll('.ra-pin')].flatMap((e) => (e.dataset.spots || '').split(',').filter(Boolean)),
  };
}

const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1500);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });

// 一支手機：種好群組、三趟行程（TRIP＝開了 Google；TRIP_FREE＝沒開；TRIP_PID＝沒開共用但有 Google 地點）
async function phone(who, { owner = false } = {}) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844, hasTouch: true });   // 觸控：不然電腦有接滑鼠時吃到的是「有滑鼠」那一組樣式（2026-12-24 GM22、GM23 因此紅）
  await page.evaluateOnNewDocument(fakeGoogle);
  await page.evaluateOnNewDocument(mapReaders);
  await page.evaluateOnNewDocument(() => { window.__TQ_TILE_URL = location.origin + '/__no_tiles__/{z}/{x}/{y}.png'; });
  page.on('pageerror', (e) => console.log(`  [${who} pageerror]`, e.message));
  await wire(page, who);
  await page.goto(ORIGIN + '/', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');
  await page.evaluate(async (o) => {
    (await import('./js/sync.js')).setConfig({ mode: 'cloud', url: 'https://worker.test' });
    const s = await import('./js/store.js');
    await s.put({ id: o.G, type: 'group', name: '合成群組', syncSecret: o.S });
    const trip = (id, extra) => s.put({ id, type: 'trip', groupId: o.G, title: '合成' + id.slice(-2), region: '北海道', startDate: '2031-05-20', endDate: '2031-05-22', ...extra });
    await trip(o.TRIP, { mapsShared: true, createdByDevice: o.owner ? (await import('./js/identity.js')).myDeviceId() : 'devOtherSynth' });
    await trip(o.TRIP_FREE, {});
    await trip(o.TRIP_PID, {});
    await trip(o.TRIP_LEG, { mapsShared: true, createdByDevice: 'devOtherSynth', startDate: o.LEGD, endDate: o.LEGD });
    await s.put({ id: o.G2, type: 'group', name: '合成群組二', syncSecret: o.S2 });
    await trip(o.TRIP_SORT, { groupId: o.G2, mapsShared: true, createdByDevice: 'devOtherSynth' });
    await trip(o.TRIP_LEG + 'x', {});   // GL06：沒開共用、但兩站都有 Google 地點（有沒有擋才分得出來）
    let k = 0;
    const spot = (tripId, day, name, extra) => s.put({ id: `${tripId}-s${++k}`, type: 'spot', tripId, name, day, order: k, ...extra });
    await spot(o.TRIP, 1, '合成甲', { googlePlaceId: o.PA, lat: o.OSMC.lat, lng: o.OSMC.lng });
    await spot(o.TRIP, 1, '合成乙', { googlePlaceId: o.PB, lat: o.OSMC.lat + 0.01, lng: o.OSMC.lng });
    await spot(o.TRIP, 1, '合成丙沒地點', { lat: o.C.lat, lng: o.C.lng });
    await spot(o.TRIP, 2, '合成丁', { googlePlaceId: o.PC, lat: o.OSMC.lat, lng: o.OSMC.lng + 0.02 });
    await spot(o.TRIP_FREE, 1, '合成免費甲', { lat: o.C.lat, lng: o.C.lng });
    await spot(o.TRIP_FREE, 1, '合成免費乙', { lat: o.C.lat + 0.01, lng: o.C.lng });
    await spot(o.TRIP_PID, 1, '合成配過甲', { googlePlaceId: o.PA, lat: o.C.lat, lng: o.C.lng });
    // GL：L1→L2 要自動查；L2→L3 使用者已選鐵路（不查）；L3→L4 L4 沒有 Google 地點（不查）
    await spot(o.TRIP_LEG, 1, '合成路甲', { id: o.TRIP_LEG + '-L1', googlePlaceId: o.PL1, startTime: '10:00', stayMin: 60 });
    await spot(o.TRIP_LEG, 1, '合成路乙', { id: o.TRIP_LEG + '-L2', googlePlaceId: o.PL2 });
    await spot(o.TRIP_LEG, 1, '合成路丙', { id: o.TRIP_LEG + '-L3', googlePlaceId: o.PL3, legFrom: o.TRIP_LEG + '-L2', legMode: 'train' });
    await spot(o.TRIP_LEG, 1, '合成路丁', { id: o.TRIP_LEG + '-L4' });
    // GS：第 1 天 位置 0、3、1、2 的四個 Google 地點＋最後一站沒有 Google 地點（維持原位）
    for (const [i, nm] of ['合成排零', '合成排三', '合成排一', '合成排二'].entries()) await spot(o.TRIP_SORT, 1, nm, { id: `${o.TRIP_SORT}-S${i}`, googlePlaceId: o.PS[i], order: i });
    await spot(o.TRIP_SORT, 1, '合成排沒地點', { id: `${o.TRIP_SORT}-S4`, order: 4 });
    for (const [i, nm] of ['合成遠站', '合成近甲', '合成近乙', '合成近丙'].entries()) await spot(o.TRIP_SORT, 2, nm, { id: `${o.TRIP_SORT}-Z${i}`, googlePlaceId: o.PZ[i], order: 10 + i });
    await spot(o.TRIP_SORT, 3, '合成第三天', { id: `${o.TRIP_SORT}-Z4`, googlePlaceId: o.PZ[4], order: 20 });
    await spot(o.TRIP_LEG + 'x', 1, '合成沒開甲', { googlePlaceId: o.PL1 });
    await spot(o.TRIP_LEG + 'x', 1, '合成沒開乙', { googlePlaceId: o.PL2 });
    if (o.owner) { const ak = await import('./js/aikeys.js'); await ak.setTripKey(o.TRIP, { mapsKey: o.KEY }); await ak.setTripSecretFields(o.TRIP, { mapsOwner: o.OWNER }); }
  }, { G, S, TRIP, TRIP_FREE, TRIP_PID, TRIP_LEG, TRIP_SORT, G2, S2, PS, PZ, PA, PB, PC, PL1, PL2, PL3, LEGD, OSMC, C, owner, KEY, OWNER });
  return page;
}

// 行程分頁、第 day 天、打開「路線圖與播放」（使用者的路：點那一列）
async function openDay(page, tripId, day = 1) {
  await page.evaluate((h) => { location.hash = h; }, `#/trip/${tripId}/itinerary`);
  await page.waitForSelector('.daycollapse', { timeout: 10000 });
  await sleep(300);
  if (await page.$('.itin-seg button')) for (const b of await page.$$('.itin-seg button')) if ((await b.evaluate((e) => e.textContent)) === '行程') { await b.click(); break; }
  await page.evaluate((d) => { const c = document.querySelector(`.daystrip [data-day="${d}"], .ds-day[data-day="${d}"]`); if (c) c.click(); }, day);
  await sleep(300);
  await page.evaluate((d) => {
    const sec = document.querySelector(`.daycollapse[data-day="${d}"]`) || document.querySelector('.daycollapse.open');
    const det = sec && sec.querySelector('.itin-mapfold');
    if (det && !det.open) det.querySelector('summary').click();
  }, day);
  await page.waitForFunction((d) => {
    const sec = document.querySelector(`.daycollapse[data-day="${d}"]`) || document.querySelector('.daycollapse.open');
    return sec && sec.querySelector('.itin-mapfold .daymap:not(.is-gloading)');
  }, { timeout: 15000 }, day).catch(() => {});
  // 捲到地圖那裡（使用者會捲過去看；免費地圖捲進畫面才開始要圖磚）
  await page.evaluate((d) => { const sec = document.querySelector(`.daycollapse[data-day="${d}"]`) || document.querySelector('.daycollapse.open'); const m = sec && sec.querySelector('.itin-mapfold .daymap'); if (m) m.scrollIntoView({ block: 'center' }); }, day);
  await sleep(1200);
  return page.evaluate((d) => {
    const sec = document.querySelector(`.daycollapse[data-day="${d}"]`) || document.querySelector('.daycollapse.open');
    const dm = sec && sec.querySelector('.itin-mapfold .daymap');
    if (!dm) return null;
    const tm = dm.querySelector('.tm');
    return {
      google: !!(tm && tm.classList.contains('is-google') && tm.querySelector('.fake-gmap')),
      tm: !!tm, listOnly: dm.classList.contains('is-listonly'), reason: dm.dataset.reason || '',
      pins: [...dm.querySelectorAll('.ra-pin.is-num')].map((p) => ({ spot: p.dataset.spot, t: p.style.transform })),
      missing: dm.querySelector('.dm-missing')?.textContent || '',
      text: dm.textContent, osmAttr: !!dm.querySelector('.tm-attr'), schematic: !!dm.querySelector('.dm-svg'),
      list: [...dm.querySelectorAll('.gm-list li')].map((x) => x.textContent),
    };
  }, day);
}
// 免費地圖的圖磚被要了幾次：用頁面自己的資源紀錄數（圖磚是同源請求，經 Service Worker 代抓時 puppeteer 的攔截看不到；
// 第一版用攔截計數，對照組 GM07 照樣是 0 才發現）
const tiles = (page) => page.evaluate(() => performance.getEntriesByType('resource').filter((e) => e.name.includes('/__no_tiles__/')).length);
const tx = (t) => { const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(t || ''); return m ? { x: +m[1], y: +m[2] } : null; };

try {
  // 伺服器：開行程者已經開了共用、存了第二把（直接打 Worker；開的那段畫面在 mapsuitest 驗過）
  const put1 = await wcall('PUT', '/maps/key', { key: KEY, owner: OWNER, capDay: 200, endDate: '2031-05-22' });
  const put2 = await wcall('PUT', '/maps/jskey', { key: JSKEY, owner: OWNER });
  const put3 = await wcall('PUT', '/maps/key', { key: KEY, owner: OWNER, capDay: 200, endDate: '2031-05-22' }, TRIP_LEG);
  yes(put3.status === 200, 'GL00 前置：交通時間那一趟也開了共用', put3.text);
  const put4 = await wcall('PUT', '/maps/key', { key: KEY, owner: OWNER, capDay: 200, endDate: '2031-05-22' }, TRIP_SORT, G2, S2);
  yes(put4.status === 200, 'GS00 前置：排順序那一趟也開了共用', put4.text);
  // GZ 要在這一趟畫出 Google 地圖：第二把也要存（沒存的話那一天只列站名、沒有圖釘可量）
  const put5 = await wcall('PUT', '/maps/jskey', { key: JSKEY, owner: OWNER }, TRIP_SORT, G2, S2);
  yes(put5.status === 200, 'GZ 前置：排順序那一趟也存了畫地圖用的第二把', put5.text);
  yes(put1.status === 200 && put2.status === 200 && !!jsRow(), 'GM00 前置：伺服器上共用開著、第二把存好', put1.text + ' ' + put2.text);

  // ================= 旅伴 B =================
  const B = await phone('B');
  const d1 = await openDay(B, TRIP, 1);
  yes(!!d1 && d1.google && !d1.osmAttr, 'GM01 有開 Google 的行程：每天的地圖畫在 Google 地圖上、沒有 OSM 的署名', J(d1));
  const gm1 = await B.evaluate(() => ({ keys: window.__gm.keys, opts: window.__gm.lastOpts ? { g: window.__gm.lastOpts.gestureHandling, ui: window.__gm.lastOpts.disableDefaultUI } : null }));
  yes(gm1.keys.length >= 1 && gm1.keys.every((k) => k === JSKEY), 'GM01 載 Google 地圖用的是第二把（從同步伺服器拿的），不是代理那把', J({ n: gm1.keys.length, js: gm1.keys[0] === JSKEY, proxy: gm1.keys[0] === KEY }));
  const tg = await tiles(B);
  yes(tg === 0, 'GM01 有開 Google 的行程：免費地圖的圖磚一張都沒要', `tiles ${tg}`);
  const pinIds = (d1 && d1.pins.map((p) => p.spot)) || [];
  yes(pinIds.length === 2 && pinIds.every((id) => id !== `${TRIP}-s3`), 'GM02 有 Google 地點的兩站畫圖釘；沒有 Google 地點的那站不畫', J(pinIds));
  yes(!!d1 && d1.missing.includes('合成丙沒地點'), 'GM02 沒有 Google 地點的那站列在圖下「沒位置的站」', d1 && d1.missing);
  // 圖釘畫在 Google 的座標上（不是景點記錄裡免費地圖查的那個）：兩站的相對位置照 Google 的經緯度
  const p0 = d1 && tx(d1.pins[0]?.t), p1 = d1 && tx(d1.pins[1]?.t);
  const dxG = GC[PB].lng - GC[PA].lng, dyG = GC[PB].lat - GC[PA].lat;    // 乙在甲的東北（Google）；免費地圖的是乙在甲正北
  yes(!!p0 && !!p1 && (p1.x - p0.x) > 20 && (p1.y - p0.y) < -10 && dxG > 0 && dyG > 0,
    'GM02 圖釘位置照 Google 的座標（乙在甲的東北；景點記錄裡的座標乙在甲正北）', J({ p0, p1 }));
  const coordReq = mapsReqs.filter((r) => r.who === 'B' && r.op === 'coords').length;
  yes(coordReq >= 1 && coordCalls() === 3, 'GM03 座標是這支手機自己用 place ID 向同步伺服器取的（三個 Google 地點各取一次）', J({ coordReq, up: coordCalls() }));
  const store1 = await B.evaluate(async (o) => {
    const raw = JSON.parse(localStorage.getItem('tripquest.gcoord') || '{}');
    const s = await import('./js/store.js');
    const sp = s.get(o.TRIP + '-s1');
    const exp = JSON.stringify(s.exportRecords({ all: true }));
    return { keys: Object.keys(raw).sort(), age: raw[o.PA] ? Date.now() - raw[o.PA][2] : -1, recLat: sp && sp.lat,
      inExport: exp.includes(String(o.gA)), recHasG: JSON.stringify(sp).includes(String(o.gA)) };
  }, { TRIP, PA, gA: GC[PA].lat });
  yes(J(store1.keys) === J([PA, PB, PC].sort()) && store1.age >= 0 && store1.age < 60000, 'GM03 座標存在這支手機（localStorage tripquest.gcoord），帶取得時間', J(store1));
  yes(store1.recLat === OSMC.lat && !store1.recHasG && !store1.inExport, 'GM03 Google 座標沒寫進景點記錄、不在匯出裡（不同步、不進備份）', J(store1));

  // GM18（v1.148.0，Yolin 2026-12-23「直接做沿路版」）：甲→乙沒選方式、直線不到 1.5 公里 → 照走路的路畫。
  // 上游給的線是「先往東、再往北」的直角：真的沿著它畫，線會經過那個轉角（甲的緯度、乙的經度）；直連線離那裡很遠
  const roadRead = async () => {
    await B.waitForFunction(() => window.__rd.day(1)?.querySelector('.ra-line path[data-road="1"]'), { timeout: 8000 }).catch(() => {});
    return B.evaluate(() => {
      const dm = window.__rd.day(1), ls = [...dm.querySelectorAll('.ra-line path')], a = window.__rd.at(dm, 1), b = window.__rd.at(dm, 2);
      if (!a || !b || !ls.length) return { n: ls.length };
      let m = Infinity;
      for (let s = 0; s <= ls[0].getTotalLength(); s += 2) { const w = ls[0].getPointAtLength(s); m = Math.min(m, Math.hypot(w.x - b[0], w.y - a[1])); }
      return { n: ls.length, road: ls[0].dataset.road, corner: Math.round(m), span: window.__rd.far([a, b]) };
    });
  };
  const shapeReqs = () => mapsReqs.filter((r) => r.who === 'B' && r.op === 'shapes' && r.t === TRIP).map((r) => J(JSON.parse(r.body).args.legs));
  const rd1 = await roadRead();
  yes(rd1.n === 1 && rd1.road === '1' && rd1.span > 100 && rd1.corner < 10, 'GM18 兩站之間的線沿著路畫：經過 Google 那條路的轉角（直連的話離轉角很遠）', J(rd1));
  yes(J(shapeReqs()) === J([J([{ from: PA, to: PB, mode: 'walk' }])]) && J(upCalls.filter((c) => c.shape).map((c) => c.mode + ' ' + c.shape)) === J([`WALK ${PA}>${PB}`]),
    'GM18 路的形狀是這支手機用地點代號向同步伺服器要的：只要那一段、只要一次（總覽與當天兩張地圖不各要一次）', J(shapeReqs()));
  const kept1 = await B.evaluate(async (o) => {
    const db = await import('./js/db.js'), s = await import('./js/store.js');
    const all = await db.metaAll('shape:');
    const exp = JSON.stringify(s.exportRecords({ all: true }));
    return { keys: all.map((x) => x.key), line: all[0]?.value.s[0][1], inExport: exp.includes(all[0]?.value.s[0][1]) || exp.includes('shape:') };
  });
  yes(J(kept1.keys) === J([`shape:g2:walk:${PA}>${PB}`]) && kept1.line === ROAD_AB && !kept1.inExport, 'GM18 路的形狀存在這支手機，不在匯出裡（不同步、不進備份）', J(kept1));

  // 重開：座標用本機的，不再取
  const c1 = coordCalls();
  await B.reload({ waitUntil: 'networkidle0' });
  const d1b = await openDay(B, TRIP, 1);
  yes(!!d1b && d1b.google && coordCalls() === c1, 'GM04 重開 App：地圖照樣畫、座標用本機存的（沒有再向 Google 取）', J({ g: d1b && d1b.google, more: coordCalls() - c1 }));
  const rd2 = await roadRead();
  yes(rd2.road === '1' && rd2.corner < 10 && shapeReqs().length === 1, 'GM18 重開 App：線照樣沿著路，用手機裡存的（沒有再要一次）', J({ rd2, reqs: shapeReqs().length }));
  // 30 天：把取得時間改成 31 天前 → 重開會重取、舊的換掉
  await B.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem('tripquest.gcoord') || '{}');
    for (const k of Object.keys(raw)) raw[k][2] = Date.now() - 31 * 86400000;
    localStorage.setItem('tripquest.gcoord', JSON.stringify(raw));
  });
  await B.reload({ waitUntil: 'networkidle0' });
  const d1c = await openDay(B, TRIP, 1);
  const age2 = await B.evaluate((pa) => { const r = JSON.parse(localStorage.getItem('tripquest.gcoord') || '{}'); return r[pa] ? Date.now() - r[pa][2] : -1; }, PA);
  yes(!!d1c && d1c.google && coordCalls() > c1 && age2 >= 0 && age2 < 60000, 'GM05 超過 30 天的座標當作沒有：重新取、換成新的取得時間', J({ more: coordCalls() - c1, age2 }));

  // 總覽（兩天以上才有）：也是 Google 地圖
  await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP}/itinerary`);
  await B.waitForSelector('.dc-overview', { timeout: 10000 }).catch(() => {});
  await B.evaluate(() => { const c = document.querySelector('.daystrip [data-day="0"], .ds-day[data-day="0"], .ds-ov'); if (c) c.click(); });
  await B.waitForFunction(() => document.querySelector('.dc-overview .daymap .tm, .dc-overview .daymap.is-listonly, .dc-overview .om-empty'), { timeout: 15000 }).catch(() => {});
  await sleep(500);
  const ov = await B.evaluate(() => {
    const o = document.querySelector('.dc-overview');
    return o ? { google: !!o.querySelector('.tm.is-google .fake-gmap'), spots: window.__rd.spots(o).sort(), osm: !!o.querySelector('.tm-attr') } : null;
  });
  yes(!!ov && ov.google && J(ov.spots) === J([`${TRIP}-s1`, `${TRIP}-s2`, `${TRIP}-s4`]) && !ov.osm, 'GM06 總覽也畫在 Google 地圖上（三個有 Google 地點的站都在上面，沒有地點的那一站不在）', J(ov));

  // GM21（v1.148.0）：把「路線圖與播放」留在打開的手機，行程頁一次畫好總覽與每一天——畫地圖的金鑰只拿一次、每個地點的座標只問一次。
  // 以前每張地圖各拿一次金鑰（這個端點整組家人每分鐘只給 30 次，11 天的行程一分鐘內開三次就畫不出來），座標也是總覽與當天各問一遍
  const jsGets = () => mapsReqs.filter((r) => r.who === 'B' && r.path === '/maps/jskey' && r.method === 'GET').length;
  await B.evaluate(() => { localStorage.setItem('tripquest.fold.map', '1'); localStorage.removeItem('tripquest.gcoord'); });
  const js0 = jsGets(), cc0 = coordCalls();
  await B.reload({ waitUntil: 'networkidle0' });
  await B.waitForFunction(() => document.querySelectorAll('.daymap .tm.is-google').length >= 3, { timeout: 15000 }).catch(() => {});
  await sleep(500);
  const once = { maps: await B.evaluate(() => document.querySelectorAll('.daymap .tm.is-google').length), keys: jsGets() - js0, coords: coordCalls() - cc0 };
  yes(once.maps === 3 && once.keys === 1 && once.coords === 3, 'GM21 一次畫三張地圖（總覽＋兩天）：畫地圖的金鑰只拿一次、三個地點的座標各問一次', J(once));
  await B.evaluate(() => localStorage.removeItem('tripquest.fold.map'));
  // GM19：開了 Google 的行程，兩站的位置是 Google 給的，不准送去免費的路線服務（條款）。到這裡為止開過的都是有開 Google 的行程
  const isRoad = (u) => /routing\.openstreetmap\.de/.test(u);
  const road0 = blocked.filter(isRoad).length;

  // 沒開 Google 的行程：照舊（免費地圖、不載 Google）
  const k0 = await B.evaluate(() => window.__gm.keys.length);
  const t1 = await tiles(B);
  const df = await openDay(B, TRIP_FREE, 1);
  // 測試的圖磚網址是本機不存在的路徑（全部 404）→ 免費地圖照原本的設計退成示意圖；兩種都是「照舊」
  yes(!!df && !df.google && !df.listOnly && (df.osmAttr || df.schematic), 'GM07 沒開 Google 的行程：照舊畫免費地圖（圖磚載不到時照舊退成示意圖）', J(df));
  await sleep(800);
  const t1b = await tiles(B);
  yes(t1b > t1 && (await B.evaluate(() => window.__gm.keys.length)) === k0, 'GM07 沒開 Google 的行程：要了免費地圖的圖磚、沒有載 Google 地圖（也是 GM01、GM08 圖磚計數的對照組）', J({ tiles: t1b - t1 }));
  const roadFree = blocked.filter(isRoad).length;                  // 免費行程自己要的不算；之後開的又都是有開 Google 的行程（GM19 在最後驗）

  // 沒開共用、但有 Google 地點的行程：不退回免費地圖，只列站名
  // 先離開那趟免費行程再重新載入：行程頁上方壓扁之後（2026-12-24）地圖一進頁面就在畫面裡，留在那一頁重載，數到的會是它的圖磚
  await B.evaluate(() => { location.hash = '#/'; });
  await sleep(300);
  await B.reload({ waitUntil: 'networkidle0' });
  const dp = await openDay(B, TRIP_PID, 1);
  const t2 = await tiles(B);
  yes(!!dp && dp.listOnly && dp.reason === 'off' && !dp.tm && !dp.schematic && dp.list.some((x) => x.includes('合成配過甲')) && t2 === 0,
    'GM08 有 Google 地點但共用沒開：只列站名（不畫免費地圖、也不畫示意圖）', J(dp));

  // 第二把拿掉了：只列站名、講明原因
  await wcall('DELETE', '/maps/jskey', { owner: OWNER });
  await B.reload({ waitUntil: 'networkidle0' });
  const dn = await openDay(B, TRIP, 1);
  const t3 = await tiles(B);
  yes(!!dn && dn.listOnly && dn.reason === 'nojs' && dn.text.includes('還沒設定') && !dn.tm && !dn.schematic && t3 === 0,
    'GM09 開行程者還沒設定第二把：只列站名、寫明原因，不退回免費地圖', J(dn));
  yes(!!dn && dn.list.length === 3 && dn.list[2].includes('合成丙沒地點'), 'GM09 清單列出當天每一站（含沒有 Google 地點的）', J(dn && dn.list));

  // Google 地圖載不起來（假的載入器丟例外）：只列站名
  await wcall('PUT', '/maps/jskey', { key: JSKEY, owner: OWNER });
  await B.evaluate(() => localStorage.setItem('gmtest.fail', '1'));
  await B.reload({ waitUntil: 'networkidle0' });
  const de = await openDay(B, TRIP, 1);
  yes(!!de && de.listOnly && de.reason === 'error' && !de.tm && !de.schematic, 'GM10 Google 地圖載不起來：只列站名', J(de));
  await B.evaluate(() => localStorage.removeItem('gmtest.fail'));

  // 共用被關掉：只列站名
  await wcall('DELETE', '/maps/key', { owner: OWNER });
  await B.reload({ waitUntil: 'networkidle0' });
  const dc = await openDay(B, TRIP, 1);
  yes(!!dc && dc.listOnly && dc.reason === 'closed' && !dc.tm, 'GM11 共用被關掉：只列站名（不退回免費地圖）', J(dc));
  yes(!jsRow(), 'GM11 關掉共用時第二把跟著刪了');

  // ================= 開行程者 A：設定卡 =================
  await wcall('PUT', '/maps/key', { key: KEY, owner: OWNER, capDay: 200, endDate: '2031-05-22' });
  const A = await phone('A', { owner: true });
  await A.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP}/settings`);
  await A.waitForSelector('.mp-js-set', { timeout: 15000 }).catch(() => {});
  const card0 = await A.evaluate(() => ({
    btn: document.querySelector('.mp-js-set')?.textContent || '', card: [...document.querySelectorAll('.card')].map((c) => c.textContent.slice(0, 80)).filter((t) => /Google/.test(t)),
    terms: [...document.querySelectorAll('.mp-terms a')].map((a) => ({ href: a.getAttribute('href'), t: a.target, rel: a.rel })),
  }));
  yes(card0.btn.includes('貼上畫地圖用的金鑰'), 'GM12 開行程者的地圖加值卡：有「貼上畫地圖用的金鑰」', J(card0));
  yes(card0.terms.length === 2 && card0.terms.every((x) => x.t === '_blank' && /noopener/.test(x.rel)) && card0.terms.some((x) => /maps\.google\.com\/help\/terms_maps/.test(x.href)) && card0.terms.some((x) => /policies\.google\.com\/privacy/.test(x.href)),
    'GM12 卡上有一行「使用 Google 地圖」＋服務條款、隱私權兩個連結（新分頁）', J(card0.terms));
  // 貼成代理那一把：擋下、不送
  const pasteJs = async (val) => {
    await A.evaluate(() => document.querySelector('.mp-js-set')?.click());
    await A.waitForSelector('.modal-card input', { timeout: 12000 });
    await A.type('.modal-card input', val);
    await A.evaluate(() => document.querySelector('.modal-card .btn-primary')?.click());
    await sleep(1200);
  };
  const n0 = mapsReqs.filter((r) => r.who === 'A' && r.path === '/maps/jskey' && r.method === 'PUT').length;
  await pasteJs(KEY);
  yes(mapsReqs.filter((r) => r.who === 'A' && r.path === '/maps/jskey' && r.method === 'PUT').length === n0 && !jsRow(), 'GM13 貼成代理那一把（沒鎖網址）：擋下、沒送出去', J({ row: !!jsRow() }));
  await A.waitForSelector('.mp-js-set', { timeout: 8000 }).catch(() => {});
  await pasteJs(JSKEY);
  await A.waitForSelector('.mp-js .mono', { timeout: 8000 }).catch(() => {});
  const card1 = await A.evaluate(() => ({ mask: document.querySelector('.mp-js .mono')?.textContent || '', page: document.body.textContent, toast: document.getElementById('toast')?.textContent || '' }));
  yes(!!jsRow() && card1.mask.includes('…') && !card1.page.includes(JSKEY), 'GM13 貼第二把：伺服器存好、卡上只顯示遮罩',
    J({ row: jsRow(), mask: card1.mask, toast: card1.toast, puts: mapsReqs.filter((r) => r.who === 'A' && r.path === '/maps/jskey').length }));
  // GM13b（v1.124.0，Yolin 2026-12-14「畫地圖的金鑰也自動匯入」）：貼成功的那一把也記成這支手機的預設（之後的新行程自動帶入，mapsuitest U33 驗）；
  // 上面貼成代理那一把被擋下時不能記（預設裡不是 KEY）。只存在這支手機（tripSecrets），畫面上照樣只有遮罩（上一條）。
  const devJs = await A.evaluate(async () => { const ak = await import('./js/aikeys.js'); return ((await ak.getDeviceKey()) || {}).mapsJsKey || ''; });
  yes(devJs === JSKEY && devJs !== KEY, 'GM13b 貼第二把成功：也記成這支手機的預設（被擋下的代理那一把沒有記）', J({ same: devJs === JSKEY, len: devJs.length }));

  // GM17 旅程設定的「複製行程圖提示詞」（v1.112.1）：按下去複製的是這趟的提示詞＋資料表
  const ap = await A.evaluate(async () => {
    const b = document.querySelector('.art-prompt-btn');
    if (!b) return { btn: false };
    let got = null;
    // 接住要複製的文字（測試看內容；不碰系統剪貼簿）：有 ClipboardItem 的走 write（iPhone 要的那條），沒有才 writeText
    navigator.clipboard.writeText = async (t) => { got = t; };
    navigator.clipboard.write = async (items) => { got = await (await items[0].getType('text/plain')).text(); };
    b.click();
    for (let i = 0; i < 40 && got == null; i++) await new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 30 && !/已複製/.test(document.getElementById('toast')?.textContent || ''); i++) await new Promise((r) => setTimeout(r, 100));
    const poster = document.querySelector('.itin-poster-btn');
    return { btn: true, text: got || '', label: b.textContent, nextToPoster: !!poster && poster.nextElementSibling === b,
      toast: document.getElementById('toast')?.textContent || '' };
  });
  yes(ap.btn && ap.nextToPoster && ap.label.includes('複製行程圖提示詞'), 'GM17 旅程設定裡「做成行程海報」下面有「複製行程圖提示詞」', J({ btn: ap.btn, next: ap.nextToPoster, label: ap.label }));
  // v1.122.0：複製的是精簡格式（buildArtPromptSimple）：開頭一句、每天「日期（星期）」一行、地點一站一行，不是疊字流程的委託書
  // v1.128.0：開頭不再寫「附圖」，改寫明照哪一份流程、圖在哪個資料夾（實機按鈕複製出來的那一份也要是新的）
  yes(ap.text.startsWith('請照 TripQuest 專案的 docs/ART_行程海報生圖流程.md') && !ap.text.includes('附圖') && ap.text.includes('docs/art-ref/') && ['合成甲', '合成乙', '合成丙沒地點', '合成丁'].every((n) => ap.text.includes(n)) && ap.text.includes('第 1 天 5/20（二）\n・')
    && !ap.text.includes('【TripQuest 行程圖委託】'),
    'GM17 按下去複製的是這趟的精簡提示詞（全部景點、每天日期與星期）', ap.text.slice(0, 160));
  // v1.121.0：這趟 3 天、沒有住宿記錄 → 第 1、2 天晚上沒填住宿：複製完的提示點名（不是照舊的「已複製。貼到討論串…」）
  // v1.122.0：精簡提示詞不寫這句（只給生圖看），提醒只留在複製後的提示；沒住宿就沒有「住宿安排」那段
  yes(ap.toast.includes('第 1、2 天晚上沒對到住宿') && !ap.text.includes('住宿安排：'), 'GM17 有晚上沒填住宿：複製完的提示點名哪幾天', J({ toast: ap.toast }));

  // 旅伴那張卡也有條款那一行
  await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP}/settings`);
  await B.waitForSelector('.mp-mate', { timeout: 10000 }).catch(() => {});
  yes(await B.evaluate(() => document.querySelectorAll('.mp-terms a').length === 2), 'GM14 旅伴的卡上也有「使用 Google 地圖」那一行');


  // ================= GL v1.113 自動帶交通方式與時間（Yolin 12-11 C5）=================
  {
    const legReq = (t) => mapsReqs.filter((r) => r.op === 'legs' && r.t === t).length;
    const L = (n) => TRIP_LEG + '-L' + n;
    const routesN = () => upCalls.filter((c) => c.routes && [PL1, PL2, PL3].includes(c.from)).length;
    const r0 = routesN();
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_LEG}/itinerary`);
    await B.waitForSelector('.daycollapse', { timeout: 10000 });
    await B.waitForFunction((id) => { const li = document.querySelector(`.tl-leg[data-spot="${id}"]`); return li && li.dataset.mode; }, { timeout: 10000 }, L(2)).catch(() => {});
    await sleep(500);
    const leg = (id) => B.evaluate((sid) => {
      const li = document.querySelector(`.tl-leg[data-spot="${sid}"]`);
      return li ? { mode: li.dataset.mode, btn: li.querySelector('.tl-leg-btn')?.textContent || '', min: li.querySelector('.tl-leg-min')?.textContent || '' } : null;
    }, id);
    const rec = (id) => B.evaluate(async (sid) => { const s = (await import('./js/store.js')).get(sid); return { legFrom: s.legFrom, legMode: s.legMode, legMin: s.legMin, legMinOf: s.legMinOf, legAutoFrom: s.legAutoFrom }; }, id);
    const l2 = await leg(L(2));
    yes(l2 && l2.mode === 'bus' && l2.min === '約 20 分', 'GL01 開行程分頁：沒設方式的那一段自動帶「最快」（走路 36 分不算、搭車不選 → 公車 22 分），顯示「約 20 分」', J(l2));
    const r2 = await rec(L(2));
    yes(r2.legFrom === L(1) && r2.legMode === 'bus' && r2.legMin === 20 && r2.legMinOf === L(1) + '>bus' && r2.legAutoFrom === L(1), 'GL01 存進到達站：方式＋四捨五入到 5 分的時間', J(r2));
    const lt = await B.evaluate(async (t, k) => { const m = await (await import('./js/itinposter/index.js')).legTimesOf((await import('./js/store.js')).spotsOf(t)); const v = m.get(k); return v ? v.text : ''; }, TRIP_LEG, L(1) + '>' + L(2));
    yes(r2.legMin === 20 && lt === '', 'GL01 行程海報／行程圖提示詞不放 Google 算的時間（存著的約略時間不帶出 App；投票定案）', J({ lt, legMin: r2.legMin }));
    // v1.114：規劃頁的時刻鏈讀存著的約略時間（L1 10:00 到、停 60 → 11:00 出發＋公車 20 分 → 約 11:20 到）
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_LEG}/plan`);
    await B.waitForFunction((id) => { const r = document.querySelector(`.plan-row[data-id="${id}"] .plan-eta`); return r && /\d/.test(r.textContent); }, { timeout: 10000 }, L(2)).catch(() => {});
    const pl = await B.evaluate((id) => {
      const row = document.querySelector(`.plan-row[data-id="${id}"]`);
      return row ? { eta: row.querySelector('.plan-eta')?.textContent || '', note: row.querySelector('.plan-travel-note')?.textContent || '' } : null;
    }, L(2));
    yes(pl && pl.eta.includes('11:20') && pl.note.includes('公車') && pl.note.includes('20 分'), 'GL07 規劃頁：下一站幾點到用存著的約略時間（約 11:20 到；移動那一句寫公車 約 20 分）', J(pl));
    // v1.116.0：說明那一句照實講「自動查的約略時間」，不再寫「粗略估計、不含大眾運輸」（那段是 Google 查的公車）
    const srcG = await B.evaluate(() => [...document.querySelectorAll('.plan-src-note')].map((x) => x.textContent).join('｜'));
    yes(srcG.includes('自動查的約略時間') && !srcG.includes('不含大眾運輸') && !srcG.includes('OSRM'), 'GL10 有開 Google 的行程：規劃頁說移動時間是自動查的約略時間（不寫粗略估計、不含大眾運輸）', J(srcG));
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_LEG}/itinerary`);
    await B.waitForSelector('.daycollapse', { timeout: 10000 });
    await sleep(500);
    yes(legReq(TRIP_LEG) === 1 && routesN() - r0 === 3, 'GL02 只查了那一段（一次 legs、三個 computeRoutes）；已選鐵路的、沒有 Google 地點的不查', J({ legs: legReq(TRIP_LEG), routes: routesN() - r0 }));
    const dep = upCalls.filter((c) => c.routes && c.from === PL1).map((c) => c.mode + ':' + c.depart);
    const want = new Date(LEGD + 'T11:00:00').toISOString();   // 第一天 10:00 到、停 60 分 → 11:00 出發（瀏覽器跟這裡同一個時區）
    yes(dep.includes('TRANSIT:' + want) && dep.includes('WALK:') && dep.includes('DRIVE:'), 'GL02 出發時間：前一站到達＋停留（第一天 11:00），只帶給大眾運輸', J({ dep, want }));
    const l3 = await leg(L(3));
    yes(l3 && l3.mode === 'train', 'GL02 使用者自己選的鐵路沒被蓋掉', J(l3));
    // 改方式：選項上看得到另外兩種的約略時間；選走路就存走路的
    await B.evaluate((sid) => document.querySelector(`.tl-leg[data-spot="${sid}"] .tl-leg-btn`).click(), L(2));
    const alts = await B.evaluate((sid) => Object.fromEntries([...document.querySelectorAll(`.tl-leg[data-spot="${sid}"] .tl-leg-opt[data-mode]`)].map((b) => [b.dataset.mode, b.querySelector('.tl-leg-alt')?.textContent || ''])), L(2));
    yes(alts.walk === '約 35 分' && alts.car === '約 10 分' && alts.bus === '約 20 分' && alts.train === '', 'GL03 「怎麼去」的選項上看得到查到的那幾種約略時間（沒查到的不寫）', J(alts));
    await B.evaluate((sid) => document.querySelector(`.tl-leg[data-spot="${sid}"] .tl-leg-opt[data-mode="walk"]`).click(), L(2));
    const g35 = await B.evaluate((sid) => { const li = document.querySelector(`.tl-leg[data-spot="${sid}"]`); return { v: li.querySelector('.tl-leg-mininp').value, note: li.querySelector('.tl-leg-note').textContent }; }, L(2));
    yes(g35.v === '35' && g35.note.includes('Google'), 'GL15 點走路（還沒存）：分鐘欄帶出 Google 查過的 35、寫明是 Google 的約略時間', J(g35));
    const saveB = (sid) => B.evaluate((id) => document.querySelector(`.tl-leg[data-spot="${id}"] .tl-leg-save`).click(), sid);
    await saveB(L(2));
    await sleep(600);
    const w = await leg(L(2)), rw = await rec(L(2));
    yes(w && w.mode === 'walk' && w.min === '約 35 分' && rw.legMin === 35 && rw.legMinOf === L(1) + '>walk', 'GL03 改成走路：存走路的約略時間', J({ w, rw }));
    // 手改分鐘數
    await B.evaluate((sid) => document.querySelector(`.tl-leg[data-spot="${sid}"] .tl-leg-btn`).click(), L(2));
    await B.evaluate((sid) => { const i = document.querySelector(`.tl-leg[data-spot="${sid}"] .tl-leg-mininp`); i.value = '42'; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); }, L(2));
    await sleep(400);
    const rm0 = await rec(L(2));                       // v1.135.0：打完還沒存，按「儲存」才存
    await saveB(L(2));
    await sleep(600);
    const m = await leg(L(2)), rm = await rec(L(2));
    yes(m && m.min === '約 42 分' && m.btn.includes('走路') && m.btn.includes('約 42 分') && rm0.legMin === 35 && rm.legMin === 42 && rm.legMinOf === L(1) + '>walk', 'GL04 手改成 42 分：按「儲存」才存、照他打的顯示在按鈕上', J({ m, rm0, rm }));
    // 清除之後重新打開 App：不會再自動查、也不會被填回來
    await B.evaluate((sid) => document.querySelector(`.tl-leg[data-spot="${sid}"] .tl-leg-btn`).click(), L(2));
    await B.evaluate((sid) => document.querySelector(`.tl-leg[data-spot="${sid}"] .tl-leg-clear`).click(), L(2));
    await sleep(600);
    await B.reload({ waitUntil: 'networkidle0' });
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_LEG}/itinerary`);
    await B.waitForSelector('.daycollapse', { timeout: 10000 });
    await sleep(1500);
    const c = await leg(L(2)), rc = await rec(L(2));
    yes(c && c.mode === '' && rc.legMode == null && rc.legMin == null && legReq(TRIP_LEG) === 1, 'GL05 清掉之後重開 App：不再自動查、不被填回來', J({ c, rc, legs: legReq(TRIP_LEG) }));
    // v1.134.0（Yolin 2026-12-16：「這些交通工具移動時間無法透過Google 取得嗎？」）：重開 App 之後這一段沒有查過的記憶（altLegs 是空的），
    // 使用者自己選方式 → 這時候補查一次。先選飛機（Google 沒有飛機的時間）：一個請求都不能多；再選公車：多一次、帶回公車 20 分。
    // 前提：上一條確認過重開後沒有自動查（legReq 還是 1）、那一段是空的。
    const choose = async (sid, mode) => {
      await B.evaluate((id) => document.querySelector(`.tl-leg[data-spot="${id}"] .tl-leg-btn`).click(), sid);
      await B.evaluate((id, k) => document.querySelector(`.tl-leg[data-spot="${id}"] .tl-leg-opt[data-mode="${k}"]`).click(), sid, mode);
      await saveB(sid);
      await B.waitForFunction((id, k) => document.querySelector(`.tl-leg[data-spot="${id}"]`)?.dataset.mode === k, { timeout: 8000 }, sid, mode).catch(() => {});
    };
    await choose(L(2), 'plane');
    await sleep(1200);
    const pp = await leg(L(2)), rp = await rec(L(2));
    yes(c && c.mode === '' && pp && pp.mode === 'plane' && pp.min === '' && rp.legMode === 'plane' && rp.legMin == null && legReq(TRIP_LEG) === 1, 'GL12 重開後選飛機：存了方式、沒有時間，一個交通時間請求都沒多（Google 沒有飛機的時間）', J({ pp, rp, legs: legReq(TRIP_LEG) }));
    await choose(L(2), 'bus');
    await B.waitForFunction((id) => (document.querySelector(`.tl-leg[data-spot="${id}"] .tl-leg-min`)?.textContent || '') !== '', { timeout: 8000 }, L(2)).catch(() => {});
    const pb = await leg(L(2)), rb = await rec(L(2));
    yes(pb && pb.mode === 'bus' && pb.min === '約 20 分' && rb.legMode === 'bus' && rb.legMin === 20 && rb.legMinOf === L(1) + '>bus' && legReq(TRIP_LEG) === 2, 'GL11 重開後選公車：這時候補查一次（多一次 legs），帶回公車約 20 分', J({ pb, rb, legs: legReq(TRIP_LEG) }));
    // 同一次開 App 再改成走路：用剛才查到的，不再查第二次
    await choose(L(2), 'walk');
    await sleep(800);
    const pw = await leg(L(2));
    yes(pb && pb.mode === 'bus' && pw && pw.mode === 'walk' && pw.min === '約 35 分' && legReq(TRIP_LEG) === 2, 'GL13 同一次開 App 再改成走路：用剛才查到的（約 35 分），不再查', J({ pw, legs: legReq(TRIP_LEG) }));
    // 沒開共用、兩站都有 Google 地點的那一趟：打開行程分頁，一個交通時間請求都不能有
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_LEG}x/itinerary`);
    await B.waitForSelector('.daycollapse', { timeout: 10000 });
    await sleep(1500);
    const offRec = await B.evaluate(async (t) => (await import('./js/store.js')).spotsOf(t).map((s) => s.legAutoFrom || ''), TRIP_LEG + 'x');
    yes(offRec.length === 2 && legReq(TRIP_LEG + 'x') === 0 && offRec.every((v) => v === ''), 'GL06 沒開 Google 共用的行程（兩站都有 Google 地點）：一個交通時間請求都沒有、也不記查過', J({ n: legReq(TRIP_LEG + 'x'), offRec }));
    // v1.134.0：沒開共用的那一趟自己選走路 → 照樣一個請求都沒有（js/views/trip.js askLeg 的 mapsShared 那一道；
    // 這一道與 mapsproxy.query 的 shared() 互為備援，單獨移除不會讓這條紅）
    const offId = await B.evaluate(async (t) => (await import('./js/store.js')).spotsOf(t)[1].id, TRIP_LEG + 'x');
    await choose(offId, 'walk');
    await sleep(1200);
    const ow = await leg(offId);
    yes(ow && ow.mode === 'walk' && legReq(TRIP_LEG + 'x') === 0, 'GL14 沒開 Google 共用的行程自己選走路：存了方式、一個交通時間請求都沒有', J({ ow, n: legReq(TRIP_LEG + 'x') }));
    // v1.114（第 6 點）：有開 Google 的行程加入之後只有一種狀態——設定頁沒有「補齊」、規劃頁沒有「自動找出景點位置」；沒開的照舊有（對照）
    const btnTxt = async (t, pg, sel) => {
      await B.evaluate((h) => { location.hash = h; }, `#/trip/${t}/${pg}`);
      await B.waitForSelector(sel, { timeout: 10000 }).catch(() => {});
      await sleep(400);
      return B.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent.trim()));
    };
    const sG = await btnTxt(TRIP_LEG, 'settings', '.setting-row'), sF = await btnTxt(TRIP_FREE, 'settings', '.setting-row');
    yes(!sG.includes('補齊') && sF.includes('補齊'), 'GL08 有開 Google 的行程：設定頁沒有「補齊」（沒開的照舊有）', J({ g: sG.includes('補齊'), f: sF.includes('補齊') }));
    const pG = await btnTxt(TRIP_LEG, 'plan', '.plan-list');
    // .plan-src-note 不只一則（第一則是「移動時間是粗略估計的」）：全部讀；先等時刻推算畫完（至少有一則）
    await B.waitForSelector('.plan-src-note', { timeout: 10000 }).catch(() => {});
    const pNote = await B.evaluate(() => [...document.querySelectorAll('.plan-src-note')].map((x) => x.textContent).join('｜'));
    yes(!pG.some((x) => x.includes('自動找出景點位置')) && !pNote.includes('自動找出'), 'GL09 有開 Google 的行程：規劃頁沒有「📍 自動找出景點位置」、也沒有叫人去按它的字（這趟有站沒座標）', J({ pNote, nNote: pNote ? pNote.split('｜').length : 0 }));
    // GL16～GL18（v1.136.0，Yolin 2026-12-17：「剛開啟APP只要地圖資訊有新的查找，畫面會一直跳」）：第 2 天加五站（四段要查）。
    // 以前每查到一段整頁就重畫一次；現在查的期間蓋上吉祥物、寫「資料載入中」，整趟查完只重畫一次
    await env.DB.prepare("DELETE FROM rl WHERE k LIKE 'mapsmin:%'").run();
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_LEG}/home`);
    await sleep(500);
    await B.evaluate(async (t) => {
      const s = await import('./js/store.js');
      for (let i = 1; i <= 5; i++) await s.put({ id: `${t}-M${i}`, type: 'spot', tripId: t, name: '合成忙' + i, day: 2, order: 20 + i, googlePlaceId: 'ChIJgmLegM000' + i });
      window.__draws = 0;
      window.__obs = new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList.contains('page')) window.__draws++; });
      window.__obs.observe(document.getElementById('view'), { childList: true });
    }, TRIP_LEG);
    legDelay = 500;
    const lg0 = legReq(TRIP_LEG);
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_LEG}/itinerary`);
    await B.waitForSelector('.busy-cover', { timeout: 8000 }).catch(() => {});
    await B.waitForFunction(() => /[1-4]／4 段/.test(document.querySelector('.busy-sub')?.textContent || ''), { timeout: 8000 }).catch(() => {});
    const bc = await B.evaluate(() => {
      const c = document.querySelector('.busy-cover'); if (!c) return null;
      const r = c.getBoundingClientRect();
      return { text: c.querySelector('.busy-text').textContent, sub: c.querySelector('.busy-sub').textContent, full: r.width >= innerWidth && r.height >= innerHeight,
        imgs: [...c.querySelectorAll('img')].filter((i) => i.naturalWidth > 0).length, skip: !!c.querySelector('.busy-skip'), draws: window.__draws };
    });
    await B.waitForFunction(() => !document.querySelector('.busy-cover'), { timeout: 15000 }).catch(() => {});
    await sleep(1500);
    const dn = await B.evaluate(async (t) => ({ draws: window.__draws, cover: !!document.querySelector('.busy-cover'), seen: (await import('./js/store.js')).spotsOf(t).filter((s) => s.day === 2 && s.legAutoFrom && s.legMode && s.legMin).length }), TRIP_LEG);
    yes(bc && bc.text === '資料載入中' && bc.full && bc.imgs === 4 && bc.skip && /段/.test(bc.sub) && !dn.cover, 'GL16 查交通時間的期間蓋上忙碌的吉祥物、寫「資料載入中」與第幾段、有「先看行程」；查完自己收掉', J({ bc, cover: dn.cover }));
    yes(bc && bc.draws === 1 && legReq(TRIP_LEG) - lg0 === 4 && dn.seen === 4 && dn.draws === 2, 'GL17 四段全部查完才重畫一次（進來畫一次、查完一次）', J({ first: bc && bc.draws, ...dn, legs: legReq(TRIP_LEG) - lg0 }));
    // 按「先看行程」：馬上收掉，背景照樣查完、最後還是只重畫一次
    await B.evaluate(async (t) => { const s = await import('./js/store.js'); location.hash = `#/trip/${t}/home`; for (let i = 2; i <= 5; i++) await s.patch(`${t}-M${i}`, { legAutoFrom: null, legFrom: null, legMode: null, legMin: null, legMinOf: null }); }, TRIP_LEG);
    await sleep(800);
    await B.evaluate((h) => { window.__draws = 0; location.hash = h; }, `#/trip/${TRIP_LEG}/itinerary`);
    const up = await B.waitForSelector('.busy-skip', { timeout: 8000 }).then(() => true, () => false);
    const sk = await B.evaluate(() => { document.querySelector('.busy-skip')?.click(); return !document.querySelector('.busy-cover'); });
    await B.waitForFunction(async (t) => (await import('./js/store.js')).spotsOf(t).filter((s) => s.day === 2 && s.legAutoFrom).length === 4, { timeout: 15000 }, TRIP_LEG).catch(() => {});
    await sleep(1500);
    const sk2 = await B.evaluate(() => ({ draws: window.__draws, cover: !!document.querySelector('.busy-cover') }));
    yes(up && sk && !sk2.cover && sk2.draws === 2, 'GL18 按「先看行程」馬上收掉、不再蓋回來；背景查完只重畫一次', J({ up, sk, sk2 }));
    legDelay = 0;
    await B.evaluate(() => window.__obs.disconnect());
    await env.DB.prepare("DELETE FROM rl WHERE k LIKE 'mapsmin:%'").run();
  }

  // ---------- v1.116.0 排順序（GS） ----------
  {
    const sid = (i) => `${TRIP_SORT}-S${i}`;
    const before = blocked.length, coord0 = mapsReqs.filter((r) => r.who === 'B' && r.op === 'coords' && r.t === TRIP_SORT).length;
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_SORT}/plan`);
    await B.waitForSelector('.plan-divider[data-day="1"] .pd-opt', { timeout: 10000 }).catch(() => {});
    await B.evaluate(() => [...document.querySelectorAll('.plan-divider[data-day="1"] .pd-opt')].find((b) => b.textContent.includes('排順序'))?.click());
    await B.waitForSelector('.opt-list', { timeout: 10000 }).catch(() => {});
    const pv = await B.evaluate(() => ({
      list: [...document.querySelectorAll('.opt-list li')].map((li) => li.textContent.trim().split(' ').pop()),
      stay: document.querySelector('.opt-stay')?.textContent || '', sum: document.querySelector('.opt-sum')?.textContent || '',
    }));
    yes(J(pv.list) === J(['合成排零', '合成排一', '合成排二', '合成排三', '合成排沒地點']), 'GS01 有開 Google 的行程也能排順序：照 Google 座標排成 0、1、2、3，沒有 Google 地點的那站留在原位（最後）', J(pv));
    yes(pv.stay.includes('合成排沒地點') && pv.stay.includes('維持原位') && pv.sum.includes('直線距離'), 'GS02 預覽點名沒位置的站維持原位、移動時間寫明是照直線距離粗估', J(pv));
    const coordN = mapsReqs.filter((r) => r.who === 'B' && r.op === 'coords' && r.t === TRIP_SORT).length - coord0;
    const osrm = blocked.slice(before).filter((u) => /osrm|router\./i.test(u));
    yes(coordN >= 1 && osrm.length === 0 && blocked.length - before === 0, 'GS03 座標是向同步伺服器的 coords 取的，沒有送去 OSRM 或其他外站', J({ coordN, osrm, other: blocked.slice(before) }));
    await B.evaluate(() => [...document.querySelectorAll('#modalRoot .modal-actions button')].find((b) => b.textContent.includes('套用這個順序'))?.click());
    await sleep(800);
    const rs = await B.evaluate(async (ids) => { const s = await import('./js/store.js'); return ids.map((id) => { const r = s.get(id); return { o: r.order, lat: r.lat ?? null }; }); }, [0, 1, 2, 3, 4].map(sid));
    yes(J(rs.map((r) => r.o)) === J([0, 3, 1, 2, 4]) && rs.every((r) => r.lat === null), 'GS04 按套用：只改先後順序（排三移到第 4、排一排二往前、沒地點的不動），Google 座標沒寫進景點記錄', J(rs));
  }

  // ---------- v1.125.0 放大這一區（GZ）＋推薦景點的「哪一天」用 Google 座標（GR） ----------
  {
    // 那幾站在畫面上最遠差幾個像素（v1.148.0：擠在一起的三站以上併成「2–4」一塊，那幾站就是同一個位置、相距 0）
    const spread = (ns) => B.evaluate((want) => window.__rd.span(window.__rd.day(2), want), ns);
    const chipsOf = (day) => B.evaluate((d) => {
      const dm = window.__rd.day(d);
      return dm ? { area: [...dm.querySelectorAll('.rm-chip.is-area')].map((c) => c.textContent), all: [...dm.querySelectorAll('.rm-chip')].map((c) => c.dataset.n),
        pressed: [...dm.querySelectorAll('.rm-chip[aria-pressed="true"]')].map((c) => c.dataset.n), pins: window.__rd.ns(dm).join(','), pills: [...dm.querySelectorAll('.ra-pin.is-pill')].map((p) => p.textContent) } : null;
    }, day);
    const click = (sel) => B.evaluate((s) => { const dm = document.querySelector('.daycollapse[data-day="2"] .itin-mapfold .daymap') || document.querySelector('.daycollapse.open .itin-mapfold .daymap'); const el = dm && dm.querySelector(s); if (el) el.click(); return !!el; }, sel);
    // 對照：第 1 天四站一條線上等距（沒有擠成一點的）
    const z1 = await openDay(B, TRIP_SORT, 1);
    const c1z = await chipsOf(1);
    yes(!!z1 && z1.google && !!c1z && c1z.pins === '1,2,3,4' && c1z.pills.length === 0 && c1z.area.length === 0, 'GZ00 對照：四站等距的那一天地圖畫得出來（四個編號各自在、沒有併成一塊）、沒有放大鈕', J(c1z));
    // GM20（v1.148.0）點地圖上的一段：用真的滑鼠點在底圖上（線自己不接手指——兩指縮放時才不會擋到——由 Google 的 click 事件說點了哪裡）
    const legsNow = () => B.evaluate(() => {
      const dm = window.__rd.day(1), of = (q) => [...dm.querySelectorAll(q)].map((p) => p.dataset.from.split('-').pop() + '>' + p.dataset.to.split('-').pop()).sort().join(' ');
      return { lit: of('.ra-line path'), dim: of('.ra-dim path'), span: window.__rd.span(dm, [2, 3]) };
    });
    const l0 = await legsNow();
    const mid = await B.evaluate((id) => {
      const p = window.__rd.day(1).querySelector(`.ra-line path[data-from="${id}"]`);
      if (!p) return { x: 1, y: 1 };                        // 線沒畫出來：下面那條會紅，不要在這裡丟例外（後面的都不跑了）
      const q = p.getPointAtLength(p.getTotalLength() / 2), m = p.getScreenCTM();
      return { x: q.x * m.a + m.e, y: q.y * m.d + m.f };
    }, `${TRIP_SORT}-S2`);
    await B.mouse.click(mid.x, mid.y);
    await sleep(900);
    const l1 = await legsNow();
    yes(l0.lit === 'S0>S2 S2>S3 S3>S1' && l0.dim === '' && l1.lit === 'S2>S3' && l1.dim === 'S0>S2 S3>S1' && l1.span > l0.span * 2,
      'GM20 在 Google 地圖上點中間那一段線：只亮那一段、另外兩段變淡，地圖放大到那一段', J({ l0, l1 }));
    // 空白的地方：左下（上緣會被黏在頂端的日期列蓋住）
    const blank = await B.evaluate(() => { const r = window.__rd.day(1).querySelector('.tm')?.getBoundingClientRect(); if (!r) return { x: 1, y: 1, onMap: false }; const x = r.left + 14, y = r.bottom - 60; return { x, y, onMap: !!document.elementFromPoint(x, y)?.closest('.fake-gmap') }; });
    await B.mouse.click(blank.x, blank.y);
    await sleep(900);
    const l2 = await legsNow();
    yes(blank.onMap && l1.dim !== '' && l2.lit === l0.lit && l2.dim === '' && Math.abs(l2.span - l0.span) <= 1, 'GM20 再點地圖空白的地方：三段都亮回來、回到整天', J({ blank, l2 }));
    // GM22（v1.148.0）手機上的 Google 地圖兩指就能縮放：不放 ＋／－；整天那一眼也不放 ⌂，動過地圖才出現。
    // 這個測試瀏覽器沒有滑鼠，吃的就是手機那一組樣式（有滑鼠的電腦照舊三顆，這裡驗不到）
    const btns = () => B.evaluate(() => ({ mouse: matchMedia('(hover: hover) and (pointer: fine)').matches, on: [...window.__rd.day(1).querySelectorAll('.tm-btn')].filter((b) => b.getClientRects().length).map((b) => b.className.replace('tm-btn tm-', '')).join(' '), all: window.__rd.day(1).querySelectorAll('.tm-btn').length }));
    const bt0 = await btns();
    await B.evaluate(() => window.__rd.day(1).querySelector('.rm-chip[data-n="2"]')?.click());
    await sleep(700);
    const bt1 = await btns();
    await B.evaluate(() => window.__rd.day(1).querySelector('.tm-home')?.click());
    await sleep(700);
    const bt2 = await btns();
    yes(!bt0.mouse && bt0.all === 3 && bt0.on === '' && bt1.on === 'home' && bt2.on === '', 'GM22 手機上的 Google 地圖：看著整天時沒有按鈕，點了一站才出現「回到整天」，按了又收起來；沒有 ＋／－', J([bt0, bt1, bt2]));
    // GM23（v1.148.0）站名不蓋住 Google 的標誌（左下）與條款連結（右下）：兩站剛好落在那兩個角落。
    // 對照：同一張圖、不告訴它那兩塊在哪 → 兩個站名都壓上去（證明這兩站真的會壓到）
    const logo = await B.evaluate(async () => {
      const gm = await window.__TQ_GMAPS_LOADER('synth'), { googleMap } = await import('./js/gmapengine.js'), { routeArt } = await import('./js/routeart.js');
      const at = (dx, dy) => { const s = 256 * 2 ** 12, r0 = (43.1 * Math.PI) / 180, x = ((141.35 + 180) / 360) * s + dx, y = ((1 - Math.log(Math.tan(r0) + 1 / Math.cos(r0)) / Math.PI) / 2) * s + dy; return { lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / s))) * 180) / Math.PI, lng: (x / s) * 360 - 180 }; };
      const pts = [['合成左下站', at(-150, 145)], ['合成右上站', at(150, -145)], ['合成右下站', at(150, 145)]];
      const one = async (tell) => {
        const box = document.createElement('div');
        box.style.cssText = 'position:fixed;left:0;top:0;width:360px;z-index:9999';
        document.body.append(box);
        const map = googleMap(gm, { height: 320, slim: true });
        if (!tell) map.keepOut = () => [];
        box.append(map.el);
        const art = routeArt(map, { kind: 'day', height: 320, onStop() {}, onLeg() {} });
        art.set({ stops: pts.map(([name, p], i) => ({ key: 's' + i, id: 's' + i, n: i + 1, d: 1, name, ...p, color: '#1f5fbf' })) });
        map.fit(pts.map(([, p]) => p), { pad: [26, 14], max: 16, home: true });
        await new Promise((r) => setTimeout(r, 400));
        const o = map.el.getBoundingClientRect(), zones = [[0, o.height - 28, 74, o.height], [o.width - 200, o.height - 16, o.width, o.height]];
        const names = [...map.el.querySelectorAll('.ra-name:not(.is-off)')].map((e) => { const q = e.getBoundingClientRect(), b = [q.left - o.left, q.top - o.top, q.right - o.left, q.bottom - o.top]; return { t: e.textContent, on: zones.some((z) => b[0] < z[2] && b[2] > z[0] && b[1] < z[3] && b[3] > z[1]) }; });
        box.remove();
        return names;
      };
      return { told: await one(true), plain: await one(false) };
    });
    yes(logo.told.length === 3 && logo.told.every((x) => !x.on) && J(logo.plain.filter((x) => x.on).map((x) => x.t)) === J(['合成左下站', '合成右下站']), 'GM23 站名讓開 Google 的標誌與條款連結：角落的兩站都寫得出名字、沒有蓋到（對照：不讓的話兩個都壓上去）', J(logo));
    // GM24（v1.148.0）放大縮小的動畫途中，真的 Google 的 getZoom() 可能已經是終點、底圖還在半路：編號與沿路的線要跟著底圖走。
    // 量法：每個編號（取最大的）、路的轉角（那條路最北的一點），畫面上的位置跟底圖（投影）說的差幾 px
    const glued = await B.evaluate(async () => {
      const gm = await window.__TQ_GMAPS_LOADER('synth'), { googleMap } = await import('./js/gmapengine.js'), { routeArt } = await import('./js/routeart.js');
      const pts = [[43.06, 141.3], [43.09, 141.35], [43.03, 141.4]], bend = [43.1, 141.31];
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:0;top:0;width:360px;z-index:9999';
      document.body.append(box);
      const map = googleMap(gm, { height: 320, slim: true }), m = map.map;
      box.append(map.el);
      m.noProj = true;                                       // 剛開：地圖還沒準備好，就先放了幾站進去、框好整天
      const art = routeArt(map, { kind: 'day', height: 320, onStop() {}, onLeg() {} });
      const at = (i) => ({ lat: pts[i][0], lng: pts[i][1] });
      const leg = (i, segs) => ({ key: `g${i}`, from: `s${i}`, to: `s${i + 1}`, a: at(i), b: at(i + 1), d: 1, color: '#1f5fbf', ...(segs ? { segs } : {}) });
      art.set({ stops: pts.map((p, i) => ({ key: `s${i}`, id: `s${i}`, n: i + 1, d: 1, name: `合成站${i + 1}`, ...at(i), color: '#1f5fbf' })), legs: [leg(0, [{ walk: false, g: [pts[0], bend, pts[1]] }]), leg(1)] });
      map.fit(pts.map((_, i) => at(i)), { pad: [26, 14], max: 16, home: true });
      const early = { noProj: map.project(...pts[0]).x === -999, z: m.getZoom(), same: art.layoutInfo()?.z === m.getZoom(), pins: map.el.querySelectorAll('.ra-pin').length };
      m.noProj = false; m.fire();
      const xy = (el) => { const q = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el?.style.transform || ''); return q ? [Number(q[1]), Number(q[2])] : [NaN, NaN]; };
      const off = () => {
        const o = xy(map.el.querySelector('.ra')), gap = (a, p) => Math.hypot(o[0] + a[0] - p.x, o[1] + a[1] - p.y), line = map.el.querySelector('.ra-line path[data-road="1"]');
        const len = line ? line.getTotalLength() : 0, way = line ? Array.from({ length: 201 }, (_, i) => line.getPointAtLength((len * i) / 200)) : [];
        const top = way.length ? way.reduce((a, q) => (q.y < a.y ? q : a)) : null;
        return { pin: Math.round(Math.max(...pts.map((p, i) => gap(xy(map.el.querySelector(`.ra-pin[data-n="${i + 1}"]`)), map.project(...p)))) * 10) / 10,
          bend: top ? Math.round(gap([top.x, top.y], map.project(...bend))) : null };
      };
      const wide = () => { const a = map.project(...pts[0]), b = map.project(...pts[2]); return Math.round(Math.hypot(a.x - b.x, a.y - b.y)); };
      await new Promise((r) => setTimeout(r, 900));
      const z0 = m.getZoom(), rest = { ...off(), wide: wide() };
      m.z = z0 + 1; m.drawnZ = z0 + 0.4; m.fire();           // 按了放大：說的是終點，底圖才走到 0.4
      const half = { ...off(), wide: wide(), said: map.view().z - z0 };
      delete m.drawnZ; m.fire();
      const end = { ...off(), wide: wide() };
      await new Promise((r) => setTimeout(r, 250));          // 停下來之後會重排一次
      const calm = off();
      box.remove();
      return { early, rest, half, end, calm };
    });
    const stuck = (o) => o.pin <= 1 && o.bend != null && o.bend <= 8;
    yes(stuck(glued.rest) && glued.half.said === 1 && Math.abs(glued.half.wide / glued.rest.wide - 2 ** 0.4) < 0.02 && stuck(glued.half) && Math.abs(glued.end.wide / glued.rest.wide - 2) < 0.02 && stuck(glued.end) && stuck(glued.calm),
      'GM24 Google 地圖放大的途中（它說已經到了、底圖還在半路）：編號和沿路的線都貼著底圖，走完、停下來也是', J(glued));
    yes(glued.early.noProj && glued.early.z > 4 && glued.early.same && glued.early.pins === 3 && stuck(glued.rest), 'GM24 地圖還沒準備好（拿不到投影）就放了三站進去、框好整天：照地圖說的那一級排出三個編號，準備好之後就對上', J({ early: glued.early, rest: glued.rest }));
    // GM25～GM27（v1.148.1；Yolin 2026-12-23 實機：「兩指放大縮小時路線圖會一直晃，手放開後路線圖還會偏離地圖上的道路」）：
    // 畫面在第 2、3、4 站那裡，第 1 站在約 9,000px 外（第 15 級）；底圖真正的比例跟 getZoom() 差一點點（m.snap）。照 getZoom() 畫的話，差的那一點點乘上 9,000px 就是十幾 px。
    // 第 2、3 站只隔 12px，編號會互相推開。每一步都改中心與層級、觸發一次重畫，馬上從畫面上讀位置；一步接一步，中間不讓它停下來
    const pinch = await B.evaluate(async () => {
      const gm = await window.__TQ_GMAPS_LOADER('synth'), { googleMap } = await import('./js/gmapengine.js'), { routeArt, merc, unmerc, gapTo } = await import('./js/routeart.js');
      const wait = (ms) => new Promise((r) => setTimeout(r, ms)), r1 = (v) => Math.round(v * 10) / 10, C0 = [43.19, 141.0], K = 256 * 2 ** 15, m0 = merc(...C0);
      const at = (dx, dy) => { const [lat, lng] = unmerc([m0[0] + dx / K, m0[1] + dy / K]); return { lat, lng }; };       // 離畫面中央幾 px（第 15 級）
      const pts = [{ lat: 43.06, lng: 141.35 }, at(-60, 20), at(-48, 20), at(90, -50)];
      const road = Array.from({ length: 41 }, (_, i) => { const t = i / 40, p = at(-48 + 138 * t + Math.sin(t * 9) * 14, 20 - 70 * t + Math.sin(t * 13) * 22); return [p.lat, p.lng]; });
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:0;top:0;width:360px;z-index:9999';
      document.body.append(box);
      const map = googleMap(gm, { height: 320, slim: true }), m = map.map;
      box.append(map.el);
      m.snap = true;
      const art = routeArt(map, { kind: 'day', height: 320, onStop() {}, onLeg() {} });
      const leg = (i, segs) => ({ key: `g${i}`, from: `s${i}`, to: `s${i + 1}`, a: pts[i], b: pts[i + 1], d: 1, color: '#1f5fbf', ...(segs ? { segs } : {}) });
      art.set({ stops: pts.map((p, i) => ({ key: `s${i}`, id: `s${i}`, n: i + 1, d: 1, name: `合成站${i + 1}`, ...p, color: '#1f5fbf' })), legs: [leg(0), leg(1), leg(2, [{ walk: false, g: road }])] });
      const cam = async (z) => { m.c = { lat: C0[0], lng: C0[1] }; m.z = z; m.fire(); await wait(260); };                     // 停在那一級、等它排好
      const xy = (el) => { const q = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(el?.style.transform || ''); return q ? [Number(q[1]), Number(q[2])] : null; };
      const proj = (lat, lng) => { const q = map.project(lat, lng); return [q.x, q.y]; }, sub = (a, b) => [a[0] - b[0], a[1] - b[1]], far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      const world = () => (proj(...unmerc([m0[0] + 0.001, m0[1]]))[0] - proj(...C0)[0]) / 0.001;                              // 底圖真正的比例：整個世界現在寬幾 px
      const back = (p) => { const a = proj(...C0), k = world(); return unmerc([m0[0] + (p[0] - a[0]) / k, m0[1] + (p[1] - a[1]) / k]); };   // 畫面上的一點是哪個經緯度
      const away = () => far(proj(pts[0].lat, pts[0].lng), proj(...C0));                                                       // 第 1 站離畫面中央多遠
      const read = () => {
        const o = xy(map.el.querySelector('.ra')), here = (el) => { const p = xy(el); return p ? [p[0] + o[0], p[1] + o[1]] : null; };
        const pins = [2, 3, 4].map((n) => here(map.el.querySelector(`.ra-pin[data-n="${n}"]`)));
        const line = map.el.querySelector('.ra-line path[data-road="1"]'), nums = (s) => (s || '').match(/-?\d+(?:\.\d+)?/g)?.map(Number) || [];
        const P = nums(line?.getAttribute('d')).reduce((a, v, i, l) => (i % 2 ? [...a, [l[i - 1] + o[0], v + o[1]]] : a), []);
        // 編號照第 2、3、4 站的順序。第 4 站旁邊沒有別站、不會被推開：它離底圖多遠就是整層差多少（err）；推開多少、箭頭在哪，都扣掉這個再看，一條斷言只管一件事
        const real = [1, 2, 3].map((i) => proj(pts[i].lat, pts[i].lng)), err = pins[2] ? sub(pins[2], real[2]) : [999, 999];
        const heads = [...map.el.querySelectorAll('.ra-head path[data-leg="g2"]')].flatMap((e) => e.getAttribute('d').split('Z').filter(Boolean)).map((d) => { const q = nums(d); return sub([q[4] + o[0], q[5] + o[1]], err); });
        return {
          gap: Math.hypot(...err), push: [0, 1].map((i) => (pins[i] ? sub(sub(pins[i], real[i]), err) : [999, 999])),
          line: P.length > 1 ? Math.max(...road.map((q) => gapTo(proj(...q), P))) : 999,                                        // 那條路的每一個點離畫出來的線多遠
          name: [2, 3, 4].map((n) => { const t = [...map.el.querySelectorAll('.ra-name')].find((e) => e.textContent === `合成站${n}` && !e.classList.contains('is-off')), p = here(t); return p && pins[n - 2] ? sub(p, pins[n - 2]).map(r1).join() : '—'; }),
          heads, shot: map.el.querySelector('.ra-pin[data-n="4"]')?.classList.contains('has-photo'),
          trap: away() * Math.abs((256 * 2 ** map.view().z) / world() - 1),                                                     // 這一刻照 getZoom() 畫的話會偏多少（情境成立的證明）
        };
      };
      // 一步：中心往旁邊挪一點、層級到 z。回畫面上的樣子
      const step = (z, i = 0) => { m.c = { lat: C0[0] + i * 2e-5, lng: C0[1] - i * 3e-5 }; m.z = z; m.fire(); return read(); };
      const apart = (a, b) => Math.max(...[0, 1].map((j) => far(a.push[j], b.push[j])));  // 第 2、3 站被推開的樣子差多少
      // 手勢：從 a 級到 b 級，每一步都量，記最差的。jumps＝推開的樣子換了幾次（差 1px 以上才算換）
      const go = (a, b, n) => {
        const st = read(), geo = st.heads.map(back), out = { gap: 0, line: 0, trap: 0, push: 0, name: 0, head: 0, jumps: 0 }, worst = (key, v) => { out[key] = Math.max(out[key], v); };
        let last = st;
        for (let i = 1; i <= n; i++) {
          const q = step(a + ((b - a) * i) / n, i);
          for (const key of ['gap', 'line', 'trap']) worst(key, q[key]);
          worst('push', apart(q, st));
          worst('head', q.heads.length === geo.length ? Math.max(0, ...q.heads.map((p, j) => far(p, proj(...geo[j])))) : 999);
          if (q.name.join('|') !== st.name.join('|')) out.name++;
          if (apart(q, last) > 1) { out.jumps++; last = q; }
        }
        return { ...Object.fromEntries(Object.entries(out).map(([k, v]) => [k, r1(v)])), heads: geo.length, names: st.name };
      };
      // 停下來的那一級挑「圖磚寬度剛好差半個 px」的（256 × 2^0.8903 ≈ 474.5、256 × 2^0.0252 ≈ 260.5），照 getZoom() 畫就會停在歪掉的地方
      await cam(15);
      const first = Math.round(away()), rest = read();
      const zin = go(15, 15.8803, 18);
      m.z = 15.8903;                                                                     // 最後一次通知之後，底圖自己又挪了一點（沒有再通知）
      await wait(260);
      const inEnd = read();
      await cam(15.8903);
      const zout = go(15.8903, 15.0252, 18); await wait(260); const outEnd = read();
      // 一口氣縮小超過一級：中途重排一次
      await cam(15.4); const long = go(15.4, 13.8, 32); await wait(260);
      // 手指很慢：一步只差 0.001 級，底圖的比例大多沒變、偶爾一次跳 0.2%（圖磚寬度多 1px）。差這麼少也要跟著動
      await cam(15.9); const slow = go(15.9, 15.93, 30); await wait(260);
      await cam(19); const close = read();
      // 兩指按著停一下、還沒放手：不重排；放手之後才重排。途中第 4 站的照片到了，也等到那時候才換上去
      await cam(15);
      const finger = (id, x) => new Touch({ identifier: id, target: map.el, clientX: x, clientY: 160 });
      const touch = (type, touches) => map.el.firstElementChild.dispatchEvent(new TouchEvent(type, { touches, changedTouches: [finger(1, 120)], bubbles: true, cancelable: true }));
      const before = read();
      touch('touchstart', [finger(1, 120), finger(2, 240)]);
      step(15.2, 1); step(15.5, 2);
      art.photo('s3', 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==');
      const midway = read();
      await wait(420);
      const holding = read();
      touch('touchend', []);
      await wait(260);
      const freed = read();
      box.remove();
      const end = (q) => ({ gap: r1(q.gap), line: r1(q.line), trap: r1(q.trap) });
      return { first, zin, zout, long, slow, ends:[inEnd, outEnd, close].map(end), regroup: [r1(apart(rest, inEnd)), r1(apart(inEnd, outEnd))],
        hold: { mid: r1(apart(before, midway)), still: r1(apart(before, holding)), after: r1(apart(before, freed)), shots: [midway.shot, holding.shot, freed.shot] } };
    });
    const glue = (o) => o.gap <= 1 && o.line <= 1.5, { zin, zout, long, slow, ends, hold } = pinch;
    yes(pinch.first > 8000 && [zin, zout, slow, ends[0], ends[1]].every((o) => o.trap > 8), 'GM25 前置：第 1 站在畫面外很遠，照 getZoom() 畫的話會偏 8px 以上（放大、縮小、很慢地放大的途中，與兩次停下來的地方都有這種時刻）', J({ first: pinch.first, trap: [zin, zout, slow, ...ends].map((o) => o.trap) }));
    yes([zin, zout, long, slow].every(glue), `GM25 兩指放大、縮小的每一步，編號和沿路的線都貼著底圖（放大時編號最多差 ${zin.gap}、線 ${zin.line}px；縮小 ${zout.gap}、${zout.line}px；很慢地放大 ${slow.gap}、${slow.line}px）`, J([zin, zout, long, slow]));
    yes(ends.slice(0, 2).every(glue), `GM25 放手停下來之後，編號和線也貼著底圖（線最多差 ${ends[0].line}、${ends[1].line}px），底圖停下來時自己又挪了一點也一樣`, J(ends));
    yes(glue(ends[2]), `GM25 放到很大（第 19 級）：線還是貼著路，沒有少掉彎（最多差 ${ends[2].line}px）`, J(ends[2]));
    yes(zin.push <= 1 && zout.push <= 1 && pinch.regroup.every((v) => v > 2), 'GM26 縮放的途中，靠太近而推開的兩個編號不會自己挪來挪去；停下來才重排一次', J({ zin: zin.push, zout: zout.push, regroup: pinch.regroup }));
    yes(zin.name === 0 && zout.name === 0 && zin.names.filter((v) => v !== '—').length >= 2, 'GM26 縮放的途中，站名留在編號的同一邊', J([zin.names, zin.name, zout.names, zout.name]));
    yes(zin.heads >= 1 && zout.heads >= 2 && zin.head <= 2.5 && zout.head <= 2.5, 'GM26 縮放的途中，箭頭留在路上的同一個地方，不沿著線滑', J([zin.heads, zin.head, zout.heads, zout.head]));
    yes(long.jumps === 1, 'GM26 一口氣縮小超過一級：中途重排一次，不會全部疊成一團', J(long));
    yes(hold.mid <= 1 && hold.still <= 1 && hold.after > 2 && J(hold.shots) === J([false, false, true]), 'GM27 兩指還按在地圖上、停著不動：不重排；放手之後才重排，途中到的照片也那時候才換上去', J(hold));
    const z2 = await openDay(B, TRIP_SORT, 2);
    const c2z = await chipsOf(2);
    const sp0 = await spread([2, 3, 4]), full0 = await spread([1, 2]);
    // v1.126.0 Yolin：「路線圖會自動放大的話就不需要按鈕了」——標籤列只有「整天路線」＋每一站
    yes(!!z2 && z2.google && !!c2z && c2z.pins === '1,2,3,4' && c2z.area.length === 0 && J(c2z.all) === J(['0', '1', '2', '3', '4']),
      'GZ01 同一天先長距離移動、之後三站擠在一起：標籤列只有「整天路線」和四站，沒有另外的放大鈕', J(c2z));
    yes(sp0 >= 0 && sp0 < 12 && full0 > 80 && J(c2z.pills) === J(['2–4']), 'GZ01 前置：整天的地圖上那三站擠在一起、併成一塊寫「2–4」，遠的那一站離很遠', J({ sp0, full0, pills: c2z.pills }));

    // 回放跟著放大（v1.126.0）：停在第 1 站（遠的那一站）時是整天；到第 2 站（進了那一區）放大；區內移動維持；走完回到整天
    const phaseIs = (ph, st) => B.waitForFunction((p, s) => {
      const dm = document.querySelector('.daycollapse[data-day="2"] .itin-mapfold .daymap') || document.querySelector('.daycollapse.open .itin-mapfold .daymap');
      const b = dm && dm.querySelector('.dm-player');
      return !!b && b.dataset.phase === p && (s === '' || b.dataset.step === s);
    }, { timeout: 15000, polling: 50 }, ph, st).then(() => true, () => false);
    // 相位與量距離在同一次頁內讀取（分兩次讀會有空檔：移動只有 1.2 秒，量到的可能已經是下一個相位的畫面）
    const snapAt = (ph, st) => B.waitForFunction((p, s) => {
      const dm = document.querySelector('.daycollapse[data-day="2"] .itin-mapfold .daymap') || document.querySelector('.daycollapse.open .itin-mapfold .daymap');
      const b = dm && dm.querySelector('.dm-player');
      if (!b || b.dataset.phase !== p || b.dataset.step !== s) return false;
      if (dm.querySelector('.tm[data-fly]')) return false;   // 鏡頭還在滑（v1.130.0）：等它停
      return { sp: window.__rd.span(dm, [2, 3, 4]) };
    }, { timeout: 15000, polling: 30 }, ph, st).then((hd) => hd.jsonValue(), () => null);
    // GF01（v1.130.0）用：每個畫面記一次那三站的距離與「鏡頭是不是在滑」，之後看放大是不是一路經過中間的大小
    await B.evaluate(() => {
      window.__gfSp = [];
      const dm = document.querySelector('.daycollapse[data-day="2"] .itin-mapfold .daymap') || document.querySelector('.daycollapse.open .itin-mapfold .daymap');
      const one = () => {
        const sp = window.__rd.span(dm, [2, 3, 4]);
        if (sp >= 0) window.__gfSp.push({ sp, fly: !!dm.querySelector('.tm[data-fly]') });
        if (window.__gfSp.length < 2000 && dm.isConnected) requestAnimationFrame(one);
      };
      requestAnimationFrame(one);
    });
    const cams0 = await B.evaluate(() => window.__gm.cams.length);
    await click('.dm-play');
    const s1 = await snapAt('stop', '1');
    yes(!!s1 && s1.sp >= 0 && s1.sp < 12, 'GZ05 播放停在第 1 站（區外）：地圖是整天的大小', J(s1));
    const s2 = await snapAt('stop', '2');
    yes(!!s2 && s2.sp > 60, 'GZ06 播放到第 2 站（長距離之後進了那一區）：地圖自動放大到那一區，三站拉開超過 60 像素', J(s2));
    // GF01：放大不是瞬間跳過去——滑的那段期間量到的距離，有落在「整天的大小」與「放大後的大小」中間的；鏡頭層級也經過小數
    const gf = await B.evaluate((c0) => ({ sp: window.__gfSp.slice(), zs: window.__gm.cams.slice(c0) }), cams0);
    const midSp = gf.sp.filter((x) => x.fly && s1 && s2 && x.sp > s1.sp + 5 && x.sp < s2.sp - 5).length;
    const midZ = gf.zs.filter((z) => Math.abs(z - Math.round(z)) > 0.01).length;
    yes(!!s1 && !!s2 && midSp >= 3 && midZ >= 3 && Number.isInteger(gf.zs[gf.zs.length - 1]),
      'GF01 自動放大是一路滑過去的：滑的期間至少三個畫面的大小落在放大前後之間、鏡頭層級經過小數，停下來時是整數層級', J({ from: s1 && s1.sp, to: s2 && s2.sp, midSp, midZ, last: gf.zs[gf.zs.length - 1], frames: gf.sp.length }));
    const s3 = await snapAt('move', '3');
    yes(!!s3 && s3.sp > 60, 'GZ09 區內從第 2 站往第 3 站移動的當下：維持放大（線看得出來）', J(s3));
    // 放大著的時候暫停、點「整天路線」：回到全部站（不是停在那一區）
    const at3 = await phaseIs('stop', '3');
    await click('.dm-play');
    await click('.rm-chip.is-all');
    await sleep(800);
    const sp2 = await spread([2, 3, 4]), c2b = await chipsOf(2);
    yes(at3 && sp2 >= 0 && sp2 < 12 && J(c2b.pressed) === J(['0']), 'GZ03 放大著的時候暫停、點「整天路線」：回到看得到全部站的大小（不是停在那一區）', J({ at3, sp2, c2b }));
    // 繼續播：使用者剛剛自己縮回整天，下一步還在那一區 → 再放大
    await click('.dm-play');
    const s4 = await snapAt('move', '4');
    yes(!!s4 && s4.sp > 60, 'GZ10 自己縮回整天之後繼續播、下一步還在那一區：地圖再放大回去', J(s4));
    const end = await phaseIs('done', '');
    await sleep(800);
    const spP4 = await spread([2, 3, 4]), cP4 = await chipsOf(2);
    yes(end && spP4 >= 0 && spP4 < 12 && J(cP4.pressed) === J(['0']), 'GZ07 這一天走完：地圖回到整天', J({ end, spP4, cP4 }));
    // 再播一次到第 2 站（放大著）、暫停、按地圖上的「回到整天路線」
    await click('.dm-play');
    const s5 = await snapAt('stop', '2');
    await click('.dm-play');
    await click('.tm-home');
    await sleep(800);
    const sp3 = await spread([2, 3, 4]);
    yes(!!s5 && s5.sp > 60 && sp3 >= 0 && sp3 < 12, 'GZ04 放大著的時候按地圖上的「回到整天路線」：也回到全部站', J({ s5, sp3 }));
    // 對照：沒有分區的那一天播放，地圖不動
    await openDay(B, TRIP_SORT, 1);
    // 地圖有沒有動：整層的位移（.ra）、每個編號相對這一層的位置（縮放才會變）、鏡頭被叫了幾次，三樣一起比
    const viewOf = () => B.evaluate(() => {
      const dm = window.__rd.day(1);
      if (!dm || !dm.querySelector('.ra')) return { v: '', cams: -1, n: 0, step: '' };   // 地圖沒畫出來：讓 GZ08 照實紅，後面的項目也跑得到
      return { v: [dm.querySelector('.ra').style.transform, ...[1, 2, 3, 4].map((n) => String(window.__rd.at(dm, n)))].join('|'), cams: window.__gm.cams.length, n: window.__rd.ns(dm).length, step: dm.querySelector('.dm-player')?.dataset.step || '' };
    });
    const view0 = await viewOf();
    await B.evaluate(() => document.querySelector('.daycollapse.open .itin-mapfold .daymap .dm-play')?.click());
    await B.waitForFunction(() => { const b = document.querySelector('.daycollapse.open .itin-mapfold .daymap .dm-player'); return !!b && b.dataset.phase === 'stop' && b.dataset.step === '2'; }, { timeout: 15000, polling: 50 }).catch(() => {});
    const view1 = await viewOf();
    await B.evaluate(() => document.querySelector('.daycollapse.open .itin-mapfold .daymap .dm-play')?.click());   // 暫停
    yes(view1.step === '2' && view0.n === 4 && view1.v === view0.v && view1.cams === view0.cams, 'GZ08 對照：沒有分區的那一天播放，地圖不跟著動（整層與每個編號的位置沒變、鏡頭沒被叫過）', J({ step: view1.step, same: view1.v === view0.v, cams: view1.cams - view0.cams, n: view0.n }));

    // GP01 調整行程頁每一天的標題列（v1.126.0；Yolin「兩個按鈕不要換行，可以適當縮小」）：按鈕都跟「第 N 天」同一行、不超出畫面
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_SORT}/plan`);
    await B.waitForSelector('.plan-divider .pd-opt', { timeout: 10000 }).catch(() => {});
    await sleep(400);
    const pdl = await B.evaluate(() => [...document.querySelectorAll('.plan-divider')].map((d) => {
      const t = d.querySelector('.pd-day').getBoundingClientRect();
      const bs = [...d.querySelectorAll('button')].map((b) => { const r = b.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), right: Math.round(r.right), h: Math.round(r.height) }; });
      return { day: d.dataset.day, n: bs.length, titleH: Math.round(t.height), sameRow: bs.every((b) => b.top < t.bottom && b.bottom > t.top), inside: bs.every((b) => b.right <= innerWidth), h44: bs.every((b) => b.h >= 44), w: innerWidth };
    }));
    await B.screenshot({ path: '.logs/gp01_plan_390.png', fullPage: true }).catch(() => {});   // 觀感只有看圖才知道（不是斷言）
    const withBtn = pdl.filter((x) => x.n > 0);
    const upTo2 = withBtn.filter((x) => x.n <= 2);
    yes(upTo2.some((x) => x.n === 2) && upTo2.every((x) => x.sameRow && x.inside && x.h44 && x.titleH < 40),
      'GP01 調整行程頁（390px）：有兩顆按鈕的那一天（這裡是排順序＋出發時刻），兩顆都跟「第 N 天」同一行、沒換行、沒超出畫面、標題沒被擠成兩行、按鈕高度仍 ≥ 44', J(pdl));

    // GR：推薦景點的「哪一天」——這趟每一站都只有 Google 地點（記錄裡沒有 lat／lng），三天都要選得到
    const noLat = await B.evaluate(async (t) => (await import('./js/store.js')).spotsOf(t).filter((s) => s.googlePlaceId).every((s) => s.lat == null && s.lng == null), TRIP_SORT);
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_SORT}/findspot`);
    await B.waitForSelector('.fs-reclink', { timeout: 10000 }).catch(() => {});
    await B.evaluate(() => document.querySelector('.fs-reclink')?.click());
    await B.waitForSelector('.fs-rec .fs-rec-day', { timeout: 10000 }).catch(() => {});
    const rd = await B.evaluate(() => ({ days: [...document.querySelectorAll('.fs-rec .fs-rec-day option')].map((o) => o.value), msg: document.querySelector('.fs-rec .fs-recmsg')?.textContent || '' }));
    yes(noLat && J(rd.days) === J(['1', '2', '3']), 'GR01 推薦景點的「哪一天」：只有 Google 地點、記錄裡沒座標的站也算有位置，三天都選得到', J({ noLat, rd }));
    // 選單不在（沒有任何一天有位置）時不要丟例外：讓 GR02 照實紅，後面的項目也跑得到
    await B.evaluate(() => { const s = document.querySelector('.fs-rec .fs-rec-day'); if (!s) return; s.value = '3'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await sleep(200);
    const rq0 = mapsReqs.filter((r) => r.who === 'B' && r.op === 'recommend' && r.t === TRIP_SORT).length;
    await B.evaluate(() => document.querySelector('.fs-rec-cats button[data-cat="food"]')?.click());
    await sleep(1200);
    const rqs = mapsReqs.filter((r) => r.who === 'B' && r.op === 'recommend' && r.t === TRIP_SORT);
    let rb = {}; try { rb = JSON.parse(rqs[rqs.length - 1].body).args || {}; } catch { rb = {}; }
    const stop3 = await B.evaluate(() => [...document.querySelectorAll('.fs-rec .fs-rec-stop option')].map((o) => o.textContent));
    yes(rqs.length === rq0 + 1 && rb.cat === 'food' && rb.lat === GC[PZ[4]].lat && rb.lng === GC[PZ[4]].lng && J(stop3) === J(['合成第三天 附近']),
      'GR02 選第 3 天、點「美食」：送出的查詢中心是那一站的 Google 座標', J({ n: rqs.length - rq0, rb, want: GC[PZ[4]], stop3 }));
    const recAfter = await B.evaluate(async (t) => (await import('./js/store.js')).spotsOf(t).filter((s) => s.googlePlaceId).every((s) => s.lat == null && s.lng == null), TRIP_SORT);
    yes(recAfter, 'GR03 取來的 Google 座標沒有寫進景點記錄');
  }

  // ================= GO：總覽地圖的整趟回放（v1.127.0） =================
  // 從行程分頁的「總覽」進去。TRIP_SORT：第 1 天 5 站（4 站有位置、1 站沒有）、第 2 天 4 站（遠 1＋擠在一起 3）、第 3 天 1 站。
  {
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_SORT}/itinerary`);
    await B.waitForSelector('.dc-overview', { timeout: 10000 }).catch(() => {});
    await B.evaluate(() => { const c = document.querySelector('.daystrip [data-day="0"], .ds-day[data-day="0"], .ds-ov'); if (c) c.click(); });
    await B.waitForFunction(() => document.querySelector('.dc-overview .daymap .tm.is-google .ra-pin'), { timeout: 15000 }).catch(() => {});
    await sleep(600);
    // 讀總覽現在的樣子：每一站在哪（同一帶的站合成一塊，合在一起的就是同一個位置）、播放列、哪一天被標出來
    const omRead = (t) => {
      const o = document.querySelector('.dc-overview .daymap');
      if (!o) return null;
      const at = (id) => window.__rd.spot(o, `${t}-${id}`), dist = (a, b) => window.__rd.far([at(a), at(b)]);
      const b = o.querySelector('.dm-player');
      return { spots: window.__rd.spots(o).map((x) => x.slice(t.length + 1)).sort().join(','),
        near: dist('Z1', 'Z3'),            // 第 2 天擠在一起的那幾站，頭尾相距幾像素
        far: dist('Z0', 'Z1'),             // 第 2 天遠的那一站到近的
        whole: dist('S0', 'Z4'),           // 第 1 天第一站到第 3 天那一站（整趟的尺度）
        d1span: dist('S0', 'S1'),          // 第 1 天頭尾兩站（位置 0 與 3）相距幾像素
        playday: o.dataset.playday || '', dimDays: [...new Set([...o.querySelectorAll('.ra-pin.is-dim')].flatMap((p) => p.dataset.days.split(',')))].sort(),
        now: [...o.querySelectorAll('.ra-pin.is-now')].flatMap((p) => p.dataset.spots.split(',')).map((x) => x.slice(t.length + 1)),
        nowDay: [...o.querySelectorAll('.om-day.is-now')].map((x) => x.dataset.day),
        phase: b ? b.dataset.phase : '', step: b ? b.dataset.step : '', where: b ? (b.querySelector('.dm-where')?.textContent || '') : '', prog: b ? (b.querySelector('.dm-prog')?.textContent || '') : '',
        clock: b ? !b.querySelector('.dm-clock')?.hidden : null, cursor: !o.querySelector('.rm-cursor')?.hidden };
    };
    const o0 = await B.evaluate(omRead, TRIP_SORT) || {};   // 沒有總覽地圖：讓 GO01～GO10 照實紅，不要丟例外（後面的項目也跑得到）
    yes(o0.spots === 'S0,S1,S2,S3,Z0,Z1,Z2,Z3,Z4' && o0.phase === 'idle' && o0.prog === '共 10 站' && o0.playday === '' && !o0.cursor && o0.now.length === 0,
      'GO01 總覽地圖下面有播放列：整趟 10 站（9 站在地圖上＋1 站沒有位置），還沒播時沒有游標、沒有哪一站哪一天被標出來', J(o0));
    yes(o0.near >= 0 && o0.near < 12 && o0.whole > 60, 'GO01 前置：整趟的大小下，第 2 天擠在一起的那幾站相距不到 12 像素', J(o0));
    // 把播放列走過的每一個狀態記下來（phase:step），之後看換天有沒有畫移動
    await B.evaluate(() => {
      const b = document.querySelector('.dc-overview .daymap .dm-player');
      window.__omSeq = [];
      const push = () => { const k = b.dataset.phase + ':' + b.dataset.step; if (window.__omSeq[window.__omSeq.length - 1] !== k) window.__omSeq.push(k); };
      if (b) new MutationObserver(push).observe(b, { attributes: true, attributeFilter: ['data-phase', 'data-step'] });
    });
    const tap = (...sels) => B.evaluate((list) => { const o = document.querySelector('.dc-overview .daymap'); for (const s of list) o?.querySelector(s)?.click(); }, sels);
    await B.evaluate(`window.__omRead = ${omRead.toString()}`);
    const omAt = (ph, st) => !o0.phase ? null : B.waitForFunction((p, s, t) => {
      const r = window.__omRead(t);
      return r && r.phase === p && r.step === s && !document.querySelector('.dc-overview .daymap .tm[data-fly]') ? r : false;
    }, { timeout: 20000, polling: 30 }, ph, st, TRIP_SORT).then((hd) => hd.jsonValue(), () => null);
    await tap('.dm-speed', '.dm-play');   // ×2 再播
    const a1 = await omAt('stop', '1');
    yes(!!a1 && a1.playday === '1' && J(a1.dimDays) === J(['2', '3']) && J(a1.nowDay) === J(['1']) && a1.where.startsWith('第 1 天・1. ') && J(a1.now) === J(['S0']) && !a1.cursor && a1.clock === false,
      'GO02 播到第 1 天第 1 站：播放列寫「第 1 天・1. 站名」、不顯示時刻，地圖上那一站變大，別天的退後、下面第 1 天那一格標出來', J(a1));
    // 補（跑過突變之後才加，見 overplay127.json 第 2 條的註）：GO03 分不出「框第 2 天」與「整趟」——第 2 天遠的那一站本來就撐滿整趟。用第 1 天驗。
    // v1.148.0：整趟的大小下，第 1 天那四站併成一塊（相距 0）
    yes(!!a1 && o0.d1span >= 0 && o0.d1span < 12 && a1.d1span > 60, 'GO10 播到第 1 天：地圖放大到第 1 天的範圍（整趟時頭尾兩站擠在一起，現在拉開超過 60 像素）', J({ now: a1 && a1.d1span, whole: o0.d1span }));
    const a5 = await omAt('stop', '6');
    yes(!!a5 && a5.playday === '2' && a5.where.startsWith('第 2 天・1. ') && a5.near >= 0 && a5.near < 12 && a5.far > 80,
      'GO03 換到第 2 天第 1 站（遠的那一站）：地圖框的是第 2 天整天（遠近兩頭都在，近的三站還擠著）', J(a5));
    const a6 = await omAt('stop', '7');
    yes(!!a6 && a6.playday === '2' && a6.near > 60, 'GO04 第 2 天走到擠在一起的那一區：地圖再放大到那一區（三站拉開超過 60 像素）', J(a6));
    await B.evaluate(() => document.querySelector('.dc-overview .daymap')?.scrollIntoView({ block: 'start' }));
    await B.screenshot({ path: '.logs/go_overview_390.png' }).catch(() => {});   // 觀感只有看圖才知道（不是斷言）
    const a9 = await omAt('stop', '10');
    yes(!!a9 && a9.playday === '3' && a9.where.startsWith('第 3 天・1. ') && J(a9.nowDay) === J(['3']), 'GO05 換到第 3 天（只有一站）：標出第 3 天', J(a9));
    const ad = await omAt('done', '10');
    await sleep(800);
    const o9 = await B.evaluate(omRead, TRIP_SORT);
    const seq = await B.evaluate(() => window.__omSeq);
    yes(!!ad && ad.where === '整趟走完了' && !!o9 && o9.playday === '' && o9.dimDays.length === 0 && Math.abs(o9.whole - o0.whole) <= 3 && Math.abs(o9.near - o0.near) <= 3 && !o9.cursor,
      'GO06 整趟走完：地圖回到整趟的大小（跟播之前一樣）、游標收起來、沒有哪一天被標著', J({ ad: ad && ad.where, o9, whole0: o0.whole }));
    yes(seq.includes('move:2') && seq.includes('move:7') && !seq.includes('move:6') && !seq.includes('move:10') && seq.includes('stop:6') && seq.includes('stop:10'),
      'GO07 同一天裡的站之間有畫移動（第 2、7 步），換天不畫移動（第 6、10 步直接到站）——天與天之間怎麼走我們不知道', J(seq));
    yes(seq.includes('missing:5'), 'GO08 沒有位置的那一站（第 1 天第 5 站）照樣停一步、寫明沒有位置，不默默跳過', J(seq));
    // 放大著的時候按地圖上的「回到整趟」
    await tap('.dm-play');
    const b7 = await omAt('stop', '7');
    await tap('.dm-play', '.tm-home');
    await sleep(800);
    const oh = await B.evaluate(omRead, TRIP_SORT);
    yes(!!b7 && b7.near > 60 && !!oh && Math.abs(oh.whole - o0.whole) <= 3, 'GO09 回放放大著的時候按地圖上的回家鈕：回到整趟（不是停在那一區）', J({ b7near: b7 && b7.near, oh, whole0: o0.whole }));
  }

  // ================= GV：畫面高度錯位的保險（v1.127.0；原因是猜的，這裡只驗「量到才動、量不到不動」） =================
  {
    const vp = await B.evaluate(async () => {
      const { checkViewport, VP_KEY, VP_GAP } = await import('./js/install.js');
      const fake = (ih, sh, iw = 440) => { const calls = []; const st = {}; return { w: { innerHeight: ih, innerWidth: iw, scrollY: 120, screen: { height: sh }, visualViewport: { height: ih, offsetTop: 0 }, scrollTo: (x, y) => calls.push(y), localStorage: { setItem: (k, v) => { st[k] = v; } } }, calls, st }; };
      const bad = fake(700, 956), ok = fake(956, 956), edge = fake(956 - VP_GAP, 956), land = fake(440, 956, 956), browser = fake(700, 956);
      const r = { bad: checkViewport(bad.w, true), ok: checkViewport(ok.w, true), edge: checkViewport(edge.w, true), land: checkViewport(land.w, true), browser: checkViewport(browser.w, false) };
      let rec = null; try { rec = JSON.parse(bad.st[VP_KEY]); } catch { rec = null; }
      return { fixed: Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.fixed])), badCalls: bad.calls, okCalls: ok.calls.length + edge.calls.length + land.calls.length + browser.calls.length,
        rec: rec && { ih: rec.ih, sh: rec.sh, y: rec.y }, otherRec: [ok, edge, land, browser].some((f) => Object.keys(f.st).length > 0) };
    });
    yes(vp.fixed.bad === true && J(vp.badCalls) === J([121, 120]) && J(vp.rec) === J({ ih: 700, sh: 956, y: 120 }),
      'GV01 主畫面 App、直放、視窗比螢幕矮很多：捲 1px 再捲回原位，並記下當時的高度', J(vp));
    yes(vp.fixed.ok === false && vp.fixed.edge === false && vp.fixed.land === false && vp.fixed.browser === false && vp.okCalls === 0 && vp.otherRec === false,
      'GV02 高度正常、差距剛好在門檻上、橫放、在瀏覽器裡（不是主畫面 App）：都不動、不記', J(vp));
  }

  // ================= GH：路線圖從前一晚的住宿出發（v1.129.0；Yolin 2026-12-15 選 2） =================
  // 放在最後才加住宿：前面 GO／GZ 的行程沒有住宿（換天不畫移動那些照舊驗）。
  // TRIP_SORT 5/20～5/22：甲館住 5/20 那一晚（＝第 2 天的出發點，有 Google 地點）；乙館住 5/21 那一晚（＝第 3 天的出發點，手動打的、沒有 Google 地點，但記錄裡留著以前免費地圖查的座標——那份不准畫上 Google 地圖）。
  {
    // 加住宿之前上游從沒收過這個地點代號（存下住宿的那一刻，畫面上開著的總覽就會重畫、去取一次——所以基準要在存之前量）
    const stayUp0 = upCalls.filter((c) => c.url.includes(PSTAY)).length;
    const before = await B.evaluate(async (o) => {
      const s = await import('./js/store.js');
      const n0 = s.spotsOf(o.t).length;
      await s.put({ id: o.t + '-stayA', type: 'stay', tripId: o.t, name: '合成甲館', checkIn: '2031-05-20', checkOut: '2031-05-21', placeId: o.pid });
      await s.put({ id: o.t + '-stayB', type: 'stay', tripId: o.t, name: '合成乙館', checkIn: '2031-05-21', checkOut: '2031-05-22', lat: o.c.lat + 0.5, lng: o.c.lng + 0.4 });   // 記錄裡有舊座標（以前免費地圖查的）、沒有 Google 地點
      return { n0 };
    }, { t: TRIP_SORT, pid: PSTAY, c: C });
    // from／to：從住宿出發的線、接回住宿的線各幾條（v1.148.0 起最後一站也接回今晚的住宿；中間有沒位置的站時是細的淡線，kind 是 gap）
    const dayRead = (d) => B.evaluate((day) => {
      const dm = window.__rd.day(day);
      if (!dm) return null;
      const b = dm.querySelector('.dm-player'), st = dm.querySelectorAll('.ra-pin.is-stay');
      const lines = [...dm.querySelectorAll('.ra-line path')], stay = (k) => lines.filter((p) => p.dataset[k].startsWith('stay:')).map((p) => p.dataset.kind);
      return { origin: dm.dataset.origin || '', stays: st.length, from: stay('from'), to: stay('to'),
        pins: window.__rd.ns(dm), chips: [...dm.querySelectorAll('.rm-chip')].map((c) => c.dataset.n),
        stayLabel: st[0]?.getAttribute('aria-label') || '', note: dm.querySelector('.rm-staynote')?.textContent || '',
        gap: window.__rd.far([window.__rd.xy(st[0]), window.__rd.at(dm, 1)]), prog: b?.querySelector('.dm-prog')?.textContent || '' };
    }, d);
    // 播一天，記下播放列走過的每個狀態（phase:step:from）與出發那一段寫的字
    const playDay = async (d) => {
      await B.evaluate((day) => {
        const dm = document.querySelector(`.daycollapse[data-day="${day}"] .itin-mapfold .daymap`) || document.querySelector('.daycollapse.open .itin-mapfold .daymap');
        const b = dm && dm.querySelector('.dm-player');
        window.__ghSeq = []; window.__ghText = '';
        if (!b) return;                                       // 沒有播放列：讓斷言照實紅
        const push = () => { const k = b.dataset.phase + ':' + b.dataset.step + ':' + (b.dataset.from || ''); if (window.__ghSeq[window.__ghSeq.length - 1] !== k) window.__ghSeq.push(k);
          if (b.dataset.from === 'stay') window.__ghText = b.querySelector('.dm-where')?.textContent || ''; };
        new MutationObserver(push).observe(b, { attributes: true, attributeFilter: ['data-phase', 'data-step', 'data-from'] });
        dm.querySelector('.dm-speed').click(); dm.querySelector('.dm-speed').click();   // ×4
        dm.querySelector('.dm-play').click();
      }, d);
      await B.waitForFunction(() => window.__ghSeq.some((k) => k.startsWith('stop:2')), { timeout: 15000, polling: 30 }).catch(() => {});
      const r = await B.evaluate(() => ({ seq: window.__ghSeq.slice(0, 4), text: window.__ghText }));
      await B.evaluate((day) => { const dm = document.querySelector(`.daycollapse[data-day="${day}"] .itin-mapfold .daymap`) || document.querySelector('.daycollapse.open .itin-mapfold .daymap'); dm?.querySelector('.dm-play')?.click(); }, d);   // 暫停
      return r;
    };

    await openDay(B, TRIP_SORT, 1);
    const h1 = await dayRead(1);
    const p1 = await playDay(1);
    yes(!!h1 && h1.origin === '' && h1.from.length === 0 && h1.note === '' && p1.seq[0] === 'stop:1:' && !p1.seq.some((k) => k.endsWith(':stay')),
      'GH00 對照：第 1 天前一晚沒有住宿——地圖上沒有從住宿出發的線，播放直接從第 1 站開始（沒有「從住宿出發」那一段）', J({ h1, p1 }));
    yes(!!h1 && h1.stays === 1 && h1.stayLabel.includes('合成甲館') && J(h1.to) === J(['gap']),
      'GH09 第 1 天今晚住合成甲館：地圖上有那一間、最後一站接回去；中間隔著一站沒有位置，所以是細的淡線（不知道怎麼走）', J(h1));

    await openDay(B, TRIP_SORT, 2);
    const h2 = await dayRead(2);
    yes(!!h2 && h2.origin === 'stay' && h2.stays === 1 && J(h2.from) === J(['stay']) && h2.to.length === 0 && h2.stayLabel.includes('合成甲館') && J(h2.pins) === J(['1', '2', '3', '4']) && J(h2.chips) === J(['0', '1', '2', '3', '4']) && h2.prog === '共 4 站' && h2.gap > 40,
      'GH01 第 2 天前一晚住合成甲館（有 Google 地點）：地圖多一根不編號的住宿圖釘、一條線接到第 1 站；站數、編號、標籤列都沒有多（住宿不是一站）', J(h2));
    yes(stayUp0 === 0 && upCalls.filter((c) => c.url.includes(PSTAY)).length > 0,
      'GH05 住宿的座標是畫圖時用地點代號向 Google 取的（加住宿之前上游沒收過、畫了圖之後有收到）', J({ before: stayUp0, after: upCalls.filter((c) => c.url.includes(PSTAY)).length }));
    const p2 = await playDay(2);
    yes(p2.seq[0] === 'move:1:stay' && p2.seq[1] === 'stop:1:' && p2.text.includes('從住宿出發') && p2.text.includes('往第 1 站') && !/\d{1,2}:\d{2}/.test(p2.text),
      'GH02 第 2 天按播放：先從住宿出發、移動到第 1 站才到站；那一段寫「從住宿出發」、不寫時間', J(p2));

    await openDay(B, TRIP_SORT, 3);
    const h3 = await dayRead(3);
    yes(!!h3 && h3.origin === 'nopos' && h3.stays === 0 && h3.from.length === 0 && J(h3.pins) === J(['1']) && h3.note.includes('合成乙館') && h3.note.includes('沒有地圖位置'),
      'GH03 第 3 天前一晚住合成乙館（沒有 Google 地點、記錄裡只有舊的免費地圖座標）：不拿舊座標畫上 Google 地圖、不畫出發點，圖下寫明哪一間沒有地圖位置', J(h3));

    // 總覽：第 2 天從住宿出發（畫移動）；第 3 天不知道從哪出發，照舊不畫移動
    await B.evaluate((h) => { location.hash = h; }, `#/trip/${TRIP_SORT}/itinerary`);
    await B.waitForSelector('.dc-overview', { timeout: 10000 }).catch(() => {});
    await B.evaluate(() => { const c = document.querySelector('.daystrip [data-day="0"], .ds-day[data-day="0"], .ds-ov'); if (c) c.click(); });
    await B.waitForFunction(() => document.querySelector('.dc-overview .daymap .tm.is-google .ra-pin'), { timeout: 15000 }).catch(() => {});
    await sleep(600);
    const ov = await B.evaluate(() => {
      const o = document.querySelector('.dc-overview .daymap');
      const b = o && o.querySelector('.dm-player');
      window.__ghSeq = [];
      const push = () => { const k = b.dataset.phase + ':' + b.dataset.step + ':' + (b.dataset.from || ''); if (window.__ghSeq[window.__ghSeq.length - 1] !== k) window.__ghSeq.push(k); };
      window.__ghFly = [];
      if (!b || !o.querySelector('.tm')) return { cards: [], from: [] };   // 沒有總覽地圖：讓斷言照實紅
      new MutationObserver(push).observe(b, { attributes: true, attributeFilter: ['data-phase', 'data-step', 'data-from'] });
      // GF02 用：鏡頭每開始滑一次（.tm 被加上 data-fly）記下當時播放列在哪一步
      new MutationObserver((rs) => { for (const r of rs) if (r.oldValue === null && r.target.dataset.fly) window.__ghFly.push(b.dataset.phase + ':' + b.dataset.step); })
        .observe(o.querySelector('.tm'), { attributes: true, attributeFilter: ['data-fly'], attributeOldValue: true });
      const r = { origins: o.dataset.origins || '', cards: [...o.querySelectorAll('.ra-card')].map((x) => x.getAttribute('aria-label')),
        from: [...o.querySelectorAll('.ra-line path')].filter((p) => p.dataset.from.startsWith('stay:')).map((p) => p.dataset.day + ':' + p.dataset.kind),
        spots: window.__rd.spots(o).length, prog: b.querySelector('.dm-prog')?.textContent || '' };
      o.querySelector('.dm-speed').click(); o.querySelector('.dm-speed').click(); o.querySelector('.dm-play').click();
      return r;
    });
    await B.waitForFunction(() => document.querySelector('.dc-overview .daymap .dm-player')?.dataset.phase === 'done', { timeout: 40000, polling: 50 }).catch(() => {});
    const oseq = await B.evaluate(() => window.__ghSeq);
    yes(ov.origins === '2' && ov.cards.length === 1 && ov.cards[0].includes('合成甲館') && J(ov.from) === J(['2:stay']) && ov.spots === 9 && ov.prog === '共 10 站'
      && oseq.includes('move:6:stay') && oseq.indexOf('move:6:stay') < oseq.indexOf('stop:6:') && !oseq.some((k) => k.startsWith('move:10:')) && oseq.includes('stop:10:') && !oseq.some((k) => k.startsWith('move:1:')),
      'GH04 總覽：只有第 2 天有住宿出發點（地圖上 9 站、全部 10 站都沒變；一張住宿名牌）；回放換到第 2 天時從住宿出發（第 6 步有移動），換到第 3 天不知道從哪出發、照舊不畫移動', J({ ov, oseq }));
    // GF02（v1.130.0）：換到從住宿出發的那一天，鏡頭只動一次（出發那一段框「住宿＋整天」），到站時不再換框第二次
    const ofly = await B.evaluate(() => window.__ghFly);
    yes(ofly.filter((k) => k === 'move:6').length === 1 && ofly.filter((k) => k === 'stop:6').length === 0 && ofly.includes('stop:7'),
      'GF02 總覽換到從住宿出發的那一天：鏡頭在出發那一段滑一次，到第 1 站時不再動第二次；之後進了擠在一起的那一區才再放大', J(ofly));
    await B.screenshot({ path: '.logs/gh_overview_390.png' }).catch(() => {});   // 觀感只有看圖才知道（不是斷言）

    const after = await B.evaluate(async (o) => {
      const s = await import('./js/store.js');
      const a = s.get(o.t + '-stayA');
      return { n: s.spotsOf(o.t).length, lat: a.lat, lng: a.lng, hasLat: 'lat' in a };
    }, { t: TRIP_SORT });
    yes(after.n === before.n0 && after.n === 10 && after.lat == null && after.lng == null,
      'GH06 景點數沒有變（住宿沒有變成一站）；住宿記錄裡照舊沒有座標（Google 的座標不存）', J({ before, after }));

    // GH07／GH08（宣告完成前補的）：換住宿那天「住宿很遠、當天幾站擠在一起」——長距離是住宿到第 1 站那一段，景點自己之間沒有長距離。
    // 再加一間住 5/19 那一晚（＝第 1 天的出發點）的丙館，在北邊約 110 公里；第 1 天四站排在 3 公里內。
    // 丁館的地點代號上游查不到（404）→ 第 3 天改成「選過但這次取不到」。
    await B.evaluate(async (o) => {
      const s = await import('./js/store.js');
      await s.put({ id: o.t + '-stayC', type: 'stay', tripId: o.t, name: '合成丙館', checkIn: '2031-05-19', checkOut: '2031-05-20', placeId: o.far });
      await s.patch(o.t + '-stayB', { placeId: o.gone });
    }, { t: TRIP_SORT, far: PSTAY_FAR, gone: 'ChIJgmStayGone404' });
    await openDay(B, TRIP_SORT, 1);
    const spread1 = () => B.evaluate(() => {
      const dm = window.__rd.day(1), b = dm && dm.querySelector('.dm-player');
      if (!b) return { origin: '', n: 0, spread: -1, phase: '', step: '' };
      return { origin: dm.dataset.origin || '', n: window.__rd.ns(dm).length, spread: window.__rd.span(dm, [1, 2, 3, 4]), phase: b?.dataset.phase || '', step: b?.dataset.step || '' };
    });
    // 同一天重畫會接著用上次的視野（沒有住宿時的那個）；按「整天路線」回到含住宿的整天
    await B.evaluate(() => window.__rd.day(1)?.querySelector('.rm-chip[data-n="0"]')?.click());
    await sleep(800);
    const s0 = await spread1();
    await B.evaluate(() => window.__rd.day(1)?.querySelector('.dm-play')?.click());
    await B.waitForFunction(() => {
      const dm = document.querySelector('.daycollapse[data-day="1"] .itin-mapfold .daymap') || document.querySelector('.daycollapse.open .itin-mapfold .daymap');
      const b = dm && dm.querySelector('.dm-player');
      return b && b.dataset.phase === 'stop' && b.dataset.step === '2' && !dm.querySelector('.tm[data-fly]');   // 鏡頭滑完才量（v1.130.0）
    }, { timeout: 15000, polling: 30 }).catch(() => {});
    const s2 = await spread1();
    await B.evaluate(() => { const dm = document.querySelector('.daycollapse[data-day="1"] .itin-mapfold .daymap') || document.querySelector('.daycollapse.open .itin-mapfold .daymap'); dm?.querySelector('.dm-play')?.click(); });
    yes(s0.origin === 'stay' && s0.n === 4 && s0.spread >= 0 && s0.spread < 12, 'GH07 前置：住宿在 110 公里外、當天四站在 3 公里內——整天的地圖上四站擠在一起', J(s0));
    yes(s2.phase === 'stop' && s2.step === '2' && s2.spread > 60, 'GH07 換住宿那天（長距離是住宿到第 1 站）：播到站上時地圖放大到那幾站（四站拉開超過 60 像素），不是一路擠成一點', J({ s0, s2 }));
    await openDay(B, TRIP_SORT, 3);
    // 第 3 天的地圖前面（GH03）畫過一次：等「重畫出來的那一張」。2026-12-15 基準跑紅在這——不是讀太早，是行程頁的簽章只看住宿有幾間，
    // 只改地點代號時根本不重畫（v1.130.0 修 itinSignature）。等不到就照樣往下讀，讓下面那條斷言去紅。
    await B.waitForFunction(() => {
      const dm = document.querySelector('.daycollapse[data-day="3"] .itin-mapfold .daymap');
      return !!dm && (dm.querySelector('.rm-staynote')?.textContent || '').includes('這次取不到');
    }, { timeout: 8000, polling: 100 }).catch(() => {});
    const h3b = await dayRead(3);
    yes(!!h3b && h3b.origin === 'nopos' && h3b.note.includes('合成乙館') && h3b.note.includes('這次取不到') && !h3b.note.includes('用 Google 找'),
      'GH08 住宿是從 Google 選的、但這次取不到座標：圖下寫「這次取不到地圖位置」，不叫他再去「用 Google 找」', J(h3b));

    // GH10（v1.150.0）：從住宿出發那一段選過怎麼去。換上 Google 座標時節點要整個帶著走，不然地圖上又變回不知道怎麼走
    await B.evaluate(async (t) => {
      const s = await import('./js/store.js'), { stayEnds, legSlot } = await import('./js/staylegs.js');
      const day = s.spotsOf(t).filter((x) => x.day === 2), slot = legSlot(stayEnds(s.get(t), 2, day).out, day[0]);
      await s.patch(slot.spot, slot.set('car', 12));
    }, TRIP_SORT);
    await openDay(B, TRIP_SORT, 2);
    const h2b = await dayRead(2), p2b = await playDay(2);
    yes(!!h2b && h2b.origin === 'stay' && h2b.from.length === 1 && p2b.seq[0] === 'move:1:stay' && p2b.text.includes('從住宿往第 1 站') && p2b.text.includes('搭車'),
      'GH10 從住宿出發選了搭車：Google 地圖上播第一步寫「從住宿往第 1 站」和搭車（對照 GH02：沒選時寫「從住宿出發」）', J({ from: h2b && h2b.from, p2b }));
  }

  // CSP：Maps JS 要的放寬（Yolin A 同意）
  const csp = await B.evaluate(() => document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content || '');
  yes(/script-src[^;]*maps\.googleapis\.com/.test(csp) && /script-src[^;]*'unsafe-eval'/.test(csp) && /worker-src[^;]*blob:/.test(csp) && /frame-src[^;]*google\.com/.test(csp) && /object-src 'none'/.test(csp),
    'GM15 CSP 放寬到 Maps JS 要的（script-src 加 Google、unsafe-eval；worker-src blob:；frame-src google），object-src 照舊', csp.slice(0, 200));

  // 對照：查完之後自己故意發一個，同一個攔截器、同一條樣式要抓得到它，前面的 0 才算數。
  // （v1.146.0 以前拿「字型那幾個有記到」當對照；字型改成畫海報時才載，這支測試不進海報，就沒有字型請求了）
  const isMap = (u) => /maps\.googleapis\.com|maps\.gstatic\.com|\/\/[a-z0-9.]*google\.com\//.test(u);
  const g = blocked.filter(isMap);
  const roadN = blocked.filter(isRoad).length;
  await B.evaluate(() => fetch('https://maps.googleapis.com/maps/api/js?probe=1').then(() => {}, () => {}));
  const probe = blocked.filter(isMap).length - g.length;
  yes(g.length === 0 && probe === 1, 'GM16 瀏覽器一個真的 Google 地圖請求都沒有發（地圖是假的載入器；攔截器有在記錄：最後故意發的那一個有抓到）', J({ g, probe }));
  await B.evaluate(() => fetch('https://routing.openstreetmap.de/routed-foot/route/v1/foot/0,0;1,1?probe=1').then(() => {}, () => {}));
  const probeR = blocked.filter(isRoad).length - roadN;
  yes(road0 === 0 && roadN === roadFree && probeR === 1, 'GM19 有開 Google 的行程畫沿路的線，一個請求都沒有送去免費的路線服務（同一個攔截器：最後故意發的那一個有抓到）', J({ road0, roadFree, roadN, probeR }));
} catch (e) {
  fail++; console.log('✗ 例外：' + (e && e.stack || e));
} finally {
  await browser.close().catch(() => {});
  web.kill();
}
console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
