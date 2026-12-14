// 每個行程的 AI 金鑰 —— 只存在建立者這台手機的 IndexedDB `tripSecrets` store。
//
// 絕不同步、絕不進備份、絕不進身分卡、絕不進邀請連結、絕不進 repo。
// 結構性保證：`tripSecrets` 是獨立 object store，所有匯出（exportGroup / exportRecords /
// exportBundle / exportCard）都只讀 `records`，SW 也只快取同源 GET。
// 見 scripts/secret-leak-test.mjs 的斷言。

import * as db from './db.js';

// 金鑰字串樣式（拿來洗白輸出、擋使用者貼錯欄位）
const SK_ANT = /sk-ant-[A-Za-z0-9_-]{20,}/g;
const G_KEY = /AIza[0-9A-Za-z_-]{35}/g;

export function scrubSecrets(s) {
  return String(s == null ? '' : s).replace(SK_ANT, '（金鑰已隱藏）').replace(G_KEY, '（金鑰已隱藏）');
}
export function looksLikeAnthropicKey(s) { return /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(String(s || '').trim()); }
export function looksLikeGoogleKey(s) { return /^AIza[0-9A-Za-z_-]{30,}$/.test(String(s || '').trim()); }
export function containsSecret(s) {
  const t = String(s || '');
  return /sk-ant-[A-Za-z0-9_-]{12,}/.test(t) || /AIza[0-9A-Za-z_-]{20,}/.test(t);
}

// 這台手機的預設金鑰。放在同一個 tripSecrets store 的保留 id 底下，
// 這樣「絕不同步、絕不匯出」那些結構性保證（見 secret-leak-test）自動也涵蓋它，
// 不必再開一條新的儲存路徑、也不必再驗證一次。
// 為什麼需要它：匯入行程發生在旅程「還不存在」的時候，沒有 tripId 可以掛金鑰。
export const DEVICE_KEY_ID = '__device__';

export async function getDeviceKey() {
  await recallDeviceKeys().catch(() => {});
  return (await db.tripSecretGet(DEVICE_KEY_ID)) || null;
}

// 2026-12-11 Yolin 實機（守夜）：「自動匯入過去行程的金鑰」——v1.103.5 以前貼的金鑰只存在那一趟，
// 這支手機的預設（__device__）是空的，新行程就什麼都帶不進來。預設缺哪一把，就從這支手機上其他行程裡
// 找最近存的那一把補進預設（Claude、Google 各自找；只認長得像金鑰的）。只在本機 tripSecrets 之間搬，不同步、不上傳。
// 使用者清過的不會再冒出來：清金鑰時那一把記成「清過」（mapsForgot／keyForgot＝雜湊前 16 碼，只存在這支手機），這裡跳過它——
// 不然別趟還留著同一把，下一趟又自己冒出來（U20）。之後再貼新的金鑰會把預設換掉，清過的記號不影響新的。
export async function recallDeviceKeys() {
  const all = await db.tripSecretAll();
  const dev = all.find((x) => x && x.tripId === DEVICE_KEY_ID) || null;
  const needKey = !(dev && dev.key), needMaps = !(dev && dev.mapsKey);
  if (!needKey && !needMaps) return false;
  const past = all.filter((x) => x && x.tripId !== DEVICE_KEY_ID).sort((a, b) => (b.at || 0) - (a.at || 0));
  const patch = {};
  const fk = (dev && dev.keyForgot) || '', fm = (dev && dev.mapsForgot) || '';
  const pick = async (field, ok, mark) => {
    for (const x of past) if (ok(x[field]) && (!mark || (await keyDigest(x[field])) !== mark)) return x[field].trim();
    return '';
  };
  if (needKey) { const k = await pick('key', looksLikeAnthropicKey, fk); if (k) patch.key = k; }
  if (needMaps) { const m = await pick('mapsKey', looksLikeGoogleKey, fm); if (m) patch.mapsKey = m; }
  if (!Object.keys(patch).length) return false;
  await setDeviceKey(patch);
  return true;
}
// 「清過」的記號只存雜湊的前 16 碼（不存金鑰本身）：夠認出是同一把，拿到也還原不回金鑰
async function keyDigest(v) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(v || '').trim()));
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
}
export async function setDeviceKey(patch) { await setTripKey(DEVICE_KEY_ID, patch); }
export async function clearDeviceKey() { await db.tripSecretDelete(DEVICE_KEY_ID); }

