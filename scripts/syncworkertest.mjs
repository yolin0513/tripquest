// 手機真的同步程式 × 真的同步伺服器（npm run syncworkertest；秒級、不開瀏覽器、不碰網路與正式 D1）
//
// 為什麼要有：開瀏覽器的同步測試對的是 server/index.mjs（LAN 版）；workertest 對的是真的 Worker，但手機那一半是測試自己拼的紀錄。
// 兩邊都用真的程式的，以前一支都沒有。2026-12-24 查到的洞（先改的人沒網路，他改的那一欄別人看不到）就在這中間，v1.56 起沒有任何測試會紅。
//
// 做法
//   手機：js/store.js、js/outbox.js、js/sync.js（和它們引用的 ids／merge／likes）原樣載入，每支手機、每次開 App 都是自己的一份模組。
//        只換掉瀏覽器才有的：js/db.js（IndexedDB）換成記憶體版；localStorage、fetch、計時器每支手機一份（計時器只收著、不會自己響，
//        要同步就由測試叫 drain，跟 App 裡計時器響的時候叫的是同一支）。
//   伺服器：原樣的 workers/worker.mjs；D1 用 node:sqlite 載入真的 workers/schema.sql（同 mapsworkertest）。
//   時間：Date.now 換成自己往前走的鐘，每一次修改都在不同的時刻（限流的視窗也因此每次都是新的，這支不管限流）。
//   沒網路＝那支手機不同步。App 每次同步都是先收再推（js/outbox.js 的 drainOnce），這支照走。
//
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（SW01…）給突變的 expect 當錨點；最後一行「N 項通過…」。

import { registerHooks } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TRACKED, stable } from '../js/merge.js';
import { dayIssues, issueSig } from '../js/plancheck.js';
import { chainTimes, timeConflicts } from '../js/route.js';
import { stayMapUrl } from '../js/stays.js';
import worker from '../workers/worker.mjs';

const STORE = new URL('../js/store.js', import.meta.url).href;
const OUTBOX = new URL('../js/outbox.js', import.meta.url).href;
const SYNC = new URL('../js/sync.js', import.meta.url).href;
const STAYS = new URL('../js/stays.js', import.meta.url).href;
const SCHEMA = readFileSync(new URL('../workers/schema.sql', import.meta.url), 'utf8');

let pass = 0;
const yes = (c, m, x = '') => { if (c) { pass++; console.log('✓ ' + m); } else { console.log('✗ ' + m + (x ? '\n   ' + x : '')); process.exitCode = 1; } };
const J = (x) => JSON.stringify(x);

// ---------- 時間 ----------
let now = Date.UTC(2031, 4, 10, 1, 0, 0);
Date.now = () => now;
const tick = () => { now += 61_000; };

// ---------- 手機 ----------
const DB = `
const cp = (x) => (x === undefined ? x : structuredClone(x));
const all = (t) => [...disk[t].values()].map(cp);
export const allRecords = async () => all('records');
export const putRecord = async (r) => { disk.records.set(r.id, cp(r)); };
export const putRecords = async (l) => { for (const r of l) disk.records.set(r.id, cp(r)); };
export const deleteRecordHard = async (id) => { disk.records.delete(id); };
export const getBlob = async () => null, allBlobKeys = async () => [];
export const metaGet = async (k) => (disk.meta.has(k) ? disk.meta.get(k) : null);
export const metaSet = async (k, v) => { disk.meta.set(k, v); };
export const outboxAll = async () => all('outbox');
export const outboxGet = async (id) => cp(disk.outbox.get(id));
export const outboxPut = async (e) => { disk.outbox.set(e.id, cp(e)); };
export const outboxDelete = async (id) => { disk.outbox.delete(id); };
`;
const JS = STORE.slice(0, STORE.lastIndexOf('/') + 1);             // App 程式的資料夾。不寫成資料夾的路徑：挑測試的程式會當成「這支涵蓋整個資料夾」，新的檔沒人測也不會放大成全套
const opened = globalThis.__phones = new Map();
// 還沒更新的手機（p.old）：v1.150.0 以前，住宿的名稱那一組只有名稱，地點代號跟座標跟著整筆走。
// 這一行哪天改寫法、換不掉，拿到的就是新的 App——SW34、SW35 會先確認「換了代號、那一組的時間沒動」，不成立就紅
const older = (src) => src.replace("name: ['name', 'placeId', 'lat', 'lng'],", "name: ['name'],");
registerHooks({
  resolve(spec, ctx, next) {
    const r = next(spec, ctx), who = ctx.parentURL && new URL(ctx.parentURL).searchParams.get('phone');
    return who && r.url.startsWith(JS) ? { ...r, url: `${r.url}?phone=${who}` } : r;
  },
  load(url, ctx, next) {
    const u = new URL(url), who = u.searchParams.get('phone');
    if (!who) return next(url, ctx);
    u.search = '';
    let source = u.href === JS + 'db.js' ? DB : readFileSync(fileURLToPath(u), 'utf8');
    if (opened.get(who).old && u.href === JS + 'merge.js') source = older(source);
    return { format: 'module', shortCircuit: true, source: `const { localStorage, fetch, setTimeout, clearTimeout, disk } = globalThis.__phones.get('${who}');\n${source}` };
  },
});
const settleTasks = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };   // 補推是背景排的，等它排進去

// ---------- 伺服器（真的 worker.mjs＋真的 schema.sql）----------
function makeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(SCHEMA);
  const d1 = {
    db, wrote: [], sameVer: 0, sent: new Map(), before: null,   // wrote：寫進 records 的每一筆 id；sameVer：其中「送來的跟現存的同一版」的；sent：最近一次送來的各是哪一版；before：某一句 SQL 之前要插隊做的事
    prepare(sql) {
      let args = [];
      const st = {
        bind: (...a) => { args = a.map((v) => (v === undefined ? null : v)); return st; },
        async first() { if (d1.before) await d1.before(sql); const r = db.prepare(sql).get(...args); return r ? { ...r } : null; },
        async all() { return { results: db.prepare(sql).all(...args).map((r) => ({ ...r })) }; },
        async run() {
          const upd = /^\s*UPDATE records/.test(sql), id = upd ? args[6] : args[1];
          const old = upd && db.prepare('SELECT updated_at, device_id FROM records WHERE group_id = ? AND id = ?').get(args[5], id);
          const changes = Number(db.prepare(sql).run(...args).changes);
          if (changes && (upd || /^\s*INSERT INTO records/.test(sql))) {
            d1.wrote.push(id);
            if (old && d1.sent.get(id) === `${old.updated_at} ${old.device_id}`) d1.sameVer++;
          }
          return { meta: { changes } };
        },
      };
      return st;
    },
    async batch(list) { const out = []; for (const s of list) out.push(await s.run()); return out; },
  };
  return d1;
}

