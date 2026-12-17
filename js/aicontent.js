// AI 文案協調層 —— 有開 AI 的行程「自動」用 AI 生成行程表 / 影片 / 回顧的文案，
// 沒開就用內建句型庫。全部走這裡，保證：
//   · 產一次就快取成 aiText 記錄，跟著群組同步 → 旅伴不用各自再花錢
//   · 輸入沒變就不重打（sig 比對）；正在產的不會重複觸發（inFlight）
//   · 任何失敗 / 沒金鑰 / 超上限 → 回傳 null 或舊快取，呼叫端安靜退回內建做法
//   · 只有行程建立者（有金鑰那台）會真的呼叫；其他人只讀同步下來的結果
//
// aiText 記錄：{ type:'aiText', tripId, groupId, key, payload, sig, aiAt }
//   key: tripText | spotBlurbs | spotQuests | photoCaptions | recapText

import * as store from './store.js';
import { aiOn, aiComplete, aiJSON } from './ai.js';
import { myDeviceId } from './identity.js';
import { uuid } from './ids.js';
import { themeMeta, trustedThemeOf } from './theme.js';
import { loadPlaceLookup, placeLookupSync } from './quests/generate.js';

// 只有行程建立者（貼了金鑰那台）會真的呼叫 AI；舊行程沒記 createdByDevice → 放行
function isCreator(trip) {
  if (!trip) return false;
  if (!trip.createdByDevice) return true;
  return trip.createdByDevice === myDeviceId();
}

// ---------- 快取讀寫 ----------
export function aiTextRec(tripId, key) {
  return store.exportRecords().find(
    (r) => r.type === 'aiText' && r.tripId === tripId && r.key === key && !r.deleted,
  ) || null;
}
export function aiPayload(tripId, key) {
  const r = aiTextRec(tripId, key);
  return r ? (r.payload ?? (r.lines ? { lines: r.lines } : null)) : null;
}
// 背景寫進去的東西不讓行程頁每一筆都整頁重畫（v1.136.0）：一批寫完才由 trip.js 重畫一次
let writing = 0;
export const aiWriting = () => writing > 0;
async function quiet(fn) { writing++; try { return await fn(); } finally { writing--; } }

async function writePayload(tripId, key, payload, sig) {
  const trip = store.get(tripId);
  const cur = aiTextRec(tripId, key);
  await quiet(() => store.put({
    id: cur ? cur.id : undefined,
    type: 'aiText', tripId, groupId: trip && trip.groupId, key,
    payload, sig, aiAt: Date.now(),
  }));
}

// 提示詞版本。**改了提示詞就要 +1** —— 它會進 sig，所以已經產好、已經同步出去的
// 舊文案會在建立者下次打開行程時自動重新產生一份。不進 sig 的話，改了提示詞對
// 既有行程完全沒有效果（sig 只看行程內容，內容沒變就永遠吃舊快取）。
//
// v2：使用者實機回報影片字卡出現「溫泉公園漫步，品嚐在地雞湯，了解水產養殖，
//     溫暖的宜蘭說不再見」——最後那句漏了介詞（要嘛「向溫暖的宜蘭說再見」、
//     要嘛「不跟溫暖的宜蘭說再見」），整句是新聞標題式的壓縮。
const PROMPT_V = 2;

// 五支提示詞共用的中文語感規則。
//
// 為什麼要寫這麼死：原本只寫「親切自然」，太抽象了。真正會出事的是**壓縮**——
// 我們給的字數很緊（字卡旁白只有 12～22 字），模型為了塞進去就開始砍介詞、砍動詞，
// 砍出來的就是「溫暖的宜蘭說不再見」這種讀不通的句子。所以規則要直接點名這件事，
// 而且要給對照的例子；抽象的形容詞（「自然」「口語」）模型接不住。
const ZH_STYLE =
  '中文要求（很重要）：\n'
  + '· 寫通順的繁體中文，像台灣人平常講話。\n'
  + '· 句子要完整，介詞、動詞、助詞都不能為了省字被砍掉。'
  + '例如要寫「向宜蘭說聲再見」，不可以寫成「溫暖的宜蘭說不再見」。\n'
  + '· 不要新聞標題式的壓縮句，不要翻譯腔，不要文謅謅的四字排比。\n'
  + '· 不要把好幾件事用逗號、頓號硬串成一長串流水帳。\n'
  + '· 字數是參考不是規定：**寧可少寫一點，也不要為了湊字數把句子壓壞**。\n'
  + '· 不用英文、不用流行語、不誇飾。\n';

function sigOf(obj) {
  const s = JSON.stringify(obj);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h >>> 0);
}

const inFlight = new Map();

