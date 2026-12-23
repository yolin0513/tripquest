// 地圖代理（/maps/*）的 Worker 層測試（npm run mapsworkertest；規格 docs/SPEC_Google地圖代理.md §8）
//
// 做法（2026-12-09 定，寫進 STATUS）：**直接 import workers/worker.mjs**，呼叫它的 fetch()／scheduled()。
//   · D1：用 Node 內建的 node:sqlite 包一層薄的 D1 介面（prepare／bind／first／all／run／batch），
//     載入真的 workers/schema.sql——SQL（ON CONFLICT…RETURNING、視窗計數）是真的被 SQLite 執行，不是手寫的假解譯。
//   · 上游：換掉 globalThis.fetch。**不打真的 Google、不用任何真金鑰**——測試金鑰在執行時拼出來（不寫完整字面）。
//   · 時間：換掉 Date.now，自己控制「同一分鐘／隔天／過期」。
//   · 計數出錯：D1 介面在指定的 SQL 上丟例外（測試這邊的假依賴；正式程式沒有任何測試開關）。
// 秒級、不開瀏覽器、不開子程序、不碰網路與正式 D1。
//
// 為什麼不延伸既有的 workertest（wrangler／workerd 本機跑真 Worker）：那邊注入不了「計數壞掉」「上游回某種錯」，
// 而且每次要起 workerd（重）。這一支只管 /maps；同步那幾條仍由 workertest 管。
//
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（M01…）給突變的 expect 當錨點；最後一行「N 項通過…」。

import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WORKER_URL = new URL('../workers/worker.mjs', import.meta.url);

let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};

// ---------- 假的 D1（node:sqlite）----------
function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(ROOT + 'workers/schema.sql', 'utf8'));
  const d1 = {
    raw: db,
    fail: null,                                    // (sql) => Error | null：測試要它壞時設
    prepare(sql) {
      let args = [];
      const norm = (a) => a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
      const chk = () => { const e = d1.fail && d1.fail(sql); if (e) throw e; };
      const st = {
        bind(...a) { args = norm(a); return st; },
        async first() { chk(); const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
        async all() { chk(); return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }; },
        async run() { chk(); const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
      };
      return st;
    },
    async batch(stmts) { const out = []; for (const s of stmts) out.push(await s.run()); return out; },
  };
  return d1;
}
const count = (d1, sql, ...a) => Number(Object.values(d1.raw.prepare(sql).get(...a))[0]);

// ---------- 假的上游（Google）----------
const calls = [];                                  // { url, method, headers, body }
let upstream = null;                               // (url, init) => Response；每個情境自己設
const ok = (obj) => new Response(JSON.stringify(obj), { status: 200, headers: { 'content-type': 'application/json' } });
const gErr = (status, reason, st = 'PERMISSION_DENIED') => new Response(JSON.stringify({
  error: { code: status, message: 'synthetic', status: st, details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'googleapis.com' }] },
}), { status, headers: { 'content-type': 'application/json' } });
function defaultUpstream(url, init) {
  if (url.endsWith('/places:searchText')) {
    const q = JSON.parse(init.body).textQuery;
    return ok({ places: [{ id: 'ChIJsynthetic000' + calls.length, displayName: { text: q }, formattedAddress: '合成地址', userRatingCount: 7 }] });
  }
  if (url.includes('/places/') && (init.method || 'GET') === 'GET') {
    return ok({ id: 'x', businessStatus: 'CLOSED_PERMANENTLY', googleMapsUri: 'https://maps.google.com/?cid=1',
      regularOpeningHours: { weekdayDescriptions: ['星期一: 09:00–17:00'], periods: [{ open: { day: 1, hour: 9, minute: 0 }, close: { day: 1, hour: 17, minute: 0 } }] } });
  }
  if (url.endsWith('/places:searchNearby')) {
    return ok({ places: [{ id: 'ChIJnear0000001', displayName: { text: '合成停車場' }, shortFormattedAddress: '合成路 1 號',
      location: { latitude: 25.01, longitude: 121.5 }, currentOpeningHours: { openNow: true }, googleMapsUri: 'https://maps.google.com/?cid=2' }] });
  }
  return new Response('no', { status: 404 });
}
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  const h = {};
  for (const [k, v] of Object.entries(init.headers || {})) h[k.toLowerCase()] = v;
  calls.push({ url: u, method: init.method || 'GET', headers: h, body: init.body ? String(init.body) : '' });
  return (upstream || defaultUpstream)(u, init);
};

// ---------- 時間 ----------
const T0 = Date.UTC(2031, 4, 10, 1, 0, 30);       // 合成的時刻（一分鐘的第 30 秒）
let now = T0;
Date.now = () => now;
const MIN = 60000, DAY = 86400000;

// ---------- 合成資料 ----------
const rand = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'[b % 64]).join('');
const KEY = 'AI' + 'za' + rand(35);               // 執行時拼：檔裡沒有完整的金鑰字面
const KEY2 = 'AI' + 'za' + rand(35);
const G = 'grpSynthetic01', S = rand(22);
const G2 = 'grpSynthetic02', S2 = rand(22);
const TRIP = 'tripSynthetic01', TRIP_DEL = 'tripSynthetic02', TRIP_OTHER = 'tripSynthetic03', TRIP4 = 'tripSynthetic04';
const OWNER = rand(32), OTHER_OWNER = rand(32);
const DEV = 'devSynthetic01';

const kek = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
let d1 = makeD1();
let env = { DB: d1, MAPS_KEK: kek(), MAX_BLOB_BYTES: '1000' };
function seed() {
  const ins = d1.raw.prepare('INSERT INTO groups (id, secret, seq, created_at) VALUES (?, ?, 0, 0)');
  ins.run(G, S); ins.run(G2, S2);
  const rec = d1.raw.prepare('INSERT INTO records (group_id, id, seq, type, updated_at, device_id, json) VALUES (?, ?, 1, ?, 0, ?, ?)');
  rec.run(G, TRIP, 'trip', 'd', JSON.stringify({ id: TRIP, type: 'trip', title: '合成行程' }));
  rec.run(G, TRIP_DEL, 'trip', 'd', JSON.stringify({ id: TRIP_DEL, type: 'trip', deleted: true }));
  rec.run(G2, TRIP_OTHER, 'trip', 'd', JSON.stringify({ id: TRIP_OTHER, type: 'trip' }));
  rec.run(G, TRIP4, 'trip', 'd', JSON.stringify({ id: TRIP4, type: 'trip' }));
  for (let i = 0; i < 21; i++) rec.run(G, 'tripMany' + String(i).padStart(4, '0'), 'trip', 'd', JSON.stringify({ id: 'tripMany' + i, type: 'trip' }));
}
seed();

const worker = (await import(WORKER_URL)).default;
async function call(method, path, { g = G, secret = S, t = TRIP, body, bearer = true, query = '' } = {}) {
  const qs = new URLSearchParams();
  if (g != null) qs.set('g', g);
  if (t != null) qs.set('t', t);
  if (!bearer && secret) qs.set('s', secret);
  const headers = {};
  if (bearer && secret) headers.authorization = 'Bearer ' + secret;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const req = new Request('https://worker.test' + path + '?' + qs.toString() + query, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await worker.fetch(req, env, {});
  const text = await res.text();
  // 讀不成 JSON 時給空物件：突變把回應弄壞時，斷言照樣「紅」而不是丟例外中斷（中斷＝項數不足、沒有結果）
  let j = {}; try { j = JSON.parse(text) || {}; } catch { j = {}; }
  return { status: res.status, text, j, headers: res.headers };
}
// 計數的「量」：所有列的 n 加總＋列數。只數列數的話，同一個 key 再加一次（列數不變）就看不出來
// （2026-12-09 突變「驗證之前就寫一筆計數」抓到 M03 只數列數、沒紅）。
const rlRows = () => count(d1, 'SELECT COALESCE(SUM(n), 0) + COUNT(*) FROM rl');
const keyRows = (g = G) => count(d1, 'SELECT COUNT(*) FROM maps_keys WHERE group_id = ?', g);
const putBody = (o = {}) => ({ key: KEY, owner: OWNER, capDay: 200, endDate: '2031-05-20', ...o });
// 預設帶管理碼（開行程者那台）；旅伴的請求在 M25 另外造（不帶 owner）
const q = (op, args, o = {}) => call('POST', '/maps/q', { body: { op, args, deviceId: DEV, owner: OWNER }, ...o });
const tick = (ms) => { now += ms; };
const nextMinute = () => { now = Math.floor(now / MIN) * MIN + MIN + 30000; };
const nextDay = () => { now = Math.floor(now / DAY) * DAY + DAY + 3600000; };

// ===== M01 祕鑰不符：不碰 maps_keys、不寫計數、不打上游 =====
{
  const before = { rl: rlRows(), k: keyRows(), c: calls.length };
  const r1 = await call('PUT', '/maps/key', { secret: rand(22), body: putBody() });
  const r2 = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 }, { secret: rand(22) });
  const r3 = await call('GET', '/maps/status', { secret: rand(22) });
  const r4 = await call('DELETE', '/maps/key', { secret: rand(22) });
  yes([r1, r2, r3, r4].every((r) => r.status === 403), 'M01 祕鑰不符：PUT／q／status／DELETE 都回 403',
    [r1, r2, r3, r4].map((r) => r.status).join(','));
  yes(rlRows() === before.rl && keyRows() === before.k && calls.length === before.c,
    'M01 祕鑰不符：rl 計數、maps_keys、上游請求都沒變', JSON.stringify({ before, rl: rlRows(), k: keyRows(), c: calls.length }));
  const r5 = await call('PUT', '/maps/key', { bearer: false, body: putBody() });
  yes(r5.status === 400 && rlRows() === before.rl, 'M01 只收 Bearer：祕鑰放 ?s= 一律 400、不寫計數', String(r5.status));
}

// ===== M02 不存在的群組不會被建立、也不記 newgroup =====
{
  const gBefore = count(d1, 'SELECT COUNT(*) FROM groups');
  const rlBefore = rlRows();
  const r = await call('PUT', '/maps/key', { g: 'grpNotExisting9', secret: rand(22), body: putBody() });
  const r2 = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 }, { g: 'grpNotExisting9', secret: rand(22) });
  yes(r.status === 404 && r2.status === 404, 'M02 不存在的群組：PUT 與 q 回 404', r.status + ',' + r2.status);
  yes(count(d1, 'SELECT COUNT(*) FROM groups') === gBefore && count(d1, "SELECT COUNT(*) FROM groups WHERE id = 'grpNotExisting9'") === 0,
    'M02 不存在的群組沒有被建立');
  yes(rlRows() === rlBefore && count(d1, "SELECT COUNT(*) FROM rl WHERE k LIKE 'newgroup:%'") === 0, 'M02 沒有寫 newgroup 或任何計數');
}

