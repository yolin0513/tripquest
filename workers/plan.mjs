// /push 的判斷：手機送來的這一筆要不要寫進 D1、寫成什麼樣子。
//
// worker.mjs 的 handlePush 用它，scripts/mergetest.mjs 也直接用這一份。獨立一檔的原因：worker.mjs 是 Worker 的主模組、不能具名匯出，
// 以前測試只好照抄一份，三份裡有兩份漏抄了「同一版就跳過」——那裡的洞（見 hasNews）v1.56 起沒有任何測試看得到。
import * as merge from '../js/merge.js';

// 沒有這一欄＝null。當成不同的話，兩支手機各推各的就會輪流改寫、停不下來
const same = (a, b, M) => a === b || M.stable(a ?? null) === M.stable(b ?? null);

// 同一版（時間、裝置都一樣）的兩份：a 裡有沒有 cur 還沒有的東西。
//
// 同一版不代表內容一樣：手機收到別人較晚的修改，合併出來的那一筆沿用那一份的時間與裝置，裡面卻多了自己沒網路時改的那一欄。
// 2026-12-24 以前同一版一律跳過，那一欄就再也傳不出去（docs/VOTE_20261224_同一版也要看內容.md）。
//
// 「新東西」＝某一組欄位的值不同，或那一組改的時間比較晚。只比值不夠：值剛好一樣、但比較晚確認過的那個時間沒留下來，之後會被別人較早的修改翻掉。
// 不算的：沒有追蹤的欄位、手機自己的記號（底線開頭）、補 0 的時間戳。
// 說不準就當成沒有（照舊跳過）：型別不同、任一邊是刪除記號、不會逐組合併的型別；a 連一個有效的時間戳都沒有——那會拿整筆的時間頂替，把對的蓋掉。
function hasNews(a, cur, M) {
  const groups = cur && cur.type === a.type && !cur.deleted && !a.deleted && M.TRACKED[a.type];
  if (!groups || !a._f || !Object.keys(a._f).length) return false;
  return Object.entries(groups).some(([g, fields]) => a._f[g] > M.effTs(cur, g) || fields.some((k) => !same(a[k], cur[k], M)));
}

// rec：送來的那一筆（會就地清洗 _f）。row：D1 現存的那一列 { updated_at, device_id, json }，沒有就不給；json 只有會逐組合併的型別才讀出來。
// M：合併規則，預設就是手機也在用的那一份（測試用它換成舊版）。
// 回 null＝不用寫；回 { rec, mergedBack }＝寫這一筆，mergedBack＝跟送來的不一樣，要一起回給那支手機。
export function planPush(rec, row, M = merge) {
  if (!rec || !rec.id || typeof rec !== 'object') return null;
  M.sanitizeF(rec);
  if (!row) return { rec, mergedBack: false };
  if (M.APPEND_ONLY.has(rec.type)) return null;                       // 已存在，不動
  let cur = null;
  if (row.json) { try { cur = JSON.parse(row.json); } catch { cur = null; } }
  // 每次推送都送整個群組，絕大多數是同一版：先看有沒有新東西，有才合併（每一筆都合併的話，一批 80 筆就超過免費方案一次請求 10 ms 的 CPU）
  const sameVersion = (rec.updatedAt || 0) === (row.updated_at || 0) && String(rec.deviceId || '') === String(row.device_id || '');
  if (sameVersion && !hasNews(rec, cur, M)) return null;
  if (cur) {
    const { rec: merged, changed } = M.mergeRecord(cur, rec);
    // 合併結果沒有比現存的多什麼 → 不寫、不佔 seq。補進去的那一筆時間與裝置不動，別人靠新的 seq 收到；推高的話，會蓋掉別人更晚的刪除
    if (!(sameVersion ? hasNews(merged, cur, M) : changed)) return null;
    return { rec: merged, mergedBack: JSON.stringify(merged) !== JSON.stringify(rec) };
  }
  const incWins = (rec.updatedAt || 0) > (row.updated_at || 0) ||
    ((rec.updatedAt || 0) === (row.updated_at || 0) && String(rec.deviceId) > String(row.device_id));
  return incWins ? { rec, mergedBack: false } : null;
}
