// 「複製行程圖提示詞」（v1.112.1；docs/ART_行程海報生圖流程.md 第 1.0 節的新流程）。
//
// Yolin 2026-12-11 15:32 定（原話）：「提示詞可以送出全部景點名，包含日期和住宿，有些飯店就是這趟旅程最重要的點
// 半自動，但如果還要手動貼的話是否就給我提示詞，我再丟來給你就好，因為你就可以直接將我的提示詞呼叫codex並在取得圖片後做疊字」
//
// 所以 App 只做一件事：把這趟組成一整段文字，一鍵複製。Yolin 貼到討論串，由 Claude 在電腦上叫 codex 生無字背景、
// 照 ART 流程切圖疊字。App 裡不生圖、不上傳、不疊字（e2、e3 不做）。
//
// 內容兩塊：
//   ① 無字背景的提示詞（英文，照 ART 第 2.2 節的骨架；地名放括號只定位，寫明不准畫出字）
//   ② 疊字用的行程資料表（中文；海報上的字只從這張表讀，不讓生圖畫字——ART 第 3.1 節）
// 隱私（Yolin 15:32 放寬 11 月的規則）：景點名、住宿名、日期都可以送；**人名不放**（旅伴名單一律不碰）。
// 純函式：輸入是記錄，測試在 node 裡直接跑（scripts/artprompttest.mjs）。

import { LEG_LABEL, LEG_MODES } from './legs.js';
import { storedLegMin } from './autolegs.js';