// ===== M03 tripId 要是這個群組裡真的存在的行程 =====
{
  const rlBefore = rlRows(), c0 = calls.length;
  const a = await call('PUT', '/maps/key', { t: 'tripNoSuchOne1', body: putBody() });
  const b = await call('PUT', '/maps/key', { t: TRIP_DEL, body: putBody() });
  const c = await call('PUT', '/maps/key', { t: TRIP_OTHER, body: putBody() });
  const d = await call('GET', '/maps/status', { t: TRIP_OTHER });
  yes([a, b, c, d].every((r) => r.status === 404 && r.j && r.j.reason === 'trip'),
    'M03 不存在／已刪除／別群組的行程：回 404 reason trip', [a, b, c, d].map((r) => r.status + (r.j && r.j.reason)).join(','));
  yes(rlRows() === rlBefore && calls.length === c0 && keyRows() === 0, 'M03 行程不對：不寫計數、不打上游、不存列');
}

// ===== M19 沒設 MAPS_KEK：不存、不打上游 =====
{
  const saved = env.MAPS_KEK;
  delete env.MAPS_KEK;
  const c0 = calls.length;
  const r = await call('PUT', '/maps/key', { body: putBody() });
  yes(r.status === 503 && r.j && r.j.reason === 'kek', 'M19 沒設 MAPS_KEK：PUT 回 503 reason kek', r.status + ' ' + r.text);
  yes(keyRows() === 0 && calls.length === c0, 'M19 沒設 MAPS_KEK：沒存列、沒打上游（絕不存明文）');
  env.MAPS_KEK = saved;
  nextMinute();
}

// ===== M23 金鑰測試沒過（denied）：不存 =====
{
  upstream = () => gErr(403, 'API_KEY_SERVICE_BLOCKED');
  const r = await call('PUT', '/maps/key', { body: putBody() });
  upstream = null;
  yes(r.status === 400 && r.j && r.j.reason === 'denied' && r.j.detail === 'API_KEY_SERVICE_BLOCKED',
    'M23 金鑰測試被拒：PUT 回 400 reason denied 並帶上游代碼', r.status + ' ' + r.text);
  yes(keyRows() === 0, 'M23 金鑰測試被拒：沒存列');
  nextMinute();
}

