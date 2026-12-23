// TripQuest 同步 Worker —— Cloudflare Workers + D1 + R2
//
// 端點（都需要 ?g=<groupId> 與 Authorization: Bearer <groupSecret>，除了 /health）：
//   GET  /health                      { ok:true }
//   POST /push        {records:[...]}  合併中繼資料，回傳新的伺服器序號 { seq, wrote }
//   GET  /pull?since=<seq>             回傳 seq > since 的記錄 { records, seq, more }
//   HEAD /blob/<hash>                  200 存在 / 404 不存在（PUT 前先問，避免重傳）
//   GET  /blob/<hash>                  下載照片
//   PUT  /blob/<hash>   <binary>       上傳照片（<= MAX_BLOB_BYTES）
//   PUT    /album/<albumId>  {html,hashes,title}   發布公開相簿
//   DELETE /album/<albumId>                        收回公開相簿
//
// 公開端點（不需要祕鑰 —— 網址本身就是憑證）：
//   GET /a/<albumId>                 相簿頁（送嚴格 CSP，完全不准腳本）
//   GET /a/<albumId>/p/<hash>        相簿裡的照片（清單裡沒有的一律不給）
//
// 安全模型：群組由 groupId + 128-bit 祕鑰識別。第一次 push 建立群組並綁定祕鑰；
// 之後所有請求的祕鑰必須相符。每個群組的資料互相隔離。
//
// 合併規則：submission / reaction / comment / memberClaim 只新增（already-exists 就跳過）；
// 其餘中繼資料用「後寫入者勝（updatedAt，deviceId 決勝）＋ 墓碑」。

// 這個 Worker 主要做同步（/health /push /pull /blob）。
// AI（Anthropic）不經 Worker —— 每個行程由建立者在 App 內輸入自己的金鑰，瀏覽器直連供應商。
//
// **例外：Google 地圖代理（/maps/*，規格 docs/SPEC_Google地圖代理.md）。** 開行程者在「地圖加值」卡上
// 為這趟親手「開啟」時（全行程共用，一個動作），App 把他的 Google 金鑰交給這裡，用 MAPS_KEK（wrangler secret）以
// AES-GCM 加密存進 D1 的 maps_keys 表（不放 records，/pull 結構上讀不到）；旅伴只能經固定的幾個操作
// 查 Google，拿不到金鑰本身。控制權只在開行程者（持管理碼者；Yolin 2026-12-09 14:41）。端點：
//   PUT    /maps/key?t=<tripId>   {key, owner, capDay, endDate}   存（已有列要管理碼對得上，否則 409）
//   PATCH  /maps/key?t=           {owner, capDay?, endDate?}       只改上限／到期（要管理碼）
//   DELETE /maps/key?t=           {owner}                          關閉（要管理碼）
//   GET    /maps/status?t=                                         { on, mask, usedToday, capDay, expiresAt, js }
//   PUT    /maps/jskey?t=         {key, owner}                     v1.112：第二把（畫地圖用）金鑰（要管理碼、要先開代理）
//   DELETE /maps/jskey?t=         {owner}                          拿掉第二把（要管理碼）
//   GET    /maps/jskey?t=                                          任何成員：回第二把金鑰（瀏覽器載 Google 地圖要用）
//   POST   /maps/q?t=             {op, args, deviceId, owner?}     固定操作的代理：nearby 任何成員；
//                                                                 resolve／status／search 要管理碼
// 都只收 Bearer 祕鑰、先驗群組、**不建立群組**、驗證通過後才寫計數；計數出錯一律擋下。

import { mergeRecord, sanitizeF, APPEND_ONLY, TRACKED } from '../js/merge.js';
import { UPSTREAM, NEARBY_TYPES, RECOMMEND_TYPES } from './maps-upstream.mjs';
// 需要讀 json 才能逐欄合併的型別——從 merge.js 生成，不要手抄一份（會漂移；
// 而且所有本機測試都跑 LAN server，只有正式 Worker 會用到這份清單，漂了測不出來）
const TRACKED_SQL = Object.keys(TRACKED).map((t) => `'${t}'`).join(',');
import { inviteSummary } from '../js/invite.js';
const PULL_LIMIT = 500;