// ---------- 一群人：一台伺服器、幾支手機 ----------
let worlds = 0;
async function world(names, records) {
  const wid = ++worlds, d1 = makeD1(), G = `grpSynthetic${wid}`, secret = 'k'.repeat(22);
  const phone = async (name) => {
    const p = { name, disk: { records: new Map(), meta: new Map(), outbox: new Map() }, ls: new Map([['tripquest.deviceId', 'dev-' + name], ['tripquest.sync', J({ mode: 'cloud', url: 'https://sync.test' })]]), opens: 0 };
    // 開 App：全新的模組、同一份儲存
    p.open = async () => {
      const key = `${wid}-${name}-${++p.opens}`;
      opened.set(key, { disk: p.disk, old: p.old,
        localStorage: { getItem: (k) => (p.ls.has(k) ? p.ls.get(k) : null), setItem: (k, v) => p.ls.set(k, String(v)), removeItem: (k) => p.ls.delete(k) },
        fetch: async (u, o) => {
          if (p.noPull && /\/pull\?/.test(u)) return new Response('', { status: 503 });
          if (/\/push\?/.test(u)) {                                               // 最近一次真的送出去的那一批（確認情境成立用）
            p.sent = JSON.parse(o.body).records;
            d1.sent = new Map(p.sent.map((r) => [r.id, `${r.updatedAt} ${r.deviceId}`]));
          }
          return worker.fetch(new Request(u, o), { DB: d1 });
        },
        setTimeout: () => 0, clearTimeout: () => {} });
      p.store = await import(`${STORE}?phone=${key}`);
      p.outbox = await import(`${OUTBOX}?phone=${key}`);
      p.sync = await import(`${SYNC}?phone=${key}`);
      p.stays = await import(`${STAYS}?phone=${key}`);
      await p.store.init();
    };
    // 同步一輪：先收再推
    p.drain = async () => {
      tick();
      const t = await p.outbox.drain();
      await settleTasks();
      if (t.skipped || t.failed) throw new Error(`${name} 同步沒有跑成：${J(t)}`);
      return t;
    };
    // 收的那一步剛好斷線、推的那一步有成功：App 會照樣往下推，送上去的是還沒跟別人合併過的
    p.pushOnly = async () => {
      tick();
      const warn = console.warn;
      console.warn = () => {}; p.noPull = true;
      const t = await p.outbox.drain();
      console.warn = warn; p.noPull = false;
      await settleTasks();
      if (t.skipped || t.failed !== 1) throw new Error(`${name} 應該只有收的那一步失敗：${J(t)}`);
    };
    // 連著網路放著：同步到沒有東西要送為止；回傳跑了幾輪（一直停不下來＝來回互推，回 Infinity）
    p.online = async () => { for (let i = 1; i <= 8; i++) { await p.drain(); if (!p.disk.outbox.size) return i; } return Infinity; };
    p.edit = async (id, ch) => { tick(); await p.store.patch(id, ch); await settleTasks(); };
    p.get = (id) => p.store.getRaw(id);
    await p.open();
    return p;
  };
  const w = { d1, G, row: (id) => { const r = d1.db.prepare('SELECT json FROM records WHERE group_id = ? AND id = ?').get(G, id); return r ? JSON.parse(r.json) : null; } };
  const first = w[names[0]] = await phone(names[0]);
  tick();
  await first.store.put({ id: G, type: 'group', name: '測試群組', syncSecret: secret });
  await first.store.put({ id: 'T', type: 'trip', groupId: G, title: '測試行程' });
  for (const r of records) await first.store.put({ tripId: 'T', ...r });
  await settleTasks();
  // 新群組第一次同步：伺服器還不認得它，收會回 404（App 照樣往下推，推了就建起來），只有這一次不印；其他的收失敗 drain 會直接丟出來
  const warn = console.warn;
  console.warn = () => {};
  await first.online();
  console.warn = warn;
  // 其他人加入：跟 js/share.js 的 joinInvite 一樣，整包拉下來、記住游標
  for (const n of names.slice(1)) {
    const p = w[n] = await phone(n);
    const res = await p.sync.adapterForGroup(G, secret).pull(0);
    await p.store.importRecords(res.records, { merge: true });
    await p.sync.setCursor(G, res.seq);
    await settleTasks();
    await p.online();
  }
  w.writes = async (fn) => { const from = d1.wrote.length; await fn(); return d1.wrote.slice(from); };
  return w;
}
const pick = (r, keys) => J(keys.map((k) => (r[k] === undefined ? null : r[k])));
const spot = (id, more = {}) => ({ id, type: 'spot', name: '原本的名字', day: 1, order: 0, ...more });

// ================= SW01–SW03 先改的人沒網路 =================
{
  const w = await world(['a', 'b'], [spot('S')]);
  await w.a.edit('S', { stayMin: 45 });              // 甲沒網路時填停留
  await w.b.edit('S', { name: '乙改的名字' });        // 乙晚一點改同一站的名字
  await w.b.online();                                // 乙先上傳
  await w.a.online();                                // 甲連上線：先收再推
  const s = w.row('S');
  yes(s.name === '乙改的名字' && s.stayMin === 45,
    `SW01 先改的人沒網路、晚改的人先上傳 → 伺服器上兩個人改的都在（名字「${s.name}」、停留 ${s.stayMin ?? '沒有'}，要 45）`, J(s));
  await w.b.online();
  const [a, b] = [w.a.get('S'), w.b.get('S')].map((r) => pick(r, ['name', 'stayMin']));
  yes(a === b && a === '["乙改的名字",45]', `SW02 兩支手機最後看到的一樣（甲 ${a}、乙 ${b}）`);
  let rounds = [];
  const more = await w.writes(async () => {
    for (let i = 0; i < 2; i++) for (const p of [w.a, w.b]) { rounds.push(await p.online()); await p.open(); }   // 每次都關掉重開（重開會往回多拉一段）
    for (const p of [w.a, w.b]) rounds.push(await p.online());
  });
  yes(more.length === 0 && rounds.every((n) => n <= 3), `SW03 之後放著、關掉重開都不會再寫：不來回互推（寫了 ${more.length} 筆、每次幾輪 ${rounds.join('、')}）`, J(more));
}

// ================= SW04 每一種紀錄的每一組欄位 =================
// 母體＝js/merge.js 的 TRACKED 全部（以後加新的一組會自動進來）。甲先改這一組，乙晚一點改同一筆的別的東西、先上傳。
{
  const cases = Object.entries(TRACKED).flatMap(([type, groups]) => Object.keys(groups).map((g, i, all) => ({ id: `R-${type}-${g}`, type, g, fields: groups[g], other: all[(i + 1) % all.length] })));
  const val = (who, k) => (k === 'geoSrc' ? 'osm' : `${who}:${k}`);
  const w = await world(['a', 'b'], cases.map((c) => ({ id: c.id, type: c.type, ...(c.type === 'trip' ? { groupId: null } : {}) })));
  for (const c of cases) await w.a.edit(c.id, Object.fromEntries(c.fields.map((k) => [k, val('a', k)])));
  for (const c of cases) await w.b.edit(c.id, { emoji: 'b', ...(c.other === c.g ? {} : Object.fromEntries(TRACKED[c.type][c.other].map((k) => [k, val('b', k)]))) });
  await w.b.online(); await w.a.online(); await w.b.online();
  const lost = cases.filter((c) => {
    const mine = J(c.fields.map((k) => val('a', k))), others = c.other === c.g ? null : TRACKED[c.type][c.other];
    return [w.row(c.id), w.a.get(c.id), w.b.get(c.id)].some((r) => pick(r, c.fields) !== mine || r.emoji !== 'b' || (others && pick(r, others) !== J(others.map((k) => val('b', k)))));
  });
  yes(cases.length >= 34 && lost.length === 0, `SW04 每一種紀錄的每一組欄位都一樣留得住（查了 ${cases.length} 組，掉了 ${lost.length} 組）`, lost.map((c) => `${c.type}.${c.g}`).join('、'));
}

