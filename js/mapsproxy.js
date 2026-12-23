// Google 地圖經 Worker 代理（規格 docs/SPEC_Google地圖代理.md §5；Worker 那一半在 workers/worker.mjs 的 /maps/*）。
//
// 一句話：開行程者在「地圖加值」卡按「開啟」＝把這台的 Google 金鑰加密存一份到同步伺服器，全行程共用；
// 旅伴零設定，查詢經 Worker 轉給 Google，額度算在開行程者那把金鑰上。
//
// 這支只管「怎麼跟 /maps 講話、什麼情況不准講、講不通時退回什麼」。畫面在 views/*。
// **純邏輯、所有外部依賴用參數注入**（fetch、設定、行程、群組祕鑰、本機金鑰、裝置 id）：
//   scripts/mapsclienttest.mjs 在 node 裡把 fetch 直接接到真的 workers/worker.mjs，客戶端與 Worker 的契約一起驗，
//   不開瀏覽器。正式 App 用 live()（下面），它才 import store／sync／aikeys。
//
// 改動時不要弄回去的幾條（每條在測試裡都有一條會紅的斷言）：
// 1. **沒開就零請求**：判斷只靠行程上的同步旗標 `mapsShared`（＋這次畫面記住的「已經關了」），
//    不先打 /maps/status 問——旅伴的 SOS 頁多一趟往返等不起，而且「沒開時行為完全不變」是 Yolin 定的。
// 2. **只有雲端同步有代理**：單機模式、自架 LAN server 沒有 /maps（規格 §5），開關不出現、也不送。
// 3. **管理碼先落地、再上傳**：先寫進本機 tripSecrets、讀回確認，才 PUT。反過來的話 PUT 成功而本機沒存到，
//    伺服器上就留下一列誰都關不掉的孤兒（DELETE 要管理碼）。重試沿用同一個碼。
// 4. **清除順序**：先 DELETE 伺服器那一份、成功才刪本機。連不上就停在原地並講明「伺服器那份還沒刪到」。
// 5. **Google 的結果不存**：這裡不寫任何快取；只有 place ID 可以被呼叫端寫進記錄（條款）。
//    v1.112 例外（Yolin 2026-12-11 15:27 A 同意 Y4）：coords 的座標由 js/gcoords.js 存在這支手機 30 天（條款 15.3 允許），不寫進記錄、不同步。

export const PROXY_CATS = ['parking', 'convenience', 'fuel', 'hospital', 'pharmacy', 'police'];  // 對 workers/maps-upstream.mjs 的 NEARBY_TYPES
export const OWNER_OPS = new Set(['resolve', 'status']);                 // 對 worker.mjs 的 OWNER_OPS；nearby、search（v1.104 起）任何成員可用

// 退回免費資料時要講出是哪一種（規格 §5「沒開、額度用完、到期、離線」＋其他錯誤）。
// 'off'（這趟根本沒開）刻意沒有文字：沒開時畫面完全照舊，不提 Google。
export const FALLBACK_TEXT = {
  closed: '這趟的 Google 地圖共用已經關掉了，先用免費的地圖資料。',
  quota: '今天的 Google 查詢次數用完了，先用免費的地圖資料（台灣時間早上 8 點恢復）。',
  device: '這支手機今天的 Google 查詢次數用完了（每支手機每天 100 次，台灣時間早上 8 點恢復），先用免費的地圖資料。',
  // v1.135.0：這三種跟「今天用完」不同——等一下就好、或只有座標那一格滿了，所以分開講、也不把整趟標成今天不能用
  minute: 'Google 查詢太頻繁了，等一分鐘再試；先用免費的地圖資料。',
  coords: '這趟今天取 Google 座標的次數到了（台灣時間早上 8 點恢復）。',
  'google-quota': 'Google 說這把金鑰的額度到了，過一陣子再試；先用免費的地圖資料。',
  expired: '這趟的 Google 地圖共用已經到期，先用免費的地圖資料。',
  offline: '現在沒有網路，先用存在手機裡的地圖資料。',
  error: 'Google 查詢暫時不能用，先用免費的地圖資料。',
  // v1.104（旅伴也能用 Google 找景點）：這兩種只擋 search，SOS 找附近照常——所以不把整趟標成不能用
  mate: '你今天用 Google 找景點的次數用完了（旅伴每人每天 20 次），先用免費的地圖資料（台灣時間早上 8 點恢復）。',
  'search-share': '這趟今天用 Google 找景點的次數到了（留兩成給緊急求助找附近），先用免費的地圖資料（台灣時間早上 8 點恢復）。',
  // 新的 App 碰到還沒更新的同步伺服器（Worker 先部署、客戶端後推；兩邊不會同時換）
  'owner-only': '同步伺服器還沒更新，旅伴暫時不能用 Google 找景點，先用免費的地圖資料。',
};
export function fallbackNotice(reason) { return FALLBACK_TEXT[reason] || null; }

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function newOwnerCode() {
  const a = new Uint8Array(16);                                           // 128 bits → 22 字（Worker 收 22～128）
  crypto.getRandomValues(a);
  return b64url(a);
}