// ---------- 限流（v1.65）----------
// key 用「群組祕鑰的雜湊」而不是 IP：一家人出遊時同一個 Wi-Fi、同一個 IP，
// 用 IP 會把全家算成一個人；用群組則是「每個家庭各自一份額度」。
// 雜湊而不是原文：不要把祕鑰送進 Cloudflare 的限流基礎設施。
async function rlKey(secret) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('rl:' + secret));
  return [...new Uint8Array(buf).slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// 超過額度就回 429 並講清楚 —— 不要靜默失敗，客戶端才知道是「太頻繁」不是「壞掉了」。
//
// 用 D1 自己數，不用 Cloudflare 的 Rate Limiting 綁定：實測那個綁定在這個帳號/方案上
// **完全不計數**（連續 40 次以上呼叫、額度設 5／10 秒，每次都回 success:true）。
// 官方文件也自承它「不是精確的計數系統、只適合當寬鬆的過濾器」。
// 固定視窗就夠了（我們要擋的是失控迴圈與掃描器，不是精算），一次請求一筆 D1 寫入，
// 家庭規模一天幾百筆，離免費額度（每日 10 萬次寫入）很遠。
const LIMITS = {
  blob:  { limit: 200, period: 60 },   // 189 張照片＝378 個檔案的爆量約 2 分鐘傳完
  push:  { limit: 30,  period: 60 },   // 正常是 20 秒一次
  resolve: { limit: 5, period: 10 },   // 每次會對 Google 發最多 5 個請求
  newgroup: { limit: 3, period: 60 },  // 一家人一年建幾趟旅程
  // 地圖代理（規格 §4.3）。這幾種**不走 limited()**（那個是計數壞掉就放行），走下面的 mapsBump()：
  // 計數出錯就擋下。列在這裡是為了讓 sweepRateLimits 照各自的 period 清得到。
  mapsput: { limit: 3, period: 60 },       // PUT /maps/key：每群組每分鐘 3 次（每次會打一次 Google 測金鑰）
  // v1.135.0（Yolin 2026-12-17「每日地圖用量請提高」）：每分鐘 20 → 60（開行程頁會連續取座標、查交通時間，20 很容易撞到）；
  // 每支裝置 50 → 100，而且**開行程者不算這一層**（配地點一次就 20 個，50 次兩下就沒了；他有整趟的上限管著）。
  mapsmin: { limit: 60, period: 60 },      // 這趟每分鐘 60 次查詢
  mapsdev: { limit: 100, period: 86400 },  // 旅伴每支裝置每天 100 次上游請求（deviceId 可偽造，真的上限是下面那層）
  mapsday: { limit: 200, period: 86400 },  // 這趟每天：上限是那一列的 cap_day（10～1000，預設 300），這裡的 200 只是 LIMITS 表的佔位（實際上限照那一列）
  // v1.135.0 畫路線圖的座標（coords）另外計數、不吃 mapsdev／mapsday：Place Details Essentials 每月前 10,000 次免費
  // （2026-12-17 讀官方價目頁），跟配地點、找景點（Enterprise，每月前 1,000 次）不是同一級；300 × 30 天＝9,000。
  mapscoord: { limit: 300, period: 86400 },
  // v1.104「旅伴也能用」（SPEC_簡化排行程 §0-3、§13-2）：
  mapsmate: { limit: 20, period: 86400 },  // 旅伴（沒帶對管理碼）的 search，每支裝置每天 20 次；開行程者不算這一層
  mapssearch: { limit: 80, period: 86400 }, // 這趟的 search（開行程者＋旅伴）每天最多用到 cap_day 的八成（無條件捨去），留兩成給 SOS 找附近；80 只是佔位
  // v1.112：GET /maps/jskey（不打 Google，只防掃描）每群組每分鐘 30 次；PUT /maps/jskey 每群組每分鐘 3 次
  mapsjsk: { limit: 30, period: 60 },
  mapsjsput: { limit: 3, period: 60 },
  // v1.113 交通時間（legs，每段 3 次上游）：另外計數、不吃 mapsdev／mapsday——每段只查一次、存約值（Yolin 12-11 C5），
  // 一趟 25 站約 70 次；跟搜尋共用每天 100 會把搜尋擠掉（投票 Q5 指出）。這趟每天 300 次上游＝100 段，裝置不另設（同一趟的上限就是天花板）。
  mapslegs: { limit: 300, period: 86400 },
  // v1.148.0 路線圖沿著路畫的線（shapes，每段 1 次上游＝Compute Routes Essentials）：同樣自成一格。形狀只存在各自的手機、30 天，
  // 一趟 40 段、六支手機各看一遍約 240 次；滿了的那幾段照舊畫直連線。
  mapsshape: { limit: 300, period: 86400 },
};

async function limited(env, kind, who) {
  const cfg = LIMITS[kind];
  if (!cfg || !env.DB) return null;
  const win = Math.floor(Date.now() / (cfg.period * 1000));
  let n = 0;
  try {
    const row = await env.DB.prepare(
      `INSERT INTO rl (k, n, win) VALUES (?1, 1, ?2)
       ON CONFLICT(k) DO UPDATE SET
         n = CASE WHEN rl.win <> ?2 THEN 1 ELSE rl.n + 1 END,
         win = ?2
       RETURNING n`
    ).bind(kind + ':' + who, win).first();
    n = Number(row && row.n) || 0;
  } catch { return null; }             // 計數本身壞掉不能擋住正常使用
  if (n <= cfg.limit) return null;
  const res = json({ error: 'rate limited', message: '同步太頻繁，請等一下再試。' }, 429);
  res.headers.set('retry-after', String(cfg.period));
  return res;
}

// 上傳的「照片」只准是圖片（v1.64 健檢）。原本原樣沿用上傳者指定的 content-type：
// 持祕鑰的成員可以放一個 text/html 的「照片」，再發布公開相簿 —— 那個網址就會在
// workers.dev 網域上以 HTML 執行，繞過相簿頁的 script-src 'none'。
const IMG_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif', 'image/avif']);
const safeImgType = (t) => (IMG_TYPES.has(String(t || '').toLowerCase().split(';')[0].trim()) ? String(t) : 'image/jpeg');

// 位置的保留期限（v1.60）。客戶端會自己過期，但「最後一台裝置再也沒開 App」時
// 那筆座標會永遠留在 D1 —— 所以伺服器端也要有一道。
// 刻意**不是 DELETE**：客戶端的同步游標是 seq，直接刪列的話已經拉過的手機永遠
// 不會知道，本機副本反而留著。改寫成「無座標墓碑」並佔新 seq，才會傳播出去。
const POS_TTL_MS = 48 * 3600 * 1000;

// 順手清掉過期的限流計數列（不清的話 rl 表會一直長）。
//
// v1.73.2 修單位：`win` 是**視窗編號** = floor(now / (period*1000))，而每一種 kind
// 的 period 不同（60 秒 vs 10 秒），所以不同 kind 的 win 根本不在同一個尺度上，
// 一個門檻值不可能同時對。以前寫成 floor((now - 1天) / 1000) ≈ 1.8e12 —— 那個值
// 比任何 win 都大，等於每天把整張表刪光。今天是 fail-open（視窗最長 60 秒，跑 cron
// 的時候本來就全過期了）所以行為上無害，但註解說的不是它在做的事，日後有人把
// cron 改密一點就會誤刪活著的計數器。
async function sweepRateLimits(env) {
  for (const [kind, cfg] of Object.entries(LIMITS)) {
    const oldWin = Math.floor((Date.now() - 86400000) / (cfg.period * 1000));
    try {
      await env.DB.prepare('DELETE FROM rl WHERE k LIKE ?1 AND win < ?2').bind(kind + ':%', oldWin).run();
    } catch { /* noop */ }
  }
}

async function sweepPositions(env) {
  const cutoff = Date.now() - POS_TTL_MS;
  const rs = await env.DB.prepare(
    // 只挑「還帶著座標」的：改寫後的乾淨墓碑 updated_at 會變成當下，48 小時後又落回
    // 這個條件，累積多了會把真正該清的擠出 LIMIT（v1.64 健檢）。
    `SELECT group_id, id, json FROM records
      WHERE type = 'memberPos' AND updated_at < ? AND json LIKE '%"lat":%'
      ORDER BY updated_at LIMIT 200`
  ).bind(cutoff).all();
  const rows = rs.results || [];
  let cleaned = 0;
  for (const row of rows) {
    let rec = null;
    try { rec = JSON.parse(row.json); } catch { rec = null; }
    if (!rec) continue;
    if (rec.deleted && rec.lat == null) continue;              // 已經是乾淨墓碑
    const tomb = { id: rec.id, type: 'memberPos', tripId: rec.tripId || null,
      memberId: rec.memberId || null, deleted: true,
      deviceId: rec.deviceId || null, createdAt: rec.createdAt || null, updatedAt: Date.now() };
    const g = await env.DB.prepare('UPDATE groups SET seq = seq + 1 WHERE id = ? RETURNING seq').bind(row.group_id).first();
    await env.DB.prepare(
      `UPDATE records SET seq = ?, updated_at = ?, json = ? WHERE group_id = ? AND id = ?`
    ).bind(Number(g && g.seq), tomb.updatedAt, JSON.stringify(tomb), row.group_id, row.id).run();
    cleaned++;
  }
  return cleaned;
}

export default {
  // 每天清一次過期位置（wrangler.toml 的 triggers）
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sweepPositions(env).catch((e) => console.error('sweepPositions', e)));
    ctx.waitUntil(sweepRateLimits(env));
    ctx.waitUntil(sweepMapsKeys(env).catch(() => console.error('sweepMapsKeys failed')));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    if (path === '/health') return json({ ok: true, ts: Date.now() });

    // 內建配樂（公開授權內容：CC0/PD/CC BY，見 repo 的 MUSIC_LICENSES.md）。
    // 只開 GET/HEAD、檔名白名單格式、固定前綴 music/v1/ —— 沒有列舉、沒有上傳，
    // 不會變成任意存取 bucket 的破口。檔名即版本（內容不變），給長快取。
    const mus = path.match(/^\/music\/([a-z0-9-]{1,40}\.mp3)$/);
    if (mus) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'method' }, 405);
      const obj = await env.PHOTOS.get('music/v1/' + mus[1]);
      if (!obj) return new Response('not found', { status: 404 });
      return cors(new Response(request.method === 'HEAD' ? null : obj.body, {
        headers: {
          'content-type': 'audio/mpeg',
          'content-length': String(obj.size),
          'cache-control': 'public, max-age=31536000, immutable',
        },
      }));
    }

    // 公開相簿：唯一不需要祕鑰的路徑（網址本身就是憑證，albumId 是 128-bit 亂數）
    const pub = path.match(/^\/a\/([a-f0-9]{24,64})(?:\/p\/([a-f0-9]{16,64}))?$/);
    if (pub) {
      try { return await handlePublicAlbum(env, pub[1], pub[2] || null); }
      catch (e) { return new Response('相簿讀取失敗：' + String(e && e.message || e), { status: 500 }); }
    }

    // 地圖短網址解析（v1.61）。Google 的 maps.app.goo.gl 短網址本身不含座標，
    // 要跟隨轉址才拿得到；瀏覽器端直接 fetch 會被 CORS 擋，所以借道這裡。
    if (path === '/resolve' && (request.method === 'GET' || request.method === 'HEAD')) {
      // 這個端點沒有祕鑰可用（單機模式的使用者也要能貼連結），只好用來源 IP。
      // 它每次會對 Google 發最多 5 個請求，被濫用會讓我們的出口 IP 被 Google 擋掉，
      // 那樣「貼地圖短網址」對所有人都會失效。
      const ipKey = request.headers.get('cf-connecting-ip') || 'anon';
      const rl = await limited(env, 'resolve', ipKey);
      if (rl) return rl;
      return handleResolve(request, url);
    }

    const groupId = url.searchParams.get('g');
    const secret = bearer(request) || url.searchParams.get('s');
    if (!groupId || !secret) return json({ error: 'missing group or secret' }, 400);
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(groupId)) return json({ error: 'bad group id' }, 400);

    try {
      // 限流：key 依群組祕鑰（見 rlKey 的說明）。讀取（pull/HEAD）不限，
      // 只擋會寫入或會花錢的：上傳照片、推記錄、建新群組。
      // v1.73.2：限流的 key 以前一律是「請求方自己指定的祕鑰」的雜湊，而這是在
      // **驗證之前**。祕鑰對不上時，攻擊者每換一把就拿到一個全新的計數器 ——
      // 擋不到掃描，而且**每一次未驗證的請求都是一筆 D1 寫入**。Workers 免費方案
      // 每天 10 萬請求，剛好等於 D1 每日的寫入上限；2026-09 起 D1 超額不再只是
      // 告警而是直接讓查詢回錯誤，所以一次掃描就可能讓這家人當天同步不了。
      //
      // 修法：先讀一次群組列（POST/PUT 本來就要讀），祕鑰對得上才用祕鑰當 key
      // （維持「每個家庭各自一份額度」的原意），對不上就退回 IP。
      // 地圖代理要在下面「POST/PUT 先讀群組、不存在就記 newgroup」那段**之前**分流：
      // /maps/* 一律不建群組，未驗證的請求也不准碰任何計數（規格 §4.2，投票三票都點名）。
      if (path === '/maps' || path.startsWith('/maps/')) return await handleMaps(request, env, url, path, groupId);

      const ip = request.headers.get('cf-connecting-ip') || 'anon';
      const writes = request.method === 'POST' || request.method === 'PUT';
      let row = null;
      if (writes) {
        row = await env.DB.prepare('SELECT secret FROM groups WHERE id = ?').bind(groupId).first();
        // 建新群組用 IP 當 key —— 這時候祕鑰是請求方自己指定的，拿它當 key 等於沒擋
        if (!row) {
          const rl = await limited(env, 'newgroup', ip);
          if (rl) return rl;
        }
      }
      const known = !!(row && timingSafeEqual(row.secret, secret));
      const rk = known ? await rlKey(secret) : 'ip:' + ip;
      if (path === '/push' && request.method === 'POST') {
        const rl = await limited(env, 'push', rk);
        if (rl) return rl;
      }
      if (path.startsWith('/blob/') && request.method === 'PUT') {
        const rl = await limited(env, 'blob', rk);
        if (rl) return rl;
      }

      const blobMatch = path.match(/^\/blob\/([a-f0-9]{16,64})$/);
      if (blobMatch) return handleBlob(request, env, url, groupId, secret, blobMatch[1]);
      if (path === '/push' && request.method === 'POST') return handlePush(request, env, groupId, secret);
      if (path === '/pull') return handlePull(env, url, groupId, secret);
      if (path === '/invite' && request.method === 'GET') return handleInvite(request, env, url, groupId);
      const albumMatch = path.match(/^\/album\/([a-f0-9]{24,64})$/);
      if (albumMatch) return handleAlbum(request, env, groupId, secret, albumMatch[1]);
      return json({ error: 'not found' }, 404);
    } catch (e) {
      // 例外訊息可能帶著金鑰（例如上游錯誤原文被包進 Error）——先洗再回（規格 §4.2）
      return json({ error: scrubKeys(String(e && e.message || e)) }, 500);
    }
  },
};