// ================= SW05 兩支手機同時補上去 =================
// 甲、丙都是沒網路時先改、乙晚改先上傳。甲讀完伺服器上的那一份、還沒寫，丙搶先寫進去 → 甲要重讀重合併，兩個人的都要在。
// 兩種都查：甲先收到乙的才推（一開始就是同一版）；甲收的那一步斷線、直接推（一開始不是同一版，重試的時候才變成同一版）。
{
  const got = [];
  for (const how of ['drain', 'pushOnly']) {
    const w = await world(['a', 'b', 'c'], [spot('S')]);
    await w.a.edit('S', { stayMin: 45 });
    await w.c.edit('S', { pinned: true });
    await w.b.edit('S', { name: '乙改的名字' });
    await w.b.online();
    let cut = 0;
    w.d1.before = async (sql) => { if (/^UPDATE groups SET seq = seq \+ \?/.test(sql) && !cut++) await w.c.online(); };
    await w.a[how]();                                // 只同步一輪：靠的是伺服器重讀重合併，不是手機下一輪再補
    w.d1.before = null;
    got.push(...[w.row('S'), w.a.get('S')].map((r) => (cut ? '' : '沒插隊') + pick(r, ['name', 'stayMin', 'pinned'])));
  }
  yes(got.every((v) => v === '["乙改的名字",45,true]'),
    `SW05 兩個人同時補同一站（一個讀完還沒寫、另一個搶先寫）→ 三個人改的都在，後寫的那支手機也馬上看到（先收再推：伺服器 ${got[0]}、甲 ${got[1]}；收斷線直接推：伺服器 ${got[2]}、甲 ${got[3]}）`);
}

// ================= SW06、SW07 不該寫的不寫 =================
{
  // 補圖、行程檢查留在手機上的記號（底線開頭）不推高版本，但每次推送都送整個群組，會一起被送上去。
  // S1 伺服器上本來就帶著舊的記號（改名的時候一起送上去的），S2 沒有
  const w = await world(['a', 'b'], [spot('S1', { _enriched: true, _enrichV: 8 }), spot('S2'), spot('S3')]);
  await w.a.drain();                                 // 先把自己剛送的收回來一次，不然等一下收到的時候記號會被洗掉、根本沒送出去
  await w.a.edit('S1', { _enrichV: 9, _noHero: true });
  await w.a.edit('S2', { _ok: { x: 'y' } });
  await w.a.edit('S3', { name: '真的改了' });
  const wrote = await w.writes(() => w.a.online());
  const sent = (id) => w.a.sent.find((r) => r.id === id), flags = sent('S1')._enrichV === 9 && !!sent('S2')._ok;
  yes(flags && J(wrote) === '["S3"]' && w.row('S1')._enrichV === 8 && w.row('S2')._ok === undefined,
    `SW06 只差手機自己的記號 → 不寫；真的改了的那一站照樣寫（寫了 ${J(wrote)}，要 ["S3"]）`, `記號真的有送出去：${flags}`);
}
{
  // 伺服器上那幾站是舊版 App 寫的（時間戳只有五組）：新版收下來會補上其他組的 0，跟伺服器那份不一樣、觸發補推
  const w = await world(['a'], [spot('S1'), spot('S2')]);
  const old = (id) => { const r = w.row(id); r._f = Object.fromEntries(['name', 'slot', 'time', 'pinned', 'pos'].map((g) => [g, r.updatedAt])); return r; };
  for (const id of ['S1', 'S2']) w.d1.db.prepare('UPDATE records SET json = ?, seq = seq + 100 WHERE id = ?').run(J(old(id)), id);
  w.d1.db.prepare('UPDATE groups SET seq = seq + 100').run();
  w.a.disk.records.clear();                          // 這支手機手上是空的（剛加入）：收下來的就是伺服器那份
  const g = w.row(w.G);
  w.a.disk.records.set(w.G, g); w.a.disk.meta.clear(); w.a.disk.outbox.clear();
  await w.a.open();
  await w.a.online(); await w.a.open();
  let healed = 0;
  const wrote = await w.writes(async () => { await w.a.drain(); healed = w.a.disk.outbox.size; await w.a.online(); });
  yes(healed === 1 && w.a.get('S1')._f.leg === 0 && wrote.length === 0,
    `SW07 只補了時間戳的補推 → 不寫（補推有發生：${healed === 1 ? '是' : '否'}；寫了 ${wrote.length} 筆）`, J(wrote));
}

// ================= SW08 還沒收到補上去的那一份，就把自己手上舊的推上去 =================
{
  const w = await world(['a', 'b'], [spot('S')]);
  await w.a.edit('S', { stayMin: 45 });
  await w.b.edit('S', { name: '乙改的名字' });
  await w.b.online(); await w.a.online();
  const mine = w.b.get('S'), there = w.row('S');
  await w.b.edit('T', { title: '乙改的行程名' });     // 乙改了別的東西，收的那一步剛好斷線 → 每次都是整趟一起送，舊的那一站也在裡面
  const wrote = await w.writes(() => w.b.pushOnly());
  yes(there.stayMin === 45 && mine.stayMin === undefined && mine.updatedAt === there.updatedAt && mine.deviceId === there.deviceId
    && w.row('S').stayMin === 45 && J(wrote) === '["T"]',
  `SW08 同一版、手上那份還沒有停留的手機推上去 → 補好的停留不會被蓋掉，也不多寫（停留 ${w.row('S').stayMin ?? '沒有'}、寫了 ${J(wrote)}，要 ["T"]）`, J([mine, there]));
}

// ================= SW09 修好之前就卡在手機裡的 =================
// 伺服器停在乙那一份、甲手上有停留、而且甲已經沒有東西等著送（舊伺服器當時回「沒有要寫的」，App 就當作送完了）。
// 甲關掉再開 App，什麼都不用改：開 App 第一輪會往回多拉一段，發現伺服器那份少了東西就補推。
{
  const w = await world(['a', 'b'], [spot('S'), spot('S2')]);
  await w.a.edit('S', { stayMin: 45 });
  await w.b.edit('S', { name: '乙改的名字' });
  await w.b.online();
  const bs = J(w.row('S'));
  await w.a.online();
  w.d1.db.prepare('UPDATE records SET json = ? WHERE id = ?').run(bs, 'S');
  const stuck = w.row('S').stayMin === undefined && w.a.get('S').stayMin === 45 && w.a.disk.outbox.size === 0;
  await w.a.open();
  const wrote = await w.writes(() => w.a.online());
  yes(stuck && w.row('S').stayMin === 45 && w.row('S').name === '乙改的名字' && J(wrote) === '["S"]',
    `SW09 以前卡在某支手機裡的：那支手機再開一次 App 就補上去，只寫那一筆（停留 ${w.row('S').stayMin ?? '沒有'}、寫了 ${J(wrote)}）`, `情境成立：${stuck}`);
}