// 「這次畫面已知不能用」的記憶（v1.135.0；Yolin 2026-12-17：「已經9點了，但用量沒有更新」）。
// 以前是一個普通的 Map：額度用完記一次，App 沒關掉重開就永遠不再送，隔天伺服器歸零了也一樣。
// 現在額度類會過期：quota 到下一個 UTC 日（台灣早上 8 點，跟 Worker 的計數視窗同一刻）、google-quota 10 分鐘；
// closed／expired 10 分鐘（2026-12-18）：開行程者重新開之後，旅伴那台不用重開 App 就會再試一次；還是沒開就再記 10 分鐘。
const DAY_MS = 86400000;
const GOOGLE_QUOTA_MS = 10 * 60000;
const GONE_MS = 10 * 60000;
function offMap() {
  const m = new Map();                                                    // tripId → { reason, until }（until null＝不過期）
  const until = (reason) => (reason === 'quota' || reason === 'device' ? (Math.floor(Date.now() / DAY_MS) + 1) * DAY_MS
    : Date.now() + (reason === 'google-quota' ? GOOGLE_QUOTA_MS : GONE_MS));
  const get = (id) => {
    const v = m.get(id);
    if (!v) return undefined;
    if (v.until != null && Date.now() >= v.until) { m.delete(id); return undefined; }
    return v.reason;
  };
  return { get, has: (id) => get(id) !== undefined, set: (id, reason) => { m.set(id, { reason, until: until(reason) }); }, delete: (id) => m.delete(id) };
}

