// 地圖代理的客戶端（js/mapsproxy.js）＋它跟 Worker 的契約（npm run mapsclienttest；規格 docs/SPEC_Google地圖代理.md §5、§8）
//
// 做法：js/mapsproxy.js 的外部依賴全部用參數注入。這支把它的 fetch **直接接到真的 workers/worker.mjs**
//   （假 D1＝node:sqlite 載入真的 schema.sql，同 mapsworkertest），上游 Google 換成假的 fetch。
//   所以「客戶端送什麼、Worker 怎麼回、客戶端怎麼解讀」是同一次執行裡真的走過一遍，不是兩邊各自假設。
//   **不打真的 Google、不用任何真金鑰**（測試金鑰執行時拼出來）。秒級、不開瀏覽器、不開子程序、不碰網路。
//
// 沒涵蓋（寫在這裡，免得被當成驗過）：畫面上的按鈕與文字（views/ai-config、nearby、sos、findspot）——
//   那要開瀏覽器，另一支登記在 test:chain，跑不跑看許可；這支只驗 mapsproxy.js 這一層與 aikeys.adoptDeviceKey 的原始碼。
//
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（C01…）給突變的 expect 當錨點；最後一行「N 項通過…」。

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMapsClient, fallbackNotice, FALLBACK_TEXT, PROXY_CATS, openAt, pickDefault } from '../js/mapsproxy.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = (x) => JSON.stringify(x);

// ---------- 假 D1（同 mapsworkertest 的做法）----------
function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(ROOT + 'workers/schema.sql', 'utf8'));
  return {
    raw: db,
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
}
const count = (d1, sql, ...a) => Number(Object.values(d1.raw.prepare(sql).get(...a))[0]);

// ---------- 假的上游 Google（Worker 的 globalThis.fetch）----------
const ok = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json' } });
const gErr = (status, reason, st) => new Response(JSON.stringify({
  error: { code: status, message: 'synthetic', status: st, details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] },
}), { status, headers: { 'content-type': 'application/json' } });
let upstream = null;
const upCalls = [];
function defaultUpstream(url, init) {
  if (url.endsWith('/places:searchText')) {
    const b = JSON.parse(init.body);
    return ok({ places: [
      { id: 'ChIJsynthLow0001', displayName: { text: b.textQuery + '（小）' }, formattedAddress: '合成地址 1', types: ['cafe'], userRatingCount: 3 },
      { id: 'ChIJsynthHigh001', displayName: { text: b.textQuery }, formattedAddress: '合成地址 2', types: ['tourist_attraction'], userRatingCount: 900 },
    ] });
  }
  if (url.includes('/places/') && (init.method || 'GET') === 'GET') {
    return ok({ id: 'x', businessStatus: 'CLOSED_TEMPORARILY', googleMapsUri: 'https://maps.google.com/?cid=1' });
  }
  if (url.endsWith('/places:searchNearby')) {
    return ok({ places: [{ id: 'ChIJnear0000001', displayName: { text: '合成停車場' }, shortFormattedAddress: '合成路 1 號',
      location: { latitude: 25.01, longitude: 121.5 }, currentOpeningHours: { openNow: true } }] });
  }
  return new Response('no', { status: 404 });
}
globalThis.fetch = async (url, init = {}) => {
  upCalls.push({ url: String(url), body: init.body ? String(init.body) : '' });
  return (upstream || defaultUpstream)(String(url), init);
};

// ---------- 時間 ----------
const T0 = Date.UTC(2031, 4, 10, 1, 0, 30);
let now = T0;
Date.now = () => now;
const DAY = 86400000;