// ---------- 群組驗證 ----------
async function authGroup(env, groupId, secret, { createIfMissing = false } = {}) {
  const row = await env.DB.prepare('SELECT id, secret, seq FROM groups WHERE id = ?').bind(groupId).first();
  if (row) {
    if (!timingSafeEqual(row.secret, secret)) return { error: json({ error: 'forbidden' }, 403) };
    return { group: row };
  }
  if (!createIfMissing) return { error: json({ error: 'unknown group' }, 404) };
  // v1.58 起新群組的祕鑰是 base64url 22 字；既有 hex 祕鑰是這個字元集的子集，照舊可用
  if (!/^[A-Za-z0-9_-]{22,64}$/.test(secret)) return { error: json({ error: 'weak secret' }, 400) };
  await env.DB.prepare('INSERT INTO groups (id, secret, seq, created_at) VALUES (?, ?, 0, ?)')
    .bind(groupId, secret, Date.now()).run();
  return { group: { id: groupId, secret, seq: 0 } };
}

// ---------- /push ----------
// 一批最多 80 筆（js/outbox.js 的 CHUNK），一筆記錄實測 1–2 KB，
// 照片是走 /blob/ 不走這裡。2 MB 是十倍餘裕。
const MAX_PUSH_BYTES = 2_000_000;

async function handlePush(request, env, groupId, secret) {
  // v1.73.2：先擋大小、再驗身分、最後才解析。以前是「無上限解析 → 才驗身分」，
  // 等於任何拿得到網址的人都能讓我們花 CPU 解析任意大的 JSON。
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_PUSH_BYTES) return json({ error: 'too large' }, 413);
  const { error } = await authGroup(env, groupId, secret, { createIfMissing: true });
  if (error) return error;
  const body = await request.json().catch(() => ({}));
  const records = Array.isArray(body.records) ? body.records : [];

  // 撈出這批 id 目前的狀態。D1 一條敘述最多約 100 個綁定參數（含 groupId 這個），
  // 超過的話這條查詢會讓整個 Worker 直接被平台中止（不是普通的 JS 例外，try/catch
  // 接不住，使用者那端只會看到一個沒有 CORS 標頭的錯誤頁）。這裡一批最多帶 99 個
  // id（+1 個 groupId＝100，貼著上限但不超過）。
  // v1.56 欄位級合併：追蹤型別（spot/trip/quest）要讀 json 才能逐組合併；其他型別只讀 meta。
  const ids = [...new Set(records.map((r) => r && r.id).filter(Boolean))];
  const ID_CHUNK = 99;
  const loadExisting = async () => {
    const existing = new Map();
    for (let i = 0; i < ids.length; i += ID_CHUNK) {
      const chunk = ids.slice(i, i + ID_CHUNK);
      const rs = await env.DB.prepare(
        `SELECT id, seq, updated_at, device_id, type,
                CASE WHEN type IN (${TRACKED_SQL}) THEN json ELSE NULL END AS json
           FROM records WHERE group_id = ? AND id IN (${chunk.map(() => '?').join(',')})`
      ).bind(groupId, ...chunk).all();
      for (const row of rs.results || []) existing.set(row.id, row);
    }
    return existing;
  };

  // 決定每筆要寫什麼：回 { rec, mergedBack } 或 null（不用寫）
  const plan = (rec, cur) => {
    if (!rec || !rec.id || typeof rec !== 'object') return null;
    sanitizeF(rec);
    if (!cur) return { rec, mergedBack: false };
    if (APPEND_ONLY.has(rec.type)) return null;                       // 已存在，不動
    // 快速路徑：同一版本（同 updatedAt+deviceId）→ 不 parse、不寫
    if ((rec.updatedAt || 0) === (cur.updated_at || 0) && String(rec.deviceId || '') === String(cur.device_id || '')) return null;
    if (cur.json) {
      let curRec = null;
      try { curRec = JSON.parse(cur.json); } catch { curRec = null; }
      if (curRec) {
        const { rec: merged, changed } = mergeRecord(curRec, rec);
        if (!changed) return null;                                     // 合併結果＝現存 → 不寫、不佔 seq
        return { rec: merged, mergedBack: JSON.stringify(merged) !== JSON.stringify(rec) };
      }
    }
    const incWins = (rec.updatedAt || 0) > (cur.updated_at || 0) ||
      ((rec.updatedAt || 0) === (cur.updated_at || 0) && String(rec.deviceId) > String(cur.device_id));
    return incWins ? { rec, mergedBack: false } : null;
  };

  // 樂觀鎖：寫入以「讀到時的 seq」為條件；沒寫進去的（有人搶先寫）重讀重合併，最多再試 2 輪。
  let pending = records;
  let wrote = 0;
  const mergedBack = [];
  let lastSeq = null;
  for (let round = 0; round < 3 && pending.length; round++) {
    const existing = await loadExisting();
    const todo = [];
    for (const rec of pending) {
      const cur = existing.get(rec && rec.id);
      const p = plan(rec, cur);
      if (p) todo.push({ rec: p.rec, prevSeq: cur ? cur.seq : null, mergedBack: p.mergedBack });
    }
    if (!todo.length) break;
    // 先原子預留一段 seq（修掉並發 push 互相覆蓋 groups.seq 的既有競態）
    const g = await env.DB.prepare('UPDATE groups SET seq = seq + ? WHERE id = ? RETURNING seq').bind(todo.length, groupId).first();
    const top = Number(g && g.seq);
    let seq = top - todo.length;
    const stmts = [];
    for (const t of todo) {
      seq += 1;
      const r = t.rec;
      if (t.prevSeq == null) {
        stmts.push(env.DB.prepare(
          `INSERT INTO records (group_id, id, seq, type, updated_at, device_id, json) VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(group_id, id) DO NOTHING`
        ).bind(groupId, r.id, seq, r.type || null, r.updatedAt || null, r.deviceId || null, JSON.stringify(r)));
      } else {
        stmts.push(env.DB.prepare(
          `UPDATE records SET seq = ?, type = ?, updated_at = ?, device_id = ?, json = ?
            WHERE group_id = ? AND id = ? AND seq = ?`
        ).bind(seq, r.type || null, r.updatedAt || null, r.deviceId || null, JSON.stringify(r), groupId, r.id, t.prevSeq));
      }
    }
    // D1 的 batch() 一次最多約 100 條，超過整批失敗（且錯誤頁沒有 CORS 標頭，瀏覽器只看到
    // 看不懂的「Failed to fetch」）。拆成小批依序送。
    const D1_BATCH_LIMIT = 90;
    const results = [];
    for (let i = 0; i < stmts.length; i += D1_BATCH_LIMIT) {
      const out = await env.DB.batch(stmts.slice(i, i + D1_BATCH_LIMIT));
      results.push(...out);
    }
    const retry = [];
    todo.forEach((t, i) => {
      const ok = results[i] && results[i].meta && results[i].meta.changes > 0;
      if (ok) { wrote += 1; if (t.mergedBack) mergedBack.push(t.rec); }
      else retry.push(t.rec);                                          // 被搶先寫了 → 下一輪重讀重合併
    });
    lastSeq = top;
    pending = retry;
  }
  if (lastSeq == null) {
    const row = await env.DB.prepare('SELECT seq FROM groups WHERE id = ?').bind(groupId).first();
    lastSeq = Number(row && row.seq) || 0;
  }
  // merged：伺服器合併後與送來的不同 → 客戶端立刻套用，不用等下一輪 pull
  return json({ ok: true, seq: lastSeq, wrote, merged: mergedBack });
}