// deps：
//   fetch(url, init)                    —— 正式是 globalThis.fetch；測試接到 worker.fetch()
//   config() → { mode, url }            —— sync.getConfig
//   trip(tripId) → 行程記錄 | null       —— store.get
//   groupSecret(groupId) → string | ''  —— store.group(id).syncSecret
//   secrets.get(tripId) → 本機 tripSecrets 那一筆 | null
//   secrets.set(tripId, fields)         —— 合併寫入（保留其他欄位）
//   patchTrip(tripId, changes)          —— store.patch（同步旗標 mapsShared）
//   deviceId() → string
//   online() → bool                     —— navigator.onLine（拿不到就當 true）
//   timeout(ms) → AbortSignal | undefined
export function createMapsClient(deps) {
  const off = offMap();                                                   // tripId → reason：這次畫面已知不能用，不再送（額度類會過期）
  // tripId → { reason, day }：只擋 search 的三種（旅伴 20 次、這趟 search 八成、舊 Worker 不給旅伴 search）。
  // 今天（UTC 日，跟 Worker 的計數視窗同一天）這支手機不再送 search；nearby 不受影響，所以不放進 off。
  const searchStop = new Map();
  const jsKeys = new Map();                                               // tripId → 第二把金鑰字串｜進行中的 Promise（只在這次畫面）
  const utcDay = () => Math.floor(Date.now() / 86400000);
  const base = () => String((deps.config() || {}).url || '').replace(/\/$/, '');

  function ctx(tripId) {
    const c = deps.config() || {};
    if (c.mode !== 'cloud' || !c.url) return null;                        // 2. 只有雲端同步
    const t = deps.trip(tripId);
    if (!t || !t.groupId) return null;
    const secret = deps.groupSecret(t.groupId);
    if (!secret) return null;
    return { trip: t, groupId: t.groupId, secret };
  }
  const url = (c, path, tripId) => `${base()}${path}?g=${encodeURIComponent(c.groupId)}&t=${encodeURIComponent(tripId)}`;

  async function call(c, method, path, tripId, body, timeoutMs = 10000) {
    const init = { method, headers: { authorization: 'Bearer ' + c.secret }, signal: deps.timeout ? deps.timeout(timeoutMs) : undefined };
    if (body !== undefined) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    let res;
    try { res = await deps.fetch(url(c, path, tripId), init); }
    catch (e) {
      const offline = deps.online && deps.online() === false;
      return { ok: false, status: 0, reason: offline ? 'offline' : (e && e.name === 'TimeoutError' ? 'timeout' : 'network'), j: {} };
    }
    let j = {};
    try { j = await res.json(); } catch { j = {}; }
    return { ok: res.ok, status: res.status, reason: j.reason || '', message: j.message || '', j };
  }

  // 已經知道伺服器那邊沒了（被關、到期、金鑰失效）：這次畫面不再送；是開行程者這台就把同步旗標清掉，
  // 旅伴下次同步就知道。旅伴那台不改行程記錄（控制權只在開行程者）。
  async function markGone(tripId, reason) {
    off.set(tripId, reason);
    try {
      const s = await deps.secrets.get(tripId);
      const t = deps.trip(tripId);
      if (s && s.mapsOwner && t && t.mapsShared) await deps.patchTrip(tripId, { mapsShared: false });
    } catch { /* 清不掉旗標只是下次多一個 404，不影響正確性 */ }
  }

  const api = {
    // 開關會不會出現：雲端同步、有群組祕鑰
    available(tripId) { return !!ctx(tripId); },
    // 現在送不送（1. 只看旗標＋這次畫面的已知狀態，不問伺服器）
    shared(tripId) {
      const c = ctx(tripId);
      return !!(c && c.trip.mapsShared === true && !off.has(tripId));
    },
    // 這次畫面已知的不能用原因（給呼叫端顯示）；沒開＝'off'
    offReason(tripId) {
      if (off.has(tripId)) return off.get(tripId);
      return api.shared(tripId) ? null : 'off';
    },
    async isOwner(tripId) {
      const s = await deps.secrets.get(tripId);
      return !!(s && s.mapsOwner);
    },

    // 開啟（全行程共用）＝PUT。key 不給就用本機這趟的 mapsKey。
    async enable(tripId, { key, capDay } = {}) {
      const c = ctx(tripId);
      if (!c) return { ok: false, reason: 'unavailable', message: '要先開雲端同步，才能讓全行程共用。' };
      let s = (await deps.secrets.get(tripId)) || {};
      const k = String(key || s.mapsKey || '').trim();
      if (!k) return { ok: false, reason: 'nokey', message: '這台還沒有 Google 金鑰。' };
      let owner = s.mapsOwner;
      if (!owner) {
        owner = newOwnerCode();
        await deps.secrets.set(tripId, { mapsOwner: owner });             // 3. 先落地
        s = (await deps.secrets.get(tripId)) || {};
        if (s.mapsOwner !== owner) return { ok: false, reason: 'local', message: '這台手機存不了資料，沒有開成。' };
      }
      const body = { key: k, owner };
      if (capDay != null) body.capDay = capDay;
      if (c.trip.endDate) body.endDate = c.trip.endDate;
      const r = await call(c, 'PUT', '/maps/key', tripId, body, 20000);
      if (!r.ok) return { ok: false, reason: r.reason || ('http' + r.status), message: r.message || enableErr(r) };
      off.delete(tripId);
      if (key && key !== s.mapsKey) await deps.secrets.set(tripId, { mapsKey: k });
      if (c.trip.mapsShared !== true) await deps.patchTrip(tripId, { mapsShared: true });
      return { ok: true, mask: r.j.mask, capDay: r.j.capDay, expiresAt: r.j.expiresAt };
    },

    // 2026-12-11 Yolin 實機：建好行程自動開共用時出現「沒有開成（404）」——伺服器上還沒有這個群組／這趟行程
    // （剛建的行程還在推上同步伺服器的路上）。這裡先把同步推一次再開；伺服器還不認得就等一下重推重開，最多 3 次。
    // 只對「伺服器還沒有」（404：沒有 reason、或 reason＝trip）重試；金鑰被拒、額度、連不上都照實回，不重試。
    async enableSynced(tripId, opts = {}) {
      let r = null;
      for (let i = 0; i < 3; i++) {
        if (deps.flush) { try { await deps.flush(); } catch { /* 推不上去就讓 enable 自己講原因 */ } }
        r = await api.enable(tripId, opts);
        if (r.ok || !(r.reason === 'trip' || r.reason === 'http404')) return r;
        if (i < 2 && deps.sleep) await deps.sleep(1200 * (i + 1));   // 最後一次失敗就不用再等
      }
      return r;
    },

    // 關閉＝帶管理碼的 DELETE。成功（含「本來就沒有」）才清旗標。
    async disable(tripId) {
      const c = ctx(tripId);
      const s = (await deps.secrets.get(tripId)) || {};
      if (!s.mapsOwner) return { ok: false, reason: 'not-owner', message: '只有開啟的那台手機能關閉。' };
      if (!c) {
        // 同步被關掉了：連不到伺服器，照實講，不假裝關了
        return { ok: false, reason: 'unavailable', message: '現在沒有連著同步伺服器，伺服器上那一份還沒刪到。' };
      }
      const r = await call(c, 'DELETE', '/maps/key', tripId, { owner: s.mapsOwner });
      if (!r.ok) {
        return { ok: false, reason: r.reason || ('http' + r.status),
          message: r.status === 0 ? '連不上同步伺服器，伺服器上那一份還沒刪到。' : (r.message || `關閉失敗（${r.status}）`) };
      }
      off.set(tripId, 'closed');
      const t = deps.trip(tripId);
      if (t && t.mapsShared) await deps.patchTrip(tripId, { mapsShared: false });
      jsKeys.delete(tripId);
      try { await deps.secrets.set(tripId, { mapsJsMask: '' }); } catch { /* 只是設定卡上的遮罩 */ }   // 伺服器那邊第二把已跟著刪
      return { ok: true, removed: !!r.j.removed };
    },

    async setCap(tripId, capDay) {
      const c = ctx(tripId);
      const s = (await deps.secrets.get(tripId)) || {};
      if (!c || !s.mapsOwner) return { ok: false, reason: 'not-owner' };
      const r = await call(c, 'PATCH', '/maps/key', tripId, { owner: s.mapsOwner, capDay });
      if (r.ok && off.get(tripId) === 'quota') off.delete(tripId);            // 剛調高上限：不用等到明天
      return r.ok ? { ok: true, capDay: r.j.capDay } : { ok: false, reason: r.reason || ('http' + r.status), message: r.message };
    },

    // 伺服器那一份的狀態（開行程者的卡上用）。這個會送請求，只給開行程者在設定卡上按出來時用。
    async serverStatus(tripId) {
      const c = ctx(tripId);
      if (!c) return { ok: false, reason: 'unavailable' };
      const r = await call(c, 'GET', '/maps/status', tripId);
      return r.ok ? { ok: true, ...r.j } : { ok: false, reason: r.reason || (r.status ? 'error' : 'offline') };
    },

    // 查詢。回 { ok:true, results, src:'google' } 或 { ok:false, reason }，reason ∈ off | closed | expired | quota | google-quota | minute | coords | legs | shapes | mate | search-share | offline | error | owner-only
    async query(tripId, op, args, { timeoutMs = 10000 } = {}) {
      if (!api.shared(tripId)) return { ok: false, reason: off.get(tripId) || 'off' };   // 1. 零請求
      // recommend（v1.108）跟 search 同一組額度（旅伴 20 次、這趟八成都是兩者合計）：今天已知會被擋就兩種都不送
      if (op === 'search' || op === 'recommend') {
        const st = searchStop.get(tripId);
        if (st && st.day === utcDay()) return { ok: false, reason: st.reason };            // 今天已知會被擋：零請求
      }
      const c = ctx(tripId);
      const body = { op, args, deviceId: deps.deviceId() };
      const s = await deps.secrets.get(tripId);
      if (OWNER_OPS.has(op) && (!s || !s.mapsOwner)) return { ok: false, reason: 'owner-only' };   // 旅伴那台不送注定被擋的請求
      // 開行程者這台的 search 也帶管理碼：Worker 才知道不算旅伴的每人 20 次；nearby 也帶（v1.135.0：不算每支手機每天那一層）
      if (s && s.mapsOwner && ((OWNER_OPS.has(op) || op === 'search' || op === 'recommend') || op === 'nearby')) body.owner = s.mapsOwner;
      const r = await call(c, 'POST', '/maps/q', tripId, body, timeoutMs);
      if (r.ok) return { ok: true, src: 'google', results: Array.isArray(r.j.results) ? r.j.results : [], ...(op === 'legs' ? { leg: r.j.leg || null } : {}) };
      const reason = await classify(tripId, r);
      if ((op === 'search' || op === 'recommend') && (reason === 'mate' || reason === 'search-share' || reason === 'owner-only')) searchStop.set(tripId, { reason, day: utcDay() });
      return { ok: false, reason, message: r.message };
    },

    nearby(tripId, cat, lat, lng, { radius, max, timeoutMs } = {}) {
      if (!PROXY_CATS.includes(cat)) return Promise.resolve({ ok: false, reason: 'off' });   // 廁所之類：零請求
      return api.query(tripId, 'nearby', { cat, lat, lng, radius, max }, { timeoutMs });
    },
    resolve(tripId, names) { return api.query(tripId, 'resolve', { names }); },
    status(tripId, ids) { return api.query(tripId, 'status', { ids }); },
    search(tripId, q, near) { return api.query(tripId, 'search', near ? { q, lat: near.lat, lng: near.lng } : { q }); },
    // 推薦景點（v1.108）：cat ∈ sight｜food｜cafe｜shop；中心是行程裡一站的座標（Nominatim 來的，不是 Google 的）
    recommend(tripId, cat, lat, lng) { return api.query(tripId, 'recommend', { cat, lat, lng }); },

    // ---- v1.112 第二把金鑰（畫 Google 地圖用；SPEC_Google地圖全面化 第二版，Yolin 2026-12-11 15:27 A 同意）----
    // 拿：任何成員。這次畫面記住（不寫 localStorage、IndexedDB）——下次開 App 重拿。沒開共用＝零請求。
    // 回 { ok:true, key } 或 { ok:false, reason }，reason ∈ off | nojs | expired | closed | offline | error
    async jsKey(tripId) {
      if (!api.shared(tripId)) return { ok: false, reason: off.get(tripId) || 'off' };
      const hit = jsKeys.get(tripId);
      if (hit) return hit.then ? hit : { ok: true, key: hit };
      const p = (async () => {
        const c = ctx(tripId);
        const r = await call(c, 'GET', '/maps/jskey', tripId);
        if (r.ok && typeof r.j.key === 'string' && r.j.key) { jsKeys.set(tripId, r.j.key); return { ok: true, key: r.j.key }; }
        jsKeys.delete(tripId);
        if (r.status === 404 && r.reason === 'nojs') return { ok: false, reason: 'nojs' };
        if (r.status === 0) return { ok: false, reason: r.reason === 'offline' ? 'offline' : 'error' };
        return { ok: false, reason: await classify(tripId, r) };
      })();
      jsKeys.set(tripId, p);
      return p;
    },
    // 存／拿掉：只有開行程者這台（帶管理碼）
    async setJsKey(tripId, key) {
      const c = ctx(tripId);
      const s = (await deps.secrets.get(tripId)) || {};
      if (!c || !s.mapsOwner) return { ok: false, reason: 'not-owner', message: '只有開啟共用的那台手機能設定。' };
      const r = await call(c, 'PUT', '/maps/jskey', tripId, { key: String(key || '').trim(), owner: s.mapsOwner });
      jsKeys.delete(tripId);
      return r.ok ? { ok: true, jsMask: r.j.jsMask } : { ok: false, reason: r.reason || ('http' + r.status), message: r.message || (r.status === 0 ? '連不上同步伺服器，沒有存成。' : `沒有存成（${r.status}）。`) };
    },
    async clearJsKey(tripId) {
      const c = ctx(tripId);
      const s = (await deps.secrets.get(tripId)) || {};
      if (!c || !s.mapsOwner) return { ok: false, reason: 'not-owner', message: '只有開啟共用的那台手機能拿掉。' };
      const r = await call(c, 'DELETE', '/maps/jskey', tripId, { owner: s.mapsOwner });
      jsKeys.delete(tripId);
      return r.ok ? { ok: true } : { ok: false, reason: r.reason || ('http' + r.status), message: r.message || `沒有拿掉（${r.status}）。` };
    },
    // place ID → 座標（每次最多 20 個；呼叫端自己分批、自己存本機 30 天：js/gcoords.js）
    coords(tripId, ids) { return api.query(tripId, 'coords', { ids }); },
    // v1.113 交通時間（Yolin 12-11 C5）：一段＝前一站、這一站的 Google place ID；depart＝當天預定出發的 ISO 時刻（沒有就不帶）
    legs(tripId, from, to, depart) { return api.query(tripId, 'legs', depart ? { from, to, depart } : { from, to }); },
    // v1.148.0 路線圖沿著路的線：list＝[{ from, to（Google place ID）, mode: 'walk'｜'drive'｜'rail' }]，一次最多 10 段；怎麼存、存多久見 js/legshape.js
    shapes(tripId, list) { return api.query(tripId, 'shapes', { legs: list }, { timeoutMs: 20000 }); },

    // 4. 清除順序。what：'maps'（只清 Google 金鑰）或 'all'（整筆，例如 Claude 卡的清除、刪行程）。
    // 回 { ok:true } 或 { ok:false, serverLeft:true, message }——後者本機什麼都沒動。
    async clearLocal(tripId, what = 'maps', { removeLocal } = {}) {
      const s = await deps.secrets.get(tripId);
      if (s && s.mapsOwner) {
        const d = await api.disable(tripId);
        if (!d.ok) return { ok: false, serverLeft: true, message: d.message };
      }
      if (what === 'all') await removeLocal(tripId);
      else await deps.secrets.set(tripId, { mapsKey: '', mapsOwner: '', mapsJsMask: '' });
      return { ok: true };
    },

    _off: off,                                                            // 測試看得到這次畫面的狀態
    _searchStop: searchStop,
    _jsKeys: jsKeys,
  };

  async function classify(tripId, r) {
    if (r.status === 0) return r.reason === 'offline' ? 'offline' : 'error';
    if (r.status === 404 && r.reason === 'off') { await markGone(tripId, 'closed'); return 'closed'; }
    if (r.status === 410 && r.reason === 'expired') { await markGone(tripId, 'expired'); return 'expired'; }
    if (r.status === 410 && r.reason === 'invalid') { await markGone(tripId, 'closed'); return 'closed'; }
    // 只擋 search 的兩種（旅伴自己的 20 次、這趟 search 的八成）：這次畫面不把整趟標成不能用，SOS 找附近照常送
    if (r.status === 429 && (r.reason === 'mate' || r.reason === 'search-share')) return r.reason;
    // v1.113：交通時間自己的每天上限到了——只停自動查交通時間，不把整趟標成不能用（找景點、SOS 照常）
    if (r.status === 429 && r.reason === 'legs') return 'legs';
    // v1.135.0：座標也有自己的一格（Worker 的 mapscoord），滿了只影響還沒取過座標的地圖
    if (r.status === 429 && r.reason === 'coords') return 'coords';
    // v1.148.0：路線形狀也自成一格，滿了只是那幾段畫直連線
    if (r.status === 429 && r.reason === 'shapes') return 'shapes';
    // 每分鐘那兩層：等一下就好，不記
    if (r.status === 429 && (r.reason === 'minute' || r.reason === 'jskey')) return 'minute';
    if (r.status === 429 && r.reason === 'google-quota') { off.set(tripId, 'google-quota'); return 'google-quota'; }
    // 只有這支手機用完：講清楚，別讓人以為整趟（旅伴也）不能用了
    if (r.status === 429 && r.reason === 'device') { off.set(tripId, 'device'); return 'device'; }
    if (r.status === 429) { off.set(tripId, 'quota'); return 'quota'; }
    if (r.status === 403 && r.reason === 'owner-only') return 'owner-only';
    return 'error';                                                       // 502／503／504／其他：第五種，不冒充上面四種
  }
  return api;
}

