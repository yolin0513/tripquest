// 自動帶出兩站之間的交通方式與時間（v1.113；docs/SPEC_Google地圖全面化.md 第 3 節＋最上面 C5）。
//
// Yolin 2026-12-11：「5同意自動查一次，顯示最快的方式和時間，你可以手動改掉」；15:27 C5：查一次之後存
// 「方式＋四捨五入到 5 分鐘的時間」當這趟自己的估計，顯示「約」、可以手改、之後不每次重查。
//
// 規則：
//   · 只查**有開 Google 的行程**、而且前一站與這一站都有 Google 地點（place ID）的那一段；沒有就不查（零請求）。
//   · 這一段已經有方式（使用者選的，或之前自動帶的）就不查；查過一次（legAutoFrom＝前一站 id）也不再查——
//     使用者清掉了也不會被自動填回來。重排之後前一站變了，那一段是新的一段，才會再查。
//   · 「最快」＝分鐘數最少，但排除搭車（car）：幾乎每一段都會是計程車最快（投票 Q5 代理 1）。走路超過 30 分鐘也不算
//     （規格 §3.1，推論、可調）。走路與大眾運輸都不行時才退回搭車；三種都查不到就只記「查過」、不寫方式。
//   · 寫進去的分鐘數四捨五入到 5 分鐘、至少 5 分（約略值，C5）；legMinOf 綁「前一站>方式」，換了方式就不顯示。
//   · 另外兩種的分鐘數留在模組層記憶體（同一次開 App；整頁重畫不會丟——投票 Q5：快取要放模組層），
//     使用者在「怎麼去」裡改方式時，選項上看得到、選了就一起存那一種的約略時間。
// 純邏輯（pickLeg、round5、pairsToQuery）可以在 node 直接測；跑起來的那一段（runAutoLegs）把依賴當參數傳入。

import { legModeOf } from './legs.js';

export const WALK_MAX = 30;
export const round5 = (min) => Math.max(5, Math.round(min / 5) * 5);

// leg：Worker 回的 { walk, car, transit, transitKind }（分鐘，查不到是 null）→ { mode, min } 或 null
export function pickLeg(leg) {
  if (!leg) return null;
  const c = [];
  if (Number.isFinite(leg.walk) && leg.walk <= WALK_MAX) c.push({ mode: 'walk', min: leg.walk });
  if (Number.isFinite(leg.transit) && ['train', 'bus', 'boat'].includes(leg.transitKind)) c.push({ mode: leg.transitKind, min: leg.transit });
  if (c.length) return c.sort((a, b) => a.min - b.min)[0];
  if (Number.isFinite(leg.car)) return { mode: 'car', min: leg.car };
  return null;
}

// 某一種方式的約略分鐘數（使用者在「怎麼去」裡改方式時用）：walk／car 直接對；鐵路、公車、船只在大眾運輸查到的就是那一種時才給
export function minutesFor(leg, mode) {
  if (!leg) return null;
  if (mode === 'walk' || mode === 'car') return Number.isFinite(leg[mode]) ? leg[mode] : null;
  if (Number.isFinite(leg.transit) && leg.transitKind === mode) return leg.transit;
  return null;
}

// 這趟要查哪幾段：[{ a, b, from, to }]。pidOf(spot) → Google place ID 或 null
export function pairsToQuery(spots, pidOf) {
  const byDay = new Map();
  for (const s of spots) { const d = s.day || 1; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(s); }
  const out = [];
  for (const list of byDay.values()) {
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      if (legModeOf(a, b)) continue;                 // 已經有方式（自己選的或之前帶的）
      if (b.legAutoFrom === a.id) continue;          // 這一段查過了
      const from = pidOf(a), to = pidOf(b);
      if (!from || !to || from === to) continue;     // 沒有 Google 地點：不查
      out.push({ a, b, from, to });
    }
  }
  return out;
}

// 模組層記憶體：「甲 id>乙 id」→ Worker 回的 leg（三種的分鐘數）；正在查的段
export const altLegs = new Map();
const inflight = new Set();
let stopped = '';                                    // 這次開 App 已知不能再查（額度、沒開）：不再送
let stoppedDay = 0;                                  // 哪一個 UTC 日記的（v1.135.0：隔天＝台灣早上 8 點過後，額度歸零就再試，不用重開 App）
const utcDay = () => Math.floor(Date.now() / 86400000);
const isStopped = () => { if (stopped && stoppedDay !== utcDay()) stopped = ''; return !!stopped; };
// 沒網路、每分鐘太頻繁：只是這一次不行，不停
const passing = (r) => !!r && (r.reason === 'offline' || r.reason === 'minute');
const stopFor = (r) => { stopped = (r && r.reason) || 'error'; stoppedDay = utcDay(); };