// 旅程建好之後把預設金鑰「複製」一份進去（不是共用）：
// 每趟各自算自己的花費上限，刪掉一趟不會影響別趟。
export async function adoptDeviceKey(tripId) {
  const d = await getDeviceKey();
  if (!d || !d.key) return false;
  const cur = await db.tripSecretGet(tripId);
  if (cur && cur.key) return false;                 // 已經有自己的金鑰就不覆蓋
  await setTripKey(tripId, { key: d.key, mapsKey: d.mapsKey || '',
    capUsd: d.capUsd ?? 2, mapsCap: d.mapsCap ?? MAPS_CAP_DEFAULT });
  return true;
}

// 2026-12-10 Yolin 實機（v1.103）：Google 金鑰原本只存在貼的那一趟，新行程永遠沒有，
// 找景點的「用這支手機的金鑰開啟」那顆鈕因此永遠出不來。現在貼 Google 金鑰時也記成這支手機的預設
// （同樣在 tripSecrets：不同步、不進備份、不進邀請連結），建新行程時複製一份進去（不是共用：上限每趟各算）。
// 只複製到這支手機；上傳到伺服器（全行程共用）照舊要按了才做。
export async function rememberDeviceMapsKey(val) { await setDeviceKey({ mapsKey: val }); }
export async function adoptDeviceMapsKey(tripId) {
  const d = await getDeviceKey();
  if (!d || !d.mapsKey) return false;
  const cur = await db.tripSecretGet(tripId);
  if (cur && cur.mapsKey) return false;             // 已經有自己的就不覆蓋
  await setTripKey(tripId, { mapsKey: d.mapsKey });
  return true;
}
// 清掉某一趟的 Google 金鑰時，同一把也從這支手機的預設拿掉——不然清了之後下一趟又自己冒出來
export async function forgetDeviceMapsKey(val) {
  const d = await getDeviceKey();
  if (d && d.mapsKey && (!val || d.mapsKey === val)) await setDeviceKey({ mapsKey: '' });
  if (val || (d && d.mapsKey)) await setTripSecretFields(DEVICE_KEY_ID, { mapsForgot: await keyDigest(val || d.mapsKey) });
}