// ---------- /pull ----------
async function handlePull(env, url, groupId, secret) {
  const { group, error } = await authGroup(env, groupId, secret);
  if (error) return error;
  const since = Number(url.searchParams.get('since') || 0);
  const rs = await env.DB.prepare(
    'SELECT json, seq FROM records WHERE group_id = ? AND seq > ? ORDER BY seq LIMIT ?'
  ).bind(groupId, since, PULL_LIMIT).all();
  const rows = rs.results || [];
  const records = rows.map((r) => JSON.parse(r.json));
  // 保險：就算 cron 還沒跑到，超期的位置也不會離開伺服器（不改資料庫、只改這次的回應）
  const posCut = Date.now() - POS_TTL_MS;
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r && r.type === 'memberPos' && r.lat != null && (r.at || r.updatedAt || 0) < posCut) {
      records[i] = { id: r.id, type: 'memberPos', tripId: r.tripId || null, memberId: r.memberId || null,
        deleted: true, deviceId: r.deviceId || null, updatedAt: r.updatedAt || Date.now() };
    }
  }
  const maxSeq = rows.length ? rows[rows.length - 1].seq : since;
  return json({ records, seq: rows.length === PULL_LIMIT ? maxSeq : group.seq, more: rows.length === PULL_LIMIT });
}

// ---------- /resolve（地圖短網址 → 座標或地名）----------
//
// 這是唯一不需要祕鑰的「對外請求」端點，所以邊界要收得很緊：
//
// 1) **來源與每一跳都走白名單**（只有 Google 的短網址與地圖網域）——不然這裡就成了
//    任意網址的代理／SSRF 跳板；轉址鏈也可能被導去內網或第三方，所以每一跳都要再驗一次。
// 2) **只讀 location 標頭，永遠不讀內容**（redirect:'manual'）。除了不當內容代理之外，
//    還有一個實測到的正確性理由：Google 地圖頁面的 HTML 裡有個 center= 參數，
//    但那是**預設地圖中心**（實測貼蘇澳的連結、HTML 裡卻是台北的座標）——
//    讀 HTML 會回一個看起來很合理、其實完全錯的位置，比解析失敗糟得多。
// 3) 最多 5 跳、每跳 6 秒逾時；回應只有座標或地名字串，不轉發任何其他內容。
// 4) 不記錄使用者貼的網址（沒有任何 log/儲存），回應 no-store。
// 不綁祕鑰是刻意的：單機模式（沒設同步）的使用者也要能用這個功能，而端點本身
// 讀不到、也吐不出任何使用者資料。
const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl', 'www.goo.gl']);
const HOP_OK = (h) => SHORT_HOSTS.has(h) || /(^|\.)google\.(com?|[a-z]{2})(\.[a-z]{2})?$/.test(h);

function coordsFromUrl(u) {
  const pats = [
    /@(-?\d{1,2}\.\d{3,}),(-?\d{1,3}\.\d{3,})/,
    /!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/,
    /[?&](?:ll|sll|center|daddr|saddr)=(-?\d{1,2}\.\d{3,})(?:,|%2C)(-?\d{1,3}\.\d{3,})/,
    /[?&]q=(?:loc:)?(-?\d{1,2}\.\d{3,})(?:,|%2C)\s*(-?\d{1,3}\.\d{3,})/,
  ];
  for (const p of pats) {
    const m = u.match(p);
    if (!m) continue;
    const lat = +m[1], lng = +m[2];
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  }
  return null;
}

async function handleResolve(request, url) {
  const raw = url.searchParams.get('u') || '';
  let target;
  try { target = new URL(raw); } catch { return noStore(json({ error: 'bad url' }, 400)); }
  if (target.protocol !== 'https:' || !SHORT_HOSTS.has(target.hostname)
      || (target.hostname !== 'maps.app.goo.gl' && !/^\/maps\b/.test(target.pathname))) {
    return noStore(json({ error: 'unsupported host' }, 400));
  }

  let current = target.toString();
  for (let hop = 0; hop < 5; hop++) {
    let res;
    try {
      res = await fetch(current, {
        redirect: 'manual',
        headers: { 'user-agent': 'Mozilla/5.0 (compatible; TripQuest/1.0)', 'accept-language': 'zh-TW,zh;q=0.9' },
        signal: AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined,
      });
    } catch { return noStore(json({ error: 'fetch failed' }, 502)); }
    const loc = res.headers.get('location');
    if (!loc) break;                                   // 不再轉址：current 就是最終網址
    let next;
    try { next = new URL(loc, current); } catch { break; }
    if (next.protocol !== 'https:' || !HOP_OK(next.hostname)) {
      return noStore(json({ error: 'redirect blocked' }, 400));   // 轉址跳出白名單就停手
    }
    // Google 對雲端 IP 常在第二跳丟出 /sorry/ 機器人驗證頁，它的 q= 是一串內部 token
    // ——跟進去只會拿到垃圾。上一跳的網址通常已經帶著我們要的東西了。
    if (/^\/sorry\b/.test(next.pathname)) break;
    current = next.toString();
    const hit = readPlace(current);
    if (hit) return noStore(json(hit));                // 拿到座標或地名就停，不用跟到底
  }
  const hit = readPlace(current);
  if (hit) return noStore(json(hit));
  return noStore(json({ error: 'no coords' }, 404));
}

// 從網址讀出「座標」或「地名」。地名要看起來像地名——Google 的內部 token
// （一長串沒有空格與中文的英數字）不能當地名回去，不然客戶端會拿它去查一個不存在的地方。
function readPlace(u) {
  const c = coordsFromUrl(u);
  if (c) return { ...c, src: 'url' };
  let q = '';
  try { q = new URL(u).searchParams.get('q') || ''; } catch { q = ''; }
  if (!q) {
    const m = u.match(/\/maps\/place\/([^/@?]+)/);
    if (m) { try { q = decodeURIComponent(m[1]).replace(/\+/g, ' '); } catch { q = ''; } }
  }
  q = q.trim();
  if (!q) return null;
  const looksLikeToken = q.length > 24 && !/[\s\u3000-\u9fff,]/.test(q);
  if (looksLikeToken) return null;
  return { query: q.slice(0, 200), src: 'name' };
}

function noStore(res) { res.headers.set('cache-control', 'no-store'); return res; }

// ---------- /invite（邀請摘要）----------
// 短邀請連結（v1.58）點開時拿摘要用。只收 Bearer 祕鑰——這個端點的回應含成員名，
// 不讓祕鑰有走 ?s= 進網址記錄的路。no-store：摘要要即時（分享後資料陸續到），
// 也不該被中繼快取留底。摘要計算與 LAN server 共用 js/invite.js。
async function handleInvite(request, env, url, groupId) {
  const secret = bearer(request);
  if (!secret) return json({ error: 'missing secret' }, 400);
  const { error } = await authGroup(env, groupId, secret);
  if (error) return error;
  const rs = await env.DB.prepare('SELECT json FROM records WHERE group_id = ?').bind(groupId).all();
  const recs = (rs.results || []).map((r) => { try { return JSON.parse(r.json); } catch { return null; } });
  const sum = inviteSummary(recs, url.searchParams.get('t') || '');
  if (!sum) return json({ error: 'no trip yet' }, 404);
  const res = json(sum);
  res.headers.set('cache-control', 'no-store');
  return res;
}

// ---------- /blob ----------
async function handleBlob(request, env, url, groupId, secret, hash) {
  const { error } = await authGroup(env, groupId, secret, { createIfMissing: request.method === 'PUT' });
  if (error) return error;
  const key = `${groupId}/${hash}`;

  if (request.method === 'HEAD') {
    const head = await env.PHOTOS.head(key);
    return cors(new Response(null, { status: head ? 200 : 404 }));
  }
  if (request.method === 'GET') {
    const obj = await env.PHOTOS.get(key);
    if (!obj) return json({ error: 'not found' }, 404);
    const h = new Headers();
    h.set('content-type', safeImgType(obj.httpMetadata && obj.httpMetadata.contentType));
    h.set('x-content-type-options', 'nosniff');
    h.set('cache-control', 'public, max-age=31536000, immutable');
    return cors(new Response(obj.body, { headers: h }));
  }
  if (request.method === 'PUT') {
    const max = Number(env.MAX_BLOB_BYTES || 15000000);
    const len = Number(request.headers.get('content-length') || 0);
    if (len > max) return json({ error: 'too large' }, 413);
    const buf = await request.arrayBuffer();
    if (buf.byteLength > max) return json({ error: 'too large' }, 413);
    await env.PHOTOS.put(key, buf, {
      httpMetadata: { contentType: safeImgType(request.headers.get('x-content-type')) },
    });
    return json({ ok: true, bytes: buf.byteLength });
  }
  return json({ error: 'method not allowed' }, 405);
}

// ---------- 公開相簿 ----------
//
// 為什麼要有這條路：單檔 HTML 把照片用 base64 內嵌，實測 40 張就 46.6MB，
// 一百多張會做出 60–200MB 的檔案 —— 電腦打得開，手機打不開。使用者真正要的是
// 「傳一個連結給家人看」，那就讓照片走 HTTP 一張一張載，而不是塞進一個檔案裡。
//
// 安全模型：
//   · albumId 是 App 端產生的 128-bit 亂數，網址本身就是憑證（跟邀請連結同一套想法）。
//   · 清單裡沒有的 hash 一律不給 —— 不會因為知道 groupId 就能撈整個群組的照片。
//   · 相簿頁是使用者的 App 上傳的 HTML，所以回應一定要送嚴格的 CSP：完全不准腳本。
//     沒有這一行，這裡就是自家網域上的儲存型 XSS。
//   · 只有原本就有群組祕鑰的人能發布 / 收回。
const ALBUM_HTML_MAX = 4_000_000;