// 同一份內容花了錢（或多半花了）卻沒拿到能用的東西：6 小時內不再自動試，重開 App 也一樣。
// v1.136.0 以前每進一次行程頁就再花一次。沒連上、被供應商擋下的沒花錢，不算。按「重新產生」會清掉。
const WAIT_MS = 6 * 3600 * 1000, WAIT_KEY = 'tripquest.aiwait.';
function waitRec(flightKey) {
  try {
    const w = JSON.parse(localStorage.getItem(WAIT_KEY + flightKey) || 'null');
    return w && Date.now() - w.at < WAIT_MS ? w : null;
  } catch { return null; }
}
function setWait(flightKey, w) {
  try {
    if (w) localStorage.setItem(WAIT_KEY + flightKey, JSON.stringify(w));
    else localStorage.removeItem(WAIT_KEY + flightKey);
  } catch { /* 存不進去就只是會再試一次 */ }
}

// 核心：回傳快取 payload，或（建立者且該產時）產一份、快取、回傳。永不 throw。
//
// 併發安全的關鍵：從「查快取」到「登記 inFlight」這段路上絕不能有 await —— 這裡的
// 每一步都是同步的，JS 單執行緒保證兩個幾乎同時的呼叫，先跑到的那個會不被打斷地
// 做完「查快取 → 查 inFlight → 登記 inFlight」整套，第二個呼叫進來時一定看得到
// 第一個已經登記的 inFlight，不會兩邊都誤判「還沒人在做」而各自真的打一次 API
// （例如 enrichTrip 背景任務跟第一次進頁的 warmTripContent 幾乎同時觸發時）。
// 真正要等的（aiOn 要讀 IndexedDB 金鑰、generate 要打 API）全部搬進 inFlight
// 追蹤的 promise 裡面才 await。
function ensure(tripId, key, sig, generate) {
  const cached = aiTextRec(tripId, key);
  if (cached && cached.sig === sig && cached.payload) return Promise.resolve(cached.payload);

  const flightKey = tripId + ':' + key;
  if (inFlight.has(flightKey)) return inFlight.get(flightKey).catch(() => (cached ? cached.payload : null));

  const p = (async () => {
    try {
      const trip = store.get(tripId);
      if (!trip || !isCreator(trip)) return cached ? cached.payload : null;
      if (!(await aiOn(tripId))) return cached ? cached.payload : null;
      // 等 aiOn 的這段時間，sig 有可能已經被別的呼叫寫好了（沒被 inFlight 擋到的舊快取）
      const cached2 = aiTextRec(tripId, key);
      if (cached2 && cached2.sig === sig && cached2.payload) return cached2.payload;
      const w = waitRec(flightKey);
      if (w && w.sig === sig) return cached ? cached.payload : null;
      let fail = { why: 'AI 沒有給出可用的內容', paid: true };
      const payload = await generate((f) => { fail = f; });
      if (payload && (Array.isArray(payload) ? payload.length : Object.keys(payload).length)) {
        lastFail.delete(tripId + ':' + key);
        setWait(flightKey, null);
        await writePayload(tripId, key, payload, sig);
        return payload;
      }
      lastFail.set(tripId + ':' + key, fail.why);
      if (fail.paid) setWait(flightKey, { sig, at: Date.now(), why: fail.why });
    } catch (e) {
      lastFail.set(tripId + ':' + key, '處理回答時出錯');
      console.warn('[ai]', key, e);
    }
    return cached ? cached.payload : null;
  })().finally(() => inFlight.delete(flightKey));

  inFlight.set(flightKey, p);
  return p;
}

// ---------- 行程模型（給 prompt 用的精簡版）----------
function tripDigest(tripId) {
  return digestFrom(store.get(tripId), store.spotsOf(tripId), placeLookupSync());
}

// 純函式（scripts/postertruthtest.mjs 直接餵合成行程）。
// 主題只給可信類別（trustedThemeOf：從景點庫重算）；拿不到就不給——AI 不知道那是猜的，會當成事實寫進「每天一句」。
// 2026-10-27 之前這裡每天都附 themeForSpot(第一站) 照名字猜的類別名；同一天改成景點帶著的 theme，
// 又查到帶著的也是猜的，再改成重算。lookup 沒給（景點庫沒載好）→ 一律不給主題。
export function digestFrom(trip, spotList, lookup = null) {
  const spots = spotList.slice().sort((a, b) => (a.day || 1) - (b.day || 1) || (a.order || 0) - (b.order || 0) || (a.createdAt || 0) - (b.createdAt || 0));   // 同號比建立時間
  const byDay = new Map();
  for (const s of spots) {
    const d = s.day || 1;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(s);
  }
  const days = [...byDay.entries()].sort((a, b) => a[0] - b[0]).map(([day, list]) => ({
    day,
    region: list[0]?.region || trip.region || '',
    theme: trustedThemeOf(list, lookup) ? themeMeta(trustedThemeOf(list, lookup)).label : '',
    spots: list.map((s) => s.name),
  }));
  return { title: trip.title || '我們的旅程', region: trip.region || '', days, spots };
}

// tripText 的 sig 算式。狀態查詢（aiTextStatus）要跟真正產生時用同一份，
// 不然會出現「說是舊的但按了又不重產」這種鬼打牆。
// export 給 scripts/aicache-dryrun.mjs：判斷雲端那份快取是不是照現在的行程內容產的，要用同一支算式。
export function tripTextSig(d) {
  return sigOf({ v: PROMPT_V, t: d.title, days: d.days.map((x) => [x.day, x.region, x.spots]) });
}