// ---- v1.124.0：畫地圖用的金鑰（第二把，Maps JavaScript API、鎖網址）也自動帶入（Yolin 2026-12-14「畫地圖的金鑰也自動匯入」）----
// 這把原本只存在伺服器（PUT /maps/jskey），本機只有遮過的 mapsJsMask，所以新行程每次都要再貼。
// 現在：貼的時候在這支手機的預設（__device__.mapsJsKey）也記一份——同一個 tripSecrets store，不同步、不進備份、不進邀請連結；
// 只有貼的那支手機（開共用的那台）有，旅伴手機照舊只在那次畫面記住（js/mapsproxy.js 的 jsKey）。
// 新行程開了全行程共用之後呼叫 adoptDeviceMapsJsKey：把這把送上伺服器給這趟用。
export async function rememberDeviceMapsJsKey(val) {
  // 使用者自己再貼一次＝要用：把「清過」的記號一起拿掉（不然重貼同一把會一直帶不進來）
  await setTripSecretFields(DEVICE_KEY_ID, { mapsJsKey: String(val || '').trim(), mapsJsForgot: '' });
}
// 拿掉某一趟的畫地圖金鑰時，同一把也從預設拿掉、記成「清過」（雜湊前 16 碼）：不然下一趟又自己冒出來（同 forgetDeviceMapsKey）
export async function forgetDeviceMapsJsKey(val) {
  const d = (await db.tripSecretGet(DEVICE_KEY_ID)) || null;
  const v = String(val || (d && d.mapsJsKey) || '').trim();
  if (d && d.mapsJsKey && (!val || d.mapsJsKey === v)) await setTripSecretFields(DEVICE_KEY_ID, { mapsJsKey: '' });
  if (v) await setTripSecretFields(DEVICE_KEY_ID, { mapsJsForgot: await keyDigest(v) });
}
// 新行程剛開好全行程共用（這支手機是開共用的那台）→ 自動帶入畫地圖的金鑰。mp＝js/mapsproxy.js 的 live()。
// 來源依序：① 這支手機的預設；② 預設沒有（v1.123.0 以前貼的只在伺服器上）→ 從「這支手機自己開共用、而且貼過畫地圖金鑰」的
//   其他行程向伺服器拿回來（最近的先試，最多 3 趟；只認自己開的行程，別人開的不拿）。使用者清過的那一把不帶。
// 不能等於代理那一把（那把沒鎖網址，到旅伴手機上就等於交出去了——同 ai-config.js 的 pasteJsKey）。
// 回 { ok:true, from:'device'|'trip' } 或 { ok:false, reason:'not-owner'|'none'|'same-as-proxy'|伺服器的原因, message }；不丟例外以外的事都照實回。
export async function adoptDeviceMapsJsKey(tripId, mp) {
  const sec = (await db.tripSecretGet(tripId)) || {};
  if (!sec.mapsOwner) return { ok: false, reason: 'not-owner' };
  const all = await db.tripSecretAll();
  const dev = all.find((x) => x && x.tripId === DEVICE_KEY_ID) || {};
  const forgot = dev.mapsJsForgot || '';
  const usable = async (k) => looksLikeGoogleKey(k) && (!forgot || (await keyDigest(k)) !== forgot);
  let key = '', from = '';
  if (await usable(dev.mapsJsKey)) { key = dev.mapsJsKey.trim(); from = 'device'; }
  if (!key) {
    const past = all.filter((x) => x && x.tripId !== DEVICE_KEY_ID && x.tripId !== tripId && x.mapsOwner && x.mapsJsMask)
      .sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 3);
    for (const x of past) {
      let r = null;
      try { r = await mp.jsKey(x.tripId); } catch { r = null; }
      if (r && r.ok && (await usable(r.key))) { key = r.key.trim(); from = 'trip'; break; }
    }
  }
  if (!key) return { ok: false, reason: 'none' };
  if (key === String(sec.mapsKey || '').trim() || key === String(dev.mapsKey || '').trim()) return { ok: false, reason: 'same-as-proxy' };
  const r = await mp.setJsKey(tripId, key);
  if (!r.ok) return { ok: false, reason: r.reason || 'error', message: r.message || '' };
  await setTripSecretFields(tripId, { mapsJsMask: r.jsMask || maskKey(key) });
  if (from === 'trip') await rememberDeviceMapsJsKey(key);
  return { ok: true, from };
}

export async function forgetDeviceClaudeKey(val) {
  const d = await getDeviceKey();
  if (d && d.key && (!val || d.key === val)) await setDeviceKey({ key: '' });
  if (val || (d && d.key)) await setTripSecretFields(DEVICE_KEY_ID, { keyForgot: await keyDigest(val || d.key) });
}

export async function getTripKey(tripId) {
  const e = await db.tripSecretGet(tripId);
  if (!e) return null;
  // v1.71 移除了語音（TTS）功能。舊記錄可能還留著那把 ttsKey —— 讀到就順手清掉，
  // 不要讓一把再也用不到的金鑰繼續躺在手機裡。
  if (e.ttsKey) { delete e.ttsKey; await db.tripSecretSet(e); }
  return e;
}
export async function hasTripKey(tripId) {
  const e = await db.tripSecretGet(tripId);
  return !!(e && e.key);
}

// 地圖金鑰（Google Routes API，v1.68）的用量用**次數**算，不用美金：
// 免費額度是「每月幾千次呼叫」，換算成美金永遠顯示 $0，對使用者沒有意義。
// 每月自動歸零（ym = 'YYYY-MM'）。上限存在的理由不是省錢，是「迴圈寫錯一次
// 就可能燒掉整個月的額度」—— 這是保險絲不是預算。
export const MAPS_CAP_DEFAULT = 300;