// v1.116.2（12-12 第一次真的照 1.0 節跑，看出四件事；協調者排進這一版）：
//   1. 地圖範圍：以前寫「map of (日本)」→ 畫整個國家。改成「這個國家裡、下面這些地點所在的那一塊」；
//      景點有自己的座標（景點庫、免費地圖來的，記錄裡的 lat/lng）時再附經緯度範圍。**Google 的座標不用**——
//      條款只准畫在 Google 地圖上（gcoords.js 檔頭），這裡也根本拿不到（gcoords 不在記錄裡）。
//   2. 同一個地點只畫一景：place ID 一樣、或座標相距 150 公尺內、或名字一樣的併成一列（括號裡兩個名字都列）。
//      同一個城市的幾站畫成一群（寫一句通則，交給生圖照真實位置排）。
//   3. 交通時間跟行程頁一致：行程頁先寫存著的約略時間、沒有才寫路線服務算的。存著的是自動查的（Google）就不能帶出 App
//      （投票定案、gmaptest GL01）——那一段只寫方式、不寫時間，免得寫出一個跟畫面不一樣的數字；使用者自己填的照寫。
//   4. 空白區不寫死在右邊：照座標範圍的長寬決定（南北長 → 右側；東西長 → 地圖下方）；沒有座標就把兩種都寫給生圖去挑。
// v1.117.0（Yolin 12-12 16:56：「請也保留著那個做法，但路線要換新的表示方式，細虛線不好看」）：兩種版面都給。
//   ① 真實地圖版（v1.116.2 的做法，一字不改）；③ 沿路示意版（新增：路照天數蛇行、景沿路排，12-12 poster3 的做法）。
//   ③ 放在 ② 後面，① ② 的內容與切法不變（artprompttest 的 AP01～AP17 原樣照過）。
//   挑哪一張由 Claude 生圖時看行程形狀決定：路線交錯少用 ①、交錯多用 ③、拿不準兩張都出——App 只附一個事實
//   （同一個地點排在不同天的有幾個），不替使用者猜。兩種的疊字都用 scripts/art-poster.mjs（粗彩色路，不用細虛線）。
// v1.120.0（Yolin 12-14 09:30 看過 poster9：「行程表擋到背景圖了，且這個行程表表示方法不好看，我希望照著定案成品那樣做，
//   不用列出每一個行程的時間點、虛線拉出，另外有關旭川的問題可以考慮景點距離遠的一樣拉過去顯示，但像札幌很多點的只要顯示
//   一個點、且不用列出代表的景點名，像定案成品那樣」）：
//   ① 的空白區改成定案成品的擺位：框放在地圖左右兩側（南北長）或上下（東西長）的空海／留白，不再壓在景上。
//   開頭寫新的疊字規則：框只列站名與住宿（不列時間、交通），虛線拉到那天的編號圈；路上的點依地區分群
//   （同一城市、15 公里內併成一個點；遠的另成一點；點旁不標名字）。分群由生圖的人查公開的大概位置做（App 不帶 Google 座標）。
//   ② 資料表照舊（時間、交通留在表裡，疊字工具不畫）。v1.118.0、v1.119.0 沒推，這版接在 v1.117.0 之上。
// v1.121.0（Yolin 12-14 看過 poster11a、11c 選 B「連住同一地的幾天合成一個框」；12-14「空白處可以放美食、或是天氣提醒等等資訊，
//   美食資訊請你找網路上推薦的」「也可以讓codex設計幾張吉祥物吃美食的照片」）：
//   1. 經緯度範圍四邊留邊、往外取整；有一個景點沒座標就不給範圍。住宿跟景點同名只畫一景。③ 重遊的那幾天也有自己那一區。
//   2. 開頭的說明改成合併框：連住同一間的連續幾天一個框（框頭「第 a～b 天」、編號圈「a-b」）；① 的空白區照框數寫。
//   3. 有哪一晚沒對到住宿（沒填，或住宿沒填日期）：開頭寫出來（合併框只能照猜），複製時畫面也提醒（js/views/trip.js 用 missingStayNights）。
//   4. 資訊區（當地美食、天氣提醒）的內容不是 App 資料：做圖時上網查，開頭寫規則；另附 ④ 吉祥物吃美食小圖的提示詞（洋紅底、無字）。
const CLOSE_M = 150;
const distM = (a, b) => {
  const R0 = 6371000, toR = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R0 * Math.asin(Math.sqrt(x));
};
const hasXY = (p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
const pidOf = (p) => (p && (p.googlePlaceId || p.placeId)) || '';
const nameKey = (n) => String(n || '').replace(/\s+/g, '').toLowerCase();
const sameSpot = (a, b) => (pidOf(a) && pidOf(a) === pidOf(b))
  || (hasXY(a) && hasXY(b) && distM(a, b) <= CLOSE_M)
  || (nameKey(a.name) && nameKey(a.name) === nameKey(b.name));
const fmtMin = (v) => { const hh = Math.floor(v / 60), mm = v % 60; return hh ? `${hh} 小時${mm ? ` ${mm} 分` : ''}` : `${mm} 分`; };   // 同 trip.js 的 fmtLegMin
// 這一段寫什麼時間：跟行程頁 fillLegMinutes 同一個順序（存著的優先、再來路線服務）；自動查的（Google）不帶出 App
export function legTimeText(prev, s, legTimes) {
  const v = storedLegMin(prev, s);
  if (v != null) return s.legAutoFrom === prev.id ? '' : `約 ${fmtMin(v)}`;
  const lt = legTimes.get(`${prev.id}>${s.id}`);
  return lt && lt.text ? clean(lt.text) : '';
}

export const GROUP_KM = 15;   // 路上的點分群門檻（ART 第 1.4 節；scripts/art-poster-lib.mjs 同一個數字，artpostertest 對過）
const clean = (s) => String(s == null ? '' : s).replace(/[\r\n\t]+/g, ' ').trim();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// 北半球（行程幾乎都在台灣、日本）；南半球的季節反過來——App 不知道緯度就照北半球寫，交給 Claude 看資料表再改
export function seasonOf(month) {           // month：1～12
  return [12, 1, 2].includes(month) ? 'winter' : month <= 5 ? 'spring' : month <= 8 ? 'summer' : 'autumn';
}
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayCount = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000) + 1;