function albumKeys(albumId) {
  return { meta: `album/${albumId}.json`, page: `album/${albumId}.html` };
}

async function handlePublicAlbum(env, albumId, hash) {
  const k = albumKeys(albumId);
  const metaObj = await env.PHOTOS.get(k.meta);
  if (!metaObj) return new Response('這個相簿不存在，或已經被收回了。', {
    status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const meta = JSON.parse(await metaObj.text());

  if (hash) {
    if (!Array.isArray(meta.hashes) || !meta.hashes.includes(hash)) return new Response('not found', { status: 404 });
    const obj = await env.PHOTOS.get(`${meta.groupId}/${hash}`);
    if (!obj) return new Response('not found', { status: 404 });
    return new Response(obj.body, {
      headers: {
        'content-type': safeImgType(obj.httpMetadata && obj.httpMetadata.contentType),
        'cache-control': 'public, max-age=31536000, immutable',
        'x-content-type-options': 'nosniff',
      },
    });
  }

  const pageObj = await env.PHOTOS.get(k.page);
  if (!pageObj) return new Response('這個相簿還沒做好，請請對方再分享一次。', {
    status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  return new Response(pageObj.body, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      // no-store：不然按了「收回連結」之後，家人的瀏覽器還是拿得到快取的那一份
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      // 這份 HTML 是使用者上傳的 —— 一律不准跑腳本
      'content-security-policy':
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'none'",
    },
  });
}

async function handleAlbum(request, env, groupId, secret, albumId) {
  const { error } = await authGroup(env, groupId, secret);
  if (error) return error;
  const k = albumKeys(albumId);

  if (request.method === 'DELETE') {
    const metaObj = await env.PHOTOS.get(k.meta);
    if (metaObj) {
      const meta = JSON.parse(await metaObj.text());
      if (meta.groupId !== groupId) return json({ error: 'forbidden' }, 403);
    }
    await env.PHOTOS.delete(k.meta);
    await env.PHOTOS.delete(k.page);
    return json({ ok: true, removed: true });
  }
  if (request.method !== 'PUT') return json({ error: 'method not allowed' }, 405);

  // 已經存在就必須是同一個群組的（albumId 是亂數，這只是防呆）
  const existing = await env.PHOTOS.get(k.meta);
  if (existing) {
    const meta = JSON.parse(await existing.text());
    if (meta.groupId !== groupId) return json({ error: 'forbidden' }, 403);
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body.html !== 'string' || !Array.isArray(body.hashes)) {
    return json({ error: 'bad album payload' }, 400);
  }
  if (body.html.length > ALBUM_HTML_MAX) return json({ error: 'album page too large' }, 413);
  const hashes = [...new Set(body.hashes.filter((h) => /^[a-f0-9]{16,64}$/.test(h)))];
  if (!hashes.length) return json({ error: 'no photos' }, 400);

  await env.PHOTOS.put(k.meta, JSON.stringify({
    groupId, albumId, hashes,
    title: String(body.title || '').slice(0, 200),
    createdAt: Date.now(),
  }), { httpMetadata: { contentType: 'application/json' } });
  await env.PHOTOS.put(k.page, body.html, { httpMetadata: { contentType: 'text/html; charset=utf-8' } });
  return json({ ok: true, albumId, photos: hashes.length });
}

// ---------- 地圖代理（規格 docs/SPEC_Google地圖代理.md）----------
//
// 誠實的限度（規格 §4.1）：groups.secret 本來就明文在 D1，MAPS_KEK 跟 D1 又在同一個 Cloudflare 帳號。
// 加密只擋「D1 匯出檔外流」；真正的防線是 Google 後台的 API 限制＋每日配額。
// 這一段不 console.log 查詢內容、位置、Google 回應（規格 §4.2）。
const MAPS = {
  // 預設 30（統籌 2026-12-09 先定、待 Yolin 確認）：resolve／search／status／nearby 都是 Places 的 Enterprise 計費，
  // 每月只有前 1,000 次免費；200 次／天 × 30 天會超過。要多由開行程者自己調高。
  capMin: 10, capMax: 1000, capDefault: 300,   // 2026-12-10 Yolin 選乙：30 → 100；2026-12-17 Yolin「請提高」：100 → 300（已存在的列不改，開行程者可在設定頁自己調）
  maxRows: 20,                     // 每個群組最多 20 列（防亂灌）
  maxNames: 20, maxIds: 20, maxShapes: 10, maxNearby: 5, minRadius: 100, maxRadius: 5000, defRadius: 1500,
  maxBody: 8192,
};
const DAY_MS = 86400000;

// 金鑰樣式（Google 的 AIza…）。所有 /maps 回應、以及最外層 500 都先洗過。
const G_KEY_RE = /AIza[0-9A-Za-z_-]{20,}/g;
// （不 export：Worker 主模組的具名匯出會被 workerd 當成進入點解讀；測試一律從 fetch 進來）
function scrubKeys(s) { return String(s == null ? '' : s).replace(G_KEY_RE, '（金鑰已隱藏）'); }

function mapsJson(obj, status = 200, extra = {}) {
  const res = new Response(scrubKeys(JSON.stringify(obj)), {
    status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra },
  });
  return cors(res);
}
// 唯一刻意不洗的回應：GET /maps/jskey 交出第二把（畫地圖用、鎖網站參照網址的那把）。
// 只收這一把、只回 { ok, key } 兩欄；其他任何 /maps 回應照樣走 mapsJson 洗掉金鑰樣式（代理那把永遠不出門）。
function jsKeyJson(key) {
  return cors(new Response(JSON.stringify({ ok: true, key: String(key) }), {
    status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  }));
}

// 依層別的 429 文字（現有 limited() 寫死「同步太頻繁」，地圖不能沿用）。
// 「每天」＝UTC 日，台灣早上 8 點歸零——介面要講出來，所以文字裡就寫。
const MAPS_429 = {
  mapsput: () => '設定地圖金鑰太頻繁（每分鐘最多 3 次），等一下再試。',
  mapsmin: () => '這趟行程查地圖太頻繁（每分鐘最多 60 次），等一分鐘再試。',
  mapsdev: () => '這支手機今天查地圖的次數用完了（每天 100 次，台灣時間早上 8 點歸零）。',
  mapsday: (cap) => `這趟行程今天的地圖額度用完了（每天 ${cap} 次，台灣時間早上 8 點歸零）。`,
  mapsmate: (n) => `你今天用 Google 找景點的次數用完了（旅伴每人每天 ${n} 次，台灣時間早上 8 點歸零）。`,
  mapssearch: (n) => `這趟今天用 Google 找景點的次數到了（每天 ${n} 次；額度留兩成給緊急求助找附近，台灣時間早上 8 點歸零）。`,
  mapsjsk: () => '讀地圖金鑰太頻繁（每分鐘最多 30 次），等一分鐘再試。',
  mapsjsput: () => '設定地圖金鑰太頻繁（每分鐘最多 3 次），等一下再試。',
  mapscoord: (n) => `這趟今天取地點座標的次數到了（每天 ${n} 次，台灣時間早上 8 點歸零）。`,
  mapslegs: (n) => `這趟今天自動查交通時間的次數到了（每天 ${n / 3} 段，台灣時間早上 8 點歸零）。`,
  mapsshape: (n) => `這趟今天取路線形狀的次數到了（每天 ${n} 段，台灣時間早上 8 點歸零）。`,
};
const MAPS_429_REASON = { mapsput: 'put', mapsmin: 'minute', mapsdev: 'device', mapsday: 'day', mapsmate: 'mate', mapssearch: 'search-share', mapsjsk: 'jskey', mapsjsput: 'put', mapslegs: 'legs', mapscoord: 'coords', mapsshape: 'shapes' };
// search 能用到這趟每天上限的幾成（Yolin 2026-12-10 §13-2：留給 SOS 找附近）。無條件捨去：cap 10 → 8、cap 100 → 80。
const searchShare = (cap) => Math.floor(Number(cap) * 0.8);

// 計數：**出錯就擋下、不放行**（現有 limited() 的 catch { return null } 是同步用的取捨，花錢的路不能沿用）。
// by＝這次要加幾（每日兩層照上游請求數累加：一次 resolve 帶 20 個名稱＝20 次 Google 計費）。
// 回 null＝放行；回 Response＝擋下（429 或 503）。
async function mapsBump(env, kind, who, by, limit) {
  const cfg = LIMITS[kind];
  const win = Math.floor(Date.now() / (cfg.period * 1000));
  let n;
  try {
    const row = await env.DB.prepare(
      `INSERT INTO rl (k, n, win) VALUES (?1, ?3, ?2)
       ON CONFLICT(k) DO UPDATE SET
         n = CASE WHEN rl.win <> ?2 THEN ?3 ELSE rl.n + ?3 END,
         win = ?2
       RETURNING n`
    ).bind(kind + ':' + who, win, by).first();
    n = Number(row && row.n);
    if (!Number.isFinite(n) || n < by) throw new Error('count');
  } catch {
    return mapsJson({ error: 'counter failed', reason: 'counter',
      message: '用量計數暫時出錯，為了不超支先擋下，等一下再試。' }, 503);
  }
  if (n <= limit) return null;
  return mapsJson({ error: 'rate limited', reason: MAPS_429_REASON[kind], message: MAPS_429[kind](limit) },
    429, { 'retry-after': String(cfg.period === 60 ? 60 : 3600) });
}

async function usedToday(env, groupId, tripId) {
  const win = Math.floor(Date.now() / (LIMITS.mapsday.period * 1000));
  try {
    const row = await env.DB.prepare('SELECT n, win FROM rl WHERE k = ?').bind('mapsday:' + groupId + '|' + tripId).first();
    // 比對視窗編號：不然會讀到昨天的數字（規格 §4.2）
    return row && Number(row.win) === win ? Number(row.n) || 0 : 0;
  } catch { return null; }
}

// ---- 加密：AES-GCM，AAD = group_id|trip_id（密文被搬到別列就解不開），kek_v 記用哪一版 KEK ----
// MAPS_KEK：base64 的 32 位元組（wrangler secret put MAPS_KEK）。換 KEK：新的放 MAPS_KEK、
// MAPS_KEK_V 改成新版號、舊的改名成 MAPS_KEK_<舊版號>，舊列照樣解得開（下次 PUT 時以新版重新加密）。
const b64e = (u8) => { let s = ''; for (const b of u8) s += String.fromCharCode(b); return btoa(s); };
const b64d = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function kekVersion(env) {
  const v = Number(env.MAPS_KEK_V || 1);
  return Number.isInteger(v) && v > 0 ? v : 1;
}
async function kekFor(env, v) {
  const raw = v === kekVersion(env) ? env.MAPS_KEK : env['MAPS_KEK_' + v];
  if (!raw) return null;
  let bytes;
  try { bytes = b64d(String(raw).trim()); } catch { return null; }
  if (bytes.length !== 32) return null;
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const aadOf = (g, t) => new TextEncoder().encode(g + '|' + t);
async function sealKey(env, g, t, plain) {
  const v = kekVersion(env);
  const k = await kekFor(env, v);
  if (!k) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));        // 每次新的 IV
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aadOf(g, t) }, k,
    new TextEncoder().encode(plain)));
  const buf = new Uint8Array(12 + ct.length);
  buf.set(iv); buf.set(ct, 12);
  return { enc: b64e(buf), kek_v: v };
}
// t：AAD 用的行程欄位；第二把（maps_jskeys）用 tripId + '|js'，兩把的密文不能互換
async function openKey(env, row, t = row.trip_id) {
  const k = await kekFor(env, Number(row.kek_v));
  if (!k) return null;
  try {
    const buf = b64d(row.enc);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12), additionalData: aadOf(row.group_id, t) },
      k, buf.slice(12));
    return new TextDecoder().decode(pt);
  } catch { return null; }
}
async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const maskOf = (k) => k.slice(0, 4) + '…' + k.slice(-4);