// patch: { key?, mapsKey?, capUsd?, mapsCap? }
export async function setTripKey(tripId, patch) {
  const cur = (await db.tripSecretGet(tripId)) || { tripId, usedMicroUsd: 0 };
  await db.tripSecretSet({
    ...cur,
    tripId,
    provider: 'anthropic',
    key: patch.key !== undefined ? patch.key : (cur.key || ''),
    mapsKey: patch.mapsKey !== undefined ? patch.mapsKey : (cur.mapsKey || ''),
    capUsd: patch.capUsd !== undefined ? patch.capUsd : (cur.capUsd ?? 2),
    mapsCap: patch.mapsCap !== undefined ? patch.mapsCap : (cur.mapsCap ?? MAPS_CAP_DEFAULT),
    usedMicroUsd: cur.usedMicroUsd || 0,
    at: Date.now(),
  });
}

// 合併寫入任意欄位（地圖代理的管理碼 mapsOwner 用；js/mapsproxy.js）。
// 跟 setTripKey 一樣存在 tripSecrets：不同步、不進備份、不進邀請連結（secret-leak-test 的結構性保證照樣涵蓋）。
// 在同一個交易裡讀改寫；還沒有這一筆就建一筆。
export async function setTripSecretFields(tripId, fields) {
  const next = await db.tripSecretUpdate(tripId, (e) => { Object.assign(e, fields, { at: Date.now() }); });
  if (!next) await setTripKey(tripId, {}).then(() => db.tripSecretUpdate(tripId, (e) => { Object.assign(e, fields); }));
}

const ym = () => new Date().toISOString().slice(0, 7);

export async function getMapsKey(tripId) {
  const e = await db.tripSecretGet(tripId);
  return (e && e.mapsKey) || '';
}

// 回 { ok, used, cap }。ok=false 代表這個月用完了 —— 呼叫端要**明講**，不要靜默失敗。
export async function mapsBudget(tripId) {
  const e = await db.tripSecretGet(tripId);
  if (!e) return { ok: false, used: 0, cap: MAPS_CAP_DEFAULT, noKey: true };
  const cap = e.mapsCap ?? MAPS_CAP_DEFAULT;
  const c = e.mapsCalls && e.mapsCalls.ym === ym() ? e.mapsCalls.n : 0;
  return { ok: c < cap, used: c, cap, noKey: !e.mapsKey };
}

export async function addMapsCalls(tripId, n = 1) {
  // v1.73.1：一個交易裡讀完改完寫完，不然並發呼叫會互相蓋掉（見 db.tripSecretUpdate）
  await db.tripSecretUpdate(tripId, (e) => {
    const cur = e.mapsCalls && e.mapsCalls.ym === ym() ? e.mapsCalls.n : 0;
    e.mapsCalls = { ym: ym(), n: cur + Math.max(0, n) };
  });
}

export async function clearTripKey(tripId) { await db.tripSecretDelete(tripId); }
export async function wipeAllTripKeys() { await db.tripSecretClearAll(); }

export async function addUsage(tripId, microUsd) {
  // v1.73.1：同上。相簿頁與海報頁各有一個 Promise.all 兩路並發，
  // 以前其中一次的花費完全不入帳 —— 保險絲會比實際鬆。
  await db.tripSecretUpdate(tripId, (e) => {
    e.usedMicroUsd = (e.usedMicroUsd || 0) + Math.max(0, Math.round(microUsd || 0));
  });
}

export async function usageOf(tripId) {
  const e = await db.tripSecretGet(tripId);
  if (!e) return null;
  const capUsd = e.capUsd ?? 2;
  return {
    usedUsd: (e.usedMicroUsd || 0) / 1e6,
    capUsd,
    overCap: (e.usedMicroUsd || 0) >= capUsd * 1e6,
    hasKey: !!e.key,
    hasMaps: !!e.mapsKey,
    mapsUsed: e.mapsCalls && e.mapsCalls.ym === ym() ? e.mapsCalls.n : 0,
    mapsCap: e.mapsCap ?? MAPS_CAP_DEFAULT,
    maskedKey: e.key ? maskKey(e.key) : '',
  };
}

export function maskKey(k) {
  const s = String(k || '');
  if (s.length < 12) return '••••';
  return s.slice(0, 10) + '…' + s.slice(-4);
}