// ---------- 合成資料與 Worker ----------
const rand = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'[b % 64]).join('');
const KEY = 'AI' + 'za' + rand(35);
const G = 'grpSynthetic11', S = rand(22);
const TRIP = 'tripSynthetic11', TRIP_B = 'tripSynthetic12', TRIP_C = 'tripSynthetic13';
const d1 = makeD1();
const env = { DB: d1, MAPS_KEK: Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64') };
d1.raw.prepare('INSERT INTO groups (id, secret, seq, created_at) VALUES (?, ?, 0, 0)').run(G, S);
for (const t of [TRIP, TRIP_B, TRIP_C]) {
  d1.raw.prepare('INSERT INTO records (group_id, id, seq, type, updated_at, device_id, json) VALUES (?, ?, 1, ?, 0, ?, ?)')
    .run(G, t, 'trip', 'd', JSON.stringify({ id: t, type: 'trip' }));
}
const worker = (await import(new URL('../workers/worker.mjs', import.meta.url))).default;
const keyRow = (t = TRIP) => d1.raw.prepare('SELECT * FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, t);

// 一台「裝置」：自己的本機金鑰、自己看到的行程記錄、自己記的事件順序
function device(name, { mode = 'cloud', trips, online = true } = {}) {
  const dev = {
    name, events: [], reqs: [], secretsStore: new Map(), patches: [],
    trips: trips || new Map(),
    cfg: { mode, url: mode === 'local' ? '' : 'https://worker.test' },
    online,
    offlineFetch: false,
  };
  dev.client = createMapsClient({
    fetch: async (u, init) => {
      dev.events.push('fetch ' + init.method + ' ' + new URL(u).pathname);
      dev.reqs.push({ url: u, method: init.method, headers: init.headers, body: init.body || '' });
      if (dev.offlineFetch) throw new TypeError('Failed to fetch');
      return worker.fetch(new Request(u, init), env, {});
    },
    config: () => dev.cfg,
    trip: (id) => dev.trips.get(id) || null,
    groupSecret: (gid) => (gid === G ? S : ''),
    secrets: {
      get: async (id) => (dev.secretsStore.has(id) ? { ...dev.secretsStore.get(id) } : null),
      set: async (id, f) => { dev.events.push('secrets.set ' + Object.keys(f).join(',')); dev.secretsStore.set(id, { ...(dev.secretsStore.get(id) || { tripId: id }), ...f }); },
    },
    patchTrip: async (id, ch) => { dev.events.push('patchTrip ' + J(ch)); dev.patches.push(ch); const t = dev.trips.get(id); if (t) Object.assign(t, ch); },
    deviceId: () => 'devSynth' + name,
    online: () => dev.online,
    timeout: () => undefined,
  });
  return dev;
}
const tripRec = (id, extra = {}) => ({ id, type: 'trip', groupId: G, endDate: '2031-05-20', ...extra });

// ===== C01 沒開就零請求（旗標沒開）=====
{
  const a = device('A', { trips: new Map([[TRIP, tripRec(TRIP)]]) });
  a.secretsStore.set(TRIP, { mapsKey: KEY, mapsOwner: rand(22) });       // 有金鑰、有管理碼，但沒開
  // 先記下 shared，再查：查詢若真的送出去、被 Worker 回 404，客戶端會記成「這次已關」，之後的 shared 也是 false，
  // 就驗不到「沒開本來就該是 false」（2026-12-09 突變「shared 不看旗標」抓到這條原本放在查詢之後、沒紅）。
  const sharedBefore = a.client.shared(TRIP), availBefore = a.client.available(TRIP);
  const rs = [
    await a.client.nearby(TRIP, 'parking', 25, 121.5),
    await a.client.nearby(TRIP, 'hospital', 25, 121.5),
    await a.client.resolve(TRIP, [{ q: '合成景點' }]),
    await a.client.search(TRIP, '合成景點'),
    await a.client.status(TRIP, ['ChIJnear0000001']),
  ];
  yes(availBefore === true && sharedBefore === false, 'C01 沒開：開關會出現（雲端）、但 shared＝false');
  yes(rs.every((r) => r.ok === false && r.reason === 'off'), 'C01 沒開：五種查詢都回 off', J(rs));
  yes(a.reqs.length === 0, 'C01 沒開：零個對 /maps 的請求', J(a.reqs.map((r) => r.url)));
  yes(a.client.offReason(TRIP) === 'off' && fallbackNotice('off') === null, 'C01 沒開：不顯示任何退回文字（畫面照舊）');
}

// ===== C02 單機與自架 LAN 沒有代理：開關不出現、也不送 =====
{
  for (const mode of ['local', 'lan']) {
    const a = device('L' + mode, { mode, trips: new Map([[TRIP, tripRec(TRIP, { mapsShared: true })]]) });
    a.secretsStore.set(TRIP, { mapsKey: KEY, mapsOwner: rand(22) });
    const r1 = await a.client.nearby(TRIP, 'parking', 25, 121.5);
    const r2 = await a.client.enable(TRIP);
    const r3 = await a.client.disable(TRIP);
    yes(a.client.available(TRIP) === false && a.client.shared(TRIP) === false, `C02 ${mode}：available 與 shared 都是 false（旗標是 true 也一樣）`);
    yes(!r1.ok && !r2.ok && r2.reason === 'unavailable' && !r3.ok && a.reqs.length === 0,
      `C02 ${mode}：查詢、開啟、關閉都不送請求`, J({ r1, r2, r3, n: a.reqs.length }));
  }
}

// ===== C03 開啟：管理碼先落地再 PUT；成功才設旗標 =====
const owner = device('O', { trips: new Map([[TRIP, tripRec(TRIP)], [TRIP_B, tripRec(TRIP_B)], [TRIP_C, tripRec(TRIP_C)]]) });
{
  owner.secretsStore.set(TRIP, { mapsKey: KEY });
  const r = await owner.client.enable(TRIP);
  const sec = owner.secretsStore.get(TRIP);
  const iSet = owner.events.indexOf('secrets.set mapsOwner');
  const iPut = owner.events.indexOf('fetch PUT /maps/key');
  const iPatch = owner.events.findIndex((e) => e.startsWith('patchTrip') && e.includes('"mapsShared":true'));
  yes(r.ok === true && !!keyRow(), 'C03 開啟：PUT 成功、Worker 上有這一列', J(r));
  yes(/^[A-Za-z0-9_-]{22}$/.test(sec.mapsOwner || ''), 'C03 開啟：管理碼 22 字 base64url、存在本機 tripSecrets');
  yes(iSet >= 0 && iPut > iSet, 'C03 順序：管理碼先寫進本機，才送 PUT', J(owner.events));
  yes(iPatch > iPut && owner.trips.get(TRIP).mapsShared === true, 'C03 順序：PUT 成功之後才設 mapsShared＝true', J(owner.events));
  const put = owner.reqs.find((x) => x.method === 'PUT');
  const pb = JSON.parse(put.body);
  yes(put.headers.authorization === 'Bearer ' + S && !put.url.includes(S) && !put.url.includes(KEY),
    'C03 契約：祕鑰只走 Bearer 標頭、網址不含祕鑰也不含金鑰');
  yes(pb.key === KEY && pb.owner === sec.mapsOwner && pb.endDate === '2031-05-20', 'C03 契約：PUT body 帶金鑰、管理碼、行程結束日', J(Object.keys(pb)));
  // 統籌 2026-12-09 先定 30；2026-12-10 Yolin 選乙改成 100（Enterprise 計費每月只有前 1,000 次免費，用滿會超過）；2026-12-17 Yolin「請提高」改成 300
  yes(!('capDay' in pb) && r.capDay === 300 && keyRow().cap_day === 300, 'C03 預設每天上限：沒指定時 Worker 給 300', J({ capDay: r.capDay }));
}

// ===== C04 開啟失敗：旗標不動；管理碼留著，重試沿用同一個 =====
{
  owner.secretsStore.set(TRIP_B, { mapsKey: KEY });
  upstream = () => gErr(403, 'API_KEY_SERVICE_BLOCKED', 'PERMISSION_DENIED');
  const r = await owner.client.enable(TRIP_B);
  upstream = null;
  const code1 = owner.secretsStore.get(TRIP_B).mapsOwner;
  yes(r.ok === false && !keyRow(TRIP_B) && owner.trips.get(TRIP_B).mapsShared !== true,
    'C04 開啟失敗：Worker 上沒有列、mapsShared 沒被設', J(r));
  yes(/參照網址|Places API/.test(r.message || ''), 'C04 開啟失敗：Google 拒絕時講出常見原因', r.message);
  const r2 = await owner.client.enable(TRIP_B);
  const puts = owner.reqs.filter((x) => x.method === 'PUT' && x.url.includes(TRIP_B)).map((x) => JSON.parse(x.body).owner);
  yes(r2.ok === true && puts.length === 2 && puts[0] === code1 && puts[1] === code1, 'C04 重試：沿用同一個管理碼、第二次開成', J({ r2, same: puts[0] === puts[1] }));
}

// ===== C05 旅伴：nearby 與 search（v1.104 起）會送；resolve／status 在客戶端就不送 =====
const mate = device('M', { trips: new Map([[TRIP, tripRec(TRIP, { mapsShared: true })]]) });
{
  const r = await mate.client.nearby(TRIP, 'parking', 25, 121.5);
  yes(r.ok === true && r.src === 'google' && r.results.length === 1 && r.results[0].name === '合成停車場', 'C05 旅伴：nearby 經 Worker 拿到 Google 結果', J(r));
  const qb = JSON.parse(mate.reqs[0].body);
  yes(qb.op === 'nearby' && qb.args.cat === 'parking' && !('owner' in qb) && qb.deviceId === 'devSynthM', 'C05 契約：旅伴的 q body 不帶 owner、帶 deviceId', J(qb));
  const n0 = mate.reqs.length;
  const rr = [await mate.client.resolve(TRIP, [{ q: 'x' }]), await mate.client.status(TRIP, ['ChIJnear0000001'])];
  yes(rr.every((x) => !x.ok && x.reason === 'owner-only') && mate.reqs.length === n0, 'C05 旅伴：resolve／status 回 owner-only、不送請求', J(rr));
  const ms = await mate.client.search(TRIP, '合成景點', { lat: 25, lng: 121.5 });
  const sb = JSON.parse(mate.reqs[mate.reqs.length - 1].body);
  yes(ms.ok === true && ms.results[0].placeId === 'ChIJsynthHigh001' && mate.reqs.length === n0 + 1 && sb.op === 'search' && !('owner' in sb),
    'C13 旅伴：search 經 Worker 拿到 Google 結果（body 不帶管理碼）', J({ ms: J(ms).slice(0, 160), sb }));
  const n1 = mate.reqs.length;
  const d = await mate.client.disable(TRIP);
  yes(!d.ok && d.reason === 'not-owner' && mate.reqs.length === n1, 'C05 旅伴：關閉回 not-owner、不送請求');
  const t = await mate.client.nearby(TRIP, 'toilets', 25, 121.5);
  yes(!t.ok && mate.reqs.length === n1 && !PROXY_CATS.includes('toilets'), 'C05 廁所不在代理類別：零請求');
}

// ===== C06 開行程者的 resolve／search／status：帶管理碼、結果照 Worker 的形狀 =====
{
  const a = await owner.client.resolve(TRIP, [{ q: '合成景點', lat: 25, lng: 121.5 }]);
  const last = JSON.parse(owner.reqs[owner.reqs.length - 1].body);
  yes(a.ok && last.owner === owner.secretsStore.get(TRIP).mapsOwner, 'C06 開行程者：resolve 帶管理碼、成功', J(a).slice(0, 200));
  yes(a.ok && a.results[0].candidates.some((c) => c.placeId === 'ChIJsynthHigh001' && c.reviews === 900), 'C06 resolve：候選有 place ID 與評論數');
  const s = await owner.client.search(TRIP, '合成景點', { lat: 25, lng: 121.5 });
  const sl = JSON.parse(owner.reqs[owner.reqs.length - 1].body);
  yes(s.ok && s.results[0].placeId === 'ChIJsynthHigh001' && s.results.every((x) => x.lat === undefined && x.lng === undefined),
    'C06 search：依評論數排序、結果沒有座標', J(s).slice(0, 200));
  yes(sl.op === 'search' && sl.owner === owner.secretsStore.get(TRIP).mapsOwner, 'C13 開行程者的 search 帶管理碼（Worker 才不算旅伴的每人 20 次）', J(sl));
  const st = await owner.client.status(TRIP, ['ChIJsynthHigh001']);
  yes(st.ok && st.results[0].closed === 'temporary', 'C06 status：暫停營業回 temporary', J(st).slice(0, 200));
  const all = [...owner.reqs, ...mate.reqs].map((r) => r.url + r.body);
  yes(all.filter((x) => x.includes('/maps/q')).every((x) => !x.includes(KEY)), 'C06 契約：/maps/q 的網址與 body 都不含金鑰');
}

// ===== C07 adoptDeviceKey 不上傳 =====
{
  // 行為面：本機只是多了 mapsKey（adoptDeviceKey 留下的狀態），沒按開啟 → 零請求
  const a = device('A2', { trips: new Map([[TRIP_C, tripRec(TRIP_C)]]) });
  a.secretsStore.set(TRIP_C, { key: '', mapsKey: KEY, mapsCap: 300 });
  await a.client.nearby(TRIP_C, 'parking', 25, 121.5);
  yes(a.reqs.length === 0 && !keyRow(TRIP_C), 'C07 只複製了金鑰（沒按開啟）：零請求、Worker 沒有列');
  // 原始碼面：adoptDeviceKey 函式本體不碰代理（它被 create.js 在建行程時自動呼叫）
  const src = fs.readFileSync(ROOT + 'js/aikeys.js', 'utf8');
  const m = src.match(/export async function adoptDeviceKey\([^)]*\) \{[\s\S]*?\n\}/);
  yes(!!m && m[0].includes('getDeviceKey'), 'C07 前置：找得到 adoptDeviceKey 的函式本體');
  yes(!!m && !/mapsproxy|enable\(|fetch\(|mapsOwner|mapsShared/.test(m[0]), 'C07 adoptDeviceKey 不碰代理（不 enable、不 fetch、不設管理碼與旗標）');
  // 唯一會 PUT /maps/key 的是 mapsproxy.enable。
  // 路徑用 path.join 組、不寫成字面的 js 目錄：挑選器（scripts/affected.mjs 的 REF_RE）會把字面的目錄引用當成「涵蓋整個 js」，
  // 放大器 D 從此不響（2026-12-09 affectedtest T12 抓到）。代價：別的檔新增一個 PUT 時，挑選器不會因此挑到這支——只在改 mapsproxy／aikeys 時跑到。
  const JS_DIR = path.join(ROOT, 'js');
  const files = fs.readdirSync(JS_DIR, { recursive: true }).filter((f) => String(f).endsWith('.js'));
  const putters = files.filter((f) => /'PUT', '\/maps\/key'/.test(fs.readFileSync(path.join(JS_DIR, String(f)), 'utf8')));
  yes(files.length > 20 && putters.length === 1 && String(putters[0]).replace(/\\/g, '/') === 'mapsproxy.js', 'C07 只有 js/mapsproxy.js 會 PUT /maps/key', J(putters));
}

// ===== C08 清除順序：先 DELETE、成功才刪本機；連不上就什麼都不動 =====
{
  // 連不上
  owner.offlineFetch = true; owner.online = false;
  const before = J(owner.secretsStore.get(TRIP_B));
  const r = await owner.client.clearLocal(TRIP_B, 'maps');
  owner.offlineFetch = false; owner.online = true;
  yes(r.ok === false && r.serverLeft === true && /還沒刪到/.test(r.message || ''), 'C08 連不上：回 serverLeft、講明伺服器那份還沒刪到', J(r));
  yes(J(owner.secretsStore.get(TRIP_B)) === before && !!keyRow(TRIP_B) && owner.trips.get(TRIP_B).mapsShared === true,
    'C08 連不上：本機金鑰與管理碼原封不動、Worker 列還在、旗標還在');
  // 連得上
  owner.events.length = 0;
  const r2 = await owner.client.clearLocal(TRIP_B, 'maps');
  const iDel = owner.events.indexOf('fetch DELETE /maps/key');
  const iClr = owner.events.findIndex((e) => e.startsWith('secrets.set') && e.includes('mapsKey'));
  yes(r2.ok && !keyRow(TRIP_B), 'C08 連得上：Worker 那一列刪掉了', J(r2));
  yes(iDel >= 0 && iClr > iDel, 'C08 順序：先 DELETE、之後才清本機', J(owner.events));
  const sec = owner.secretsStore.get(TRIP_B);
  yes(!sec.mapsKey && !sec.mapsOwner && owner.trips.get(TRIP_B).mapsShared === false, 'C08 連得上：本機金鑰、管理碼清掉、旗標關');
  // 'all'（Claude 卡的清除、刪行程）：走同一個順序，最後才整筆刪
  owner.secretsStore.set(TRIP_C, { mapsKey: KEY });
  await owner.client.enable(TRIP_C);
  owner.events.length = 0;
  let removed = false;
  const r3 = await owner.client.clearLocal(TRIP_C, 'all', { removeLocal: async (id) => { owner.events.push('removeLocal'); removed = true; owner.secretsStore.delete(id); } });
  yes(r3.ok && removed && owner.events.indexOf('fetch DELETE /maps/key') < owner.events.indexOf('removeLocal') && !keyRow(TRIP_C),
    'C08 整筆清除：先 DELETE、再整筆刪本機', J(owner.events));
}

// ===== C09 退回的五種原因各自對得上、各有自己的文字 =====
{
  // closed：開行程者關了，旅伴手上的旗標還是 true
  const m2 = device('M2', { trips: new Map([[TRIP_C, tripRec(TRIP_C, { mapsShared: true })]]) });
  const c = await m2.client.nearby(TRIP_C, 'parking', 25, 121.5);
  const n1 = m2.reqs.length;
  const c2 = await m2.client.nearby(TRIP_C, 'parking', 25, 121.5);
  yes(c.reason === 'closed' && c2.reason === 'closed' && m2.reqs.length === n1 && n1 === 1, 'C09 closed：伺服器沒有列 → closed，這次畫面不再送', J({ c, c2, n1 }));
  yes(m2.patches.length === 0, 'C09 closed：旅伴那台不改行程記錄（旗標只由開行程者清）');

  // quota：每日上限調到 10，用完
  const cap = await owner.client.setCap(TRIP, 10);
  yes(cap.ok && cap.capDay === 10, 'C09 前置：上限調成 10', J(cap));
  const m3 = device('M3', { trips: new Map([[TRIP, tripRec(TRIP, { mapsShared: true })]]) });
  let last = null;
  for (let i = 0; i < 12 && !(last && last.reason === 'quota'); i++) last = await m3.client.nearby(TRIP, 'fuel', 25, 121.5);
  const nq = m3.reqs.length;
  const again = await m3.client.nearby(TRIP, 'fuel', 25, 121.5);
  yes(last.reason === 'quota' && again.reason === 'quota' && m3.reqs.length === nq, 'C09 quota：429 → quota，這次畫面不再送', J({ last, nq }));

  // error：Google 回 500 → Worker 502 → 第五種，不冒充上面四種
  const m4 = device('M4', { trips: new Map([[TRIP, tripRec(TRIP, { mapsShared: true })]]) });
  await owner.client.setCap(TRIP, 500);
  now += DAY;                                                             // 換一天，每日計數歸零
  upstream = () => new Response('{}', { status: 500 });
  const e = await m4.client.nearby(TRIP, 'pharmacy', 25, 121.5);
  upstream = null;
  yes(e.reason === 'error', 'C09 error：上游壞掉 → error（不是 quota／closed／expired／offline）', J(e));
  const e2 = await m4.client.nearby(TRIP, 'pharmacy', 25, 121.5);
  yes(e2.ok === true, 'C09 error：暫時性錯誤不記成「這次不能用」，下一次照送');
  // v1.135.0（Yolin 2026-12-17：「已經9點了，但用量沒有更新」）：昨天額度用完的那支手機（m3）沒有重開 App，隔天照樣能查
  const nx = await m3.client.nearby(TRIP, 'fuel', 25, 121.5);
  yes(again.reason === 'quota' && nx.ok === true && m3.reqs.length === nq + 1, 'C09b 額度用完的那支手機沒重開 App：過了 UTC 日（台灣早上 8 點）自己恢復、照送', J({ nx: nx.ok, reason: nx.reason, sent: m3.reqs.length - nq }));
  // 等一下就好的、只有座標滿的：不把整趟標成不能用；Google 那把金鑰的額度：停 10 分鐘；調高上限：當場恢復
  {
    let answer = null; const sent = [];
    const cl = createMapsClient({
      fetch: async (u, i) => { sent.push(i.method); return new Response(JSON.stringify(answer[1]), { status: answer[0], headers: { 'content-type': 'application/json' } }); },
      config: () => ({ mode: 'cloud', url: 'https://synthetic.test' }), trip: () => ({ id: TRIP, groupId: 'g', mapsShared: true }), groupSecret: () => 's',
      secrets: { get: async () => ({ mapsOwner: 'o' }), set: async () => {} }, patchTrip: async () => {}, deviceId: () => 'devSynthQ', online: () => true,
    });
    const ask = async (status, reason) => { answer = [status, { reason }]; const a1 = await cl.nearby(TRIP, 'fuel', 25, 121.5); const s = cl.shared(TRIP); return { r: a1.reason, s }; };
    const mi = await ask(429, 'minute'), jk = await ask(429, 'jskey'), co = await ask(429, 'coords');
    yes(mi.r === 'minute' && mi.s && jk.r === 'minute' && jk.s && co.r === 'coords' && co.s && sent.length === 3, 'C09c 每分鐘太頻繁、座標那一格滿了：各回自己的原因、這趟沒被標成不能用', J({ mi, jk, co, n: sent.length }));
    cl._off.delete(TRIP);                              // 每一小節從「沒被標」開始，上一節壞了不會連累這一節
    const gq = await ask(429, 'google-quota');
    now += 9 * 60000; const s9 = cl.shared(TRIP);
    now += 2 * 60000; const s11 = cl.shared(TRIP);
    now -= 11 * 60000;
    yes(gq.r === 'google-quota' && !gq.s && !s9 && s11, 'C09d Google 說金鑰額度到了：停 10 分鐘（9 分鐘時還停、11 分鐘時恢復）', J({ gq, s9, s11 }));
    cl._off.delete(TRIP);
    const q1 = await ask(429, 'day');
    answer = [200, { capDay: 300 }]; const sc = await cl.setCap(TRIP, 300);
    yes(q1.r === 'quota' && !q1.s && sc.ok && cl.shared(TRIP), 'C09e 額度用完後調高上限：當場恢復、不用等到明天', J({ q1, sc, shared: cl.shared(TRIP) }));
    cl._off.delete(TRIP);
    const dv = await ask(429, 'device'); const n9 = sent.length; const dv2 = await ask(429, 'device');
    yes(dv.r === 'device' && !dv.s && dv2.r === 'device' && sent.length === n9, 'C09g 只有這支手機用完：講的是這支手機（不說整趟用完），今天不再送', J({ dv, dv2 }));
    cl._off.delete(TRIP);
    // 2026-12-18 改：以前永遠不再試，開行程者重新開了，旅伴要整個關掉 App 重開才會恢復。改成 10 分鐘試一次；還是到期就再停 10 分鐘
    const cx = await ask(410, 'expired'); now += 9 * 60000; const s3 = cl.shared(TRIP); now += 2 * 60000; const s4 = cl.shared(TRIP);
    const cy = await ask(410, 'expired'); now -= 11 * 60000;
    yes(cx.r === 'expired' && !cx.s && !s3 && s4 && cy.r === 'expired' && !cy.s, 'C09f 到期、關掉的：停 10 分鐘才再試一次，還是不行就再停', J({ cx, s3, s4, cy }));
  }

  // offline
  m4.offlineFetch = true; m4.online = false;
  const o = await m4.client.nearby(TRIP, 'pharmacy', 25, 121.5);
  m4.offlineFetch = false; m4.online = true;
  yes(o.reason === 'offline', 'C09 offline：連不上且 navigator 說離線 → offline', J(o));

  // expired：過了到期日
  const m5 = device('M5', { trips: new Map([[TRIP, tripRec(TRIP, { mapsShared: true })]]) });
  const saved = now;
  now = Number(keyRow(TRIP).expires_at) + 1000;
  const x = await m5.client.nearby(TRIP, 'police', 25, 121.5);
  now = saved;
  yes(x.reason === 'expired', 'C09 expired：410 expired → expired', J(x));

  const kinds = ['closed', 'quota', 'device', 'expired', 'offline', 'error', 'mate', 'search-share', 'owner-only', 'minute', 'coords', 'google-quota'];
  const texts = kinds.map(fallbackNotice);
  yes(texts.every((t) => typeof t === 'string' && t.length > 8) && new Set(texts).size === kinds.length && Object.keys(FALLBACK_TEXT).length === kinds.length,
    'C09 文字：每種原因各有自己的一句、互不相同（v1.104 加旅伴上限、八成、伺服器還沒更新）', J(texts));
}

// ===== C10 金鑰失效：Worker 自動刪 → 開行程者那台清旗標 =====
{
  upstream = () => gErr(400, 'API_KEY_INVALID', 'INVALID_ARGUMENT');
  owner.patches.length = 0;
  const r = await owner.client.nearby(TRIP, 'parking', 25, 121.5);
  const nbOwner = JSON.parse(owner.reqs[owner.reqs.length - 1].body);
  yes(nbOwner.op === 'nearby' && !!nbOwner.owner && nbOwner.owner === owner.secretsStore.get(TRIP).mapsOwner, 'C05b 開行程者那台的 nearby 帶管理碼（Worker 才知道不算每支手機每天那一層）', J({ op: nbOwner.op, has: !!nbOwner.owner }));
  upstream = null;
  yes(r.reason === 'closed' && !keyRow(TRIP), 'C10 金鑰失效：410 invalid → closed、Worker 列已刪', J(r));
  yes(owner.patches.some((p) => p.mapsShared === false) && owner.trips.get(TRIP).mapsShared === false, 'C10 開行程者那台把 mapsShared 清掉', J(owner.patches));
}

// ===== C11 P2 營業時間判斷、P1 預選（純函式；畫面在 ai-config.js）=====
{
  const P = (od, oh, cd, ch) => ({ open: { day: od, hour: oh, minute: 0 }, close: cd == null ? null : { day: cd, hour: ch, minute: 0 } });
  const mon9to17 = [P(1, 9, 1, 17)];
  yes(openAt(mon9to17, 1, 10 * 60) === true && openAt(mon9to17, 1, 8 * 60) === false && openAt(mon9to17, 1, 17 * 60) === false,
    'C11 營業時間：星期一 9–17，10 點開、8 點與 17 點整沒開');
  yes(openAt(mon9to17, 2, 10 * 60) === false, 'C11 營業時間：別天沒有時段＝沒開');
  const sat18to2 = [P(6, 18, 0, 2)];                                     // 星期六 18:00 到星期日 02:00（跨週界）
  yes(openAt(sat18to2, 0, 60) === true && openAt(sat18to2, 6, 23 * 60) === true && openAt(sat18to2, 0, 3 * 60) === false,
    'C11 營業時間：跨午夜跨週界（六 18 到日 02）');
  yes(openAt([P(0, 0, null)], 3, 4 * 60) === true, 'C11 營業時間：只有 open 沒有 close＝24 小時');
  yes(openAt([], 1, 600) === null && openAt(undefined, 1, 600) === null, 'C11 營業時間：沒有資料回 null（不裝懂）');
  const d = pickDefault([{ placeId: 'a', reviews: 5 }, { placeId: 'b', reviews: 900 }, { placeId: 'c', reviews: 30 }]);
  yes(d && d.placeId === 'b' && pickDefault([]) === null, 'C11 預選：評論數最多的那一個；沒有候選回 null');
}

// ===== C14 只擋 search 的三種（旅伴 20 次、八成、伺服器還沒更新）：照實回原因，SOS 找附近照常送 =====
{
  const win = Math.floor(now / DAY);
  const preset = (k, n) => d1.raw.prepare('INSERT INTO rl (k, n, win) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET n = excluded.n, win = excluded.win').run(k, n, win);
  owner.secretsStore.set(TRIP_C, { mapsKey: KEY });
  const en = await owner.client.enable(TRIP_C);
  yes(en.ok === true && !!keyRow(TRIP_C), 'C14 前置：開行程者為 TRIP_C 開啟共用', J(en));
  const m6 = device('M6', { trips: new Map([[TRIP_C, tripRec(TRIP_C, { mapsShared: true })]]) });
  preset('mapsmate:' + G + '|' + TRIP_C + '|devSynthM6', 20);
  const a = await m6.client.search(TRIP_C, '合成景點');
  const nb = await m6.client.nearby(TRIP_C, 'parking', 25, 121.5);
  yes(a.ok === false && a.reason === 'mate' && fallbackNotice('mate').includes('20 次'), 'C14 旅伴今天 20 次用完：search 回 mate、有自己的一句', J(a));
  yes(nb.ok === true && m6.client.shared(TRIP_C) === true, 'C14 旅伴用完 search：這次畫面不把整趟標成不能用，nearby 照常送', J(nb).slice(0, 120));
  const r6 = m6.reqs.length;
  const a2 = await m6.client.search(TRIP_C, '合成景點二');
  yes(a2.ok === false && a2.reason === 'mate' && m6.reqs.length === r6, 'C14 今天已知會被擋：再搜一次回同一個原因、零請求（重開找景點也一樣，記在 mapsproxy）', J({ a2, sent: m6.reqs.length - r6 }));
  const m7 = device('M7', { trips: new Map([[TRIP_C, tripRec(TRIP_C, { mapsShared: true })]]) });
  preset('mapssearch:' + G + '|' + TRIP_C, Math.floor(Number(keyRow(TRIP_C).cap_day) * 0.8));
  const b = await m7.client.search(TRIP_C, '合成景點');
  const nb2 = await m7.client.nearby(TRIP_C, 'parking', 25, 121.5);
  yes(b.ok === false && b.reason === 'search-share' && nb2.ok === true && m7.client.shared(TRIP_C) === true,
    'C14 這趟 search 到八成：回 search-share，nearby 照常送', J({ b, nb2: nb2.ok }));
  const r7 = m7.reqs.length;
  const b2 = await m7.client.search(TRIP_C, '合成景點二');
  yes(b2.reason === 'search-share' && m7.reqs.length === r7, 'C14 八成：再搜一次零請求', J({ b2, sent: m7.reqs.length - r7 }));
  // C14b（v1.113，事後寫）：交通時間自己那一格每天 300 次到了——回 legs，不把整趟標成不能用（找景點、SOS 照常）
  const m8 = device('M8', { trips: new Map([[TRIP_C, tripRec(TRIP_C, { mapsShared: true })]]) });
  preset('mapslegs:' + G + '|' + TRIP_C, 298);
  const lg = await m8.client.legs(TRIP_C, 'ChIJlegSynthA001', 'ChIJlegSynthB001');
  const nb3 = await m8.client.nearby(TRIP_C, 'parking', 25, 121.5);
  yes(lg.ok === false && lg.reason === 'legs' && nb3.ok === true && m8.client.shared(TRIP_C) === true && m8.client._off.get(TRIP_C) == null,
    'C14b 交通時間每天上限到了：回 legs、這趟沒被標成不能用、nearby 照常送', J({ lg, nb3: nb3.ok, off: m8.client._off.get(TRIP_C) }));
  // C14c（v1.148.0）：路線圖沿著路的線——旅伴送得出去、收得到；自己那一格滿了回 shapes，不連累這趟的其他查詢
  const leg = [{ from: 'ChIJshapeSynthA1', to: 'ChIJshapeSynthB1', mode: 'walk' }];
  upstream = (url, init) => (url.includes(':computeRoutes') ? ok({ routes: [{ polyline: { encodedPolyline: 'walkLine' } }] }) : defaultUpstream(url, init));
  const s1 = await m8.client.shapes(TRIP_C, leg);
  preset('mapsshape:' + G + '|' + TRIP_C, 300);
  const s2 = await m8.client.shapes(TRIP_C, leg), nb4 = await m8.client.nearby(TRIP_C, 'parking', 25, 121.5);
  upstream = null;
  yes(s1.ok === true && J(s1.results) === J([{ ...leg[0], segs: [[1, 'walkLine']] }]), 'C14c 路線形狀：送出去的那一段收得到沿著路的線', J(s1));
  yes(s2.ok === false && s2.reason === 'shapes' && nb4.ok === true && m8.client.shared(TRIP_C) === true && m8.client._off.get(TRIP_C) == null,
    'C14c 路線形狀每天上限到了：回 shapes、這趟沒被標成不能用、nearby 照常送', J({ s2, nb4: nb4.ok, off: m8.client._off.get(TRIP_C) }));
  // 還沒更新的 Worker 不認得這個操作（400 op）：當成這次沒拿到，不把整趟標成不能用
  const older = createMapsClient({
    fetch: async () => new Response(JSON.stringify({ error: 'bad op', reason: 'op' }), { status: 400 }),
    config: () => ({ mode: 'cloud', url: 'https://worker.test' }), trip: () => tripRec(TRIP_C, { mapsShared: true }),
    groupSecret: () => S, secrets: { get: async () => null, set: async () => {} }, patchTrip: async () => {},
    deviceId: () => 'devSynthOld2', online: () => true, timeout: () => undefined,
  });
  const s3 = await older.shapes(TRIP_C, leg);
  yes(s3.ok === false && s3.reason === 'error' && older.shared(TRIP_C) === true, 'C14c 舊 Worker 不認得這個操作：回 error、這趟沒被標成不能用', J(s3));
  // 還沒更新的 Worker（v1.103 以前）對旅伴的 search 回 403 owner-only：新 App 要照實講、退回免費地圖
  let oldN = 0;
  const old = createMapsClient({
    fetch: async () => { oldN++; return new Response(JSON.stringify({ error: 'owner only', reason: 'owner-only' }), { status: 403 }); },
    config: () => ({ mode: 'cloud', url: 'https://worker.test' }), trip: () => tripRec(TRIP_C, { mapsShared: true }),
    groupSecret: () => S, secrets: { get: async () => null, set: async () => {} }, patchTrip: async () => {},
    deviceId: () => 'devSynthOld1', online: () => true, timeout: () => undefined,
  });
  const o = await old.search(TRIP_C, '合成景點');
  yes(o.ok === false && o.reason === 'owner-only' && /同步伺服器還沒更新/.test(fallbackNotice('owner-only')), 'C14 舊 Worker 擋旅伴 search：回 owner-only、文字講明伺服器還沒更新', J(o));
  const o2 = await old.search(TRIP_C, '合成景點二');
  yes(o2.reason === 'owner-only' && oldN === 1, 'C14 舊 Worker：再搜一次零請求', J({ o2, oldN }));
  // 換一天（UTC）就重新送：計數視窗也換了
  const saved = now; now += DAY;
  const a3 = await m6.client.search(TRIP_C, '合成景點三');
  now = saved;
  yes(a3.ok === true, 'C14 隔天（UTC）重新送 search（Worker 的計數也歸零了）', J(a3).slice(0, 120));
}

// ===== C16 enableSynced（2026-12-11 Yolin 實機 404）：伺服器還不認得（404）→ 先推同步再開、最多 3 次；別的錯不重試 =====
{
  const mk = (seq) => {
    const st = { n: 0, flush: 0, sleeps: [], secrets: {} };
    st.client = createMapsClient({
      fetch: async () => { const r = seq[Math.min(st.n, seq.length - 1)]; st.n++; return new Response(JSON.stringify(r.body), { status: r.status }); },
      config: () => ({ mode: 'cloud', url: 'https://worker.test' }), trip: () => tripRec('tripSynthC16', { mapsShared: false }),
      groupSecret: () => S, secrets: { get: async () => ({ mapsKey: 'AI' + 'za' + 'x'.repeat(35), ...st.secrets }), set: async (_, f) => { Object.assign(st.secrets, f); } },
      patchTrip: async () => {}, deviceId: () => 'devSynthC16', online: () => true, timeout: () => undefined,
      flush: async () => { st.flush++; }, sleep: async (ms) => { st.sleeps.push(ms); },
    });
    return st;
  };
  const ok = { status: 200, body: { ok: true, mask: 'AIza…x', capDay: 100 } };
  const g404 = { status: 404, body: { error: 'unknown group' } };
  const t404 = { status: 404, body: { error: 'unknown trip', reason: 'trip' } };
  const a = mk([g404, t404, ok]);
  const ra = await a.client.enableSynced('tripSynthC16');
  yes(ra.ok === true && a.n === 3 && a.flush === 3 && a.sleeps.length === 2, 'C16 伺服器還不認得（404 群組、404 行程）→ 每次先推同步、等一下再開，第 3 次開成', J({ ra, n: a.n, flush: a.flush, sleeps: a.sleeps }));
  const b = mk([g404]);
  const rb = await b.client.enableSynced('tripSynthC16');
  yes(rb.ok === false && b.n === 3 && !/404/.test(rb.message) && /還沒同步到伺服器/.test(rb.message), 'C16 一直 404：最多 3 次就停，訊息講人話（不出現 404）', J({ rb, n: b.n }));
  const c = mk([{ status: 400, body: { error: 'denied', reason: 'denied' } }]);
  const rc = await c.client.enableSynced('tripSynthC16');
  yes(rc.ok === false && c.n === 1 && rc.reason === 'denied', 'C16 Google 拒絕金鑰：不重試（一次就照實回）', J({ rc, n: c.n }));
}

// ===== C12 有 place ID 的景點：導航連結帶上它；沒有的連結一個字都不變（js/maps.js）=====
{
  const { mapsDirUrl, mapsSearchUrl, googlePlaceIdOf } = await import('../js/maps.js');
  const base = { name: '合成景點甲', lat: 25, lng: 121.5 };
  const withId = { ...base, placeId: 'ChIJsynthHigh001' };
  yes(mapsDirUrl(withId).endsWith('&destination_place_id=ChIJsynthHigh001') && mapsSearchUrl(withId).endsWith('&query_place_id=ChIJsynthHigh001'),
    'C12 連結：有 place ID 就帶 destination_place_id／query_place_id', mapsDirUrl(withId));
  yes(mapsDirUrl(base) === mapsDirUrl({ ...base, placeId: '' }) && !mapsDirUrl(base).includes('place_id') && !mapsSearchUrl(base).includes('place_id'),
    'C12 連結：沒有 place ID 的跟以前一樣');
  yes(!mapsDirUrl({ ...base, placeId: 'bad id&x=1' }).includes('place_id'), 'C12 連結：格式不對的 place ID 不帶');
  // v1.104：Google 的 ID 存 googlePlaceId；placeId 只放景點庫編號。舊資料讀的時候相容、不回寫
  const g2 = { ...base, googlePlaceId: 'ChIJsynthNew0001' };
  yes(mapsDirUrl(g2).endsWith('&destination_place_id=ChIJsynthNew0001'), 'C15 連結：googlePlaceId 帶進導航', mapsDirUrl(g2));
  const cur = { ...base, source: 'curated', placeId: 'jp-sapporo-tanuki-koji' };
  yes(!mapsDirUrl(cur).includes('place_id') && googlePlaceIdOf(cur) === null, 'C15 連結：景點庫編號不當成 Google place ID（以前會帶錯）', mapsDirUrl(cur));
  const both = { ...cur, googlePlaceId: 'ChIJsynthNew0002' };
  yes(googlePlaceIdOf(both) === 'ChIJsynthNew0002' && mapsDirUrl(both).endsWith('=ChIJsynthNew0002'), 'C15 景點庫景點配了 Google 地點：兩個編號各自在、導航用 Google 那個');
  const legacy = { ...base, source: 'curated', placeId: 'ChIJsynthOld0001' };
  yes(googlePlaceIdOf(legacy) === 'ChIJsynthOld0001', 'C15 舊資料相容：placeId 裡是 Google 的 ID（含 v1.103 以前被蓋掉的景點庫景點）照樣認得', J(legacy));
  // 景點庫全部編號逐筆核對：有一筆長得不像景點庫編號（例如帶大寫），就會被當成 Google 的 ID 帶進導航
  const ids = [];
  for (const f of fs.readdirSync(ROOT + 'data/places').filter((x) => /^[a-z]{2}-[a-z-]+\.json$/.test(x))) {
    const d = JSON.parse(fs.readFileSync(ROOT + 'data/places/' + f, 'utf8'));
    for (const pl of (d && d.places) || []) if (pl && pl.id) ids.push(pl.id);
  }
  const bad = ids.filter((id) => googlePlaceIdOf({ placeId: id }) !== null);
  yes(ids.length >= 100 && bad.length === 0, `C15 景點庫 ${ids.length} 筆編號沒有一筆被當成 Google place ID`, J(bad.slice(0, 5)));
}

console.log(`${pass} 項通過、${fail} 項失敗（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