// 到期由 Worker 夾住：min(endDate＋3 天, 現在＋60 天)；沒有或不合法的日期＝現在＋30 天。
// 不採信客戶端算好的時間戳。行程結束超過 3 天才要開 → 回 null（呼叫端 400）。
function clampExpiry(endDate, now) {
  const max = now + 60 * DAY_MS;
  const m = typeof endDate === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(endDate) : null;
  if (m) {
    const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    if (Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === endDate) {
      const e = Math.min(t + 4 * DAY_MS, max);                   // endDate 那天結束後再 3 天
      return e > now ? e : null;
    }
  }
  return now + 30 * DAY_MS;
}
function clampCap(x) {
  const n = Number(x);
  if (x == null || x === '' || !Number.isFinite(n)) return MAPS.capDefault;
  return Math.min(MAPS.capMax, Math.max(MAPS.capMin, Math.round(n)));
}

const okLat = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 90;
const okLng = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 180;
const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,300}$/;
// 要管理碼才放行的操作（Yolin 2026-12-09 14:41：旅伴只會用到查附近與導航）。
// v1.104（Yolin 2026-12-10：旅伴也能自由用 Google 找景點）：search 開給旅伴，另有旅伴每人每天 20 次（mapsmate）；
// resolve（一次 20 個名稱＝20 次計費）、status 照舊只給開行程者（SPEC_簡化排行程 §0-2）。
const OWNER_OPS = new Set(['resolve', 'status']);
const SHAPE_MODES = new Set(['walk', 'drive', 'rail']);

// 參數夾限。回 { args, units } 或 { error }。units＝這次會對上游發幾個計費請求（每日計數照它加）。
function clampArgs(op, a) {
  a = a && typeof a === 'object' ? a : {};
  if (op === 'resolve') {
    const names = (Array.isArray(a.names) ? a.names : []).slice(0, MAPS.maxNames).map((x) => {
      const q = x && typeof x.q === 'string' ? x.q.trim().slice(0, 80) : '';
      const o = { q };
      if (x && okLat(x.lat) && okLng(x.lng)) { o.lat = x.lat; o.lng = x.lng; }
      return o;
    }).filter((o) => o.q);
    if (!names.length) return { error: 'names' };
    return { args: { names }, units: names.length };
  }
  if (op === 'status') {
    const ids = [...new Set((Array.isArray(a.ids) ? a.ids : []).filter((s) => typeof s === 'string' && PLACE_ID_RE.test(s)))]
      .slice(0, MAPS.maxIds);
    if (!ids.length) return { error: 'ids' };
    return { args: { ids }, units: ids.length };
  }
  if (op === 'coords') {
    // v1.112：place ID → 座標（每支手機自己取、只存本機 30 天）；一次最多 MAPS.maxIds 個
    const ids = [...new Set((Array.isArray(a.ids) ? a.ids : []).filter((s) => typeof s === 'string' && PLACE_ID_RE.test(s)))]
      .slice(0, MAPS.maxIds);
    if (!ids.length) return { error: 'ids' };
    return { args: { ids }, units: ids.length };
  }
  if (op === 'legs') {
    // v1.113：一段＝兩個 place ID；出發時間只收未來的 ISO 時刻（大眾運輸用；過去的時刻 Google 會拒）
    const ok = (s) => typeof s === 'string' && PLACE_ID_RE.test(s);
    if (!ok(a.from) || !ok(a.to) || a.from === a.to) return { error: 'leg' };
    const o = { from: a.from, to: a.to };
    const t = typeof a.depart === 'string' ? Date.parse(a.depart) : NaN;
    if (Number.isFinite(t) && t > Date.now() && t < Date.now() + 100 * 86400000) o.depart = new Date(t).toISOString();
    return { args: o, units: 3 };
  }
  if (op === 'shapes') {
    // v1.148.0：每段＝兩個 place ID＋怎麼去（走路／開車／鐵路）；一次最多 MAPS.maxShapes 段。壞的那幾筆略過，不影響其他段
    const ok = (s) => typeof s === 'string' && PLACE_ID_RE.test(s);
    const legs = (Array.isArray(a.legs) ? a.legs : []).slice(0, MAPS.maxShapes)
      .filter((x) => x && ok(x.from) && ok(x.to) && x.from !== x.to && SHAPE_MODES.has(x.mode)).map((x) => ({ from: x.from, to: x.to, mode: x.mode }));
    if (!legs.length) return { error: 'legs' };
    return { args: { legs }, units: legs.length };
  }
  if (op === 'search') {
    const q = typeof a.q === 'string' ? a.q.trim().slice(0, 80) : '';
    if (!q) return { error: 'query' };
    const o = { q };
    if (okLat(a.lat) && okLng(a.lng)) { o.lat = a.lat; o.lng = a.lng; }
    return { args: o, units: 1 };
  }
  if (op === 'recommend') {
    // 推薦景點（v1.108）：一站為中心、一類；半徑固定 1.5 公里（§11.3），客戶端給的不採信
    if (typeof a.cat !== 'string' || !Object.prototype.hasOwnProperty.call(RECOMMEND_TYPES, a.cat)) return { error: 'category' };
    if (!okLat(a.lat) || !okLng(a.lng)) return { error: 'center' };
    return { args: { cat: a.cat, lat: a.lat, lng: a.lng, radius: 1500 }, units: 1 };
  }
  if (op === 'nearby') {
    if (typeof a.cat !== 'string' || !Object.prototype.hasOwnProperty.call(NEARBY_TYPES, a.cat)) return { error: 'category' };
    if (!okLat(a.lat) || !okLng(a.lng)) return { error: 'center' };
    const r = Number(a.radius);
    const radius = Number.isFinite(r) ? Math.min(MAPS.maxRadius, Math.max(MAPS.minRadius, Math.round(r))) : MAPS.defRadius;
    const mx = Number(a.max);
    const max = Number.isFinite(mx) ? Math.min(MAPS.maxNearby, Math.max(1, Math.round(mx))) : MAPS.maxNearby;
    return { args: { cat: a.cat, lat: a.lat, lng: a.lng, radius, max }, units: 1 };
  }
  return { error: 'op' };
}

async function readMapsBody(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAPS.maxBody) return null;
  const t = await request.text().catch(() => '');
  if (t.length > MAPS.maxBody) return null;
  try { const o = JSON.parse(t); return o && typeof o === 'object' ? o : null; } catch { return null; }
}

