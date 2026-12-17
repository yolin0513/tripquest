// 自動帶交通方式與時間的邏輯（npm run autolegtest；js/autolegs.js；Yolin 2026-12-11 C5）。
// 純函式＋假依賴、秒級、不開瀏覽器。從畫面走一遍的那一條在 gmaptest 的 GL 段。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（AL01…）給突變的 expect 當錨點。
import { pickLeg, round5, minutesFor, pairsToQuery, runAutoLegs, legOnDemand, storedLegMin, altLegs, _resetForTest, WALK_MAX } from '../js/autolegs.js';

let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = (v) => JSON.stringify(v);

// ---- pickLeg：最快，但不選搭車；走路超過 30 分不算 ----
yes(J(pickLeg({ walk: 12, car: 5, transit: 20, transitKind: 'train' })) === J({ mode: 'walk', min: 12 }), 'AL01 搭車最快也不選它（走路 12 分）');
yes(J(pickLeg({ walk: 45, car: 15, transit: 25, transitKind: 'bus' })) === J({ mode: 'bus', min: 25 }), 'AL01 走路超過 30 分不算，選大眾運輸（公車）');
yes(J(pickLeg({ walk: 35, car: 8, transit: 40, transitKind: 'bus' })) === J({ mode: 'bus', min: 40 }), 'AL01 走路 35 分比公車 40 分快也不選走路（超過 30 分）');
yes(J(pickLeg({ walk: 18, car: 6, transit: 14, transitKind: 'train' })) === J({ mode: 'train', min: 14 }), 'AL01 大眾運輸比走路快就選它');
yes(J(pickLeg({ walk: WALK_MAX, car: 9, transit: null, transitKind: null })) === J({ mode: 'walk', min: WALK_MAX }), 'AL02 走路剛好 30 分還算');
yes(J(pickLeg({ walk: 50, car: 20, transit: null, transitKind: null })) === J({ mode: 'car', min: 20 }), 'AL02 走路太遠、沒有大眾運輸才退回搭車');
yes(pickLeg({ walk: null, car: null, transit: null, transitKind: null }) === null && pickLeg(null) === null, 'AL02 三種都查不到：不帶方式');
yes(pickLeg({ walk: 50, car: null, transit: 10, transitKind: null }) === null, 'AL02 大眾運輸沒有車種（只有走路的那種）：不當成鐵路／公車');
// ---- round5 ----
yes(round5(12) === 10 && round5(13) === 15 && round5(2) === 5 && round5(62) === 60 && round5(63) === 65, 'AL03 四捨五入到 5 分、至少 5 分', J([12, 13, 2, 62, 63].map(round5)));
// ---- minutesFor ----
const L = { walk: 36, car: 10, transit: 22, transitKind: 'train' };
yes(minutesFor(L, 'walk') === 36 && minutesFor(L, 'car') === 10 && minutesFor(L, 'train') === 22 && minutesFor(L, 'bus') === null && minutesFor(L, 'plane') === null,
  'AL04 改方式時給那一種的時間；大眾運輸只給查到的那一種（鐵路查到不冒充公車）');

// ---- pairsToQuery ----
const pid = (s) => s.pid || null;
const sp = [
  { id: 'a', day: 1, pid: 'ChIJa' }, { id: 'b', day: 1, pid: 'ChIJb' },                      // a→b：要查
  { id: 'c', day: 1, pid: 'ChIJc', legFrom: 'b', legMode: 'walk' },                          // b→c：已經有方式
  { id: 'd', day: 1, pid: 'ChIJd', legAutoFrom: 'c' },                                       // c→d：查過了（被清掉也不再查）
  { id: 'e', day: 1 },                                                                        // d→e：e 沒有 Google 地點
  { id: 'f', day: 2, pid: 'ChIJf' },                                                          // 第 2 天第一站：沒有前一站
  { id: 'g', day: 2, pid: 'ChIJg', legAutoFrom: 'zz', legFrom: 'zz', legMode: 'car' },       // f→g：記的是別的前一站（重排過）→ 新的一段，要查
];
const todo = pairsToQuery(sp, pid);
yes(J(todo.map((p) => p.a.id + '>' + p.b.id)) === J(['a>b', 'f>g']), 'AL05 只查沒有方式、沒查過、兩端都有 Google 地點的段；跨天不接；重排後是新的一段', J(todo.map((p) => p.a.id + '>' + p.b.id)));
yes(todo[0].from === 'ChIJa' && todo[0].to === 'ChIJb', 'AL05 起訖給 place ID');

// ---- storedLegMin ----
const A = { id: 'a' };
yes(storedLegMin(A, { id: 'b', legFrom: 'a', legMode: 'walk', legMin: 10, legMinOf: 'a>walk' }) === 10, 'AL06 方式與前一站對得上：顯示存的分鐘數');
yes(storedLegMin(A, { id: 'b', legFrom: 'a', legMode: 'car', legMin: 10, legMinOf: 'a>walk' }) === null, 'AL06 換了方式：舊的分鐘數不套上去');
yes(storedLegMin({ id: 'x' }, { id: 'b', legFrom: 'a', legMode: 'walk', legMin: 10, legMinOf: 'a>walk' }) === null, 'AL06 重排過（前一站不是記的那一站）：不顯示');