// buildArtPrompt 的參數（函式在下面）——trip：行程記錄；place：目的地的名字（新行程不存 region——create.js 12-10 起不問城市——呼叫端給國家名）；
// spots：這趟的景點（已排好：天、順序）；stays：住宿記錄；timeOf(spot) → 'HH:MM' 或 ''；
// legTimes：「甲 id>乙 id」→ { text: '約 N 分' }，跟行程海報同一份（只讀路線快取，itinposter 的 legTimesOf）
// 每天住哪：入住日到退房前一天（有日期才算；沒日期的列在最後「日期沒填」）。buildArtPrompt 與 missingStayNights 共用
function stayNights({ trip, spots = [], stays = [] }) {
  const t = trip || {};
  const start = ISO.test(t.startDate || '') ? t.startDate : '';
  const end = ISO.test(t.endDate || '') ? t.endDate : '';
  const maxDay = Math.max(0, ...spots.map((s) => s.day || 1));
  const days = start && end ? Math.max(dayCount(start, end), maxDay) : maxDay;
  const dateOf = (d) => (start ? addDays(start, d - 1) : '');
  const nightStay = new Map();
  const undated = [], outside = [];
  for (const s of stays) {
    const n = clean(s.name);
    if (!n) continue;
    if (start && ISO.test(s.checkIn || '') && ISO.test(s.checkOut || '')) {
      let hit = false;
      for (let d = 1; d <= days; d++) { const iso = dateOf(d); if (iso >= s.checkIn && iso < s.checkOut) { nightStay.set(d, n); hit = true; } }
      if (!hit) outside.push(`${n}（${s.checkIn}～${s.checkOut}）`);   // 日期填了、但不在行程裡：照實列，不默默丟掉
    } else undated.push(n);
  }
  return { t, start, end, days, dateOf, nightStay, undated, outside };
}
// 沒對到住宿的晚上（第 1 天到倒數第 2 天；最後一天回家、不算）：沒填住宿，或住宿沒填日期（排不進哪一晚）都算。行程沒填起訖日期就算不出來，回 []（開頭另外寫「沒有填日期」）
function missingNights(days, dated, nightStay) {
  if (!dated) return [];
  const out = [];
  for (let d = 1; d < days; d++) if (!nightStay.get(d)) out.push(d);
  return out;
}
export function missingStayNights({ trip, spots = [], stays = [] }) {
  const r = stayNights({ trip, spots, stays });
  return missingNights(r.days, r.start && r.end, r.nightStay);
}
// 複製之後的提醒（js/views/trip.js 的 copyArtPrompt 用；artprompttest AP23 驗字）
export function artCopyToast(gaps) {
  return gaps.length
    ? `已複製。提醒：第 ${gaps.join('、')} 天晚上沒對到住宿（沒填住宿，或住宿沒填日期），行程圖的住宿安排會缺，建議先補再複製`
    : '已複製。貼到討論串給 Claude，就會幫你生行程圖';
}