async function tripExists(env, groupId, tripId) {
  const row = await env.DB.prepare("SELECT json FROM records WHERE group_id = ? AND id = ? AND type = 'trip'")
    .bind(groupId, tripId).first();
  if (!row) return false;
  try { const r = JSON.parse(row.json); return !!r && !r.deleted; } catch { return false; }
}

const getJsRow = (env, g, t) => env.DB.prepare('SELECT group_id, trip_id, enc, kek_v, mask FROM maps_jskeys WHERE group_id = ? AND trip_id = ?').bind(g, t).first();
async function dropJsKey(env, g, t) {
  const r = await env.DB.prepare('DELETE FROM maps_jskeys WHERE group_id = ? AND trip_id = ?').bind(g, t).run();
  return !!(r && r.meta && r.meta.changes > 0);
}
const getMapsRow = (env, g, t) => env.DB.prepare(
  'SELECT group_id, trip_id, enc, kek_v, mask, owner_hash, cap_day, expires_at, created_at FROM maps_keys WHERE group_id = ? AND trip_id = ?'
).bind(g, t).first();

async function handleMaps(request, env, url, path, groupId) {
  // 只收 Bearer：祕鑰不走 ?s= 進網址記錄
  const secret = bearer(request);
  if (!secret) return mapsJson({ error: 'missing secret' }, 400);
  const { error } = await authGroup(env, groupId, secret);          // 不建群組（createIfMissing 預設 false）
  if (error) { error.headers.set('cache-control', 'no-store'); return error; }

  const tripId = url.searchParams.get('t') || '';
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(tripId)) return mapsJson({ error: 'bad trip id' }, 400);
  const m = request.method;

  // DELETE：**只有持管理碼者**（Yolin 2026-12-09 14:41 定，覆蓋投票 2:1 的「任何成員可刪」——控制權只在開行程者）。
  // 復原路徑因此只剩：到期自動刪、上游明確回 API_KEY_INVALID 自動刪、開行程者到 Google 後台停用金鑰。
  // 刻意**不要求行程記錄還在**：行程刪掉之後留下的那一列，開行程者也要清得掉；刪除只限這個群組自己的列。
  if (path === '/maps/key' && m === 'DELETE') {
    const body = (await readMapsBody(request)) || {};
    const cur = await getMapsRow(env, groupId, tripId);
    if (!cur) return mapsJson({ ok: true, removed: false });
    const owner = typeof body.owner === 'string' ? body.owner : '';
    if (!timingSafeEqual(cur.owner_hash, await sha256hex('maps-owner:' + owner))) {
      return mapsJson({ error: 'owner mismatch', reason: 'owner', message: '只有開啟的人（開行程者）能關閉。' }, 409);
    }
    const r = await env.DB.prepare('DELETE FROM maps_keys WHERE group_id = ? AND trip_id = ?').bind(groupId, tripId).run();
    await dropJsKey(env, groupId, tripId);
    return mapsJson({ ok: true, removed: !!(r && r.meta && r.meta.changes > 0) });
  }

  // DELETE /maps/jskey：只拿掉第二把（要管理碼）。跟上面一樣不要求行程還在
  if (path === '/maps/jskey' && m === 'DELETE') {
    const body = (await readMapsBody(request)) || {};
    const cur = await getMapsRow(env, groupId, tripId);
    if (!cur) { await dropJsKey(env, groupId, tripId); return mapsJson({ ok: true, removed: false }); }
    const owner = typeof body.owner === 'string' ? body.owner : '';
    if (!timingSafeEqual(cur.owner_hash, await sha256hex('maps-owner:' + owner))) {
      return mapsJson({ error: 'owner mismatch', reason: 'owner', message: '只有開啟的人（開行程者）能拿掉。' }, 409);
    }
    return mapsJson({ ok: true, removed: await dropJsKey(env, groupId, tripId) });
  }

  // 其餘都要 tripId 是這個群組裡真的存在的行程
  if (!(await tripExists(env, groupId, tripId))) return mapsJson({ error: 'unknown trip', reason: 'trip' }, 404);
  const tk = groupId + '|' + tripId;
  const now = Date.now();

  if (path === '/maps/key' && m === 'PUT') {
    const lim = await mapsBump(env, 'mapsput', groupId, 1, LIMITS.mapsput.limit);
    if (lim) return lim;
    const body = await readMapsBody(request);
    if (!body) return mapsJson({ error: 'bad body' }, 400);
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    if (!/^AIza[0-9A-Za-z_-]{30,60}$/.test(key)) return mapsJson({ error: 'bad key format', reason: 'format' }, 400);
    const owner = typeof body.owner === 'string' ? body.owner : '';
    if (!/^[A-Za-z0-9_-]{22,128}$/.test(owner)) return mapsJson({ error: 'bad owner code', reason: 'owner-format' }, 400);
    const ownerHash = await sha256hex('maps-owner:' + owner);
    const cur = await getMapsRow(env, groupId, tripId);
    if (cur && !timingSafeEqual(cur.owner_hash, ownerHash)) {
      return mapsJson({ error: 'owner mismatch', reason: 'owner', message: '這趟的 Google 地圖共用已經由別的手機開了，要先由那台關掉。' }, 409);
    }
    if (!cur) {
      const c = await env.DB.prepare('SELECT COUNT(*) AS n FROM maps_keys WHERE group_id = ?').bind(groupId).first();
      if (Number(c && c.n) >= MAPS.maxRows) return mapsJson({ error: 'too many', reason: 'rows' }, 400);
    }
    const capDay = clampCap(body.capDay);
    const expiresAt = clampExpiry(body.endDate, now);
    if (expiresAt == null) return mapsJson({ error: 'trip ended', reason: 'ended', message: '這趟行程已經結束超過 3 天，不能再開。' }, 400);
    if (!(await kekFor(env, kekVersion(env)))) {
      return mapsJson({ error: 'server not configured', reason: 'kek', message: '同步伺服器還沒設定地圖金鑰的加密，暫時不能開。' }, 503);
    }
    // 測試這把金鑰（免費的取 ID 查詢）也算進這趟的每日次數
    const lim2 = await mapsBump(env, 'mapsday', tk, 1, capDay);
    if (lim2) return lim2;
    const t = await UPSTREAM.testKey(key);
    if (!t.ok) return mapsJson({ error: 'key rejected', reason: t.reason, detail: t.detail || '' }, 400);
    const sealed = await sealKey(env, groupId, tripId, key);
    if (!sealed) return mapsJson({ error: 'server not configured', reason: 'kek' }, 503);
    await env.DB.prepare(
      `INSERT INTO maps_keys (group_id, trip_id, enc, kek_v, mask, owner_hash, cap_day, expires_at, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT(group_id, trip_id) DO UPDATE SET
         enc = ?3, kek_v = ?4, mask = ?5, cap_day = ?7, expires_at = ?8`
    ).bind(groupId, tripId, sealed.enc, sealed.kek_v, maskOf(key), ownerHash, capDay, expiresAt, now).run();
    return mapsJson({ ok: true, on: true, mask: maskOf(key), capDay, expiresAt });
  }

  if (path === '/maps/key' && m === 'PATCH') {
    const body = await readMapsBody(request);
    if (!body) return mapsJson({ error: 'bad body' }, 400);
    const cur = await getMapsRow(env, groupId, tripId);
    if (!cur) return mapsJson({ error: 'not on', reason: 'off' }, 404);
    const owner = typeof body.owner === 'string' ? body.owner : '';
    if (!timingSafeEqual(cur.owner_hash, await sha256hex('maps-owner:' + owner))) {
      return mapsJson({ error: 'owner mismatch', reason: 'owner' }, 409);
    }
    const capDay = body.capDay !== undefined ? clampCap(body.capDay) : Number(cur.cap_day);
    let expiresAt = Number(cur.expires_at);
    if (body.endDate !== undefined) {
      expiresAt = clampExpiry(body.endDate, now);
      if (expiresAt == null) return mapsJson({ error: 'trip ended', reason: 'ended' }, 400);
    }
    await env.DB.prepare('UPDATE maps_keys SET cap_day = ?, expires_at = ? WHERE group_id = ? AND trip_id = ?')
      .bind(capDay, expiresAt, groupId, tripId).run();
    return mapsJson({ ok: true, on: true, mask: cur.mask, capDay, expiresAt });
  }

  if (path === '/maps/status' && m === 'GET') {
    const cur = await getMapsRow(env, groupId, tripId);
    if (!cur) return mapsJson({ on: false });
    const expired = Number(cur.expires_at) <= now;
    const js = await getJsRow(env, groupId, tripId);
    return mapsJson({ on: !expired, expired, mask: cur.mask, usedToday: await usedToday(env, groupId, tripId),
      capDay: Number(cur.cap_day), expiresAt: Number(cur.expires_at), js: !!js, jsMask: js ? js.mask : '' });
  }

  // PUT /maps/jskey：開行程者存第二把（畫 Google 地圖用）。要先開了代理那一列、管理碼對得上。
  // 不向 Google 測這把：它鎖了「網站」參照網址，伺服器發的請求本來就會被拒，測了也只會誤判。格式不對才擋。
  if (path === '/maps/jskey' && m === 'PUT') {
    const lim = await mapsBump(env, 'mapsjsput', groupId, 1, LIMITS.mapsjsput.limit);
    if (lim) return lim;
    const body = await readMapsBody(request);
    if (!body) return mapsJson({ error: 'bad body' }, 400);
    const cur = await getMapsRow(env, groupId, tripId);
    if (!cur) return mapsJson({ error: 'not on', reason: 'off', message: '要先開啟這趟的 Google 地圖共用。' }, 404);
    if (Number(cur.expires_at) <= now) return mapsJson({ error: 'expired', reason: 'expired' }, 410);
    const owner = typeof body.owner === 'string' ? body.owner : '';
    if (!timingSafeEqual(cur.owner_hash, await sha256hex('maps-owner:' + owner))) {
      return mapsJson({ error: 'owner mismatch', reason: 'owner', message: '只有開啟的人（開行程者）能設定。' }, 409);
    }
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    if (!/^AIza[0-9A-Za-z_-]{30,60}$/.test(key)) return mapsJson({ error: 'bad key format', reason: 'format' }, 400);
    const sealed = await sealKey(env, groupId, tripId + '|js', key);
    if (!sealed) return mapsJson({ error: 'server not configured', reason: 'kek' }, 503);
    await env.DB.prepare(
      `INSERT INTO maps_jskeys (group_id, trip_id, enc, kek_v, mask, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(group_id, trip_id) DO UPDATE SET enc = ?3, kek_v = ?4, mask = ?5`
    ).bind(groupId, tripId, sealed.enc, sealed.kek_v, maskOf(key), now).run();
    return mapsJson({ ok: true, js: true, jsMask: maskOf(key) });
  }

  // GET /maps/jskey：任何成員（同一群組祕鑰）都拿得到——瀏覽器要帶著它載 Google 地圖（Yolin A 同意這把會到旅伴手機上）。
  // 代理那一列沒了或到期 → 不給（跟著關）。回應 no-store。
  if (path === '/maps/jskey' && m === 'GET') {
    const lim = await mapsBump(env, 'mapsjsk', groupId, 1, LIMITS.mapsjsk.limit);
    if (lim) return lim;
    const cur = await getMapsRow(env, groupId, tripId);
    if (!cur) return mapsJson({ error: 'not on', reason: 'off' }, 404);
    if (Number(cur.expires_at) <= now) return mapsJson({ error: 'expired', reason: 'expired' }, 410);
    const js = await getJsRow(env, groupId, tripId);
    if (!js) return mapsJson({ error: 'no js key', reason: 'nojs' }, 404);
    const key = await openKey(env, js, tripId + '|js');
    if (!key) return mapsJson({ error: 'server not configured', reason: 'kek' }, 503);
    return jsKeyJson(key);
  }

  if (path === '/maps/q' && m === 'POST') {
    const body = await readMapsBody(request);
    if (!body) return mapsJson({ error: 'bad body' }, 400);
    const op = body.op;
    if (op !== 'resolve' && op !== 'status' && op !== 'nearby' && op !== 'search' && op !== 'recommend' && op !== 'coords' && op !== 'legs' && op !== 'shapes') return mapsJson({ error: 'bad op', reason: 'op' }, 400);
    const dev = typeof body.deviceId === 'string' ? body.deviceId : '';
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(dev)) return mapsJson({ error: 'bad device id', reason: 'device-format' }, 400);
    const ca = clampArgs(op, body.args);
    if (ca.error) return mapsJson({ error: 'bad args', reason: ca.error }, 400);
    const cur = await getMapsRow(env, groupId, tripId);
    if (!cur) return mapsJson({ error: 'not on', reason: 'off' }, 404);
    if (Number(cur.expires_at) <= now) return mapsJson({ error: 'expired', reason: 'expired' }, 410);
    // 依角色（Yolin 14:41；v1.104 起 search 開給旅伴）：resolve／status 要帶對的管理碼。
    // 在這裡（Worker）擋，不是只靠畫面藏按鈕；擋在計數之前，旅伴亂按不會吃掉額度。
    const ownerCode = typeof body.owner === 'string' ? body.owner : '';
    const isOwner = !!ownerCode && timingSafeEqual(cur.owner_hash, await sha256hex('maps-owner:' + ownerCode));
    if (OWNER_OPS.has(op) && !isOwner) {
      return mapsJson({ error: 'owner only', reason: 'owner-only', message: '這個功能只有開行程者能用。' }, 403);
    }
    const key = await openKey(env, cur);
    if (!key) return mapsJson({ error: 'server not configured', reason: 'kek' }, 503);
    // 上限：這趟每分鐘（按次）→〔search 才有：旅伴每人每天 20 → 這趟 search 八成〕→ 這支裝置每天 → 這趟每天（每天的都按上游請求數）
    const l1 = await mapsBump(env, 'mapsmin', tk, 1, LIMITS.mapsmin.limit);
    if (l1) return l1;
    // recommend（v1.108）跟 search 同一組：旅伴每人每天 20 次、這趟八成都是「search＋recommend 合計」（§0-3、§13-2）
    if (op === 'search' || op === 'recommend') {
      // 旅伴先算自己的 20 次（擋下時只多算到他自己那一格），再算這趟 search 的八成。兩格都放在「每裝置 50」與「這趟每天」之前：
      // mapsBump 是先加再比，被擋的那一次也會加到它經過的每一格——放在前面，被擋下的 search 才不會吃掉
      // 這支手機的 50 次（nearby／SOS 也算在裡面）與這趟每天的額度（留給 SOS 的兩成）。
      if (!isOwner) {
        const lm = await mapsBump(env, 'mapsmate', tk + '|' + dev, ca.units, LIMITS.mapsmate.limit);
        if (lm) return lm;
      }
      const ls = await mapsBump(env, 'mapssearch', tk, ca.units, searchShare(cur.cap_day));
      if (ls) return ls;
    }
    if (op === 'legs') {
      // 交通時間自成一格（見 LIMITS.mapslegs），不經過每裝置 50、這趟每天 cap_day
      const lg = await mapsBump(env, 'mapslegs', tk, ca.units, LIMITS.mapslegs.limit);
      if (lg) return lg;
    } else if (op === 'coords') {
      // 座標也自成一格（見 LIMITS.mapscoord）：配地點把額度用完，路線圖照樣畫得出來
      const lc = await mapsBump(env, 'mapscoord', tk, ca.units, LIMITS.mapscoord.limit);
      if (lc) return lc;
    } else if (op === 'shapes') {
      const lh = await mapsBump(env, 'mapsshape', tk, ca.units, LIMITS.mapsshape.limit);
      if (lh) return lh;
    } else {
      // 開行程者不算每裝置這一層（管理碼對得上才算；沒帶的照旅伴算）
      if (!isOwner) {
        const l2 = await mapsBump(env, 'mapsdev', tk + '|' + dev, ca.units, LIMITS.mapsdev.limit);
        if (l2) return l2;
      }
      const l3 = await mapsBump(env, 'mapsday', tk, ca.units, Number(cur.cap_day));
      if (l3) return l3;
    }
    const r = await UPSTREAM[op](key, ca.args);
    if (!r.ok) {
      // 只有上游明確說「金鑰無效」才刪。API 沒啟用、帳單、參照網址被擋也是 403，那些不准刪
      // （否則設定錯一次金鑰就不見）——原因洗過後回給客戶端。
      if (r.reason === 'invalid') {
        await env.DB.prepare('DELETE FROM maps_keys WHERE group_id = ? AND trip_id = ?').bind(groupId, tripId).run();
        await dropJsKey(env, groupId, tripId);
        return mapsJson({ error: 'key invalid', reason: 'invalid' }, 410);
      }
      const st = r.reason === 'quota' ? 429 : r.reason === 'timeout' ? 504 : 502;
      return mapsJson({ error: 'upstream', reason: r.reason === 'quota' ? 'google-quota' : r.reason, detail: r.detail || '' }, st);
    }
    return mapsJson({ ok: true, op, src: 'google', ...r.data });
  }

  return mapsJson({ error: 'not found' }, 404);
}