// ---- runAutoLegs（假依賴）----
async function run(spots, legsImpl, extra = {}) {
  const patches = [], asked = [];
  const n = await runAutoLegs('t1', {
    spots, pidOf: pid, patch: async (id, ch) => { patches.push([id, ch]); },
    legs: async (t, from, to, dep) => { asked.push([from, to, dep]); return legsImpl(from, to); },
    departOf: (a) => 'DEP-' + a.id, ...extra,
  });
  return { n, patches, asked };
}
_resetForTest();
let r = await run(sp, () => ({ ok: true, leg: { walk: 12, car: 5, transit: 25, transitKind: 'bus' } }));
yes(r.asked.length === 2 && r.asked[0][2] === 'DEP-a', 'AL07 每段問一次、帶前一站的出發時間', J(r.asked));
yes(J(r.patches[0]) === J(['b', { legFrom: 'a', legMode: 'walk', legMin: 10, legMinOf: 'a>walk', legAutoFrom: 'a' }]), 'AL07 寫進到達站：方式、約略分鐘、綁定、查過的標記', J(r.patches[0]));
yes(altLegs.has('a>b') && altLegs.get('a>b').transit === 25, 'AL07 三種的時間留在模組層（改方式時用）');
_resetForTest();
r = await run(sp, () => ({ ok: true, leg: { walk: null, car: null, transit: null, transitKind: null } }));
yes(r.patches.length === 2 && J(r.patches[0]) === J(['b', { legAutoFrom: 'a' }]), 'AL08 三種都查不到：只記查過、不寫方式', J(r.patches));
_resetForTest();
r = await run(sp, () => ({ ok: false, reason: 'offline' }));
yes(r.asked.length === 2 && r.patches.length === 0, 'AL08 沒網路：不記查過（下次再試）', J(r));
_resetForTest();
r = await run(sp, () => ({ ok: false, reason: 'error' }));
const rE2 = await run(sp, () => ({ ok: true, leg: { walk: 12, car: 5, transit: 25, transitKind: 'bus' } }));
yes(r.asked.length === 1 && r.patches.length === 0 && rE2.asked.length === 0, 'AL08b 伺服器錯（例如金鑰沒開 Routes API）：這次開 App 停、不記查過、重畫也不再送', J({ a1: r.asked.length, p: r.patches.length, a2: rE2.asked.length }));
_resetForTest();
r = await run(sp, () => ({ ok: false, reason: 'legs' }));
const r2 = await run(sp, () => ({ ok: true, leg: { walk: 5 } }));
yes(r.asked.length === 1 && r.patches.length === 0 && r2.asked.length === 0, 'AL09 額度到了：這一輪停、這次開 App 不再送', J({ a1: r.asked.length, a2: r2.asked.length }));
_resetForTest();
const many = Array.from({ length: 12 }, (_, i) => ({ id: 's' + i, day: 1, pid: 'ChIJs' + i }));
r = await run(many, () => ({ ok: true, leg: { walk: 5 } }), { max: 4 });
yes(r.asked.length === 4, 'AL10 一次最多查 max 段（其餘下次畫面）', String(r.asked.length));

// ---- 同步合併：約略時間是自成一組的欄位（merge.js TRACKED.spot.legmin）----
{
  const { mergeRecord } = await import('../js/merge.js');
  const base = { id: 'b', type: 'spot', name: '舊名', legFrom: 'a', legMode: 'walk', legMin: 10, legMinOf: 'a>walk', legAutoFrom: 'a', updatedAt: 1, _f: { name: 1, leg: 1, legmin: 1 } };
  const A = { ...base, legMin: 42, updatedAt: 5, _f: { ...base._f, legmin: 5 } };        // 甲手機改了分鐘數
  const B = { ...base, name: '新名', updatedAt: 6, _f: { ...base._f, name: 6 } };          // 乙手機稍後改了站名
  const m1 = mergeRecord(A, B).rec, m2 = mergeRecord(B, A).rec;
  yes(m1.name === '新名' && m1.legMin === 42 && m2.name === '新名' && m2.legMin === 42 && m1.legMinOf === 'a>walk',
    'AL11 兩支手機一個改站名、一個改分鐘數：兩邊都留下（約略時間自成一組同步）', J({ m1: [m1.name, m1.legMin], m2: [m2.name, m2.legMin] }));
}