// ---------- v1.122.0：精簡提示詞（App「複製行程圖提示詞」現在複製的是這一份） ----------
// Yolin 12-14 看過 poster16（照他給 ChatGPT 的那種寫法、連字一起交給 codex 畫）：「可以，另外右欄也是由下往上排，
// 地圖位子示意用而已 不用要求太精準。範例圖你可以存在資料夾內，每一次要生成時再讓Codex參考」。
// 所以複製的內容改成他那種精簡格式：開頭一句＋標題、目的地、日期、每天（日期＋正確的星期＋地點）、住宿安排，
// 不帶時間與交通方式；結尾幾句最少的要求。範例圖與吉祥物圖由 Claude 生圖時附上（吉祥物圖在 docs/art-ref/、風格範例在本機 art-inbox/ref/；ART 第 0.5 節）。
// 下面的 buildArtPrompt（①②③④，疊字流程）留著當備用（ART 1.0～1.5 節），App 畫面不再複製它。
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
// 'YYYY-MM-DD' → '1/16（日）'；星期用 UTC 算（日期字串沒有時區，跟 addDays 同一套），不看手機的時區
export function mdw(iso) {
  const d = new Date(iso + 'T00:00:00Z');
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEK[d.getUTCDay()]}）`;
}
const md = (iso) => mdw(iso).replace(/（.）$/, '');
// v1.128.0（Yolin 2026-12-15：「這段文字是APP產生的複製給你的，我認為附圖這些不該有，應該是給個提示讓你知道要去哪個資料夾取吉祥物或範例圖片」）：
// 這段是貼到討論串給 Claude 的，不是連圖一起丟給生圖工具的——貼的人手上沒有附圖。所以不再寫「附圖」，改成寫明照哪一份流程、圖去哪個資料夾拿。
// 路徑都是專案裡的相對位置（樣式範例圖有真實行程的日期，只放本機那個資料夾、不進 repo）。Claude 組給生圖工具的提示詞時，再把「附圖順序」那一段補上（ART 第 0.6 節）。
export const SIMPLE_OPENING = '請照 TripQuest 專案的 docs/ART_行程海報生圖流程.md 第 0.6 節，用下面的行程生一張行程圖。'
  + '樣式範例圖在 art-inbox/ref/（主範本 style_ref_1214.jpg）；吉祥物的樣板與設定圖在 docs/art-ref/'
  + '（mascots_poses_A_1214.jpg、mascots_poses_B_1214.jpg、mascots6_front_sheet.png、mascot7_feifei_sheet.jpg）。'
  + '請用這七隻吉祥物設計出對應這趟行程的動作，如滑雪、吃拉麵等等。';
export const SIMPLE_RULES = [
  '要求：',
  '- 文字用繁體中文，標題、日期、地名、飯店名照上面逐字寫，不要增刪改字；日期旁的星期照上面寫，不要自己算。',
  '- 每天的小框照天數「由上往下」排：左欄由上往下排完，再接右欄，右欄也是由上往下。不要由下往上排。',
  '- 小框只寫地點，不寫時間、不寫交通方式。',
  '- 底部讓角色排排坐、各吃一樣當地美食，每隻表情不同。',
  '- 七隻吉祥物每隻都要出現：地圖上各一次、底部各一次，同一隻不要重複出現；毛色與特徵照吉祥物樣板，可以換裝。',
  '- 地圖上各地點的位置示意即可，不用精準。',
];
export function buildArtPromptSimple({ trip, place = '', spots = [], stays = [] }) {
  const { t, start, end, days, dateOf, nightStay, undated, outside } = stayNights({ trip, spots, stays });
  const region = clean(place) || clean(t.region);
  const byDay = new Map();
  for (const s of spots) { const d = s.day || 1; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(s); }
  const rows = [SIMPLE_OPENING];
  rows.push(`標題：${clean(t.title) || '（沒有標題）'}`);
  rows.push(`目的地：${region || '（沒有填）'}`);
  rows.push(`日期：${start && end ? `${start} ～ ${end}（${days} 天）` : start ? `${start} 起（${days} 天）` : `沒有填日期（${days} 天）`}`);
  rows.push('');
  for (let d = 1; d <= days; d++) {
    const names = [];
    for (const s of byDay.get(d) || []) { const n = clean(s.name); if (n && !names.includes(n)) names.push(n); }   // 同一天同名只列一次
    // 天數一行、地點一站一行（12-14 poster17 甲：寫成「第 1 天 1/16（日）：甲、乙」，codex 把冒號照抄進每個框頭）
    rows.push(`第 ${d} 天${dateOf(d) ? ` ${mdw(dateOf(d))}` : ''}`);
    rows.push(...(names.length ? names.map((n) => `・${n}`) : ['（沒有排景點）']));
  }
  // 住宿安排：連住同一間的連續幾晚一行（入住那晚 ～ 最後一晚，共 N 晚）
  const lodge = [];
  for (let d = 1; d <= days; d++) {
    const st = nightStay.get(d), g = lodge.at(-1);
    if (!st) continue;
    if (g && g.stay === st && g.last === d - 1) { g.last = d; } else lodge.push({ stay: st, first: d, last: d });
  }
  if (lodge.length || undated.length || outside.length) {
    rows.push('');
    rows.push('住宿安排：');
    for (const g of lodge) {
      const n = g.last - g.first + 1;
      rows.push(`${md(dateOf(g.first))}${n > 1 ? ` ～ ${md(dateOf(g.last))}` : ''}（共${n}晚）${g.stay}`);
    }
    for (const n of undated) rows.push(`（日期沒填）${n}`);
    for (const n of outside) rows.push(`（不在行程日期內）${n}`);
  }
  rows.push('');
  rows.push(...SIMPLE_RULES);
  return rows.join('\n');
}

// ---------- 備用：疊字流程的四塊（①②③④；ART 1.0～1.5 節） ----------
export function buildArtPrompt({ trip, place = '', spots = [], stays = [], timeOf = () => '', legTimes = new Map() }) {
  const { t, start, end, days, dateOf, nightStay, undated, outside } = stayNights({ trip, spots, stays });
  const month = start ? Number(start.slice(5, 7)) : 0;
  const season = month ? seasonOf(month) : '';
  const region = clean(place) || clean(t.region);
  const byDay = new Map();
  for (const s of spots) { const d = s.day || 1; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(s); }

  // 合併框（v1.121.0）：連住同一間的連續幾天一組；當晚沒住宿的那天（通常是最後一天）自己一組。疊字工具 stayGroups 另外照地點併
  // 「沒寫住宿、但結束在前一晚住處」的那天，所以這裡的框數是上限（空白區照這個數留，寧可多留）
  const groups = [];
  for (let d = 1; d <= days; d++) {
    const st = nightStay.get(d), g = groups.at(-1);
    if (st && g && g.stay === st) g.days.push(d); else groups.push({ stay: st || '', days: [d] });
  }
  const gaps = missingNights(days, start && end, nightStay);

  // ---------- ① 無字背景的提示詞 ----------
  const scenes = [];
  const drawnStay = new Set();                 // 同一間住好幾晚只畫一景
  const places = [];                           // 去重後的景點：{ rep, names: [...] }，照第一次出現的順序
  for (let d = 1; d <= days; d++) for (const s of byDay.get(d) || []) {
    if (!clean(s.name)) continue;
    const hit = places.find((p) => p.all.some((x) => sameSpot(x, s)));
    if (hit) { hit.all.push(s); if (!hit.names.includes(clean(s.name))) hit.names.push(clean(s.name)); }
    else places.push({ all: [s], names: [clean(s.name)], day: d });
  }
  // v1.121.0：住宿跟某個景點同名（例如住的度假村也排成景點）就只畫一景——景點那一列加一句「也是住的地方」，不另列住宿
  const placeOfStay = (n) => places.find((p) => p.names.some((x) => nameKey(x) === nameKey(n)));
  const stayPlaces = new Set([...nightStay.values(), ...undated].map(placeOfStay).filter(Boolean));
  const sceneOf = (p) => `- (${p.names.join(' / ')}): a small watercolor scene of what this place looks like${stayPlaces.has(p) ? '; it is also the hotel or inn of this trip, so draw it a little larger than the others' : ''}. Draw only the scenery; never write the name.`;
  for (let d = 1; d <= days; d++) {
    for (const p of places.filter((x) => x.day === d)) scenes.push(sceneOf(p));
    const st = nightStay.get(d);
    if (st && !placeOfStay(st) && !drawnStay.has(st) && drawnStay.add(st)) scenes.push(`- (${st}): a small watercolor scene of this hotel or inn and its surroundings, drawn a little larger than the others because it is an important stop of this trip. Every wall and sign is blank.`);
  }
  for (const n of undated) if (!placeOfStay(n) && !drawnStay.has(n) && drawnStay.add(n)) scenes.push(`- (${n}): a small watercolor scene of this hotel or inn. Every wall and sign is blank.`);
  // 景點自己的座標（記錄裡的 lat/lng；Google 的座標不在記錄裡、也不用）
  // v1.121.0：每一個有名字的景點都有座標才給範圍（缺一個就不給：缺的那個常常正是範圍邊上的點，12-14 洞爺、Tomamu 被切在外面）；
  // 四邊各留邊（跨度的 15%，至少 0.2 度），再往外取整到 0.1 度——以前直接四捨五入，邊上的點會落在範圍外
  const named = spots.filter((s) => clean(s.name));
  const xy = named.filter(hasXY);
  let bbox = null;
  if (xy.length >= 2 && xy.length === named.length) {
    const la = xy.map((p) => p.lat), ln = xy.map((p) => p.lng);
    const s0 = Math.min(...la), n0 = Math.max(...la), w0 = Math.min(...ln), e0 = Math.max(...ln);
    const mLa = Math.max(0.2, (n0 - s0) * 0.15), mLn = Math.max(0.2, (e0 - w0) * 0.15);
    const dn = (v) => Math.floor(v * 10 + 1e-9) / 10, up = (v) => Math.ceil(v * 10 - 1e-9) / 10;
    bbox = { s: dn(s0 - mLa), n: up(n0 + mLa), w: dn(w0 - mLn), e: up(e0 + mLn), raw: { s: s0, n: n0, w: w0, e: e0 } };
  }
  // 南北長還是東西長（公里比）；沒有座標就是 null
  const shape = bbox ? (({ s, n, w, e }) => ((e - w) * Math.cos(((n + s) / 2) * Math.PI / 180) > (n - s) * 1.2 ? 'wide' : 'tall'))(bbox.raw) : null;
  const f1 = (v) => v.toFixed(1);
  const areaHint = bbox ? ` (roughly latitude ${f1(bbox.s)}° to ${f1(bbox.n)}°, longitude ${f1(bbox.w)}° to ${f1(bbox.e)}°)` : '';
  const mapWhat = region
    ? `only the part of (${region}) where the places listed below are${areaHint}, not the whole country`
    : `the area where the places listed below are${areaHint}`;
  // v1.121.0：框數照合併框（連住同一間的幾天一個框），外加資訊區（當地美食、天氣提醒）兩塊
  const boxes = days ? `${groups.length} itinerary boxes and two small info boxes` : 'the itinerary boxes and two small info boxes';
  // v1.120.0：框照定案成品放在地圖兩側的空海／留白（南北長 → 左右兩側；東西長 → 上下），不壓在景上
  const MAP_TALL = `2. MAP: ${mapWhat}, seen from directly above, north at the top, with its real overall shape, from about 25% to 75% of the width and from about 16% to 82% of the height.`;
  const EMPTY_TALL = `3. EMPTY AREAS kept as plain sea or plain ground (no pictures, no characters, no land features), together big enough for ${boxes}: the left side from 1% to 24% of the width and the right side from 76% to 99% of the width, both from 14% to 84% of the height. The map never reaches into them.`;
  const MAP_WIDE = `2. MAP: ${mapWhat}, seen from directly above, north at the top, with its real overall shape, from about 3% to 97% of the width and from about 31% to 66% of the height.`;
  const EMPTY_WIDE = `3. EMPTY AREAS kept as plain sea or plain ground (no pictures, no characters, no land features), together big enough for ${boxes}: the full width from 13% to 30% of the height above the map, and the full width from 67% to 84% of the height below it. The map never reaches into them.`;
  const layout = shape === 'tall' ? [MAP_TALL, EMPTY_TALL] : shape === 'wide' ? [MAP_WIDE, EMPTY_WIDE] : [
    `2-3. MAP AND EMPTY AREA: pick the layout that fits the real shape of the map area. If the area is taller than wide: ${MAP_TALL.slice(8)} ${EMPTY_TALL.slice(3)} If the area is wider than tall: ${MAP_WIDE.slice(8)} ${EMPTY_WIDE.slice(3)}`,
  ];
  const p1 = [
    `A cozy hand-painted watercolor illustrated map of ${region ? `a part of (${region})` : 'the trip area'}, made as the background of a travel poster for a ${days ? days + '-day ' : ''}${season ? season + ' ' : ''}trip${month ? ' in ' + MONTHS[month - 1] : ''}. Portrait orientation, 2:3 (taller than wide). This picture is the background of the poster: the title, route lines, small numbered circles, one itinerary card per stay (the days spent at the same hotel share one card) and two small info cards (local food and weather) will be added on top of it later, and the cards go only in the empty areas. So it has no text at all, and it keeps the empty areas described below.`,
    '',
    `STYLE: soft watercolor washes on warm cream paper, loose thin ink outlines, gentle pastel colors${season ? `, ${season} light` : ''}, a cheerful picture-book feeling.`,
    '',
    'LAYOUT (positions are percentages of the picture, measured from the top-left corner):',
    '1. TOP BAND, the top 12% of the picture, full width: plain pale sky. The middle of this band is completely empty.',
    ...layout,
    `4. BOTTOM BAND, the bottom 15% of the picture, full width: a wide ${season ? season + ' ' : ''}landscape seen from the side, built only from the kinds of scenery in the places listed below. No characters in this band.`,
    '',
    'SCENES ON THE MAP: small watercolor vignettes painted directly on the land, each in roughly the real position of the place. Places in the same city are painted as one small cluster of scenes close together. The names in brackets only tell you where each scene goes; never write them. A line with two names separated by " / " is one place with two names: paint it once.',
    ...scenes,
    '',
    `NOT ALLOWED ANYWHERE: Absolutely no text of any kind: no letters, no words, no numbers, no Chinese or Japanese characters, no place names, no labels, no title, no legend, no compass rose, no scale bar, no signature, no watermark; every sign, wall, bowl and plate is blank. No boxes, frames, borders, banners, ribbons, flags, pins or markers. No roads, paths, railways, route lines, dotted lines or arrows anywhere. No people.${season === 'summer' ? ' No snow anywhere and no white mountain tops.' : ''}`,
  ];

  // ---------- ③ 沿路示意版的無字背景（一天一區、由上到下；版面示意圖由 scripts/art-poster.mjs guide 產生） ----------
  const dayScenes = [];
  const drawnStay3 = new Set();
  // v1.121.0：重複去同一個地點的那幾天也要有自己那一區（以前只列第一次去的那天，第 10、11 天整天沒列）——
  // 第二次起寫「again」，提醒是同一個地方、畫一個小小的同款景就好
  for (let d = 1; d <= days; d++) {
    const names = places.filter((x) => x.all.some((s) => (s.day || 1) === d)).map((x) => (x.day === d ? `(${x.names.join(' / ')})` : `(${x.names.join(' / ')}, again: the same place as on Day ${x.day}, a smaller copy of that scene)`));
    const st = nightStay.get(d);
    if (st && !placeOfStay(st) && !drawnStay3.has(st) && drawnStay3.add(st)) names.push(`(${st}: the hotel or inn, a little larger than the others)`);
    if (names.length) dayScenes.push(`   - Day ${d} area: ${names.join(', ')}.`);
  }
  for (const n of undated) if (!placeOfStay(n) && !drawnStay3.has(n) && drawnStay3.add(n)) dayScenes.push(`   - Somewhere along the way: (${n}: a hotel or inn).`);
  const revisit = places.filter((p) => new Set(p.all.map((x) => x.day || 1)).size > 1).length;
  const p3 = [
    `A cozy hand-painted watercolor illustrated travel picture of ${region ? `a trip in (${region})` : 'the trip'}, made as the background of a travel poster for a ${days ? days + '-day ' : ''}${season ? season + ' ' : ''}trip${month ? ' in ' + MONTHS[month - 1] : ''}. Portrait orientation, 2:3 (taller than wide). It is NOT a real map: it is a schematic picture where one wide winding road (added later, not painted now) runs from the top to the bottom day by day, and the scenes of each day sit beside that day's part of the road. This picture is only the background: the road, the title, the day badges and the itinerary cards will all be added on top of it later. So it has no text at all, no road, and it keeps the plain areas exactly where the layout guide shows them.`,
    '',
    'LAYOUT GUIDE: one more uploaded image is a flat color layout guide at the same size and shape. It is NOT a picture to copy. In the guide: light blue = sky; green rounded areas = the only places where scenes and characters are painted; grey band = where the road will be drawn later, so keep it plain flat ground; cream areas = where itinerary cards will be placed later, so keep them plain flat ground; dark green at the bottom = the bottom landscape band. Follow the guide\'s positions closely, but do not copy its flat colors, its shapes\' edges or its grey band: the finished picture shows no visible zones, no outlines around the areas and no road.',
    '',
    `STYLE: soft watercolor washes on warm cream paper, loose thin ink outlines, gentle pastel colors${season ? `, ${season} light` : ''}, a cheerful picture-book feeling. The plain areas are smooth and quiet, with at most a few tiny plants right at their edges.`,
    '',
    'LAYOUT (it matches the guide):',
    '1. SKY, the top 11.5% of the picture, full width: plain pale sky. The middle stays empty.',
    '2. SCENES, painted only inside the green areas of the guide, one area per day from the top to the bottom in day order. The names in brackets only tell you what each scene is; never write them. A name with " / " is one place with two names: paint it once. Every scene is a small, compact vignette that fits completely inside its area with a margin around it: nothing of a scene, not even a tree top, a roof or a character, reaches outside its area. Any characters are small: each only about 4% of the picture\'s height (about 60 pixels tall in a 1536-pixel-tall picture), all the same size, each appearing only once.',
    ...dayScenes,
    '3. PLAIN AREAS, everything else between the sky and the bottom band (the grey band and the cream areas of the guide): plain smooth ground, nothing on it.',
    `4. BOTTOM BAND, the bottom 9% of the picture, full width: a soft ${season ? season + ' ' : ''}landscape seen from the side, built only from the kinds of scenery in the places above. No characters in this band.`,
    '',
    p1.at(-1),
  ];

  // ---------- ④ 吉祥物吃美食小圖（v1.121.0；12-14 poster13 的 prompt14 改成範本） ----------
  // 吉祥物是 Claude 照這趟挑的（ART 第 2 節），美食是做圖時上網查的（不是 App 資料），所以兩處留〔〕給 Claude 補；其餘寫死
  const p4 = [
    'Use your built-in image generation tool to create one image. Do not write code to draw it. Square 1:1.',
    '',
    'Use the uploaded images as character references: they show the characters exactly as I want them. Draw the characters exactly as they look in the references: same body shape and proportions, same face, same colors, same outfits and accessories. Do not redesign them, do not change any color, do not add or remove clothes or accessories, and do not turn them into other characters or realistic animals. They may hold the small props listed below. Any names printed on the references stay out of this picture.',
    '',
    'The characters used here, as in the reference:',
    '〔Claude 補：這張用到的每一隻吉祥物一行，外觀照 ART 第 2 節的描述〕',
    '',
    'Square image, 1:1. Exactly 4 separate cells arranged in a 2×2 grid of equal square cells. The entire background is one flat, solid, pure magenta color #FF00FF: no gradient, no texture, no noise, no vignette, no floor, no ground shadow, no scenery, no table. Leave wide, completely empty magenta gaps between the cells, from top to bottom and from left to right. No grid lines, no borders, no frames, no cell backgrounds.',
    '',
    `Each cell shows exactly ONE character eating ONE local ${season ? season + ' ' : ''}dish${region ? ` of (${region})` : ''}, happily, centered in its cell, with empty magenta space on every side; nothing crosses into another cell or touches the edge of the picture. The whole drawing in each cell, including ears, tails, crests, plates, bowls and chopsticks, stays inside the middle 75% of the cell. The dish and its plate or bowl touch the character (held in the paws or wings, or right in front of the body), so the character and the food form one connected shape. Do not draw steam. The food is drawn in the same clean style: thick dark outlines, flat colors, a little soft shading.`,
    '〔Claude 補：四格各一行，「位置: 哪一隻 eating 哪一道菜：菜的樣子」；菜照上網查到、至少兩個來源都推薦的當地美食〕',
    '',
    'NOT ALLOWED: Absolutely no text of any kind: no letters, no words, no numbers, no Chinese or Japanese characters, no labels, no signature, no watermark; every plate, bowl and board is plain. Nothing in the picture uses magenta or pink-purple close to #FF00FF except the background (pink cheeks and ear insides stay a soft light pink). No other characters, no people, no extra animals. Each character appears exactly once.',
  ];

  // ---------- ② 疊字用的行程資料表 ----------
  const rows = [];
  rows.push(`標題：${clean(t.title) || '（沒有標題）'}`);
  rows.push(`目的地：${region || '（沒有填）'}`);
  rows.push(`日期：${start && end ? `${start} ～ ${end}（${days} 天）` : start ? `${start} 起（${days} 天）` : `沒有填日期（${days} 天）`}`);
  for (let d = 1; d <= days; d++) {
    rows.push('');
    rows.push(`第 ${d} 天${dateOf(d) ? `（${dateOf(d)}）` : ''}`);
    const list = byDay.get(d) || [];
    if (!list.length) rows.push('  （沒有排景點）');
    list.forEach((s, i) => {
      const prev = i > 0 ? list[i - 1] : null;
      const mode = prev && s.legFrom === prev.id && LEG_MODES.includes(s.legMode) ? LEG_LABEL[s.legMode] : '';
      const tm = clean(timeOf(s));
      const lt = mode && prev ? legTimeText(prev, s, legTimes) : '';
      rows.push(`  ${i + 1}. ${clean(s.name) || '（沒有名字）'}${tm ? `　${tm}` : ''}${mode ? `　（從上一站：${mode}${lt ? ' ' + lt : ''}）` : ''}`);
    });
    if (nightStay.get(d)) rows.push(`  住宿：${nightStay.get(d)}`);
  }
  if (undated.length) { rows.push(''); rows.push(`住宿（日期沒填）：${undated.join('、')}`); }
  if (outside.length) { rows.push(''); rows.push(`住宿（不在行程日期內）：${outside.join('、')}`); }

  return [
    '【TripQuest 行程圖委託】請照 docs/ART_行程海報生圖流程.md 第 1.0、1.1、1.4、1.5 節：生無字背景（codex），再照 ② 疊字（scripts/art-poster.mjs，粗彩色路）。',
    '行程框照定案成品、連住合併：連住同一間住宿的連續幾天合成一個框（框頭「第 a～b 天」＋日期區間，路上的編號圈寫「a-b」）；只列站名與住宿（不列時間、交通），同一個站名只列一次。框放在地圖兩側的空海或留白、用虛線拉到那天路上的編號圈。',
    `照住宿合併後：${groups.length} 個框（${groups.map((g) => (g.days.length > 1 ? `第 ${g.days[0]}～${g.days.at(-1)} 天` : `第 ${g.days[0]} 天`)).join('、')}）。`,
    ...(gaps.length ? [`沒對到住宿的晚上：第 ${gaps.join('、')} 天（沒填住宿，或住宿沒填日期；合併框只能照那天結束的地點猜，做圖前先問要不要補）。`] : []),
    '資訊區（當地美食、天氣提醒）的字不是 App 的資料：做圖時上網查。美食的店名至少兩個來源都有提到才放；天氣用往年同月的平均、註明「往年 N 月平均」。美食小圖照 ④ 生（吉祥物吃當地美食、洋紅底、無字），放進美食區或空處。',
    `路上的點依地區分群：同一城市、彼此 ${GROUP_KM} 公里內的站併成一個點；距離遠的站另成一個點（一天可以有好幾個點，路依序連）；點旁不標名字。分群照景點的公開大概位置做。`,
    '兩種版面：① 真實地圖版（照真實位置）、③ 沿路示意版（路照天數蛇行、景沿路排）。路線交錯少用 ①、交錯多用 ③，拿不準兩張都出。',
    `同一個地點排在不同天的：${revisit} 個。`,
    '交通時間只寫路線服務算過的（「約」）；沒寫的照交通方式另查，或不放。',
    '',
    '① 無字背景的提示詞（英文）',
    '-----',
    ...p1,
    '-----',
    '',
    '② 疊字用的行程資料表（海報上的字只從這裡讀）',
    '-----',
    ...rows,
    '-----',
    '',
    '③ 沿路示意版的無字背景提示詞（英文；另附版面示意圖：node scripts/art-poster.mjs guide <spec.json>）',
    '-----',
    ...p3,
    '-----',
    '',
    '④ 吉祥物吃美食小圖的提示詞（英文；〔〕裡的由 Claude 補：這趟用的吉祥物與參考圖、上網查到的當地美食）',
    '-----',
    ...p4,
    '-----',
  ].join('\n');
}