// 上一次產生失敗的原因（只放記憶體，重開就沒了）。
// 失敗本來全部被 catch 吃掉 —— 使用者看到的是「文字沒變」而沒有任何說明，
// 我自己在查這個問題時也一樣看不出卡在哪。至少要留一句話。
const lastFail = new Map();

// ================= 1. 行程表 + 影片文案（一次呼叫）=================
// prompt 裡「每天」那幾行——行程資料只從這裡進 prompt（純函式，postertruthtest 驗它）。
// 那天沒有可靠的主題就不寫主題，不寫「—」以外的任何猜測。
export function tripTextDayList(d) {
  return d.days.map((x) => `第${x.day}天（${[x.region || '—', x.theme].filter(Boolean).join('，')}）：${x.spots.join('、')}`).join('\n');
}

// payload: { subtitle, dayLines:{[day]:string}, videoIntro, videoOutro, narration:{[day]:string} }
export async function ensureTripText(tripId) {
  // 每天的主題要從景點庫重算（trustedThemeOf），先載好；載不到 → placeLookupSync() 是 null → 不給主題。
  // 這個 await 在 ensure() 之前，不影響 ensure() 裡「查快取到登記 inFlight 之間不能 await」那條。
  await loadPlaceLookup().catch(() => {});
  const d = tripDigest(tripId);
  if (!d.days.length) return null;
  const sig = tripTextSig(d);
  return ensure(tripId, 'tripText', sig, async (onFail) => {
    const dayList = tripTextDayList(d);
    const obj = await aiJSON(tripId, {
      feature: 'narrate', maxTokens: 600 + d.days.length * 200, onFail,
      system: '你在幫一份家庭旅遊「行程表海報」與「回憶影片」寫文案。\n'
        + ZH_STYLE
        + '嚴格回一個 JSON 物件，不要多餘文字。',
      prompt:
        `旅程名稱：${d.title}\n${dayList}\n\n` +
        '每天的一句話：**挑那天最有感覺的一件事來寫就好，不要把景點一個一個列出來。**\n'
        + '（反例：「溫泉公園漫步，品嚐在地雞湯，了解水產養殖」——這是清單不是句子。\n'
        + '　正例：「泡完湯再喝碗熱雞湯，這天過得很慢。」）\n\n' +
        '請產生：\n' +
        '{\n' +
        '  "subtitle": "海報副標，一句話，約 12～20 字，點出這趟的味道",\n' +
        '  "dayLines": { "1": "海報上第1天的一句話，約 10～18 字", ... 每天一句 },\n' +
        '  "videoIntro": "影片片頭的一句話，約 12～20 字",\n' +
        '  "videoOutro": "影片片尾的一句話，約 12～20 字",\n' +
        '  "narration": { "1": "影片第1天字卡的一句話，約 12～22 字", ... 每天一句 }\n' +
        '}',
    });
    if (!obj || typeof obj !== 'object') return null;
    const pickMap = (m) => {
      const out = {};
      if (m && typeof m === 'object') for (const k of Object.keys(m)) {
        const v = String(m[k] || '').trim();
        if (v) out[String(parseInt(k, 10) || k)] = v.slice(0, 60);
      }
      return out;
    };
    return {
      subtitle: String(obj.subtitle || '').trim().slice(0, 40) || null,
      dayLines: pickMap(obj.dayLines),
      videoIntro: String(obj.videoIntro || '').trim().slice(0, 40) || null,
      videoOutro: String(obj.videoOutro || '').trim().slice(0, 40) || null,
      narration: pickMap(obj.narration),
    };
  });
}