// ===== M04 PUT 成功；金鑰只在標頭；存的是密文 =====
let putRes;
{
  const c0 = calls.length;
  putRes = await call('PUT', '/maps/key', { body: putBody() });
  yes(putRes.status === 200 && putRes.j && putRes.j.on === true, 'M04 PUT 成功（任何成員、沒有列時）', putRes.status + ' ' + putRes.text);
  const up = calls.slice(c0);
  yes(up.length === 1 && up[0].headers['x-goog-api-key'] === KEY && up[0].headers['x-goog-fieldmask'] === 'places.id',
    'M04 PUT 先打一次免費的取 ID 查詢（FieldMask 只有 places.id），金鑰放 X-Goog-Api-Key', JSON.stringify(up.map((x) => x.headers['x-goog-fieldmask'])));
  yes(up.every((x) => !x.url.includes(KEY) && !x.body.includes(KEY)), 'M14 金鑰不出現在上游網址（也不在請求本文）');
  const row = d1.raw.prepare('SELECT * FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, TRIP);
  yes(!!row && !String(row.enc).includes(KEY) && row.enc.length > 40 && row.kek_v === 1 && row.mask === KEY.slice(0, 4) + '…' + KEY.slice(-4),
    'M04 D1 裡存的是密文（不含金鑰）、kek_v＝1、mask 是 AIza…末四碼', row ? JSON.stringify({ kek_v: row.kek_v, mask: row.mask }) : '沒有列');
  yes(row && row.owner_hash !== OWNER && /^[0-9a-f]{64}$/.test(row.owner_hash), 'M04 管理碼只存雜湊');
  yes(!putRes.text.includes(KEY), 'M13 PUT 的回應不含金鑰');
  yes(putRes.headers.get('cache-control') === 'no-store', 'M18 /maps 回應帶 cache-control: no-store');
  // 每次加密用新的 IV：同一把金鑰再存一次，密文不同
  nextMinute();
  const enc1 = row && row.enc;
  await call('PUT', '/maps/key', { body: putBody() });
  const enc2 = d1.raw.prepare('SELECT enc FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, TRIP)?.enc;
  yes(enc1 && enc2 && enc1 !== enc2, 'M04 每次加密用新的 IV（同一把金鑰兩次的密文不同）');
  // 母體非空：合法請求確實會寫計數（M01／M02／M03 的「不寫計數」才有意義）
  yes(count(d1, "SELECT COUNT(*) FROM rl WHERE k LIKE 'mapsput:%'") === 1 && count(d1, "SELECT COUNT(*) FROM rl WHERE k LIKE 'mapsday:%'") === 1,
    'M01 前置：驗證通過的 PUT 確實寫了 mapsput 與 mapsday 計數');
}

// ===== M06 管理碼 =====
{
  nextMinute();
  const r = await call('PUT', '/maps/key', { body: putBody({ key: KEY2, owner: OTHER_OWNER }) });
  yes(r.status === 409 && r.j && r.j.reason === 'owner', 'M06 已有列、管理碼不符：PUT 回 409', r.status + ' ' + r.text);
  const row = d1.raw.prepare('SELECT mask FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, TRIP);
  yes(row && row.mask.endsWith(KEY.slice(-4)), 'M06 管理碼不符：原本那把沒被換掉');
  const p1 = await call('PATCH', '/maps/key', { body: { owner: OTHER_OWNER, capDay: 500 } });
  yes(p1.status === 409, 'M06 PATCH 管理碼不符：409', String(p1.status));
  const p2 = await call('PATCH', '/maps/key', { body: { owner: OWNER, capDay: 5 } });
  yes(p2.status === 200 && p2.j.capDay === 10, 'M09 PATCH capDay 5 夾成 10（不用重送金鑰）', p2.text);
  const p3 = await call('PATCH', '/maps/key', { body: { owner: OWNER, capDay: 99999 } });
  yes(p3.status === 200 && p3.j.capDay === 1000, 'M09 PATCH capDay 99999 夾成 1000', p3.text);
  await call('PATCH', '/maps/key', { body: { owner: OWNER, capDay: 1000 } });
}

// ===== M09 到期由 Worker 夾住 =====
{
  nextMinute();
  const t0 = now;
  const far = await call('PATCH', '/maps/key', { body: { owner: OWNER, endDate: '2039-01-01' } });
  yes(far.j && far.j.expiresAt === t0 + 60 * DAY, 'M09 endDate 很遠：夾成現在＋60 天', far.text);
  const bad = await call('PATCH', '/maps/key', { body: { owner: OWNER, endDate: '2031-02-31' } });
  yes(bad.j && bad.j.expiresAt === t0 + 30 * DAY, 'M09 endDate 不合法：現在＋30 天（不採信客戶端的時間戳）', bad.text);
  const soon = await call('PATCH', '/maps/key', { body: { owner: OWNER, endDate: '2031-05-12' } });
  yes(soon.j && soon.j.expiresAt === Date.UTC(2031, 4, 12) + 4 * DAY, 'M09 endDate 近：endDate 那天結束後再 3 天', soon.text);
  const ended = await call('PATCH', '/maps/key', { body: { owner: OWNER, endDate: '2031-04-01' } });
  yes(ended.status === 400 && ended.j.reason === 'ended', 'M09 行程結束超過 3 天：400 reason ended', ended.text);
  await call('PATCH', '/maps/key', { body: { owner: OWNER, endDate: '2031-05-20' } });
}

// ===== M08 白名單外的 op 與類別：400、不打上游、不寫計數 =====
{
  nextMinute();
  const rl0 = count(d1, "SELECT COALESCE(SUM(n),0) FROM rl WHERE k LIKE 'maps%'"), c0 = calls.length;
  const a = await q('textsearch', { names: [{ q: 'x' }] });
  const b = await q('nearby', { cat: 'restaurant', lat: 25, lng: 121.5 });
  const c = await q('nearby', { cat: 'parking', lat: 95, lng: 121.5 });
  const d = await call('POST', '/maps/q', { body: { op: 'nearby', args: { cat: 'parking', lat: 25, lng: 121.5 }, deviceId: 'x' } });
  yes(a.status === 400 && a.j.reason === 'op', 'M08 白名單外的 op：400 reason op', a.text);
  yes(b.status === 400 && b.j.reason === 'category', 'M08 白名單外的類別：400 reason category', b.text);
  yes(c.status === 400 && c.j.reason === 'center', 'M08 中心座標不合法：400', c.text);
  yes(d.status === 400 && d.j.reason === 'device-format', 'M22 deviceId 格式不對：400', d.text);
  yes(calls.length === c0 && count(d1, "SELECT COALESCE(SUM(n),0) FROM rl WHERE k LIKE 'maps%'") === rl0, 'M08 參數不對：不打上游、不寫計數');
}

// ===== M09 參數夾限 =====
{
  nextMinute();
  const c0 = calls.length;
  const names = Array.from({ length: 25 }, (_, i) => ({ q: '合成景點' + i + 'x'.repeat(100), lat: 25, lng: 121.5 }));
  const r = await q('resolve', { names });
  const up = calls.slice(c0);
  yes(r.status === 200 && up.length === 20, 'M09 resolve 25 個名稱：只對上游發 20 個', r.status + ' 上游 ' + up.length);
  yes(up.every((x) => JSON.parse(x.body).textQuery.length <= 80), 'M09 resolve 每個名稱夾到 80 字');
  yes(up[0] && up[0].headers['x-goog-fieldmask'] === 'places.id,places.displayName,places.formattedAddress,places.userRatingCount',
    'M09 resolve 的 FieldMask 只要必要欄位', up[0] && up[0].headers['x-goog-fieldmask']);
  yes(r.j.results?.length === 20 && r.j.results[0]?.candidates?.[0]?.reviews === 7 && r.j.src === 'google', 'M09 resolve 回候選（place ID、名稱、地址、評論數）');
  nextMinute();
  const c1 = calls.length;
  const n = await q('nearby', { cat: 'fuel', lat: 25, lng: 121.5, radius: 99999, max: 50 });
  const nb = calls[c1] && JSON.parse(calls[c1].body);
  yes(n.status === 200 && nb && nb.locationRestriction.circle.radius === 5000 && nb.maxResultCount === 5 && nb.includedTypes[0] === 'gas_station',
    'M09 nearby 半徑夾成 5000、最多 5 筆、fuel→gas_station', JSON.stringify(nb));
  yes(n.j.results?.[0]?.openNow === true && n.j.results[0].name === '合成停車場', 'M09 nearby 回名稱、座標、是否營業中');
  nextMinute();
  const c2 = calls.length;
  const ids = Array.from({ length: 30 }, (_, i) => 'ChIJsyntheticId' + String(i).padStart(3, '0'));
  const s = await q('status', { ids: [...ids, 'bad id!', 'ChIJsyntheticId000'] });
  yes(s.status === 200 && calls.length - c2 === 20 && calls.slice(c2).every((x) => !x.url.includes('bad')), 'M09 status 最多 20 個 place ID、格式不對的丟掉、重複的去掉', s.status + ' 上游 ' + (calls.length - c2));
  yes(s.j.results?.[0]?.closed === 'permanent' && s.j.results[0].regular?.weekday?.length === 1, 'M09 status 回是否歇業與營業時間');
}

// ===== M25 依角色：旅伴（沒有管理碼）不能 resolve／status；v1.104 起 search 可以 =====
{
  nextMinute();
  const c0 = calls.length, rl0 = count(d1, "SELECT COALESCE(SUM(n),0) FROM rl WHERE k LIKE 'maps%'");
  const asMember = (op, args, owner) => call('POST', '/maps/q', { body: { op, args, deviceId: DEV, ...(owner ? { owner } : {}) } });
  const a = await asMember('resolve', { names: [{ q: '合成' }] });
  const b = await asMember('status', { ids: ['ChIJsyntheticId001'] });
  const b2 = await asMember('resolve', { names: [{ q: '合成' }] }, OTHER_OWNER);
  yes([a, b, b2].every((r) => r.status === 403 && r.j.reason === 'owner-only'), 'M25 沒有（或錯的）管理碼：resolve／status 都 403 owner-only',
    [a, b, b2].map((r) => r.status + ':' + r.j.reason).join(','));
  yes(calls.length === c0 && count(d1, "SELECT COALESCE(SUM(n),0) FROM rl WHERE k LIKE 'maps%'") === rl0, 'M25 被擋的請求不打上游、不吃額度');
  const n = await asMember('nearby', { cat: 'pharmacy', lat: 25, lng: 121.5 });
  yes(n.status === 200 && calls.length === c0 + 1, 'M25 旅伴不帶管理碼照樣能用 nearby', n.status + ' ' + n.text.slice(0, 120));
  const mate0 = count(d1, "SELECT COUNT(*) FROM rl WHERE k LIKE 'mapsmate:%'");
  const c = await asMember('search', { q: '合成' });
  const d = await asMember('search', { q: '合成' }, OTHER_OWNER);
  yes(c.status === 200 && d.status === 200 && calls.length === c0 + 3, 'M27 旅伴（沒帶或帶錯管理碼）可以 search（v1.104）',
    [c, d].map((r) => r.status + ':' + (r.j.reason || '')).join(','));
  yes(mate0 === 0 && count(d1, 'SELECT COALESCE(SUM(n), 0) FROM rl WHERE k = ?', 'mapsmate:' + G + '|' + TRIP + '|' + DEV) === 2,
    'M27 旅伴的 search 記在自己這支裝置的旅伴計數（帶錯管理碼也算旅伴）', String(mate0));
}

// ===== M26 search（P4，只有開行程者）=====
{
  nextMinute();
  upstream = (url, init) => (url.endsWith('/places:searchText') ? ok({ places: [
    { id: 'ChIJsearchLow0001', displayName: { text: '同名小吃店' }, formattedAddress: '合成市甲路', types: ['restaurant'], userRatingCount: 3 },
    { id: 'ChIJsearchHigh001', displayName: { text: '同名景點' }, formattedAddress: '合成市乙路', types: ['tourist_attraction', 'park'], userRatingCount: 4200, rating: 4.46 },
    { id: 'ChIJsearchMid0001', displayName: { text: '同名公車站' }, formattedAddress: '合成市丙路', types: ['bus_station'], rating: 9 },
  ] }) : defaultUpstream(url, init));
  const c0 = calls.length;
  const r = await q('search', { q: '  同名' + 'y'.repeat(200), lat: 25, lng: 121.5 });
  upstream = null;
  const up = calls[c0];
  const ub = up ? JSON.parse(up.body) : {};
  yes(r.status === 200 && calls.length === c0 + 1, 'M26 search 一次查詢只打上游一次', r.status + ' 上游 ' + (calls.length - c0));
  yes(up && up.headers['x-goog-fieldmask'] === 'places.id,places.displayName,places.formattedAddress,places.types,places.userRatingCount,places.rating',
    'M26 search 的 FieldMask：沒有座標（places.location 不要），有類型、評論數與評分', up && up.headers['x-goog-fieldmask']);
  yes(ub.textQuery && ub.textQuery.length <= 80 && ub.textQuery.startsWith('同名') && ub.pageSize === 10, 'M26 search 關鍵字夾到 80 字、最多 10 筆', JSON.stringify(ub).slice(0, 160));
  const ids = (r.j.results || []).map((x) => x.placeId);
  yes(ids.join(',') === 'ChIJsearchHigh001,ChIJsearchLow0001,ChIJsearchMid0001', 'M26 search 依評論數排序（沒有評論數的當 0、排最後）', ids.join(','));
  yes(r.j.results?.[0]?.types?.includes('tourist_attraction') && r.j.results[0].reviews === 4200 && r.j.results.every((x) => x.lat === undefined && x.lng === undefined),
    'M26 search 回類型與評論數、不回座標', JSON.stringify(r.j.results?.[0]));
  const rs = (r.j.results || []).map((x) => x.rating);
  yes(rs[0] === 4.5 && rs[1] === null && rs[2] === null, 'M26 search 回評分（取到一位小數；沒有或超出 0～5 的回 null，不冒充 0）', JSON.stringify(rs));
  const e = await q('search', { q: '   ' });
  yes(e.status === 400 && e.j.reason === 'query', 'M26 search 空關鍵字：400', e.text);
}

// ===== M17 usedToday 照視窗編號 =====
{
  const st = await call('GET', '/maps/status');
  yes(st.j && st.j.on === true && st.j.usedToday > 0 && st.j.capDay === 1000 && !st.text.includes(KEY), 'M17 status：on、usedToday、capDay，不含金鑰', st.text);
  yes(st.j && st.j.mask === KEY.slice(0, 4) + '…' + KEY.slice(-4), 'M17 status 回遮罩字串');
  const saved = now;
  nextDay();
  const st2 = await call('GET', '/maps/status');
  yes(st2.j && st2.j.usedToday === 0, 'M17 隔天（UTC）usedToday 歸零：比對視窗編號，不讀昨天的數字', st2.text);
  now = saved;
}

// ===== M10 三層上限各自 429、文字不同 =====
const msgs = {};
{
  nextDay();
  // 這趟每分鐘 60 次（v1.135.0，原 20）
  let last;
  let before = null;
  for (let i = 0; i < 61; i++) { before = last; last = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 }, { body: { op: 'nearby', args: { cat: 'parking', lat: 25, lng: 121.5 }, deviceId: 'devMinute' + String(i).padStart(4, '0') } }); }
  yes(before.status === 200 && last.status === 429 && last.j.reason === 'minute' && last.headers.get('retry-after') === '60', 'M10 這趟每分鐘第 61 次：429 reason minute（第 60 次照常）', before.status + ' ' + last.text);
  msgs.minute = last.j && last.j.message;
  // 旅伴每支裝置每天 100 次；開行程者不算這一層（v1.135.0）
  nextMinute();
  const devTk = G + '|' + TRIP;
  const setDev = (d, n) => d1.raw.prepare('INSERT INTO rl (k, n, win) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET n = excluded.n, win = excluded.win').run('mapsdev:' + devTk + '|' + d, n, Math.floor(now / DAY));
  const getDev = (d) => { const r = d1.raw.prepare('SELECT n, win FROM rl WHERE k = ?').get('mapsdev:' + devTk + '|' + d); return r && Number(r.win) === Math.floor(now / DAY) ? Number(r.n) : 0; };
  const near1 = { cat: 'parking', lat: 25, lng: 121.5 };
  const mateNear = () => call('POST', '/maps/q', { body: { op: 'nearby', args: near1, deviceId: 'devMateCap001' } });
  setDev('devMateCap001', 99);
  const m100 = await mateNear(), m101 = await mateNear();
  yes(m100.status === 200 && m101.status === 429 && m101.j.reason === 'device' && m101.j.message.includes('每天 100 次'), 'M10 旅伴同一支裝置當天第 101 次：429 reason device（第 100 次照常）', [m100.status, m101.status, m101.text].join(' '));
  msgs.device = m101.j && m101.j.message;
  const names = Array.from({ length: 20 }, (_, i) => ({ q: '合成' + i }));
  const r1 = await q('resolve', { names });
  nextMinute();
  const r2 = await q('resolve', { names });
  nextMinute();
  const r3 = await q('resolve', { names });
  yes(r1.status === 200 && r2.status === 200 && r3.status === 200, 'M10 開行程者一天配 3 批、每批 20 個地點（60 次）：都照常，不卡每支裝置那一層', [r1.status, r2.status, r3.status, r3.text.slice(0, 120)].join(' '));
  setDev(DEV, 100);
  const ownNear = await q('nearby', near1);
  yes(ownNear.status === 200 && getDev(DEV) === 100, 'M10 開行程者這支裝置就算已經記了 100 次：帶對管理碼照常、也不再往上加', ownNear.status + ' ' + getDev(DEV));
  // 這趟每天 capDay
  nextDay();
  await call('PATCH', '/maps/key', { body: { owner: OWNER, capDay: 10 } });
  let d;
  for (let i = 0; i < 11; i++) {
    if (i % 10 === 9) nextMinute();
    d = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 }, { body: { op: 'nearby', args: { cat: 'parking', lat: 25, lng: 121.5 }, deviceId: 'devDay' + String(i).padStart(4, '0') } });
  }
  yes(d.status === 429 && d.j.reason === 'day', 'M10 這趟每天第 11 次（capDay 10）：429 reason day', d.text);
  msgs.day = d.j && d.j.message;
  yes(msgs.minute && msgs.device && msgs.day && new Set([msgs.minute, msgs.device, msgs.day]).size === 3
    && msgs.minute.includes('每分鐘') && msgs.device.includes('這支手機') && msgs.day.includes('這趟行程今天') && msgs.day.includes('早上 8 點'),
    'M10 三層的 429 文字各不相同，每天那兩層講「台灣早上 8 點歸零」', JSON.stringify(msgs));
  await call('PATCH', '/maps/key', { body: { owner: OWNER, capDay: 1000 } });
}