// deps.now(id)：寫回前重讀那一站（沒給就照開始時的快照）。
// deps：{ trip, spots, pidOf, legs(tripId, from, to, depart) → Promise<{ok, leg, reason}>, patch(id, ch), departOf(a) → ISO 或 '' , max }
// 回這次帶入了幾段方式（只記「查過」的不算：畫面不用重畫）。一次最多 max 段（預設 8），其餘下次畫面再查。
export async function runAutoLegs(tripId, deps) {
  if (isStopped()) return 0;
  const todo = pairsToQuery(deps.spots, deps.pidOf).filter((p) => !inflight.has(`${p.a.id}>${p.b.id}`)).slice(0, deps.max || 8);
  let wrote = 0;
  for (const p of todo) {
    const k = `${p.a.id}>${p.b.id}`;
    inflight.add(k);
    try {
      const r = await deps.legs(tripId, p.from, p.to, deps.departOf ? deps.departOf(p.a) : '');
      if (!r || !r.ok) {
        // 沒網路：這一段下次再試、別段照問（不記「查過」）。
        // 其他失敗（沒開／關了／到期／額度／伺服器錯——例如代理那把金鑰沒開 Routes API，Google 回拒絕）：
        // 這次開 App 不再送（不然每次重畫都再送 8 段、白吃每天 300 次）；這一段不記「查過」，下次開 App 再試
        if (r && r.reason === 'offline') continue;
        if (!passing(r)) stopFor(r);
        break;                                       // 每分鐘太頻繁：這一輪先停，下次畫面再試
      }
      altLegs.set(k, r.leg);
      // 查的這段時間使用者可能已經自己選了方式：不蓋掉，只記「查過」
      const cur = deps.now ? deps.now(p.b.id) : null;
      const pick = cur && legModeOf(p.a, cur) ? null : pickLeg(r.leg);
      const ch = pick
        ? { legFrom: p.a.id, legMode: pick.mode, legMin: round5(pick.min), legMinOf: `${p.a.id}>${pick.mode}`, legAutoFrom: p.a.id }
        : { legAutoFrom: p.a.id };
      await deps.patch(p.b.id, ch);
      if (pick) wrote++;
    } finally { inflight.delete(k); }
  }
  return wrote;
}

// v1.134.0（Yolin 2026-12-16：「這些交通工具移動時間無法透過Google 取得嗎？」）：使用者自己選方式、而這一段在這次開 App 沒查過
// （重開過 App、或當初已經有方式所以沒自動查）→ 這時候查一次，拿那一種的約略時間。規則跟上面同一套：
// 兩站都要有 Google 地點；這次開 App 已知不能查（stopped）就不送；同一段正在查就不重送；查到的放進 altLegs（同一次開 App 不再查第二次）。
// deps：{ pidOf, legs(tripId, from, to, depart), departOf(a) }。回 Worker 的 leg 或 null（不能查、查不到）。不寫任何記錄——存不存由呼叫端決定。
export async function legOnDemand(tripId, a, b, deps) {
  const k = `${a.id}>${b.id}`;
  if (altLegs.has(k)) return altLegs.get(k);
  if (isStopped() || inflight.has(k)) return null;
  const from = deps.pidOf(a), to = deps.pidOf(b);
  if (!from || !to || from === to) return null;
  inflight.add(k);
  try {
    const r = await deps.legs(tripId, from, to, deps.departOf ? deps.departOf(a) : '');
    if (!r || !r.ok) { if (!passing(r)) stopFor(r); return null; }
    altLegs.set(k, r.leg);
    return r.leg;
  } finally { inflight.delete(k); }
}

// 這一段要顯示的約略分鐘數：legMinOf 對得上現在的「前一站>方式」才算
export function storedLegMin(prev, spot) {
  const mode = legModeOf(prev, spot);
  if (!mode) return null;
  if (spot.legMinOf !== `${prev.id}>${mode}`) return null;
  return Number.isFinite(spot.legMin) && spot.legMin > 0 && spot.legMin <= 24 * 60 ? spot.legMin : null;
}

export function _resetForTest() { altLegs.clear(); inflight.clear(); stopped = ''; stoppedDay = 0; }