// ================= 2. 每個景點一句介紹（一次呼叫，全部景點）=================
// payload: { [spotId]: blurb }。同時寫回 spot.blurb（aiBlurb 標記），poster / spot 頁直接讀。
export async function ensureSpotBlurbs(tripId) {
  const spots = store.spotsOf(tripId);
  const targets = spots.filter((s) => !s.blurbManual);
  if (!targets.length) return null;
  const sig = sigOf([PROMPT_V, targets.map((s) => [s.id, s.name, s.region])]);

  // 只問新加的、改過名字的站（2026-12-18）：以前加一站，整趟每一站都重問、重付一次。
  // _n 記每一站當時問的是哪個名字；按「重新產生」（STALE_SIG）或提示詞換版照樣整份重寫
  const nameSig = (s) => sigOf([PROMPT_V, s.name, s.region]);
  const rec = aiTextRec(tripId, 'spotBlurbs');
  const old = (rec && rec.sig !== STALE_SIG && rec.payload && rec.payload._n) ? rec.payload : null;
  const todo = old ? targets.filter((s) => !(old[s.id] && old._n[s.id] === nameSig(s))) : targets;
  const keep = { _n: {} };
  if (old) for (const s of targets) if (!todo.includes(s)) { keep[s.id] = old[s.id]; keep._n[s.id] = old._n[s.id]; }

  const payload = await ensure(tripId, 'spotBlurbs', sig, async (onFail) => {
    if (!todo.length) return keep;
    const d = tripDigest(tripId);
    const list = todo.map((s, i) => `${i + 1}. ${s.name}${s.region ? '（' + s.region + '）' : ''}`).join('\n');
    const arr = await aiJSON(tripId, {
      feature: 'recommend', maxTokens: 400 + todo.length * 150, onFail,
      system: '你是台灣在地旅遊小幫手，正在幫一份行程表寫每個地點的一句介紹。'
        + '每句約 25～40 字，講最有代表性的東西或必拍必吃。同一趟裡句型不要重複。\n'
        + ZH_STYLE
        + '嚴格回一個 JSON 字串陣列，長度與清單相同，順序對應。',
      prompt: `旅程：${d.title}\n地點清單：\n${list}\n\n只回 JSON 陣列，例如 ["…","…"]`,
    });
    if (!Array.isArray(arr)) return null;
    const out = { ...keep, _n: { ...keep._n } };
    let added = 0;
    todo.forEach((s, i) => {
      const line = String(arr[i] || '').trim().replace(/^\d+[.、]\s*/, '').replace(/^["「]|["」]$/g, '');
      if (line.length >= 8) { out[s.id] = line.slice(0, 60); out._n[s.id] = nameSig(s); added++; }
    });
    return added ? out : null;
  });

  // 寫回 spot.blurb（保留內建版當退路；使用者手改過的不動）
  if (payload) {
    for (const s of targets) {
      const line = payload[s.id];
      const fresh = store.getRaw(s.id);
      if (!line || !fresh || fresh.blurbManual) continue;
      if (fresh.blurb === line && fresh.aiBlurb) continue;
      await quiet(() => store.patch(s.id, {
        blurbBuiltin: fresh.blurbBuiltin || (fresh.aiBlurb ? fresh.blurbBuiltin : fresh.blurb) || '',
        blurb: line, aiBlurb: true, aiAt: Date.now(),
      }));
    }
  }
  return payload;
}

// ================= 3. 每個景點的任務名稱與提示（一次呼叫）=================
// 只替換內建模板產生的任務（source: template / generic / view）；策展題與必吃題不動。
export async function ensureSpotQuests(tripId) {
  const spots = store.spotsOf(tripId);
  const editable = [];
  for (const s of spots) {
    const qs = store.questsOf(s.id).filter((q) => ['template', 'generic', 'view', 'ai'].includes(q.source) && !q.titleManual);
    if (qs.length) editable.push({ spot: s, quests: qs });
  }
  if (!editable.length) return null;
  const sig = sigOf([PROMPT_V, editable.map((e) => [e.spot.id, e.spot.name, e.quests.length])]);

  const payload = await ensure(tripId, 'spotQuests', sig, async (onFail) => {
    const blocks = editable.map((e, i) =>
      `${i + 1}. ${e.spot.name}：需要 ${e.quests.length} 個拍照任務`).join('\n');
    const obj = await aiJSON(tripId, {
      feature: 'recommend', maxTokens: 400 + editable.reduce((n, e) => n + e.quests.length, 0) * 200, onFail,
      system: '你在幫一個家庭旅遊拍照 App 出「拍照任務」。每個任務有標題（約 6～12 字，像闖關）'
        + '與提示（一句完整的話，說要拍成怎樣算完成，一看就懂）。要具體。\n'
        + ZH_STYLE
        + '嚴格回 JSON 物件：{"1":[{"title":"…","hint":"…"}],"2":[...]}，數字對應清單編號，每個地點的任務數與清單一致。',
      prompt: `地點與需要的任務數：\n${blocks}`,
    });
    if (!obj || typeof obj !== 'object') return null;
    const out = {};
    editable.forEach((e, i) => {
      const items = obj[String(i + 1)] || obj[i + 1];
      if (Array.isArray(items) && items.length) {
        out[e.spot.id] = items.slice(0, e.quests.length).map((it) => ({
          title: String(it.title || '').trim().slice(0, 24),
          hint: String(it.hint || '').trim().slice(0, 80),
        })).filter((it) => it.title);
      }
    });
    return Object.keys(out).length ? out : null;
  });

  if (payload) {
    for (const e of editable) {
      const items = payload[e.spot.id];
      if (!Array.isArray(items)) continue;
      for (let i = 0; i < e.quests.length && i < items.length; i++) {
        const q = store.getRaw(e.quests[i].id);
        if (!q || q.titleManual) continue;
        if (q.title === items[i].title && q.aiQuest) continue;
        await store.patch(q.id, { title: items[i].title, hint: items[i].hint || q.hint, source: 'ai', aiQuest: true });
      }
    }
  }
  return payload;
}