// ---- v1.134.0 legOnDemand：使用者自己選方式時補查一次（Yolin 2026-12-16：「這些交通工具移動時間無法透過Google 取得嗎？」） ----
{
  const a = { id: 'a', pid: 'ChIJa' }, b = { id: 'b', pid: 'ChIJb' }, n = { id: 'n' };
  const LEG = { walk: 36, car: 10, transit: 22, transitKind: 'bus' };
  const mk = (answer) => { const calls = []; return { calls, deps: { pidOf: pid, departOf: () => 'T', legs: async (t, f, to, d) => { calls.push([t, f, to, d].join('|')); return answer(calls.length); } } }; };
  // 查得到：送一次（帶兩端的 Google 地點與出發時間）、回那一段、放進 altLegs；同一段再問不送第二次
  _resetForTest();
  let x = mk(() => ({ ok: true, leg: LEG }));
  const r1 = await legOnDemand('T1', a, b, x.deps), r2 = await legOnDemand('T1', a, b, x.deps);
  yes(J(r1) === J(LEG) && J(r2) === J(LEG) && J(x.calls) === J(['T1|ChIJa|ChIJb|T']) && J(altLegs.get('a>b')) === J(LEG),
    'AL12 補查：送一次、回那一段、記進這次開 App 的記憶；同一段再問不送第二次', J({ r1, r2, calls: x.calls }));
  // 兩端有一端沒有 Google 地點、或兩端同一個地點：不送
  _resetForTest();
  x = mk(() => ({ ok: true, leg: LEG }));
  const r3 = await legOnDemand('T1', a, n, x.deps), r4 = await legOnDemand('T1', n, b, x.deps), r5 = await legOnDemand('T1', a, { id: 'a2', pid: 'ChIJa' }, x.deps);
  yes(r3 === null && r4 === null && r5 === null && x.calls.length === 0, 'AL13 補查：有一端沒有 Google 地點、或兩端是同一個地點 → 不送', J({ r3, r4, r5, n: x.calls.length }));
  // 沒網路：這次回 null，下一次照樣可以再問（不記成「不能查」）
  _resetForTest();
  x = mk((k) => (k === 1 ? { ok: false, reason: 'offline' } : { ok: true, leg: LEG }));
  const r6 = await legOnDemand('T1', a, b, x.deps), r7 = await legOnDemand('T1', a, b, x.deps);
  yes(r6 === null && J(r7) === J(LEG) && x.calls.length === 2, 'AL14 補查：沒網路那次回空、下一次照樣再問', J({ r6, r7, n: x.calls.length }));
  // 額度用完（或沒開、伺服器錯）：這次開 App 不再送——同一段、別段都不送；自動查（runAutoLegs）也跟著不送
  _resetForTest();
  x = mk(() => ({ ok: false, reason: 'quota' }));
  const c = { id: 'c', pid: 'ChIJc' };
  const r8 = await legOnDemand('T1', a, b, x.deps), r9 = await legOnDemand('T1', a, b, x.deps), r10 = await legOnDemand('T1', b, c, x.deps);
  const auto = await runAutoLegs('T1', { spots: [{ ...a, day: 1 }, { ...b, day: 1 }], pidOf: pid, legs: x.deps.legs, patch: async () => {} });
  yes(r8 === null && r9 === null && r10 === null && auto === 0 && x.calls.length === 1, 'AL15 補查：額度用完之後這次開 App 不再送（同一段、別段、自動查都不送）', J({ n: x.calls.length, auto }));
  // v1.135.0：額度用完的記號只管到那一個 UTC 日——隔天（台灣早上 8 點過後）沒重開 App 也再試；每分鐘太頻繁不停
  {
    const real = Date.now; const t0 = real();
    _resetForTest();
    x = mk((n) => (n === 1 ? { ok: false, reason: 'legs' } : { ok: true, leg: LEG }));
    const d1 = await legOnDemand('T1', a, b, x.deps), d2 = await legOnDemand('T1', a, b, x.deps);
    const n1 = x.calls.length;
    Date.now = () => t0 + 86400000;
    const d3 = await legOnDemand('T1', a, b, x.deps);
    Date.now = real;
    yes(d1 === null && d2 === null && n1 === 1 && J(d3) === J(LEG) && x.calls.length === 2, 'AL17 額度用完的隔天：沒重開 App 也再試一次、拿得到', J({ n1, d3, n: x.calls.length }));
    _resetForTest();
    x = mk((n) => (n === 1 ? { ok: false, reason: 'minute' } : { ok: true, leg: LEG }));
    const m1 = await legOnDemand('T1', a, b, x.deps), m2 = await legOnDemand('T1', a, b, x.deps);
    yes(m1 === null && J(m2) === J(LEG) && x.calls.length === 2, 'AL18 每分鐘太頻繁：只是這一次不行，下一次照問', J({ m1, m2, n: x.calls.length }));
  }
  // 同一段正在查的時候再問：不重送
  _resetForTest();
  let release; const gate = new Promise((res) => { release = res; });
  const calls = [];
  const slow = { pidOf: pid, legs: async () => { calls.push(1); await gate; return { ok: true, leg: LEG }; } };
  const p1 = legOnDemand('T1', a, b, slow), p2 = legOnDemand('T1', a, b, slow);   // 第二次不先等：重送了的話它也卡在同一道閘上
  release(); const [r12, r11] = await Promise.all([p1, p2]);
  yes(r11 === null && J(r12) === J(LEG) && calls.length === 1, 'AL16 補查：同一段正在查的時候再問，不重送（第二次回空、第一次照樣拿到）', J({ r11, r12, n: calls.length }));
  _resetForTest();
}

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