// ================= SW10 隨機：三支手機、時有時無的網路 =================
// 對的答案另外算（不靠合併的程式）：伺服器上的每一組欄位＝「已經送到的修改」裡最晚的那一次，每一次同步之後都查，不是只查最後——
// 中間錯一下、之後又自己對回來的，家人那段時間看到的就是錯的。三分之一的同步是「收的那一步斷線、推的有成功」。
// 前 40 輪什麼都改、隨時同步；後 40 輪大家擠在同一筆待買上、每一欄只有兩種值（打勾、取消），改七次才輪流連上線一次——
// 「最後改成的值剛好跟伺服器上一樣」（SW11 那種）要這樣才撞得到，隨便亂改 800 輪只撞到六次。
{
  const recs = [spot('S1'), spot('S2'), { id: 'Q', type: 'quest', title: 'q', hint: '' }, { id: 'B', type: 'buy', text: 'b', done: false },
    { id: 'H', type: 'stay', name: 'h' }, { id: 'F', type: 'flight', flightNo: 'f' }];
  const wide = [{ id: 'T', type: 'trip' }, ...recs].flatMap((r) => Object.entries(TRACKED[r.type]).map(([g, fields]) => ({ id: r.id, g, fields })));
  let seed = 20261224;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  let bad = [], edits = 0, same = 0, rounds = 0, looks = 0;
  const N = 80, ORDERS = ['012', '021', '102', '120', '201', '210'];
  for (let k = 0; k < N; k++) {
    const crowd = k >= N / 2, targets = crowd ? wide.filter((t) => t.id === 'B') : wide;
    const w = await world(['a', 'b', 'c'], crowd ? recs.filter((r) => r.id === 'B') : recs), ps = [w.a, w.b, w.c];
    const there = new Map(), waiting = new Map(ps.map((p) => [p, []]));          // there：送到的裡面最晚的；waiting：還在那支手機裡的
    const arrive = (p) => {
      for (const e of waiting.get(p).splice(0)) if (!(there.get(e.key)?.at > e.at)) there.set(e.key, e);
      for (const e of there.values()) { looks++; const got = pick(w.row(e.id), e.fields); if (got !== e.v) bad.push(`第 ${k} 輪 ${p.name} 同步之後 ${e.key} 伺服器上是 ${got}，要 ${e.v}`); }
    };
    for (let i = 0, order; i < (crowd ? 100 : 40); i++) {
      if (i % 10 === 0) order = ORDERS[rnd(6)];
      const sync = crowd ? i % 10 > 6 : rnd(10) < 3, p = ps[crowd && sync ? order[i % 10 - 7] : rnd(3)];
      if (sync) { if (rnd(3) || !p.disk.outbox.size) await p.drain(); else await p.pushOnly(); arrive(p); continue; }
      // 什麼都改的那幾輪，三分之二集中在第一站的前幾組，同一站才會撞在一起
      const t = targets[!crowd && rnd(3) ? rnd(5) + Object.keys(TRACKED.trip).length : rnd(targets.length)];
      const tag = !crowd ? `${k}-${i}` : pick(p.get(t.id), t.fields).includes('一') ? '二' : '一';      // 擠的那幾輪：手上是一就改成二，反過來也是
      const v = Object.fromEntries(t.fields.map((f) => [f, f === 'geoSrc' ? 'osm' : `${tag}-${f}`]));
      await p.edit(t.id, rnd(3) ? v : { ...v, emoji: `${k}-${i}` });
      if (p.get(t.id)._f[t.g] !== now) throw new Error('這一次修改沒有算數，情境不成立');
      waiting.get(p).push({ key: `${t.id}.${t.g}`, id: t.id, fields: t.fields, v: J(Object.values(v)), at: now },
        { key: `${t.id} 的表情符號`, id: t.id, fields: ['emoji'], v: pick(p.get(t.id), ['emoji']), at: now });      // 沒有追蹤的欄位：跟著最後改這一筆的那支手機
      edits++;
    }
    for (const p of [...ps, ...ps]) { rounds = Math.max(rounds, await p.online()); arrive(p); }
    for (const e of there.values()) for (const p of ps) if (pick(p.get(e.id), e.fields) !== e.v) bad.push(`第 ${k} 輪最後 ${e.key} ${p.name} 手上是 ${pick(p.get(e.id), e.fields)}，要 ${e.v}`);
    same += w.d1.sameVer;
  }
  yes(bad.length === 0 && rounds <= 3 && same > 50,
    `SW10 隨機 ${N} 輪、${edits} 次修改、三支手機時有時無的網路 → 每次同步之後，伺服器上都是已經送到的修改裡最晚的那一次，最後三支手機也一樣（查了 ${looks} 次，不對的 ${bad.length} 處；送來的跟伺服器同一版、卻真的有東西要補的 ${same} 次，要多於 50 才算有測到；最多 ${rounds} 輪停下）`, bad.slice(0, 4).join('\n   '));
}

// ================= SW11 最後改的人，值剛好跟伺服器上的一樣 =================
// 待買：甲、丙沒網路時都打了勾，甲後來又取消（最後改的）。伺服器上本來就是沒打勾，甲送上去「看起來沒有不一樣」——
// 但是要記下他比較晚，不然丙那個比較早的打勾一上來就贏了（之後要等甲再同步一次才會改回來）。
{
  const w = await world(['a', 'b', 'c'], [{ id: 'B', type: 'buy', text: '牛奶', done: false, doneBy: null }]);
  await w.a.edit('B', { done: true, doneBy: 'a' });
  await w.c.edit('B', { done: true, doneBy: 'c' });
  await w.a.edit('B', { done: false, doneBy: null });
  await w.b.edit('B', { text: '鮮奶' });
  await w.b.online(); await w.a.online(); await w.c.online(); await w.b.online();      // 甲在丙之前同步完，之後沒有再同步
  const all = [w.row('B'), ...[w.a, w.b, w.c].map((p) => p.get('B'))].map((r) => pick(r, ['text', 'done', 'doneBy']));
  yes(all.every((v) => v === '["鮮奶",false,null]'), `SW11 最後改的人填的剛好跟伺服器上一樣 → 別人比較早的修改翻不掉它（伺服器、甲、乙、丙：${all.join(' ')}）`);
}

// ================= SW12 補上去的那一筆不能變成「比較新」 =================
// 補上去的時刻不是任何人改它的時刻。當成比較新的話，丙在那之前、沒網路時做的事會輸給它：刪掉的那一站回來、換的表情符號變回舊的。
{
  const w = await world(['a', 'b', 'c'], [spot('S1', { emoji: '舊' }), spot('S2')]);
  for (const id of ['S1', 'S2']) await w.a.edit(id, { stayMin: 45 });
  for (const id of ['S1', 'S2']) await w.b.edit(id, { name: '乙改的名字' });
  await w.b.online();
  await w.c.edit('S1', { emoji: '丙' });
  tick(); await w.c.store.remove('S2'); await settleTasks();
  const wrote = await w.writes(() => w.a.online());                                    // 甲補上去：這一刻比丙做的那兩件事晚
  const filled = ['S1', 'S2'].every((id) => w.row(id).stayMin === 45);
  for (const p of [w.c, w.b, w.a]) await p.online();
  const all = [w.row, ...[w.a, w.b, w.c].map((p) => p.get)].map((get) => `${pick(get('S1'), ['name', 'stayMin', 'emoji'])}${get('S2').deleted ? '、S2 刪了' : '、S2 還在'}`);
  yes(wrote.length === 2 && filled && all.every((v) => v === '["乙改的名字",45,"丙"]、S2 刪了'),
    `SW12 補上去的那一筆不算比較新 → 別人在那之前刪掉的照樣刪掉、換的表情符號照樣在（伺服器、甲、乙、丙：${all.join(' ')}）`, `補了 ${J(wrote)}、補上去了：${filled}`);
}