// ================= 3b. 不在景點庫的景點：由 AI 出題（2026-12-11 Yolin 決定「乙」）=================
// 推翻 v1.74「只有對上景點庫才出題」的一部分，是 Yolin 本人的決定（見 STATUS「守夜 2026-12-11」）。護欄：
//   · 只在這趟開了 AI、有金鑰、是建立者那台時才做（ensure 守：isCreator、aiOn）；額度算進同一個上限（aiJSON 記用量）
//   · 只補「完全沒有任務記錄」的景點：連刪掉的（墓碑）、照片用的中性任務都算有——使用者刪過就不再冒出來
//   · 出的題 source:'aiNew'、aiQuest:true，跟景點庫的題（curated／must／template）在資料上分得開；
//     也不在 ensureSpotQuests 的改寫名單裡（不會被再改一次、多花一次錢）
//   · 失敗就維持留白、原因寫在那一站下面（autoQuestNote）；這裡只在背景補題，不擋加景點
// v1.136.0（Yolin 2026-12-17：「有開啟AI加值，但很多有名的景點還是沒有任務」）：以前整趟一次問、回答上限只有 900，
// 景點一多就寫到一半被截斷、整份默默丟掉。改成每批 AUTO_BATCH 站、一批寫進去再問下一批；
// 多給同一天的前後站，不認識的地方讓它上網查（每批最多 AUTO_SEARCH 次）。
const AUTO_BATCH = 6, AUTO_SEARCH = 3;
const autoRun = new Map();                       // tripId → { done, total }
function tellAuto(tripId, wrote = false) {
  window.dispatchEvent(new CustomEvent('tq-autoquest', { detail: { tripId, wrote } }));
}

// 該由 AI 出題、還沒有題的站（刪過題的不算）
export function autoQuestTargets(tripId) {
  const had = new Set(store.exportRecords().filter((r) => r.type === 'quest' && r.tripId === tripId).map((r) => r.spotId));
  const targets = store.spotsOf(tripId).filter((s) => s.source === 'auto' && !had.has(s.id));
  return targets;
}

// 同一天的前後站：同名的店很多，前後站讓 AI 比較認得出是哪一間
function dayMates(tripId, s) {
  const day = store.spotsOf(tripId).filter((x) => (x.day || 1) === (s.day || 1));
  const i = day.findIndex((x) => x.id === s.id);
  return [day[i - 1], day[i + 1]].filter(Boolean).map((x) => x.name);
}

export async function ensureAutoSpotQuests(tripId) {
  const all = autoQuestTargets(tripId);
  // 旅伴那幾台不照快取自己寫：題目本身會同步過來，各寫一份就重複了
  if (!all.length || !isCreator(store.get(tripId)) || !(await aiOn(tripId))) return null;
  let last = null;
  try {
    for (let i = 0; i < all.length; i += AUTO_BATCH) {
      autoRun.set(tripId, { done: i, total: all.length });
      tellAuto(tripId, i > 0);                   // 上一批寫好了：先畫出來，不等全部做完
      const r = await autoBatch(tripId, all.slice(i, i + AUTO_BATCH));
      if (!r) break;                             // 這一批沒寫進去（沒網路、上限到了…）：後面的不再花錢
      last = r;
    }
  } finally { autoRun.delete(tripId); tellAuto(tripId); }
  return last;
}

// 一批：問、寫進去。真的有寫進題目才回 payload（{ [spotId]: [{ title, hint }] }），否則 null
async function autoBatch(tripId, targets) {
  const sig = sigOf([PROMPT_V, targets.map((s) => [s.id, s.name])]);

  const payload = await ensure(tripId, 'autoQuests', sig, async (onFail) => {
    const trip = store.get(tripId);
    const list = targets.map((s, i) => {
      const near = dayMates(tripId, s);
      return `${i + 1}. ${s.name}${s.region ? '（' + s.region + '）' : ''}${near.length ? '｜同一天前後站：' + near.join('、') : ''}`;
    }).join('\n');
    const obj = await aiJSON(tripId, {
      feature: 'recommend', maxTokens: 4000, timeout: 120000, search: AUTO_SEARCH, onFail,
      system: '你在幫一個家庭旅遊拍照 App 替地點出「拍照任務」。每個地點出 2 個。每個任務有標題（約 6～12 字，像闖關）'
        + '與提示（一句完整的話，說要拍成怎樣算完成）。'
        + '認識的地點直接出題，題目要用到那裡真正有名的東西；不認識的才上網查，查的時候帶上地區。'
        + '「同一天前後站」只用來認出是哪裡，不要替它們出題。'
        + '查了還是不確定，就出不靠地點特色也能做的題（合照、招牌、門口、當下吃的喝的），不要編造那裡有什麼。\n'
        + ZH_STYLE
        + '最後只回 JSON 物件，前後都不要加說明：{"1":[{"title":"…","hint":"…"},{"title":"…","hint":"…"}],"2":[...]}，數字對應清單編號。',
      prompt: `旅程：${(trip && trip.title) || ''}\n地點：\n${list}`,
    });
    if (!obj || typeof obj !== 'object') return null;
    const out = {};
    targets.forEach((s, i) => {
      const items = obj[String(i + 1)] || obj[i + 1];
      if (!Array.isArray(items)) return;
      const qs = items.slice(0, 2).map((it) => ({
        title: String((it && it.title) || '').trim().slice(0, 24),
        hint: String((it && it.hint) || '').trim().slice(0, 80),
      })).filter((it) => it.title);
      if (qs.length) out[s.id] = qs;
    });
    return Object.keys(out).length ? out : null;
  });

  let wrote = 0;
  if (payload) {
    // 寫之前再看一次：等 AI 的這幾秒，使用者可能已經自己加了題、或把景點刪了
    const now = new Set(store.exportRecords().filter((r) => r.type === 'quest' && r.tripId === tripId).map((r) => r.spotId));
    for (const s of targets) {
      const items = payload[s.id];
      if (!Array.isArray(items) || now.has(s.id) || !store.get(s.id)) continue;
      for (let i = 0; i < items.length; i++) {
        await quiet(() => store.put({
          id: uuid(), type: 'quest', tripId, spotId: s.id,
          title: items[i].title, hint: items[i].hint, kind: 'thing',
          source: 'aiNew', aiQuest: true, order: i, refImage: null, when: null,
        }));
        wrote++;
      }
    }
  }
  return wrote ? payload : null;
}