// P2：預計抵達的時刻有沒有營業。periods 是 Worker status 回的 hours.periods（Google 的格式：day 0＝星期日）。
// 回 true／false；沒有營業時間資料回 null（不裝懂）。跨午夜的時段（close 在隔天）照算；只有 open、沒有 close＝24 小時。
export function openAt(periods, weekday, minute) {
  if (!Array.isArray(periods) || !periods.length) return null;
  const W = 7 * 1440;
  const t = weekday * 1440 + minute;
  for (const p of periods) {
    if (!p || !p.open) continue;
    if (!p.close) return true;
    const s = p.open.day * 1440 + p.open.hour * 60 + (p.open.minute || 0);
    let e = p.close.day * 1440 + p.close.hour * 60 + (p.close.minute || 0);
    if (e <= s) e += W;
    if ((t >= s && t < e) || (t + W >= s && t + W < e)) return true;
  }
  return false;
}

// P1：候選裡預選評論數最多的（同名分身取最熱門那一個；規格 §5）。沒有候選回 null。
export function pickDefault(candidates) {
  const c = (Array.isArray(candidates) ? candidates : []).filter((x) => x && x.placeId);
  if (!c.length) return null;
  return c.reduce((a, b) => ((b.reviews || 0) > (a.reviews || 0) ? b : a));
}