// ===== M11 計數出錯時擋下 =====
{
  nextDay();
  const c0 = calls.length;
  d1.fail = (sql) => (sql.includes('INSERT INTO rl') ? new Error('synthetic D1 failure') : null);
  const r = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  nextMinute();
  const p = await call('PUT', '/maps/key', { body: putBody() });
  d1.fail = null;
  yes(r.status === 503 && r.j && r.j.reason === 'counter', 'M11 計數出錯：q 回 503 reason counter（不放行）', r.status + ' ' + r.text);
  yes(p.status === 503 && p.j && p.j.reason === 'counter', 'M11 計數出錯：PUT 也擋下', p.status + ' ' + p.text);
  yes(calls.length === c0, 'M11 計數出錯：沒有打上游');
  nextMinute();
  const ok2 = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(ok2.status === 200, 'M11 對照：計數恢復後同一個查詢照常 200', ok2.status + ' ' + ok2.text);
}

// ===== M13 /pull、q（上游回應裡夾著金鑰）、500 都不含金鑰 =====
{
  nextMinute();
  const pull = await call('GET', '/pull', { query: '&since=0' });
  yes(pull.status === 200 && keyRows() >= 1 && !pull.text.includes(KEY) && !pull.text.includes('maps_keys'), 'M13 /pull 不含金鑰（maps_keys 有列時）', pull.status + '');
  upstream = (url) => ok({ places: [{ id: 'ChIJnear0000001', displayName: { text: '惡意 ' + KEY }, location: { latitude: 25, longitude: 121 } }] });
  const r = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  upstream = null;
  yes(r.status === 200 && r.text.includes('（金鑰已隱藏）') && !r.text.includes(KEY), 'M13 /maps/q 回應先洗掉金鑰樣式字串', r.text.slice(0, 200));
  d1.fail = (sql) => (sql.includes("type = 'trip'") ? new Error('synthetic failure near ' + KEY) : null);
  const e = await call('GET', '/maps/status');
  d1.fail = null;
  yes(e.status === 500 && e.text.includes('synthetic failure') && !e.text.includes(KEY), 'M13 最外層 500 的訊息先洗掉金鑰', e.status + ' ' + e.text);
}

// ===== M24 不記錄查詢內容 =====
{
  nextMinute();
  const logs = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(orig)) console[k] = (...a) => logs.push(a.join(' '));
  await q('nearby', { cat: 'hospital', lat: 25.123456, lng: 121.654321 });
  upstream = () => gErr(403, 'API_KEY_HTTP_REFERRER_BLOCKED');
  nextMinute();
  await q('nearby', { cat: 'hospital', lat: 25.123456, lng: 121.654321 });
  upstream = null;
  Object.assign(console, orig);
  yes(logs.length === 0, 'M24 Worker 不 console.log 查詢內容、位置、Google 回應（成功與失敗各一次）', logs.join(' | '));
}