// 沒任務的站下面那一行：為什麼還沒有題（v1.136.0）
export async function autoQuestNote(tripId) {
  const trip = store.get(tripId);
  if (!trip) return '';
  const mine = isCreator(trip);
  if (!trip.aiEnabled) return mine ? '到「旅程設定」開啟 AI 加值，就會自動出題' : '建立行程的人開啟 AI 加值，就會自動出題';
  if (!mine) return '建立行程的那支手機打開這趟，出好的題會同步過來';
  const run = autoRun.get(tripId);
  if (run) return `AI 正在出題（${run.done}／${run.total} 站）`;
  const can = await canRegenerate(tripId);
  if (can.why === 'noKey') return '這支手機沒有 AI 金鑰，到「旅程設定」貼上就會出題';
  if (can.why === 'cap') return 'AI 額度用完了，到「旅程設定」調高上限就會出題';
  const w = waitRec(tripId + ':autoQuests');
  if (w) return `AI 這次沒出成（${w.why}），過幾小時打開會再試`;
  if (warmingTrips.has(tripId)) return 'AI 等一下就會出題';
  const f = lastFail.get(tripId + ':autoQuests');
  return f ? `AI 這次沒出成（${f}），下次打開會再試` : '';
}

// ================= 4. 照片字幕（只補使用者沒寫 caption 的）=================
// payload: { [photoHash]: caption }
// 只問還沒有字幕的、每批 CAP_BATCH 張（2026-12-18）：以前多拍一張，進相簿頁就把整趟的字幕全部重寫、重付一次錢，
// 已經看過的字幕也跟著換掉。按「重新產生」（STALE_SIG）或提示詞換版才會整份重寫。
const CAP_BATCH = 30;
const capSig = (hashes) => `c${PROMPT_V}:` + sigOf(hashes.slice().sort());
// 沒有 c 前綴的是改版前（PROMPT_V 2）產的：提示詞沒換，照用
const capReusable = (sig) => !!sig && sig !== STALE_SIG && (/^c\d+:/.test(sig) ? sig.startsWith(`c${PROMPT_V}:`) : PROMPT_V === 2);
export async function ensurePhotoCaptions(tripId) {
  const gone = new Set(store.exportRecords().filter((r) => r.type === 'retraction').map((r) => r.submissionId));
  const subs = store.submissionsOfTrip(tripId).filter((s) => !gone.has(s.id) && !store.photoCaption(s).trim());
  const seen = new Set();
  const targets = [];
  for (const s of subs) {
    if (seen.has(s.photoHash)) continue;
    seen.add(s.photoHash);
    const q = store.getRaw(s.questId);
    const spot = q ? store.getRaw(q.spotId) : null;
    const tag = store.photoTag(s);
    const member = tag.photographerId ? store.getRaw(tag.photographerId) : null;
    targets.push({ hash: s.photoHash, quest: q?.title || '', spot: spot?.name || '', who: member?.displayName || '', day: spot?.day || 1 });
  }
  if (targets.length < 2) return null;
  const all = targets.map((t) => t.hash);
  const rec = aiTextRec(tripId, 'photoCaptions');
  let have = rec && capReusable(rec.sig) ? { ...rec.payload } : {};
  if (rec && rec.sig === capSig(all)) return rec.payload;      // 問過了（AI 沒給的那幾張不再反覆問）
  const old = (rec && rec.payload) || {};                     // 重寫時還沒輪到的先留舊的，不要寫回一半就不見
  const todo = targets.filter((t) => !have[t.hash]);
  if (!todo.length) return have;
  for (let i = 0; i < todo.length; i += CAP_BATCH) {
    const last = i + CAP_BATCH >= todo.length;
    const batch = todo.slice(i, i + CAP_BATCH);
    const got = await captionBatch(tripId, batch, have, last ? capSig(all) : capSig(Object.keys(have).concat(batch.map((t) => t.hash))), old);
    if (!got) break;                                            // 這一批沒成：前面寫好的留著，後面的不再花錢
    have = got;
  }
  return Object.keys(have).length ? have : null;
}