function enableErr(r) {
  if (r.status === 0) return '連不上同步伺服器，沒有開成。';
  if (r.reason === 'invalid') return 'Google 說這把金鑰無效，沒有開成。';
  if (r.reason === 'denied') return 'Google 拒絕了這把金鑰（常見原因：鎖了「HTTP 參照網址」、或沒啟用 Places API (New)），沒有開成。';
  if (r.reason === 'quota') return 'Google 說這把金鑰的額度用完了，沒有開成。';
  if (r.status === 429) return '操作太頻繁，等一分鐘再試。';
  // 404 沒帶 reason＝伺服器還不認得這個群組（剛建好、還沒推上去）：講人話，不丟數字
  if (r.reason === 'trip' || r.status === 404) return '這趟還沒同步到伺服器，等一下到找景點會自動再開。';
  return `沒有開成（${r.status}）。`;
}

// ---------- 正式 App 用的那一份 ----------
// 整個 App 只有一份。記的是 Promise，不是做好的那一份（v1.148.0）：行程頁每一天的地圖同時來要，等到做好才記的話
// 每張地圖各做一份、各自去拿一次畫地圖的金鑰——11 天的行程打開一次就 12 個請求，而那個端點整組家人每分鐘只給 30 個
let _live = null;
export function live() {
  if (!_live) { _live = makeLive(); _live.catch(() => { _live = null; }); }
  return _live;
}
async function makeLive() {
  const [store, sync, aikeys, ids] = await Promise.all([
    import('./store.js'), import('./sync.js'), import('./aikeys.js'), import('./ids.js')]);
  return createMapsClient({
    fetch: (u, i) => fetch(u, i),
    config: () => sync.getConfig(),
    trip: (id) => store.get(id),
    groupSecret: (gid) => { const g = store.group(gid); return (g && g.syncSecret) || ''; },
    secrets: { get: (id) => aikeys.getTripKey(id), set: (id, f) => aikeys.setTripSecretFields(id, f) },
    patchTrip: (id, ch) => store.patch(id, ch),
    deviceId: () => ids.deviceId(),
    online: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    timeout: (ms) => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined),
    flush: async () => (await import('./outbox.js')).drain({ force: true }),
    sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
  });
}