// ================= SW13–SW19 同一版、內容不一樣，但是不能動伺服器的 =================
// 直接送合成的紀錄，不經過手機的合併。每一條都先確認「同一版真的多了東西」會寫（對照），才算那個 0 有意義。
{
  const w = await world(['a'], []), P = w.a;
  const send = async (...recs) => { tick(); return P.sync.adapterForGroup(w.G, 'k'.repeat(22)).push(structuredClone(recs)); };
  const at = now, all = (t) => Object.fromEntries(Object.keys(TRACKED.spot).map((g) => [g, t]));
  const rec = (id, more = {}) => ({ id, type: 'spot', tripId: 'T', name: '對的', day: 1, order: 0, updatedAt: at, deviceId: 'dev-x', _f: all(at), ...more });
  // 先放伺服器那一份，再送另一份幾次；回傳寫了幾筆、最後伺服器上的樣子
  const trial = async (id, server, ...sent) => {
    await send(rec(id, server));
    if (w.row(id) === null) throw new Error(`${id} 伺服器那一份沒有放進去`);
    const wrote = await w.writes(async () => { for (const s of sent) await send(rec(id, s)); });
    return { wrote: wrote.length, now: w.row(id) };
  };
  const later = { stayMin: 45, _f: { ...all(at), time: at + 1 } };                     // 對照：同一版、真的比較晚填了停留
  const ok = await trial('ok', {}, later);
  const control = ok.wrote === 1 && ok.now.stayMin === 45;

  const none = { stayMin: null, startMin: null, important: null };
  const n = await trial('n1', {}, none, {}, none, {}), n2 = await trial('n2', none, {}, none, {}, none);
  yes(control && n.wrote + n2.wrote === 0, `SW13 沒有這一欄跟空的當成一樣 → 兩份輪流送八次，一次都不寫（寫了 ${n.wrote + n2.wrote} 筆）`, `對照：${control}`);

  // 說不出誰比較晚的：沒有時間戳（很舊的 App）、時間戳全部在 26 小時以後（時鐘快很多，伺服器會丟掉那些時間戳）。整筆的時間會被拿來頂替，看起來就像「剛剛改的」。
  const early = { ...all(at - 5) };                                                     // 伺服器上那一份是合併出來的：每一組改的時間都比整筆的時間早
  const t = [await trial('t1', { _f: early }, { name: '舊的', _f: undefined }), await trial('t2', { _f: early }, { name: '舊的', _f: all(at + 27 * 3600_000) }), await trial('t3', { _f: early }, { name: '舊的', _f: {} })];
  yes(control && t.every((x) => x.wrote === 0 && x.now.name === '對的'), `SW14 送來的沒有一個可以用的時間戳 → 不寫，對的不會被蓋掉（${t.map((x) => `寫 ${x.wrote}、名字「${x.now.name}」`).join('；')}）`, `對照：${control}`);

  const d1 = await trial('d1', { deleted: true }, later), d2 = await trial('d2', {}, { ...later, deleted: true });
  yes(control && d1.wrote + d2.wrote === 0 && d1.now.deleted === true && !d2.now.deleted, `SW15 同一版、一邊刪掉了一邊沒有 → 不寫（伺服器上刪掉的${d1.now.deleted ? '還是刪掉' : '又回來了'}、沒刪的${d2.now.deleted ? '不見了' : '還在'}）`, `對照：${control}、寫了 ${d1.wrote}、${d2.wrote}`);

  const y1 = await trial('y1', {}, { ...later, type: 'stay', address: 'x' }), y2 = await trial('y2', { type: 'expense', title: '花費' }, later);
  yes(control && y1.wrote + y2.wrote === 0 && y1.now.type === 'spot' && y2.now.type === 'expense', `SW16 同一個編號、種類不一樣 → 不寫（伺服器上還是 ${y1.now.type}、${y2.now.type}）`, `對照：${control}、寫了 ${y1.wrote}、${y2.wrote}`);

  // 舊版 App 不認得最新的那一組：它手上沒有那幾欄、也沒有那一組的時間
  const back = { backTo: '某飯店', backMode: 'walk', backMin: 12 }, { legback: _, ...oldF } = all(at);
  const o = await trial('o', back, ...Array(5).fill({ _f: oldF }));
  yes(control && o.wrote === 0 && pick(o.now, Object.keys(back)) === J(Object.values(back)), `SW17 舊版 App 沒有最新的那一組，連送五次 → 不寫、那一組還在（寫了 ${o.wrote} 筆）`, `對照：${control}`);

  // 時間一樣、值不一樣（兩支手機同一毫秒）：誰先送都要得到同一個答案，而且不會輪流改
  const [x, z] = [{ name: '甲填的' }, { name: '乙填的' }];
  const e1 = await trial('e1', x, z, x, z, x), e2 = await trial('e2', z, x, z, x, z);
  yes(control && e1.now.name === e2.now.name && e1.wrote + e2.wrote === 1, `SW18 時間一樣、值不一樣 → 誰先送結果都一樣，只寫一次（「${e1.now.name}」「${e2.now.name}」，共寫 ${e1.wrote + e2.wrote} 筆）`, `對照：${control}`);
}

// 很舊的紀錄（v1.55 以前，整筆都沒有時間戳）：手機補圖時會把時間戳補齊，但不算改過 → 不能因此整批重寫
{
  const ids = Array.from({ length: 30 }, (_, i) => `S${i}`), w = await world(['a'], ids.map((id) => spot(id)));
  for (const id of ids) { const r = w.row(id); delete r._f; w.d1.db.prepare('UPDATE records SET json = ? WHERE id = ?').run(J(r), id); }
  for (const id of ids) { const r = structuredClone(w.a.get(id)); delete r._f; w.a.disk.records.set(id, r); }
  await w.a.open();
  const bare = ids.every((id) => !w.row(id)._f && !w.a.get(id)._f);
  const wrote = await w.writes(async () => {
    for (let i = 0; i < 3; i++) {
      for (const id of ids) await w.a.edit(id, { _enriched: true, _enrichV: i + 1 });
      if (ids.some((id) => !w.a.get(id)._f)) throw new Error('時間戳沒有補上，情境不成立');
      tick(); await w.a.sync.syncNow(); await settleTasks();
      await w.a.online(); await w.a.open();
    }
  });
  yes(bare && wrote.length === 0, `SW19 很舊、沒有時間戳的 30 站，手機補齊時間戳後開三次 App → 不會整批重寫（寫了 ${wrote.length} 筆）`, `情境成立：${bare}`);
}

// ================= SW20 連續三輪都被別人搶先 =================
// 伺服器一次最多重試三輪，都被搶先就算了、照樣回「好」（手機以為送完了）。以前這樣就真的掉了；現在下一次同步會發現伺服器少了東西、自己補上。
{
  const w = await world(['a', 'b', 'c'], [spot('S')]);
  await w.a.edit('S', { stayMin: 45 });
  await w.b.edit('S', { name: '乙改的名字' });
  await w.b.online();
  await w.a.drain();
  const clean = w.row('S').stayMin === 45;                                             // 沒人搶的時候一次就補上（對照）
  await w.a.edit('S', { pinned: true });
  let cuts = 0, busy = false;
  w.d1.before = async (sql) => {
    if (busy || cuts >= 3 || !/^UPDATE groups SET seq = seq \+ \?/.test(sql)) return;
    busy = true; cuts++;
    await w.c.edit('S', { emoji: `丙${cuts}` }); await w.c.online();
    busy = false;
  };
  await w.a.drain();
  w.d1.before = null;
  const missed = w.row('S').pinned === undefined;
  await w.a.online();
  yes(clean && cuts === 3 && missed && pick(w.row('S'), ['name', 'stayMin', 'pinned', 'emoji']) === '["乙改的名字",45,true,"丙3"]',
    `SW20 連續三輪都被別人搶先、那一次沒寫進去 → 下一次同步自己補上（搶了 ${cuts} 次、當下${missed ? '沒有' : '已經'}寫進去）`, J(w.row('S')));
}