// 一批：跟已經有的合在一起寫進去。沒產成回 null
async function captionBatch(tripId, targets, have, sig, old = {}) {
  const r = await ensure(tripId, 'photoCaptions', sig, async (onFail) => {
    const list = targets.map((t, i) => `${i + 1}. 第${t.day}天 ${t.spot}｜任務：${t.quest}${t.who ? '｜拍攝：' + t.who : ''}`).join('\n');
    const arr = await aiJSON(tripId, {
      feature: 'narrate', maxTokens: 400 + targets.length * 80, onFail,
      system: '你在幫家庭旅遊相簿的每張照片寫一句短字幕，約 8～16 字，溫暖具體、像在說回憶。\n'
        + ZH_STYLE
        + '嚴格回 JSON 字串陣列，長度與清單相同、順序對應。',
      prompt: `照片清單：\n${list}\n\n只回 JSON 陣列`,
    });
    if (!Array.isArray(arr)) return null;
    const out = { ...old, ...have };
    let added = 0;
    targets.forEach((t, i) => {
      const c = String(arr[i] || '').trim().replace(/^\d+[.、]\s*/, '').replace(/^["「]|["」]$/g, '');
      if (c.length >= 4) { out[t.hash] = c.slice(0, 40); added++; }
    });
    return added ? out : null;
  });
  const now = aiTextRec(tripId, 'photoCaptions');
  return now && now.sig === sig ? r : null;
}

// ================= 5. 最終回顧文案 =================
// facts: 從 buildRecap 出來的精簡數字。payload: { opening, weather, topSpot, longest, closing }
export async function ensureRecapText(tripId, facts) {
  if (!facts) return null;
  const sig = sigOf({
    v: PROMPT_V,
    t: facts.title, ph: facts.photoCount, sp: facts.spotCount, km: facts.distanceKm,
    done: facts.doneCount, foods: (facts.foods || []).length, people: facts.people,
    hi: facts.weather?.hi, lo: facts.weather?.lo,
  });
  return ensure(tripId, 'recapText', sig, async (onFail) => {
    const obj = await aiJSON(tripId, {
      feature: 'narrate', maxTokens: 800, onFail,
      system: '你在幫一份家庭旅遊「成果回顧」寫文案。溫暖、具體帶到數字。\n'
        + ZH_STYLE
        + '嚴格回一個 JSON 物件，不要多餘文字。',
      prompt:
        `旅程：${facts.title}\n` +
        `${facts.dayCount} 天、${facts.people} 人、去了 ${facts.spotCount} 個地方、拍 ${facts.photoCount} 張、` +
        `完成 ${facts.doneCount}/${facts.questTotal} 個任務${facts.distanceKm >= 0.1 ? `、走約 ${facts.distanceKm} 公里` : ''}${facts.interactions != null ? `、互動 ${facts.interactions} 次` : ''}。\n` +
        (facts.weather ? `天氣最高 ${facts.weather.hi} 度、最低 ${facts.weather.lo} 度、${facts.weather.rainyDays || 0} 天下雨。\n` : '') +
        (facts.topSpot ? `最多照片：${facts.topSpot.name}（${facts.topSpot.photos} 張）。\n` : '') +
        (facts.longestSpot ? `待最久：${facts.longestSpot.name}。\n` : '') +
        ((facts.foods || []).length ? `吃到：${facts.foods.map((f) => f.title).slice(0, 6).join('、')}。\n` : '') +
        '\n請產生：\n{\n' +
        '  "opening": "開場一句話，約 15～28 字，總結這趟",\n' +
        '  "weather": "把天氣講成一句完整的話（沒有天氣資料就回空字串）",\n' +
        '  "topSpot": "把最多回憶的地方講成一句完整的話（沒有就空字串）",\n' +
        '  "closing": "結尾一句話，約 12～20 字，留念的話"\n}',
    });
    if (!obj || typeof obj !== 'object') return null;
    const s = (v) => String(v || '').trim().slice(0, 80);
    const out = { opening: s(obj.opening), weather: s(obj.weather), topSpot: s(obj.topSpot), closing: s(obj.closing) };
    return (out.opening || out.closing) ? out : null;
  });
}

// 這趟的文案是不是最新的？不是的話，**為什麼**。
//
// 每一種失敗以前都是靜默的（isCreator 不過、沒有金鑰、超過上限、API 掛掉），
// 使用者只看得到「文字沒變」。這支把原因講出來，旅程設定才有東西可以顯示。
// 回傳 state: 'off' | 'fresh' | 'stale'，stale 時帶 why。
export async function aiTextStatus(tripId) {
  const trip = store.get(tripId);
  if (!trip || !trip.aiEnabled) return { state: 'off' };
  const d = tripDigest(tripId);
  if (!d.days.length) return { state: 'off' };
  const rec = aiTextRec(tripId, 'tripText');
  if (rec && rec.sig === tripTextSig(d) && rec.payload) return { state: 'fresh' };

  const fail = lastFail.get(tripId + ':tripText');
  if (!isCreator(trip)) return { state: 'stale', why: 'notCreator' };
  const { getTripKey } = await import('./aikeys.js');
  const k = await getTripKey(tripId);
  if (!k || !k.key) return { state: 'stale', why: 'noKey' };
  if ((k.usedMicroUsd || 0) >= (k.capUsd ?? 2) * 1e6) return { state: 'stale', why: 'cap' };
  if (fail) return { state: 'stale', why: 'failed', detail: fail };
  return { state: 'stale', why: 'pending', hasOld: !!rec };
}

