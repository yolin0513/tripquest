// 自動帶交通方式與時間的邏輯（npm run autolegtest；js/autolegs.js；Yolin 2026-12-11 C5）。
// 純函式＋假依賴、秒級、不開瀏覽器。從畫面走一遍的那一條在 gmaptest 的 GL 段。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（AL01…）給突變的 expect 當錨點。
import { pickLeg, round5, minutesFor, pairsToQuery, runAutoLegs, storedLegMin, altLegs, _resetForTest, WALK_MAX } from '../js/autolegs.js';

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

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