// ================= SW21 以前卡住、而且隔了很久的 =================
// 開 App 只會往回多拉 300 筆。更早的，自己不會發現伺服器少了東西；設定頁的「立即同步一次」是整趟都送，按了就補上。
{
  const w = await world(['a', 'b'], [spot('S')]);
  await w.a.edit('S', { stayMin: 45 });
  await w.b.edit('S', { name: '乙改的名字' });
  await w.b.online();
  const bs = J(w.row('S'));
  await w.a.online();
  w.d1.db.prepare('UPDATE records SET json = ? WHERE id = ?').run(bs, 'S');
  w.d1.db.prepare('UPDATE groups SET seq = seq + 400').run();
  await w.a.online(); await w.a.open();
  const auto = await w.writes(() => w.a.online());
  const stuck = w.row('S').stayMin === undefined && w.a.get('S').stayMin === 45;
  const byHand = await w.writes(async () => { tick(); await w.a.sync.syncNow(); await settleTasks(); });
  yes(auto.length === 0 && stuck && J(byHand) === '["S"]' && w.row('S').stayMin === 45,
    `SW21 以前卡住、之後又過了三百多筆的 → 重開 App 不會自己補，按「立即同步一次」就補上（自動寫了 ${auto.length} 筆、按了寫 ${J(byHand)}）`, J(w.row('S')));
}

// ================= SW22 手動貼的位置，對上別人比較晚自動查的 =================
// 既有規則：手動貼的位置勝過自動查的，不看時間（js/merge.js 的 pickGroup）。甲手機上因此留著自己貼的，時間卻是比較晚的那一個——
// 只比時間的話看不出伺服器少了它，甲看到的跟大家永遠不一樣。
{
  const w = await world(['a', 'b'], [spot('S')]);
  await w.a.edit('S', { lat: 1, lng: 2, geoSrc: 'manual' });
  await w.b.edit('S', { lat: 3, lng: 4, geoSrc: 'osm' });
  await w.b.online(); await w.a.online(); await w.b.online();
  const all = [w.row('S'), w.a.get('S'), w.b.get('S')].map((r) => pick(r, ['lat', 'lng', 'geoSrc']));
  yes(all.every((v) => v === '[1,2,"manual"]'), `SW22 手動貼的位置、別人比較晚自動查到另一個 → 大家看到的一樣，都是手動貼的（伺服器、甲、乙：${all.join(' ')}）`);
}

// ================= SW23 時鐘快兩天的手機 =================
// 伺服器不收 26 小時以後的時間戳（js/merge.js 的 sanitizeF），所以他改的那一欄這時候進不來——這是既有的限制，不是這裡要修的。
// 要守的是：同一版、內容又不一樣，不能每同步一次就白寫一次、待送清單永遠清不掉。
{
  const w = await world(['a', 'b'], [spot('S')]);
  now += 48 * 3600_000; await w.a.edit('S', { stayMin: 45 }); now -= 48 * 3600_000;
  await w.a.online();
  const odd = w.a.get('S').stayMin === 45 && w.row('S').stayMin === undefined && w.a.get('S').updatedAt === w.row('S').updatedAt;
  let rounds = 0;
  const wrote = await w.writes(async () => { for (let i = 0; i < 5; i++) { await w.a.open(); rounds = Math.max(rounds, await w.a.online()); await w.b.online(); } });
  yes(odd && wrote.length === 0 && rounds <= 3, `SW23 時鐘快兩天的手機開五次 App → 不會每次都白寫、待送的清得掉（寫了 ${wrote.length} 筆、最多 ${rounds} 輪停下）`, `情境成立：${odd}`);
}

// ================= SW24 旅伴沒動手，只是手機在背景補圖 =================
// 晚改的不一定是人：自動補示意圖、自動查交通時間也會推高整筆的時間。甲沒網路時重排整趟 90 站（超過一批 80 筆），乙只是開著 App 補完圖、先上傳。
{
  const ids = Array.from({ length: 90 }, (_, i) => `S${i}`);
  const w = await world(['a', 'b'], ids.map((id, i) => spot(id, { order: i })));
  for (const [i, id] of ids.entries()) await w.a.edit(id, { day: 2, order: 89 - i });
  for (const id of ids) await w.b.edit(id, { heroHash: `h-${id}`, heroUrl: `https://img.test/${id}.jpg`, heroSource: 'wiki', _noHero: false, _enrichV: 9 });   // 欄位照 js/enrich.js
  await w.b.online();
  const wrote = await w.writes(() => w.a.online());
  await w.b.online();
  const bad = ids.filter((id, i) => [w.row(id), w.a.get(id), w.b.get(id)].some((r) => r.day !== 2 || r.order !== 89 - i || r.heroHash !== `h-${id}`));
  yes(wrote.length === 90 && new Set(wrote).size === 90 && bad.length === 0,
    `SW24 沒網路時重排整趟 90 站、旅伴的手機在背景補圖先上傳 → 新的順序跟補的圖都在（不對的 ${bad.length} 站；寫了 ${wrote.length} 筆，每站剛好一次）`, bad.slice(0, 5).join('、'));
}