// 能不能在這台裝置上重新產生？不能的話**不要先刪** —— 刪了又產不回來，
// 影片字卡會直接變空白（v1.72.0 就是這樣，實測確認）。
export async function canRegenerate(tripId) {
  const trip = store.get(tripId);
  if (!trip || !trip.aiEnabled) return { ok: false, why: 'off' };
  if (!isCreator(trip)) return { ok: false, why: 'notCreator' };
  const { getTripKey } = await import('./aikeys.js');
  const k = await getTripKey(tripId);
  if (!k || !k.key) return { ok: false, why: 'noKey' };
  if ((k.usedMicroUsd || 0) >= (k.capUsd ?? 2) * 1e6) return { ok: false, why: 'cap' };
  return { ok: true };
}

// 把這趟已經產好的 AI 文案標成過期，下次進行程頁就會重新產一份；**產出來之前舊的留著**。
// 以前是先刪再產：沒網路、供應商忙的時候按下去，舊文案沒了、新的也沒來，而且刪除會同步給旅伴。
// 給「文案讀起來怪怪的」時用 —— AI 的輸出沒辦法事先保證，總要有一條重來的路。
// aiText 是同步記錄，新的一份產好後旅伴那邊也會換：大家看的本來就該是同一份文案。
const STALE_SIG = 'redo';
export const AI_TEXT_KEYS = ['tripText', 'spotBlurbs', 'spotQuests', 'photoCaptions', 'recapText'];

export async function clearTripText(tripId) {
  // 進頁時那一輪可能還在跑：等它收工再標過期，不然「重新產生」會搭到它的車、什麼都沒重產
  if (warmingTrips.has(tripId)) await warmingTrips.get(tripId);
  for (const key of [...AI_TEXT_KEYS, 'autoQuests']) setWait(tripId + ':' + key, null);
  let n = 0;
  for (const key of AI_TEXT_KEYS) {
    const rec = aiTextRec(tripId, key);
    if (rec) { await store.patch(rec.id, { sig: STALE_SIG }); n++; }
  }
  return n;
}
// 標成過期之後，行程頁會產的那三份還有沒有沒換成新的（給「重新產生」講實話用）
export function redoPending(tripId) {
  return ['tripText', 'spotBlurbs', 'spotQuests'].some((key) => { const r = aiTextRec(tripId, key); return !!r && r.sig === STALE_SIG; });
}
export const redoFailWhy = (tripId) => ['tripText', 'spotBlurbs', 'spotQuests'].map((k) => lastFail.get(tripId + ':' + k)).find(Boolean) || '';

// 行程頁載入時在背景把該產的都產一產（安靜、有快取就秒回）。
// 回傳 true = 這次真的有新內容產生 / 更新（呼叫端才需要重繪，避免無限重繪）。
//
// 同一個 tripId 同時只會真的跑一份：trip.js 進頁會呼叫、enrichTrip 補完景點後的
// 重繪也會再呼叫一次，兩個幾乎同時發生時不能各自都去產生 / 花錢一次。
const warmingTrips = new Map();
export function warmTripContent(tripId) {
  if (warmingTrips.has(tripId)) return warmingTrips.get(tripId);
  const p = (async () => {
    const trip = store.get(tripId);
    if (!trip || !trip.aiEnabled) return false;
    const before = warmStamp(tripId);
    try {
      await ensureAutoSpotQuests(tripId);
      await ensureTripText(tripId);
      await ensureSpotBlurbs(tripId);
      await ensureSpotQuests(tripId);
    } catch { /* 靜默 */ }
    return warmStamp(tripId) !== before;
  })().finally(() => warmingTrips.delete(tripId));
  warmingTrips.set(tripId, p);
  return p;
}

function warmStamp(tripId) {
  const parts = ['tripText', 'spotBlurbs', 'autoQuests', 'spotQuests'].map((k) => {
    const r = aiTextRec(tripId, k);
    return k + (r ? r.sig + ':' + r.aiAt : '-');
  });
  for (const s of store.spotsOf(tripId)) if (s.aiBlurb) parts.push(s.id + s.blurb);
  return parts.join('|');
}

// 這趟有沒有用到 AI 文案（給畫面顯示「✨ 由 AI 生成」小標記）
export function tripUsesAiText(tripId) {
  const trip = store.get(tripId);
  if (!trip || !trip.aiEnabled) return false;
  return ['tripText', 'spotBlurbs', 'spotQuests', 'photoCaptions', 'recapText']
    .some((k) => { const r = aiTextRec(tripId, k); return r && r.payload; });
}

void aiComplete;
