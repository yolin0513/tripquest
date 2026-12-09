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
  // 統籌 2026-12-09 先定 30；2026-12-10 Yolin 選乙改成 100（Enterprise 計費每月只有前 1,000 次免費，用滿會超過）
  yes(!('capDay' in pb) && r.capDay === 100 && keyRow().cap_day === 100, 'C03 預設每天上限：沒指定時 Worker 給 100', J({ capDay: r.capDay }));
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

// ===== C05 旅伴：只能 nearby；resolve／status／search 在客戶端就不送 =====
const mate = device('M', { trips: new Map([[TRIP, tripRec(TRIP, { mapsShared: true })]]) });
{
  const r = await mate.client.nearby(TRIP, 'parking', 25, 121.5);
  yes(r.ok === true && r.src === 'google' && r.results.length === 1 && r.results[0].name === '合成停車場', 'C05 旅伴：nearby 經 Worker 拿到 Google 結果', J(r));
  const qb = JSON.parse(mate.reqs[0].body);
  yes(qb.op === 'nearby' && qb.args.cat === 'parking' && !('owner' in qb) && qb.deviceId === 'devSynthM', 'C05 契約：旅伴的 q body 不帶 owner、帶 deviceId', J(qb));
  const n0 = mate.reqs.length;
  const rr = [await mate.client.resolve(TRIP, [{ q: 'x' }]), await mate.client.status(TRIP, ['ChIJnear0000001']), await mate.client.search(TRIP, 'x')];
  yes(rr.every((x) => !x.ok && x.reason === 'owner-only') && mate.reqs.length === n0, 'C05 旅伴：resolve／status／search 回 owner-only、不送請求', J(rr));
  const d = await mate.client.disable(TRIP);
  yes(!d.ok && d.reason === 'not-owner' && mate.reqs.length === n0, 'C05 旅伴：關閉回 not-owner、不送請求');
  const t = await mate.client.nearby(TRIP, 'toilets', 25, 121.5);
  yes(!t.ok && mate.reqs.length === n0 && !PROXY_CATS.includes('toilets'), 'C05 廁所不在代理類別：零請求');
}

// ===== C06 開行程者的 resolve／search／status：帶管理碼、結果照 Worker 的形狀 =====
{
  const a = await owner.client.resolve(TRIP, [{ q: '合成景點', lat: 25, lng: 121.5 }]);
  const last = JSON.parse(owner.reqs[owner.reqs.length - 1].body);
  yes(a.ok && last.owner === owner.secretsStore.get(TRIP).mapsOwner, 'C06 開行程者：resolve 帶管理碼、成功', J(a).slice(0, 200));
  yes(a.ok && a.results[0].candidates.some((c) => c.placeId === 'ChIJsynthHigh001' && c.reviews === 900), 'C06 resolve：候選有 place ID 與評論數');
  const s = await owner.client.search(TRIP, '合成景點', { lat: 25, lng: 121.5 });
  yes(s.ok && s.results[0].placeId === 'ChIJsynthHigh001' && s.results.every((x) => x.lat === undefined && x.lng === undefined),
    'C06 search：依評論數排序、結果沒有座標', J(s).slice(0, 200));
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

  const texts = ['closed', 'quota', 'expired', 'offline', 'error'].map(fallbackNotice);
  yes(texts.every((t) => typeof t === 'string' && t.length > 8) && new Set(texts).size === 5 && Object.keys(FALLBACK_TEXT).length === 5,
    'C09 文字：五種原因各有自己的一句、互不相同', J(texts));
}

// ===== C10 金鑰失效：Worker 自動刪 → 開行程者那台清旗標 =====
{
  upstream = () => gErr(400, 'API_KEY_INVALID', 'INVALID_ARGUMENT');
  owner.patches.length = 0;
  const r = await owner.client.nearby(TRIP, 'parking', 25, 121.5);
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

// ===== C12 有 place ID 的景點：導航連結帶上它；沒有的連結一個字都不變（js/maps.js）=====
{
  const { mapsDirUrl, mapsSearchUrl } = await import('../js/maps.js');
  const base = { name: '合成景點甲', lat: 25, lng: 121.5 };
  const withId = { ...base, placeId: 'ChIJsynthHigh001' };
  yes(mapsDirUrl(withId).endsWith('&destination_place_id=ChIJsynthHigh001') && mapsSearchUrl(withId).endsWith('&query_place_id=ChIJsynthHigh001'),
    'C12 連結：有 place ID 就帶 destination_place_id／query_place_id', mapsDirUrl(withId));
  yes(mapsDirUrl(base) === mapsDirUrl({ ...base, placeId: '' }) && !mapsDirUrl(base).includes('place_id') && !mapsSearchUrl(base).includes('place_id'),
    'C12 連結：沒有 place ID 的跟以前一樣');
  yes(!mapsDirUrl({ ...base, placeId: 'bad id&x=1' }).includes('place_id'), 'C12 連結：格式不對的 place ID 不帶');
}

console.log(`${pass} 項通過、${fail} 項失敗（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