// ================= SW25–SW27 行程檢查按過「這樣沒關係」=================
// 記號只在按的那支手機上（js/views/plan.js 的 dismiss：寫 _ok、帶當下的數字）。用真的行程檢查看提醒還在不在，不是只看那個欄位。
// 情境：午餐訂 13:00，卻排在 15:00 的老街後面 → 一條「順序顛倒」。
{
  const alerts = (p) => { const s = p.store.spotsOf('T'); return dayIssues(s, [], timeConflicts(s)); };
  const show = (p) => alerts(p).map((x) => `${x.id}:${x.kind}`).join('、') || '沒有';
  const fine = async (p) => { for (const it of alerts(p)) await p.edit(it.id, { _ok: { ...(p.get(it.id)._ok || {}), [it.kind]: issueSig(it) } }); };
  const day = (at = 780) => world(['a', 'b'], [spot('S1', { name: '老街', startMin: 900 }), spot('S2', { name: '午餐', order: 1, startMin: at }), spot('S3', { order: 2 })]);
  const reopen = async (w, n) => {                                                                // 甲關掉重開 n 次，每次都連著網路同步完
    const seen = [], rounds = [];
    const wrote = await w.writes(async () => { for (let i = 0; i < n; i++) { await w.a.open(); rounds.push(await w.a.online()); seen.push(show(w.a)); } });
    return { seen, gone: seen.every((v) => v === '沒有'), quiet: wrote.length === 0 && rounds.every((r) => r === 1), cost: `寫 ${wrote.length} 筆、各 ${rounds.join('、')} 輪` };
  };
  const w0 = await day(), before = show(w0.a);
  await fine(w0.a);
  const after = show(w0.a), r0 = await reopen(w0, 2);
  await w0.b.open(); await w0.b.online();
  yes(before === 'S2:order' && after === '沒有' && r0.gone && show(w0.b) === 'S2:order',
    `SW25 按過「這樣沒關係」→ 關掉重開 App、同步過也不會再跑出來；沒按過的那支手機照樣看得到（按之前 ${before}、按完 ${after}、重開兩次 ${r0.seen.join('、')}、旅伴 ${show(w0.b)}）`);

  // 時間改過、又按一次：伺服器上帶著的是上一次的記號（記號不會自己觸發同步，跟著下一次真的修改一起送上去）。
  // 新的數字比較大、比較小都要查：兩份只差記號的時候，合併是比字串大小決定留哪一份
  const twice = [];
  for (const [from, to] of [[780, 800], [800, 780]]) {
    const w = await day(from), up = () => w.row('S2')._ok?.order === `order:${from}:900:`;       // up：伺服器上帶著的是第一次的
    await fine(w.a);
    await w.b.edit('S2', { name: '午餐（改名）' }); await w.b.online(); await w.a.online(); const renamed = show(w.a);                  // 旅伴改了同一站別的東西
    await w.b.edit('S2', { heroHash: 'h', _enriched: true, _enrichV: 9 }); await w.b.online(); await w.a.online(); const drawn = show(w.a); // 旅伴的手機在背景補圖
    await w.a.edit('S2', { stayMin: 60 }); await w.a.online(); await w.a.open(); await w.a.online(); const mine = show(w.a);          // 自己改了同一站別的東西
    await w.b.online(); await w.b.edit('S2', { startMin: to }); await w.b.online(); await w.a.online(); const moved = show(w.a);      // 時間真的改了 → 數字對不上，要再出現
    const set = up();
    await fine(w.a);
    const re = await reopen(w, 3);
    await w.b.edit('S2', { emoji: '🍜' }); await w.b.online(); await w.a.online(); const carried = show(w.a);                         // 旅伴改別的，他那一份帶著我上一次的記號
    twice.push({ set: set && up(), renamed, drawn, mine, moved, re, carried });
  }
  yes(r0.quiet && twice.every((x) => x.set && x.re.quiet),
    `SW26 留著那個記號 → 不會每次開 App 都把整趟再送一次（伺服器上沒有記號：${r0.cost}；是上一次的記號：${twice.map((x) => x.re.cost).join('；')}。要都是寫 0 筆、1 輪）`, `情境成立：${twice.map((x) => x.set)}`);
  yes(twice.every((x) => x.set && [x.renamed, x.drawn, x.mine, x.carried].every((v) => v === '沒有') && x.re.gone && x.moved === 'S2:order'),
    `SW27 按過之後，旅伴或自己改了同一站別的東西、背景補圖，都不會讓它跑回來；時間真的改了才會，再按一次就又不見（${twice.map((x) => `旅伴改名 ${x.renamed}、補圖 ${x.drawn}、自己改停留 ${x.mine}、改時間 ${x.moved}、再按一次重開 ${x.re.seen.join('、')}、旅伴又改別的 ${x.carried}`).join('；')}）`, `情境成立：${twice.map((x) => x.set)}`);
}

// ================= SW28 行程一個字都沒改，只是車程重查 =================
// 車程是查來的：快取過期重查差個幾分鐘、沒網路時先用直線估，按「這樣沒關係」時記下的數字就對不上了。用真的推算（chainTimes）跟真的檢查（dayIssues）。
// A 站 09:00 停 60 分、B 站訂 10:20：車程 45 分 → 晚 25 分。A 站 22:00 停 60 分、B 站沒填幾點：車程 60 分 → 01:00 結束，排到隔天。
{
  const at = { lat: 25, lng: 121.5 };
  const alert = ({ travel, ok, start = 540, stay = 60, fixed }) => {
    const s = [{ id: 'A', name: 'A 站', ...at, startMin: start, stayMin: stay }, { id: 'B', name: 'B 站', ...at, stayMin: 60, ...(fixed ? { startMin: fixed } : {}), ...(ok ? { _ok: ok } : {}) }];
    return dayIssues(s, chainTimes(s, { src: 'osrm', sec: [[0, travel * 60], [travel * 60, 0]] }, 'drive'), timeConflicts(s));
  };
  // 按下「這樣沒關係」的那一刻 → 之後的樣子：'安靜' 或 又出現的那一條
  const later = (pressed, now) => {
    const was = alert(pressed);
    if (was.length !== 1) return `情境不成立：按之前有 ${was.length} 條`;
    const got = alert({ ...now, ok: { [was[0].kind]: issueSig(was[0]) } });
    return got.length ? got.map((x) => x.kind).join('、') : '安靜';
  };
  const L = { travel: 45, fixed: 620 }, N = { travel: 60, start: 1320 };
  const late = { 多1分: later(L, { ...L, travel: 46 }), 多10分: later(L, { ...L, travel: 55 }), 少4分: later(L, { ...L, travel: 41 }), 少20分: later({ ...L, travel: 65 }, L) };
  const night = { 直線估換成查到的: later({ ...N, travel: 60 }, { ...N, travel: 53 }), 多29分: later(N, { ...N, travel: 89 }) };
  const lateBad = { 多11分: later(L, { ...L, travel: 56 }), 這一站改訂早1分: later(L, { ...L, fixed: 619 }), 前一站多待15分: later(L, { ...L, stay: 75 }) };
  const nightBad = { 前一站多待30分: later(N, { ...N, stay: 90 }) };
  // 一次幾分鐘慢慢加：每次都跟按下去那一次比，不是跟上一次比
  const creep = [48, 51, 54, 57].map((t) => later(L, { ...L, travel: t }));
  const say = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join('、');
  yes([...Object.values(late), ...Object.values(night)].every((v) => v === '安靜') && Object.values(lateBad).every((v) => v === 'late') && Object.values(nightBad).every((v) => v === 'overnight') && J(creep) === J(['安靜', '安靜', '安靜', 'late']),
    `SW28 按過「這樣沒關係」，行程沒改、只是車程重查差一點 → 不再跳出來；真的更趕、或自己改了時間 → 要再出現（趕不上：${say(late)}；排到隔天：${say(night)}；要出現的：${say(lateBad)}、排到隔天${say(nightBad)}；慢慢加 ${creep.join('、')}）`);
}