// ===== M15 只有 API_KEY_INVALID 會觸發自動刪 =====
{
  for (const [st, reason] of [[403, 'API_KEY_HTTP_REFERRER_BLOCKED'], [403, 'SERVICE_DISABLED'], [403, 'BILLING_DISABLED']]) {
    nextMinute();
    upstream = () => gErr(st, reason);
    const r = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
    upstream = null;
    yes(r.status === 502 && r.j.reason === 'denied' && r.j.detail === reason && keyRows() === 1, `M15 上游 ${reason}：回 502 denied、列還在（不准刪）`, r.status + ' ' + r.text);
  }
  nextMinute();
  upstream = () => gErr(429, 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED');
  const qq = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  upstream = null;
  yes(qq.status === 429 && qq.j.reason === 'google-quota' && keyRows() === 1, 'M15 上游 429：回 google-quota、列還在', qq.text);
  nextMinute();
  // 形狀照 2026-12-09 實測（故意打錯的金鑰打 places:searchText）：HTTP 400、error.status INVALID_ARGUMENT、
  // details 兩筆——ErrorInfo（reason API_KEY_INVALID、metadata 只有 service）＋LocalizedMessage（沒有 reason）
  upstream = () => new Response(JSON.stringify({ error: { code: 400, message: 'synthetic', status: 'INVALID_ARGUMENT', details: [
    { '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com', metadata: { service: 'places.googleapis.com' } },
    { '@type': 'type.googleapis.com/google.rpc.LocalizedMessage', locale: 'en-US', message: 'synthetic' },
  ] } }), { status: 400, headers: { 'content-type': 'application/json' } });
  const inv = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  upstream = null;
  yes(inv.status === 410 && inv.j.reason === 'invalid' && keyRows() === 0, 'M15 上游 API_KEY_INVALID（HTTP 400）：410 invalid、列被刪', inv.status + ' ' + inv.text + ' 列 ' + keyRows());
  const after = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(after.status === 404 && after.j.reason === 'off', 'M15 刪掉之後：q 回 404 reason off（退回免費資料）', after.text);
}

// ===== M07 只有持管理碼者能關閉（Yolin 2026-12-09 14:41；覆蓋投票的「任何成員可刪」）=====
{
  nextMinute();
  await call('PUT', '/maps/key', { body: putBody() });
  yes(keyRows() === 1, 'M07 前置：刪之前那一列在');
  const n0 = await call('DELETE', '/maps/key');                // 旅伴：只有群組祕鑰，沒有管理碼
  const n1 = await call('DELETE', '/maps/key', { body: { owner: OTHER_OWNER } });
  yes(n0.status === 409 && n1.status === 409 && n0.j.reason === 'owner' && keyRows() === 1, 'M07 不帶管理碼或管理碼不符：409、列還在', n0.text + ' ' + n1.text);
  const r = await call('DELETE', '/maps/key', { body: { owner: OWNER } });
  yes(r.status === 200 && r.j.removed === true && keyRows() === 0, 'M07 持管理碼者能關閉（列被刪）', r.text);
  const r2 = await call('DELETE', '/maps/key', { body: { owner: OWNER } });
  yes(r2.status === 200 && r2.j.removed === false, 'M07 已經沒有列時再刪：removed false');
}

// ===== M05 AAD：密文搬到別列就解不開 =====
{
  nextMinute();
  await call('PUT', '/maps/key', { body: putBody() });
  const row = d1.raw.prepare('SELECT * FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, TRIP)
    || { enc: 'x', kek_v: 1, mask: 'm', owner_hash: 'h', cap_day: 200, expires_at: now + DAY, created_at: now };   // 沒存成時照樣跑完（斷言會紅）
  d1.raw.prepare('INSERT INTO maps_keys (group_id, trip_id, enc, kek_v, mask, owner_hash, cap_day, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(G, TRIP4, row.enc, row.kek_v, row.mask, row.owner_hash, row.cap_day, row.expires_at, row.created_at);
  const c0 = calls.length;
  const moved = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 }, { t: TRIP4 });
  yes(moved.status === 503 && moved.j.reason === 'kek' && calls.length === c0, 'M05 同一份密文搬到別的行程：解不開（AAD 綁 group|trip）、不打上游', moved.text);
  nextMinute();
  const orig = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(orig.status === 200 && calls.length === c0 + 1 && calls[c0].headers['x-goog-api-key'] === KEY, 'M05 對照：原本那一列照常解得開、上游拿到的是原金鑰');
  // 換 KEK：舊列用 MAPS_KEK_1 還解得開
  const oldKek = env.MAPS_KEK;
  env.MAPS_KEK = kek(); env.MAPS_KEK_V = '2'; env.MAPS_KEK_1 = oldKek;
  nextMinute();
  const rot = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(rot.status === 200, 'M05 換 KEK 之後舊列（kek_v 1）用 MAPS_KEK_1 照樣解得開', rot.text);
  delete env.MAPS_KEK_1;
  nextMinute();
  const lost = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(lost.status === 503 && lost.j.reason === 'kek', 'M05 對照：舊版 KEK 拿掉就解不開（不是任何一把都解得開）', lost.text);
  env.MAPS_KEK = oldKek; delete env.MAPS_KEK_V;
  d1.raw.prepare('DELETE FROM maps_keys WHERE trip_id = ?').run(TRIP4);
}

// ===== M20 每個群組最多 20 列 =====
{
  d1.raw.prepare('DELETE FROM maps_keys WHERE group_id = ?').run(G);      // 從 0 列開始數
  for (let i = 0; i < 21; i++) {
    if (i % 3 === 0) nextMinute();
    const r = await call('PUT', '/maps/key', { t: 'tripMany' + String(i).padStart(4, '0'), body: putBody() });
    if (i === 19) yes(r.status === 200 && keyRows() === 20, 'M20 前置：這個群組到第 20 列都存得進去', r.status + ' 列 ' + keyRows());
    if (i === 20) yes(r.status === 400 && r.j.reason === 'rows' && keyRows() === 20, 'M20 第 21 列：400 reason rows', r.status + ' ' + r.text);
  }
  // PUT 本身限流：每群組每分鐘 3 次
  nextMinute();
  let p;
  for (let i = 0; i < 4; i++) p = await call('PUT', '/maps/key', { body: putBody() });
  yes(p.status === 429 && p.j.reason === 'put', 'M10 PUT 每群組每分鐘第 4 次：429 reason put', p.text);
  d1.raw.prepare("DELETE FROM maps_keys WHERE trip_id LIKE 'tripMany%'").run();
  nextMinute();
  const back = await call('PUT', '/maps/key', { body: putBody() });
  yes(back.status === 200 && keyRows() === 1, 'M20 清掉之後原本的行程又存得進去（給 M12 用）', back.text);
}

// ===== M28 旅伴每人每天 20 次（v1.104，SPEC_簡化排行程 §0-3、§13-2）=====
// 直接在 rl 預置計數：連打很多次會先撞到每分鐘（mapsmin）或每支裝置（mapsdev）那兩層，擋下的就不是這一層
const dayWin = () => Math.floor(now / DAY);
const preset = (k, n) => d1.raw.prepare('INSERT INTO rl (k, n, win) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET n = excluded.n, win = excluded.win').run(k, n, dayWin());
const rlN = (k) => { const r = d1.raw.prepare('SELECT n, win FROM rl WHERE k = ?').get(k); return r && Number(r.win) === dayWin() ? Number(r.n) : 0; };
const mateQ = (dev, op, args, owner) => call('POST', '/maps/q', { body: { op, args, deviceId: dev, ...(owner ? { owner } : {}) } });
{
  nextDay();
  const tk = G + '|' + TRIP;
  preset('mapsmate:' + tk + '|devMateFull01', 20);
  const day0 = rlN('mapsday:' + tk), c0 = calls.length;
  const blocked = await mateQ('devMateFull01', 'search', { q: '合成' });
  yes(blocked.status === 429 && blocked.j.reason === 'mate' && blocked.j.message.includes('旅伴每人每天 20 次') && blocked.j.message.includes('早上 8 點'),
    'M28 旅伴這支裝置今天第 21 次 search：429 reason mate', blocked.text);
  yes(calls.length === c0 && rlN('mapsday:' + tk) === day0, 'M28 被旅伴上限擋下：不打上游、不吃這趟每天的額度', JSON.stringify({ up: calls.length - c0, day0, day: rlN('mapsday:' + tk) }));
  const near = await mateQ('devMateFull01', 'nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(near.status === 200, 'M28 對照：同一支旅伴裝置用完 20 次 search，nearby 照常', near.status + ' ' + near.text.slice(0, 100));
  const own = await mateQ('devMateFull01', 'search', { q: '合成' }, OWNER);
  yes(own.status === 200, 'M28 對照：開行程者（帶對管理碼）不算旅伴的 20 次', own.status + ' ' + own.text.slice(0, 100));
  const other = await mateQ('devMateOther1', 'search', { q: '合成' });
  yes(other.status === 200 && rlN('mapsmate:' + tk + '|devMateOther1') === 1, 'M28 對照：另一支旅伴裝置有自己的 20 次', other.status + ' ' + other.text.slice(0, 100));
  preset('mapsmate:' + tk + '|devMateEdge01', 19);
  const edge = await mateQ('devMateEdge01', 'search', { q: '合成' });
  yes(edge.status === 200, 'M28 邊界：旅伴第 20 次照常', edge.status + ' ' + edge.text.slice(0, 100));
  msgs.mate = blocked.j && blocked.j.message;
}

// ===== M29 search 最多用到這趟每天上限的八成（留兩成給 SOS 找附近）=====
{
  nextDay();
  const tk = G + '|' + TRIP;
  await call('PATCH', '/maps/key', { body: { owner: OWNER, capDay: 10 } });
  preset('mapssearch:' + tk, 7);
  const s8 = await q('search', { q: '合成' });
  yes(s8.status === 200, 'M29 邊界：capDay 10 時第 8 次 search 照常', s8.status + ' ' + s8.text.slice(0, 100));
  nextMinute();
  const day0 = rlN('mapsday:' + tk), c0 = calls.length;
  const s9 = await q('search', { q: '合成' });
  yes(s9.status === 429 && s9.j.reason === 'search-share' && s9.j.message.includes('每天 8 次'),
    'M29 capDay 10 時第 9 次 search（開行程者也算）：429 reason search-share', s9.text);
  yes(calls.length === c0 && rlN('mapsday:' + tk) === day0, 'M29 被八成擋下：不打上游、不吃這趟每天的額度（留給 SOS）', JSON.stringify({ day0, day: rlN('mapsday:' + tk) }));
  const sm = await mateQ('devShareMate1', 'search', { q: '合成' });
  yes(sm.status === 429 && sm.j.reason === 'search-share', 'M29 旅伴也被同一個八成擋下', sm.text);
  const near = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(near.status === 200, 'M29 對照：search 到了八成，nearby 照常', near.status + ' ' + near.text.slice(0, 100));
  // 直接把這趟每天預置成已用 9 → nearby 還能用第 10 次
  preset('mapsday:' + tk, 9);
  nextMinute();
  const n10 = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  const n11 = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(n10.status === 200 && n11.status === 429 && n11.j.reason === 'day', 'M29 對照：nearby 能用到這趟上限的 100%（第 10 次照常、第 11 次才擋）',
    [n10.status, n11.status, n11.j.reason].join(' '));
  msgs.share = s9.j && s9.j.message;
  yes(msgs.mate && msgs.share && new Set([msgs.minute, msgs.device, msgs.day, msgs.mate, msgs.share]).size === 5,
    'M29 旅伴上限與八成的 429 文字各自不同（也跟另外三層不同）', JSON.stringify({ mate: msgs.mate, share: msgs.share }));
  await call('PATCH', '/maps/key', { body: { owner: OWNER, capDay: 100 } });
  preset('mapssearch:' + tk, 79);
  nextMinute();
  const h80 = await q('search', { q: '合成' });
  const h81 = await q('search', { q: '合成' });
  yes(h80.status === 200 && h81.status === 429 && h81.j.reason === 'search-share' && h81.j.message.includes('每天 80 次'),
    'M29 capDay 100 時 search 能用到 80 次', [h80.status, h81.status, h81.text].join(' '));
  await call('PATCH', '/maps/key', { body: { owner: OWNER, capDay: 1000 } });
}

// ===== M30 新計數出錯時擋下（旅伴計數）=====
{
  nextDay();
  nextMinute();
  const c0 = calls.length;
  // 第 1 筆 mapsmin、第 2 筆才是 mapsmate（旅伴上限排在每裝置那一層之前）：只讓第 2 筆壞
  let k = 0;
  d1.fail = (sql) => (sql.includes('INSERT INTO rl') && ++k === 2 ? new Error('synthetic D1 failure') : null);
  const r = await mateQ('devMateFail01', 'search', { q: '合成' });
  d1.fail = null;
  yes(k >= 2 && r.status === 503 && r.j.reason === 'counter' && calls.length === c0, 'M30 旅伴計數出錯：503 counter、不打上游', k + ' ' + r.status + ' ' + r.text);
}

// ===== M31 被旅伴上限或八成擋下的 search 不吃這支手機的每天 100 次（nearby／SOS 也算在那 100 次裡）=====
{
  nextDay();
  nextMinute();
  const tk = G + '|' + TRIP;
  preset('mapsmate:' + tk + '|devDevLeft01', 20);
  preset('mapsdev:' + tk + '|devDevLeft01', 99);
  const s1 = await mateQ('devDevLeft01', 'search', { q: '合成' });
  const n1 = await mateQ('devDevLeft01', 'nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(s1.status === 429 && s1.j.reason === 'mate' && n1.status === 200, 'M31 旅伴 20 次用完、這支手機每天 100 次只剩 1 次：被擋的 search 不吃那 1 次，nearby 照常',
    [s1.status, s1.j.reason, n1.status, n1.j.reason || ''].join(' '));
  preset('mapssearch:' + tk, Math.floor(1000 * 0.8));
  preset('mapsdev:' + tk + '|devDevLeft02', 99);
  const s2 = await mateQ('devDevLeft02', 'search', { q: '合成' });
  const n2 = await mateQ('devDevLeft02', 'nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(s2.status === 429 && s2.j.reason === 'search-share' && n2.status === 200, 'M31 search 到八成、這支手機只剩 1 次：被擋的 search 不吃那 1 次，nearby 照常',
    [s2.status, s2.j.reason, n2.status, n2.j.reason || ''].join(' '));
}

// ===== M12 過期：還沒 cron 也不給用；cron 刪過期列、不刪沒過期的 =====
{
  nextDay();
  d1.raw.prepare('UPDATE maps_keys SET expires_at = ? WHERE group_id = ? AND trip_id = ?').run(now - 1000, G, TRIP);
  d1.raw.prepare('INSERT INTO maps_keys (group_id, trip_id, enc, kek_v, mask, owner_hash, cap_day, expires_at, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(G2, TRIP_OTHER, 'x', 1, 'm', 'h', 200, now + DAY, now);
  const st = await call('GET', '/maps/status');
  yes(st.j && st.j.on === false && st.j.expired === true, 'M12 過期的列：status 回 on false、expired true', st.text);
  const r = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(r.status === 410 && r.j.reason === 'expired', 'M12 過期的列：q 回 410 reason expired', r.text);
  yes(count(d1, 'SELECT COUNT(*) FROM maps_keys') === 2, 'M12 前置：cron 之前兩列都在（一列過期、一列沒過期）');
  // 舊的地圖計數也要讓 sweepRateLimits 清得到
  d1.raw.prepare('INSERT INTO rl (k, n, win) VALUES (?, 1, ?)').run('mapsday:old', Math.floor((now - 3 * DAY) / DAY));
  d1.raw.prepare('INSERT INTO rl (k, n, win) VALUES (?, 1, ?)').run('mapsmin:old', Math.floor((now - 3 * DAY) / MIN));
  d1.raw.prepare('INSERT INTO rl (k, n, win) VALUES (?, 1, ?)').run('mapsmate:old', Math.floor((now - 3 * DAY) / DAY));
  d1.raw.prepare('INSERT INTO rl (k, n, win) VALUES (?, 1, ?)').run('mapssearch:old', Math.floor((now - 3 * DAY) / DAY));
  const waits = [];
  await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  yes(count(d1, 'SELECT COUNT(*) FROM maps_keys WHERE group_id = ? AND trip_id = ?', G, TRIP) === 0, 'M12 cron（sweepMapsKeys）刪掉過期列');
  yes(count(d1, 'SELECT COUNT(*) FROM maps_keys WHERE group_id = ? AND trip_id = ?', G2, TRIP_OTHER) === 1, 'M12 cron 不刪沒過期的列');
  yes(count(d1, "SELECT COUNT(*) FROM rl WHERE k IN ('mapsday:old','mapsmin:old')") === 0, 'M21 sweepRateLimits 清得到地圖的計數種類');
  yes(count(d1, "SELECT COUNT(*) FROM rl WHERE k IN ('mapsmate:old','mapssearch:old')") === 0, 'M21 sweepRateLimits 也清得到旅伴計數與 search 八成的計數');
  yes(count(d1, "SELECT COUNT(*) FROM rl WHERE k LIKE 'maps%'") > 0, 'M21 對照：今天的地圖計數沒被清掉');
}

// ===== M30 推薦景點 recommend（v1.108，SPEC_簡化排行程 §0-7、§11.3；Yolin 2026-12-11 09:25「做」）=====
{
  nextDay();
  const tk = G + '|' + TRIP;
  // M12 把這一列刪了：重新開一列（開行程者、capDay 100），旅伴、八成照 v1.104 的規則
  await call('PUT', '/maps/key', { body: { key: KEY, owner: OWNER, capDay: 100, endDate: '2031-12-31' } });
  upstream = (url, init) => (url.endsWith('/places:searchNearby') ? ok({ places: [
    { id: 'ChIJrecLow000001', displayName: { text: '合成小店' }, shortFormattedAddress: '合成路 1 號', types: ['cafe'], userRatingCount: 12, rating: 4.1 },
    { id: 'ChIJrecHigh00001', displayName: { text: '合成名店' }, shortFormattedAddress: '合成路 2 號', types: ['cafe', 'bakery'], userRatingCount: 9000, rating: 4.62 },
    { id: 'ChIJrecNone00001', displayName: { text: '合成新店' }, shortFormattedAddress: '合成路 3 號', types: ['cafe'] },
  ] }) : defaultUpstream(url, init));
  const c0 = calls.length, day0 = rlN('mapsday:' + tk), share0 = rlN('mapssearch:' + tk);
  const r = await q('recommend', { cat: 'cafe', lat: 43.19, lng: 140.99, radius: 99999 });
  upstream = null;
  const up = calls[c0];
  const ub = up ? JSON.parse(up.body) : {};
  yes(r.status === 200 && calls.length === c0 + 1 && up && up.url.endsWith('/places:searchNearby'), 'M30 recommend 一類一次查詢只打上游一次（Nearby Search）', r.status + ' ' + r.text.slice(0, 120));
  yes(up && up.headers['x-goog-fieldmask'] === 'places.id,places.displayName,places.shortFormattedAddress,places.types,places.userRatingCount,places.rating',
    'M30 recommend 的 FieldMask：沒有座標，有類型、評論數、評分', up && up.headers['x-goog-fieldmask']);
  yes(ub.rankPreference === 'POPULARITY' && ub.maxResultCount === 20 && JSON.stringify(ub.includedTypes) === JSON.stringify(['cafe', 'bakery'])
      && ub.locationRestriction?.circle?.radius === 1500 && ub.locationRestriction?.circle?.center?.latitude === 43.19,
    'M30 recommend 送熱門前 20、咖啡＝cafe＋bakery、半徑固定 1.5 公里（客戶端給的 99999 不採信）', JSON.stringify(ub).slice(0, 220));
  const ids = (r.j.results || []).map((x) => x.placeId);
  yes(ids.join(',') === 'ChIJrecHigh00001,ChIJrecLow000001,ChIJrecNone00001', 'M30 recommend 拿回來再依評論數排（沒有評論數的當 0、排最後）', ids.join(','));
  yes((r.j.results || []).every((x) => x.lat === undefined && x.lng === undefined) && r.j.results?.[0]?.rating === 4.6 && r.j.results?.[2]?.rating === null,
    'M30 recommend 不回座標；評分取一位小數、沒有就 null', JSON.stringify(r.j.results?.[0]));
  yes(rlN('mapssearch:' + tk) === share0 + 1 && rlN('mapsday:' + tk) === day0 + 1, 'M30 recommend 算進「search 八成」與這趟每天的額度', JSON.stringify({ share0, share: rlN('mapssearch:' + tk), day0, day: rlN('mapsday:' + tk) }));
  const bad = await q('recommend', { cat: 'nightview', lat: 43.19, lng: 140.99 });
  const noC = await q('recommend', { cat: 'food' });
  yes(bad.status === 400 && bad.j.reason === 'category' && noC.status === 400 && noC.j.reason === 'center', 'M30 recommend 不在四類裡（例如夜景）、沒中心：400', bad.text + ' ' + noC.text);
  // 旅伴：可以用，算在他自己的 20 次裡（跟 search 合計）
  preset('mapsmate:' + tk + '|devRecMate01', 19);
  nextMinute();
  const m1 = await mateQ('devRecMate01', 'recommend', { cat: 'food', lat: 43.19, lng: 140.99 });
  const m2 = await mateQ('devRecMate01', 'search', { q: '合成' });
  yes(m1.status === 200 && m2.status === 429 && m2.j.reason === 'mate', 'M30 旅伴可以用 recommend，跟 search 合計每天 20 次', [m1.status, m2.status, m2.j.reason].join(' '));
  preset('mapssearch:' + tk, 80);
  nextMinute();
  const full = await q('recommend', { cat: 'shop', lat: 43.19, lng: 140.99 });
  yes(full.status === 429 && full.j.reason === 'search-share', 'M30 search＋recommend 到了八成：recommend 也擋下（留兩成給 SOS）', full.text);
}

// ===== M32 第二把金鑰（畫 Google 地圖用；v1.112，SPEC_Google地圖全面化 第二版；Yolin 2026-12-11 15:27 A 同意）=====
{
  nextDay();
  const tk = G + '|' + TRIP;
  const jsRows = (g = G, t = TRIP) => count(d1, 'SELECT COUNT(*) FROM maps_jskeys WHERE group_id = ? AND trip_id = ?', g, t);
  yes(keyRows() >= 1 && jsRows() === 0, 'M32 前置：代理那一列在、第二把還沒有');
  const c0 = calls.length;
  const noOwner = await call('PUT', '/maps/jskey', { body: { key: KEY2 } });
  const wrongOwner = await call('PUT', '/maps/jskey', { body: { key: KEY2, owner: OTHER_OWNER } });
  yes(noOwner.status === 409 && wrongOwner.status === 409 && noOwner.j.reason === 'owner' && jsRows() === 0, 'M32 存第二把要管理碼：不帶或不符 409、沒存', noOwner.text + ' ' + wrongOwner.text);
  nextMinute();
  const badFmt = await call('PUT', '/maps/jskey', { body: { key: 'not-a-key', owner: OWNER } });
  yes(badFmt.status === 400 && badFmt.j.reason === 'format' && jsRows() === 0, 'M32 格式不對：400 format', badFmt.text);
  const put = await call('PUT', '/maps/jskey', { body: { key: KEY2, owner: OWNER } });
  const row = d1.raw.prepare('SELECT enc, mask FROM maps_jskeys WHERE group_id = ? AND trip_id = ?').get(G, TRIP) || {};
  yes(put.status === 200 && put.j.js === true && jsRows() === 1 && !String(row.enc).includes(KEY2) && !put.text.includes(KEY2),
    'M32 開行程者存第二把：200、存的是密文、回應不含金鑰', put.text);
  yes(calls.length === c0, 'M32 存第二把不向 Google 測（它鎖網站參照網址，伺服器測一定被拒）');
  const st = await call('GET', '/maps/status');
  yes(st.j.js === true && typeof st.j.jsMask === 'string' && st.j.jsMask.includes('…') && !st.text.includes(KEY2), 'M32 status 帶 js true 與遮罩（不帶金鑰）', st.text);
  // 旅伴：只有群組祕鑰、沒有管理碼，也拿得到（瀏覽器載地圖要用）
  const mate = await call('GET', '/maps/jskey');
  yes(mate.status === 200 && mate.j.key === KEY2 && calls.length === c0, 'M32 旅伴（只有群組祕鑰）GET 拿得到第二把、不打上游', mate.status + ' ' + (mate.j.key === KEY2) + ' ' + (calls.length - c0) + ' ' + mate.text.length + ' ' + (mate.j.key === KEY) + ' ' + Object.keys(mate.j));
  yes(/no-store/.test(mate.headers.get('cache-control') || ''), 'M32 GET 回應 no-store', mate.headers.get('cache-control'));
  const stranger = await call('GET', '/maps/jskey', { secret: S2 });
  const otherG = await call('GET', '/maps/jskey', { g: G2, secret: S2 });
  yes(stranger.status === 403 && !stranger.text.includes(KEY2) && otherG.status !== 200 && !otherG.text.includes(KEY2), 'M32 祕鑰不符、別的群組：拿不到', stranger.status + ' ' + otherG.status);
  // 兩把的密文不能互換（AAD 不同）：把第二把的密文塞進代理那一列，代理解不開
  const pk = d1.raw.prepare('SELECT enc FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, TRIP);
  d1.raw.prepare('UPDATE maps_keys SET enc = ? WHERE group_id = ? AND trip_id = ?').run(row.enc, G, TRIP);
  nextMinute();
  const c1 = calls.length;
  const swapped = await q('nearby', { cat: 'parking', lat: 25, lng: 121.5 });
  yes(swapped.status === 503 && swapped.j.reason === 'kek' && calls.length === c1, 'M32 第二把的密文搬進代理那一列：解不開（AAD 加了 |js）', swapped.text);
  d1.raw.prepare('UPDATE maps_keys SET enc = ? WHERE group_id = ? AND trip_id = ?').run(pk.enc, G, TRIP);
  // 拿掉：要管理碼
  const delMate = await call('DELETE', '/maps/jskey');
  yes(delMate.status === 409 && jsRows() === 1, 'M32 旅伴不能拿掉第二把', delMate.text);
  const del = await call('DELETE', '/maps/jskey', { body: { owner: OWNER } });
  const gone = await call('GET', '/maps/jskey');
  yes(del.status === 200 && del.j.removed === true && jsRows() === 0 && gone.status === 404 && gone.j.reason === 'nojs', 'M32 開行程者拿掉：列刪掉、GET 回 404 nojs', del.text + ' ' + gone.text);
  // 關閉代理（DELETE /maps/key）：第二把跟著刪
  nextMinute();
  await call('PUT', '/maps/jskey', { body: { key: KEY2, owner: OWNER } });
  yes(jsRows() === 1, 'M32 前置：關閉之前第二把在');
  await call('DELETE', '/maps/key', { body: { owner: OWNER } });
  const after = await call('GET', '/maps/jskey');
  yes(jsRows() === 0 && after.status === 404 && after.j.reason === 'off', 'M32 關閉代理那一列：第二把跟著刪、GET 回 off', after.text);
  // 代理沒開：存不了
  nextMinute();
  const noProxy = await call('PUT', '/maps/jskey', { body: { key: KEY2, owner: OWNER } });
  yes(noProxy.status === 404 && noProxy.j.reason === 'off' && jsRows() === 0, 'M32 代理沒開：不能存第二把', noProxy.text);
  // 重開，到期：GET 不給
  nextMinute();
  await call('PUT', '/maps/key', { body: { key: KEY, owner: OWNER, capDay: 100, endDate: '2031-12-31' } });
  nextMinute();
  await call('PUT', '/maps/jskey', { body: { key: KEY2, owner: OWNER } });
  const exp0 = d1.raw.prepare('SELECT expires_at FROM maps_keys WHERE group_id = ? AND trip_id = ?').get(G, TRIP).expires_at;
  d1.raw.prepare('UPDATE maps_keys SET expires_at = ? WHERE group_id = ? AND trip_id = ?').run(now - 1, G, TRIP);
  const expd = await call('GET', '/maps/jskey');
  yes(expd.status === 410 && expd.j.reason === 'expired' && !expd.text.includes(KEY2), 'M32 代理那一列到期：GET 不給（410）', expd.text);
  d1.raw.prepare('UPDATE maps_keys SET expires_at = ? WHERE group_id = ? AND trip_id = ?').run(exp0, G, TRIP);
  // cron：代理列已不在的第二把（孤兒）刪掉；還在的不刪
  d1.raw.prepare('INSERT INTO maps_jskeys (group_id, trip_id, enc, kek_v, mask, created_at) VALUES (?,?,?,?,?,?)').run(G, TRIP4, 'x', 1, 'm', now);
  yes(jsRows(G, TRIP4) === 1 && jsRows() === 1, 'M32 前置：cron 之前孤兒與正常的第二把都在');
  const waits = [];
  await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  yes(jsRows(G, TRIP4) === 0, 'M32 cron 刪掉代理列已不在的第二把');
  yes(jsRows() === 1, 'M32 cron 不刪代理列還在的第二把');
  // GET 限流：每群組每分鐘 30 次
  nextMinute();
  let last = null;
  for (let i = 0; i < 31; i++) last = await call('GET', '/maps/jskey');
  yes(last.status === 429 && !last.text.includes(KEY2), 'M32 GET 每群組每分鐘 30 次，第 31 次 429', last.status + '');
  void tk;
}

// ===== M33 coords：place ID → 座標（每支手機自己取、只存本機 30 天；Place Details Essentials）=====
{
  nextDay();
  const tk = G + '|' + TRIP;
  const A = 'ChIJcoordA000001', B = 'ChIJcoordB000001', N = 'ChIJcoordNoLoc01';
  upstream = (url, init) => {
    if (url.includes('/places/' + A)) return ok({ id: A, location: { latitude: 43.0686, longitude: 141.3508 } });
    if (url.includes('/places/' + B)) return ok({ id: B, location: { latitude: 43.1907, longitude: 140.9947 } });
    if (url.includes('/places/' + N)) return ok({ id: N });
    return defaultUpstream(url, init);
  };
  const c0 = calls.length, day0 = rlN('mapsday:' + tk), cd0 = rlN('mapscoord:' + tk);
  const r = await mateQ('devCoordMate1', 'coords', { ids: [A, B, A, 'bad id!', N] });
  upstream = null;
  const ups = calls.slice(c0);
  yes(r.status === 200 && ups.length === 3, 'M33 旅伴也能取座標；重複與格式不對的 ID 不送（3 個上游請求）', r.status + ' ' + ups.length + ' ' + r.text.slice(0, 200));
  yes(ups.every((u) => u.headers['x-goog-fieldmask'] === 'id,location' && u.method === 'GET'), 'M33 FieldMask 只有 id,location（Essentials 等級）', ups.map((u) => u.headers['x-goog-fieldmask']).join(' '));
  const res = r.j.results || [];
  yes(res.length === 3 && res[0].placeId === A && res[0].lat === 43.0686 && res[0].lng === 141.3508 && res[1].lat === 43.1907,
    'M33 回 placeId＋lat／lng', JSON.stringify(res));
  yes(res[2] && res[2].placeId === N && res[2].error === 'nolocation' && res[2].lat === undefined, 'M33 上游沒有座標的：回 error nolocation、不捏造', JSON.stringify(res[2]));
  yes(rlN('mapscoord:' + tk) === cd0 + 3 && rlN('mapsday:' + tk) === day0 && rlN('mapsdev:' + tk + '|devCoordMate1') === 0, 'M33 座標自己一格（每個 ID 算一次），不吃這趟每天與每支裝置的額度', JSON.stringify({ coord: rlN('mapscoord:' + tk) - cd0, day: rlN('mapsday:' + tk) - day0, dev: rlN('mapsdev:' + tk + '|devCoordMate1') }));
  // 配地點、找景點把這趟今天用完了，路線圖的座標照樣取得到（2026-12-16 Yolin 實機：配完地點路線圖就不能用）
  preset('mapsday:' + tk, 1000);
  const still = await mateQ('devCoordMate1', 'coords', { ids: [A] });
  yes(still.status === 200, 'M33 這趟今天的額度用完了：座標照樣取得到', still.status + ' ' + still.text.slice(0, 120));
  preset('mapscoord:' + tk, 300);
  const over = await mateQ('devCoordMate1', 'coords', { ids: [A] });
  yes(over.status === 429 && over.j.reason === 'coords' && over.j.message.includes('每天 300 次') && over.j.message.includes('早上 8 點'), 'M33 座標自己那一格第 301 次：429 reason coords', over.status + ' ' + over.text);
  const none = await q('coords', { ids: ['x'] });
  yes(none.status === 400 && none.j.reason === 'ids', 'M33 沒有合格的 ID：400 ids', none.text);
}

const J = (v) => JSON.stringify(v);
// ===== M34 legs：一段走路／開車／大眾運輸各一次 computeRoutes（v1.113，Yolin 12-11 C5）=====
{
  nextDay();
  const tk = G + '|' + TRIP;
  const A = 'ChIJlegA00000001', B = 'ChIJlegB00000001', C = 'ChIJlegC00000001';
  const R = 'https://routes.googleapis.com/directions/v2:computeRoutes';
  const veh = (t) => ({ transitDetails: { transitLine: { vehicle: { type: t } } } });
  let kinds = ['SUBWAY', 'BUS'];                        // 這一段的大眾運輸搭了什麼（各情境自己換）
  upstream = (url, init) => {
    if (url !== R) return defaultUpstream(url, init);
    const b = JSON.parse(init.body);
    if (b.travelMode === 'WALK') return ok({ routes: [{ duration: '2101s' }] });              // 35.02 分 → 36
    if (b.travelMode === 'DRIVE') return ok({ routes: [{ duration: '600s' }] });             // 10 分
    if (b.travelMode === 'TRANSIT') return b.origin.placeId === C ? ok({ routes: [{ duration: '1500s', legs: [{ steps: [{}, {}] }] }] }) : ok({ routes: [{ duration: '1320s', legs: [{ steps: [{}, ...kinds.map(veh)] }] }] });
    return new Response('no', { status: 404 });
  };
  const c0 = calls.length, day0 = rlN('mapsday:' + tk), dev0 = rlN('mapsdev:' + tk + '|devLegMate01');
  const dep = new Date(now + 2 * DAY).toISOString();
  const r = await mateQ('devLegMate01', 'legs', { from: A, to: B, depart: dep });
  const ups = calls.slice(c0);
  const bodies = ups.map((u) => { try { return JSON.parse(u.body); } catch { return {}; } });
  yes(r.status === 200 && ups.length === 3 && ups.every((u) => u.url === R && u.method === 'POST'), 'M34 旅伴也能查交通時間；一段 3 個 computeRoutes', r.status + ' ' + ups.length + ' ' + r.text.slice(0, 200));
  yes(J(bodies.map((b) => b.travelMode)) === J(['WALK', 'DRIVE', 'TRANSIT']) && bodies.every((b) => b.origin && b.origin.placeId === A && b.destination && b.destination.placeId === B),
    'M34 三種方式、起訖用 place ID', J(bodies.map((b) => [b.travelMode, b.origin, b.destination])));
  yes(bodies.every((b) => !('routingPreference' in b) && !b.intermediates) && ups[0].headers['x-goog-fieldmask'] === 'routes.duration'
    && ups[2].headers['x-goog-fieldmask'] === 'routes.duration,routes.legs.steps.transitDetails.transitLine.vehicle.type',
    'M34 只用基本功能（不帶 TRAFFIC_AWARE、不帶中途點）；FieldMask 只要時間與車種（Essentials）', J(ups.map((u) => u.headers['x-goog-fieldmask'])));
  yes(bodies[2].departureTime === dep && !('departureTime' in bodies[0]) && !('departureTime' in bodies[1]), 'M34 出發時間只帶給大眾運輸', J(bodies.map((b) => b.departureTime || '')));
  const lg = r.j.leg || {};
  yes(lg.walk === 36 && lg.car === 10 && lg.transit === 22 && lg.transitKind === 'train', 'M34 回三種的分鐘數（無條件進位）；有軌道就算鐵路', J(lg));
  yes(rlN('mapslegs:' + tk) === 3 && rlN('mapsday:' + tk) === day0 && rlN('mapsdev:' + tk + '|devLegMate01') === dev0,
    'M34 交通時間自己一格（這段算 3 次），不吃這趟每天與每支裝置的地圖額度', J({ legs: rlN('mapslegs:' + tk), day: rlN('mapsday:' + tk) - day0, dev: rlN('mapsdev:' + tk + '|devLegMate01') - dev0 }));
  kinds = ['BUS'];
  const rb = await mateQ('devLegMate01', 'legs', { from: B, to: A });
  yes(rb.status === 200 && rb.j.leg && rb.j.leg.transitKind === 'bus', 'M34 只搭公車的算公車', rb.text.slice(0, 200));
  const lastT = calls.slice(-1)[0] ? JSON.parse(calls.slice(-1)[0].body || '{}') : {};
  yes(!('departureTime' in lastT), 'M34 沒給出發時間就不帶', J(lastT));
  const rc = await mateQ('devLegMate01', 'legs', { from: C, to: A });
  yes(rc.status === 200 && rc.j.leg && rc.j.leg.transit === null && rc.j.leg.transitKind === null && rc.j.leg.walk === 36, 'M34 大眾運輸查不到：那一種是 null、不捏造', rc.text.slice(0, 200));
  upstream = null;
  const past = await mateQ('devLegMate01', 'legs', { from: A, to: B, depart: new Date(now - DAY).toISOString() });
  const lastP = JSON.parse(calls.slice(-1)[0].body || '{}');
  yes(past.status === 200 && !('departureTime' in lastP), 'M34 過去的出發時間不送（Google 會拒）', J(lastP));
  const same = await mateQ('devLegMate01', 'legs', { from: A, to: A });
  const bad = await mateQ('devLegMate01', 'legs', { from: A, to: 'bad id!' });
  yes(same.status === 400 && same.j.reason === 'leg' && bad.status === 400 && bad.j.reason === 'leg', 'M34 起訖一樣或 ID 不對：400 leg', same.text + ' ' + bad.text);
  preset('mapslegs:' + tk, 298);
  const c1 = calls.length;
  const over = await mateQ('devLegMate01', 'legs', { from: A, to: B });
  yes(over.status === 429 && over.j.reason === 'legs' && calls.length === c1, 'M34 這趟每天 300 次（100 段）到了：429 legs、不打上游', over.status + ' ' + over.text.slice(0, 160));
}

// ===== M35 shapes：路線圖沿著路畫的線，一段一次 computeRoutes（v1.148.0，Yolin 2026-12-23「直接做沿路版」）=====
{
  nextDay();
  const tk = G + '|' + TRIP, R = 'https://routes.googleapis.com/directions/v2:computeRoutes', dev = 'devShape0001';
  const [A, B, C, NOWAY, BUSY, FOOT] = ['A', 'B', 'C', 'N', 'X', 'F'].map((k) => 'ChIJshape' + k + '000001');
  const line = (s) => ({ polyline: { encodedPolyline: s } });
  upstream = (url, init) => {
    if (url !== R) return defaultUpstream(url, init);
    const b = JSON.parse(init.body), from = b.origin.placeId;
    if (b.travelMode === 'WALK') return ok({ routes: [line('walkLine')] });
    if (b.travelMode === 'DRIVE') return from === NOWAY ? ok({}) : from === BUSY ? new Response('busy', { status: 503 }) : ok({ routes: [line('driveLine')] });
    const st = (travelMode, s) => ({ travelMode, ...line(s) });
    return ok({ routes: [{ legs: [{ steps: from === FOOT ? [st('WALK', 'w0')] : [st('WALK', 'w1'), st('TRANSIT', 'r1'), {}, st('WALK', 'w2')] }] }] });
  };
  const c0 = calls.length, day0 = rlN('mapsday:' + tk), dev0 = rlN('mapsdev:' + tk + '|' + dev), own0 = rlN('mapsshape:' + tk);
  const good = [[A, B, 'walk'], [B, C, 'drive'], [C, A, 'rail'], [NOWAY, A, 'drive'], [BUSY, A, 'drive'], [FOOT, A, 'rail']].map(([from, to, mode]) => ({ from, to, mode }));
  // 壞的四筆夾在中間：起訖一樣、ID 格式不對、不認得的方式、不是物件
  const r = await mateQ(dev, 'shapes', { legs: [good[0], { from: A, to: A, mode: 'walk' }, good[1], { from: 'bad id!', to: B, mode: 'walk' }, good[2], { from: A, to: B, mode: 'fly' }, null, ...good.slice(3)] });
  const ups = calls.slice(c0), bodies = ups.map((u) => { try { return JSON.parse(u.body); } catch { return {}; } });
  yes(r.status === 200 && ups.length === 6 && ups.every((u) => u.url === R && u.method === 'POST'), 'M35 旅伴也能取路線形狀；一段一個 computeRoutes，壞的那幾筆略過、不影響其他段', r.status + ' 上游 ' + ups.length + ' ' + r.text.slice(0, 200));
  yes(J(bodies.map((b) => [b.origin?.placeId, b.destination?.placeId, b.travelMode])) === J(good.map((g) => [g.from, g.to, { walk: 'WALK', drive: 'DRIVE', rail: 'TRANSIT' }[g.mode]]))
    && bodies.every((b) => b.polylineQuality === 'HIGH_QUALITY' && !('routingPreference' in b) && !b.intermediates), 'M35 起訖用 place ID、三種方式對得上、要細的線；只用基本功能（不帶 TRAFFIC_AWARE、不帶中途點）', J(bodies));
  yes(ups.every((u, i) => u.headers['x-goog-fieldmask'] === (good[i]?.mode === 'rail' ? 'routes.legs.steps.polyline.encodedPolyline,routes.legs.steps.travelMode' : 'routes.polyline.encodedPolyline')),
    'M35 FieldMask 只要線（鐵路多要每一步是走路還是搭車）', J(ups.map((u) => u.headers['x-goog-fieldmask'])));
  const res = r.j.results || [], seg = (i) => J(res[i] && res[i].segs);
  yes(res.length === 6 && res.every((x, i) => x.from === good[i].from && x.to === good[i].to && x.mode === good[i].mode), 'M35 回來的每一筆寫明是哪一段、哪種方式', J(res));
  yes(seg(0) === '[[1,"walkLine"]]' && seg(1) === '[[0,"driveLine"]]' && seg(2) === '[[1,"w1"],[0,"r1"],[1,"w2"]]', 'M35 走路標 1、搭車標 0；鐵路照每一步分開（走去車站、搭車、走去目的地）', J(res.slice(0, 3)));
  yes(seg(3) === '[]' && seg(5) === '[]' && res[4] && res[4].segs === null, 'M35 Google 說沒有路、鐵路卻全程走路：回空的；只有這次連不上的那一段回 null（之後再問）', J(res.slice(3)));
  yes(rlN('mapsshape:' + tk) - own0 === 6 && rlN('mapsday:' + tk) === day0 && rlN('mapsdev:' + tk + '|' + dev) === dev0, 'M35 路線形狀自己一格（一段算一次），不吃這趟每天與每支裝置的地圖額度', J({ own: rlN('mapsshape:' + tk) - own0, day: rlN('mapsday:' + tk) - day0 }));
  // 鐵路要給白天的出發時刻（半夜看地圖不能變成「沒有車」）：下一個 UTC 8 點，至少一小時後；走路、開車不給
  const dep = async (h) => { now = Math.floor(now / DAY) * DAY + h * 3600000; const k = calls.length; await mateQ(dev, 'shapes', { legs: [good[2]] }); return Date.parse(JSON.parse(calls[k].body).departureTime) - Math.floor(now / DAY) * DAY; };
  const early = await dep(1), late = await dep(7.5), d3 = bodies.map((b) => 'departureTime' in b);
  yes(early === 8 * 3600000 && late === 32 * 3600000 && J(d3) === J([false, false, true, false, false, true]) && J(bodies[2].transitPreferences) === J({ allowedTravelModes: ['TRAIN', 'SUBWAY', 'LIGHT_RAIL', 'RAIL'] }),
    'M35 鐵路帶白天的出發時刻、只准有軌道的；走路、開車不帶時刻', J({ early: early / 3600000, late: late / 3600000, d3, t: bodies[2].transitPreferences }));
  const many = Array.from({ length: 12 }, (_, i) => ({ from: 'ChIJshapeMany' + String(i).padStart(4, '0'), to: A, mode: 'walk' })), c1 = calls.length;
  const m = await mateQ(dev, 'shapes', { legs: many });
  yes(m.status === 200 && calls.length - c1 === 10 && m.j.results.length === 10, 'M35 一次最多 10 段', m.status + ' 上游 ' + (calls.length - c1));
  const none = await mateQ(dev, 'shapes', { legs: [{ from: A, to: A, mode: 'walk' }] }), empty = await mateQ(dev, 'shapes', {});
  yes(none.status === 400 && none.j.reason === 'legs' && empty.status === 400 && empty.j.reason === 'legs', 'M35 沒有一段是好的：400 legs', none.text + ' ' + empty.text);
  preset('mapsshape:' + tk, 295);
  const c2 = calls.length, over = await mateQ(dev, 'shapes', { legs: good });
  yes(over.status === 429 && over.j.reason === 'shapes' && over.j.message.includes('每天 300 段') && over.j.message.includes('早上 8 點') && calls.length === c2, 'M35 這趟每天 300 段到了：429 shapes、不打上游', over.status + ' ' + over.text.slice(0, 160));
  // 金鑰那一類的錯：整個停，照其他操作的規矩——設定被擋不刪金鑰，只有 Google 明說金鑰無效才刪
  nextDay();
  const bad = (f) => { upstream = (url, init) => (url === R && JSON.parse(init.body).origin.placeId === B ? f() : url === R ? ok({ routes: [line('walkLine')] }) : defaultUpstream(url, init)); };
  bad(() => gErr(403, 'API_KEY_SERVICE_BLOCKED'));
  const den = await mateQ(dev, 'shapes', { legs: good.slice(0, 2) }), kept = keyRows();
  bad(() => gErr(429, 'RATE_LIMIT_EXCEEDED', 'RESOURCE_EXHAUSTED'));
  const quo = await mateQ(dev, 'shapes', { legs: good.slice(0, 2) });
  yes(quo.status === 429 && quo.j.reason === 'google-quota' && keyRows() === kept, 'M35 其中一段說 Google 額度用完：整個停（429 google-quota）、不刪金鑰', quo.status + ' ' + quo.text);
  bad(() => gErr(400, 'API_KEY_INVALID', 'INVALID_ARGUMENT'));
  const inv = await mateQ(dev, 'shapes', { legs: good.slice(0, 2) });
  yes(den.status === 502 && den.j.reason === 'denied' && kept > 0, 'M35 其中一段說這把金鑰沒開路線功能：整個停、不刪金鑰', den.status + ' ' + den.text);
  yes(inv.status === 410 && inv.j.reason === 'invalid' && keyRows() === kept - 1, 'M35 其中一段說金鑰無效：410 invalid、金鑰那一列刪掉', inv.status + ' ' + inv.text + ' 列 ' + kept + '→' + keyRows());
  upstream = null;
}

// ===== M16 CORS 允許 PATCH =====
{
  const r = await worker.fetch(new Request('https://worker.test/maps/key?g=' + G, { method: 'OPTIONS' }), env, {});
  const am = r.headers.get('access-control-allow-methods') || '';
  yes(r.status === 204 && am.split(',').includes('PATCH'), 'M16 CORS 預檢允許 PATCH（PATCH /maps/key 才送得出去）', am);
}

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