// 每日 cron：刪掉過期的地圖金鑰列（只刪過期的；沒到期的不碰）
async function sweepMapsKeys(env) {
  const r = await env.DB.prepare('DELETE FROM maps_keys WHERE expires_at <= ?').bind(Date.now()).run();
  // 第二把跟著走：代理那一列已經不在的，一起刪（包括剛剛刪掉的）
  await env.DB.prepare('DELETE FROM maps_jskeys WHERE NOT EXISTS (SELECT 1 FROM maps_keys k WHERE k.group_id = maps_jskeys.group_id AND k.trip_id = maps_jskeys.trip_id)').run();
  return (r && r.meta && r.meta.changes) || 0;
}

// ---------- helpers ----------
function cors(res) {
  res.headers.set('Access-Control-Allow-Origin', '*');
  // PATCH：PATCH /maps/key 用（沒列進來的話瀏覽器預檢就擋掉，Worker 根本收不到）
  res.headers.set('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,HEAD,OPTIONS');
  res.headers.set('Access-Control-Allow-Headers', 'authorization,content-type,x-content-type');
  res.headers.set('Access-Control-Max-Age', '86400');
  return res;
}
function json(obj, status = 200) {
  return cors(new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } }));
}
function bearer(request) {
  const h = request.headers.get('authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