// ================= SW29–SW35 住宿：名稱跟地圖連結要是同一間 =================
// 走真的存檔（js/stays.js 的 saveStay），看的是真的地圖連結（stayMapUrl）指到哪一間。甲先改（沒網路），乙晚一點改同一間、先上傳。
{
  const old = { id: 'H', type: 'stay', name: '舊飯店', placeId: 'ChIJ_old', address: '舊地址', note: '', checkIn: '2031-05-01', checkOut: '2031-05-02' };
  const google = (name, pid) => ({ name, placeId: pid, address: `${name}的地址`, lat: null, lng: null });                          // 表單「用 Google 找」填的
  const typed = (name) => ({ name, placeId: '', lat: null, lng: null });                                                          // 自己打名字：表單把地點代號清空
  const save = async (p, ch, form = p.get('H')) => { tick(); await p.stays.saveStay('T', { ...form, ...ch }, form); await settleTasks(); };     // form：打開表單那一刻看到的
  const link = (s) => { const u = new URL(stayMapUrl(s, 'search')).searchParams; return `${s.name}／${u.get('query_place_id') || '沒有代號'}／${s.note || '沒備註'}`; };
  const all = (w) => [w.row('H'), w.a.get('H'), w.b.get('H')].map(link);
  const run = async (hotel, first, second, up = ['b', 'a', 'b']) => {
    const w = await world(['a', 'b'], [{ ...old, ...hotel }]);
    await save(w.a, first); await save(w.b, second);
    for (const p of up) await w[p].online();
    const rounds = [];
    const more = await w.writes(async () => { for (const p of [w.a, w.b]) { await p.open(); rounds.push(await p.online()); } });
    return { got: all(w), quiet: more.length === 0 && rounds.every((n) => n <= 2) };
  };
  const same = (r, v) => r.quiet && r.got.every((x) => x === v);
  const A = google('新飯店', 'ChIJ_new');
  const r1 = await run({}, A, { note: '三點前入住' }), r2 = await run({}, { note: '三點前入住' }, A);
  yes(same(r1, '新飯店／ChIJ_new／三點前入住') && same(r2, '新飯店／ChIJ_new／三點前入住'),
    `SW29 一個人換了飯店、另一個人改備註，誰先誰後都一樣 → 名稱、地圖連結、備註都對（伺服器、甲、乙：${r1.got.join(' ')}；反過來：${r2.got.join(' ')}）`, `有沒有一直來回寫：${r1.quiet} ${r2.quiet}`);
  const r3 = await run({ placeId: undefined }, A, typed('自己打的旅館')), r4 = await run({}, typed('自己打的旅館'), A);
  yes(same(r3, '自己打的旅館／沒有代號／沒備註') && same(r4, '新飯店／ChIJ_new／沒備註'),
    `SW30 兩個人都換了飯店 → 晚改的那一間整組贏，不會變成這一間的名字配那一間的地圖（${r3.got.join(' ')}；${r4.got.join(' ')}）`);
  const r5 = await run({}, google('舊飯店', 'ChIJ_branch'), { note: '三點前入住' });
  yes(same(r5, '舊飯店／ChIJ_branch／三點前入住'), `SW31 名字一樣、只是重新選對地點，另一個人晚一點改備註 → 選對的地點留著（${r5.got.join(' ')}）`);

  // 座標只有很早的版本存過（v1.103.6～v1.106）。留著上一間的，免費地圖「從住宿出發」那一段就會從上一間畫起
  const pos = async (ch) => { const w = await world(['a', 'b'], [{ ...old, lat: 43.1, lng: 141.3 }]); await save(w.a, ch); await w.a.online(); await w.b.online(); return pick(w.b.get('H'), ['placeId', 'lat', 'lng']); };
  const moved = [await pos(A), await pos(google('舊飯店', 'ChIJ_branch')), await pos(typed('自己打的旅館'))];
  const kept = [await pos({ note: '三點前入住' }), await pos(google('舊飯店', 'ChIJ_old'))];
  yes(J(moved) === J(['["ChIJ_new",null,null]', '["ChIJ_branch",null,null]', '["",null,null]']) && kept.every((v) => v === '["ChIJ_old",43.1,141.3]'),
    `SW32 換成另一間 → 上一間的座標一起清掉；只改備註、重選同一間 → 留著（用 Google 換一間 ${moved[0]}、同名的另一間 ${moved[1]}、自己打 ${moved[2]}；改備註 ${kept[0]}、重選同一間 ${kept[1]}）`);

  // 甲打開表單之後，乙才替原本那一間選好地點、同步過來
  const late = async (ch) => {
    const w = await world(['a', 'b'], [{ ...old, placeId: undefined }]), form = w.a.get('H');
    await save(w.b, google('舊飯店', 'ChIJ_old')); await w.b.online(); await w.a.online();
    const set = !form.placeId && w.a.get('H').placeId === 'ChIJ_old';
    await save(w.a, ch, form); await w.a.online(); await w.b.online();
    return { set, got: all(w) };
  };
  const l1 = await late(typed('自己打的旅館')), l2 = await late({ note: '三點前入住' });
  yes(l1.set && l2.set && l1.got.every((v) => v === '自己打的旅館／沒有代號／沒備註') && l2.got.every((v) => v === '舊飯店／ChIJ_old／三點前入住'),
    `SW33 表單開著的時候旅伴替原本那一間選好地點 → 我改成別間：不會配到他選的那個；我只改備註：他選的留著（${l1.got.join(' ')}；${l2.got.join(' ')}）`, `情境成立：${l1.set} ${l2.set}`);

  // 乙還沒更新 App（v1.150.0 以前）：他補上或換掉地點代號時，名稱沒變、名稱那一組的時間就不會動，新的伺服器只看得到「時間一樣、代號不一樣」
  const stale = async (hotel, pid) => {
    const w = await world(['a', 'b'], [{ ...old, ...hotel }]);
    w.b.old = true; await w.b.open();
    await w.b.edit('H', { name: '舊飯店', placeId: pid });                                         // 舊版存檔送的就是這兩欄
    const set = w.b.get('H')._f.name < now && w.b.get('H').updatedAt === now;
    for (const p of [w.b, w.a, w.b]) await p.online();
    const mixed = all(w), rounds = [];
    const more = await w.writes(async () => { for (const p of [w.a, w.b]) { await p.open(); rounds.push(await p.online()); } });
    w.b.old = false; await w.b.open(); await w.b.online();                                         // 更新了，再選一次
    await save(w.b, google('舊飯店', pid));
    for (const p of [w.b, w.a, w.b]) await p.online();
    for (const p of [w.a, w.b]) { await p.open(); await p.online(); }
    return { set, mixed, quiet: more.length === 0 && rounds.every((n) => n <= 2), after: all(w) };
  };
  const s1 = await stale({ placeId: '' }, 'ChIJ_old'), s0 = await stale({ placeId: undefined }, 'ChIJ_old');
  yes([s0, s1].every((s) => s.set && s.quiet && [...s.mixed, ...s.after].every((v) => v === '舊飯店／ChIJ_old／沒備註')),
    `SW34 還沒更新 App 的旅伴替自己打的住宿選好地點 → 留得住（${s1.mixed.join(' ')}；${s0.mixed.join(' ')}）`, J([s0, s1]));
  // 換成同名的另一間就沒辦法了：兩邊都有代號、時間一樣，看不出誰比較晚，只能挑固定的一個。大家看到的要一樣、不來回寫；更新之後再選一次就是對的
  const t1 = await stale({}, 'ChIJ_aaa'), t2 = await stale({}, 'ChIJ_zzz');
  yes([[t1, 'ChIJ_aaa'], [t2, 'ChIJ_zzz']].every(([s, pid]) => s.set && s.quiet && new Set(s.mixed).size === 1 && s.after.every((v) => v === `舊飯店／${pid}／沒備註`)),
    `SW35 還沒更新 App 的旅伴改選同名的另一間 → 三邊看到同一間、不來回寫；他更新之後再選一次就對了（${t1.mixed.join(' ')} 變成 ${t1.after.join(' ')}；${t2.mixed.join(' ')} 變成 ${t2.after.join(' ')}）`, J([t1, t2]));
}

console.log(`\n${pass} 項通過` + (process.exitCode ? '，有失敗' : ''));
