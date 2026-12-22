// 任務產生 + 策展地點資料存取
//
// 資料（3 代理一致）：
//   data/places/index.json     階層骨架（國家→地區→城市→行政區皆為按鈕；行政區只是篩選欄位）
//   data/places/<city>.json    該城市的 flat places[]（惰性載入）
//   data/templates.json        byTag 出題（策展地點用）+ typeRules/byType（自由輸入的景點用）
//
// 任務產生順序：地點有人工 quests[] → 直接用；否則依 tags 從 templates.byTag 產 + must 清單。
//
// **沒對上策展資料庫的地點，一個任務都不產生**（Yolin 2026-09-21 明訂）。
// 原話：「我希望任務只在有確定的景點時才產生對應任務，如果沒有相關資料讓使用者自己新增也可以；
// 例如資料庫內沒有的景點不要硬加上『光影最好的時刻』這類，因為有時候景點是餐廳，但系統判斷成
// 風景景點，這樣自動產生任務反而是扣分項目。」
// 實例：宜蘭「白雲山鹿」是早餐店，名字裡有「山」就被當成自然景點，出了「拍下最開闊的一景」
// 「一條路的盡頭」「光影最好的一刻」，家人真的去拍了，「光影最好的一刻」配到的是一碗食物。
//
// 名稱推測先天分不出「白雲山鹿」是店還是山，調規則只會少錯一些、到不了零。
// 所以設計目標從「永不落空」改成「**沒把握就留白**」：寧可不產生，也不要產生錯的；
// 猜出來的東西不准變成使用者看得到的字（任務、提示、介紹、依猜測挑的表情符號都算）。
// 沒有任務的地點在行程頁上有「＋新增任務」與「＋照片」兩個一步就到的入口。

import { uuid } from '../ids.js';
import { haversine } from '../geo.js';
import { loadThemes, trustedTheme } from '../theme.js';
import { loadPhrases, makeCtx, composeBlurb, composeQuests } from './compose.js';

let _index = null;
let _templates = null;
const _cities = new Map();          // cityId -> places[]
export const MATCH_INPUT_MAX = 40;  // matchInput 超過這個字數就不存（2026-11-10 投票 N2：最少外流）
// 對上景點庫時要存的 matchInput：階層選擇 → null；打的字 ≤ 40 字 → 那串字；超過 → undefined（不存）
export function matchInputFor(name, viaPick) {
  if (viaPick) return null;
  const s = String(name);
  return s.length <= MATCH_INPUT_MAX ? s : undefined;
}
let _allLoadedForSearch = false;

const norm = (s) => String(s || '').toLowerCase()
  .replace(/[\s　·・.,，、。！!？?「」『』（）()【】\-—_/／]+/g, '');

// ---------- 載入 ----------
export async function loadPlaceIndex() {
  if (!_index) _index = await fetch('./data/places/index.json').then((r) => r.json());
  return _index;
}
async function loadTemplates() {
  if (!_templates) _templates = await fetch('./data/templates.json').then((r) => r.json());
  return _templates;
}
export async function loadCity(cityId) {
  if (_cities.has(cityId)) return _cities.get(cityId);
  const idx = await loadPlaceIndex();
  const meta = findCity(idx, cityId);
  if (!meta) { _cities.set(cityId, []); return []; }
  try {
    const data = await fetch('./data/places/' + meta.file).then((r) => r.json());
    const places = (data.places || []).map((p) => ({ ...p, cityId, cityName: meta.name, region: meta.regionName, emoji: primaryEmoji(p) }));
    _cities.set(cityId, places);
    return places;
  } catch {
    _cities.set(cityId, []);
    return [];
  }
}

function findCity(idx, cityId) {
  for (const c of idx.countries || []) {
    for (const r of c.regions || []) {
      for (const ci of r.cities || []) {
        if (ci.id === cityId) return { ...ci, regionName: r.name, countryName: c.name };
      }
    }
  }
  return null;
}

// 建立行程畫面用的階層（回傳整棵 index，畫面自己走訪）
export async function placeHierarchy() { return loadPlaceIndex(); }

// 某城市的地點，依 rank 排序、可選行政區篩選
export async function placesOfCity(cityId, district = null) {
  const places = await loadCity(cityId);
  const list = district ? places.filter((p) => (p.district || '') === district || (p.district || '').startsWith(district.split('（')[0])) : places;
  return [...list].sort((a, b) => (b.rank || 0) - (a.rank || 0) || a.name.localeCompare(b.name));
}

// ---------- 搜尋（輔助用；第一次搜尋時把所有城市載進來）----------
async function loadAllForSearch() {
  if (_allLoadedForSearch) return;
  const idx = await loadPlaceIndex();
  const ids = [];
  for (const c of idx.countries || []) for (const r of c.regions || []) for (const ci of r.cities || []) ids.push(ci.id);
  await Promise.all(ids.map((id) => loadCity(id)));
  _allLoadedForSearch = true;
}
function allLoadedPlaces() {
  const out = [];
  for (const arr of _cities.values()) out.push(...arr);
  return out;
}

export async function searchPlaces(q) {
  await loadAllForSearch();
  const n = norm(q);
  if (n.length < 1) return [];
  const scored = [];
  for (const p of allLoadedPlaces()) {
    const hay = [p.name, p.nameEn, p.district, p.cityName, ...(p.aliases || []), ...(p.must || [])].map(norm);
    let score = 0;
    if (norm(p.name) === n) score = 100;
    else if (norm(p.name).includes(n)) score = 80;
    else if (hay.some((h) => h.includes(n))) score = 55;
    if (score) scored.push({ ...p, _score: score + (p.rank || 0) / 10 });
  }
  return scored.sort((a, b) => b._score - a._score).slice(0, 20);
}

export function placeById(id) {
  return allLoadedPlaces().find((p) => p.id === id) || null;
}

// 分店後綴。比對時要拿掉（「奕順軒 礁溪店」跟「奕順軒」是同一家），
// 但**只在比對時**拿掉 —— 景點名字保留分店，導航才會帶到對的那一家。
// 前面最多兩個字（「礁溪店」「信義店」「台中總店」）—— 原本允許四個字，
// 「台北101便利商店」會被剝成「台北101」變成精確命中，然後出 101 的任務。
// 店名前綴超過兩個字的（便利商店、早午餐店…）那是店的種類，不是分店名。
const BRANCH = /[\s\-]*[一-龥]{0,2}(?:總店|本店|旗艦店|創始店|分店|門市|店)$/;

// 策展名是不是輸入的「子序列」，而且只差幾個字。
// 「羅東夜市」⊂「羅東觀光夜市」（中間插了「觀光」兩個字）—— 這種在台灣地名
// 很常見（觀光／國家／市立…），純子字串比對抓不到。
// 插入字數抓緊：給錯的策展資料會連帶給錯的示意圖與任務，比沒對到更糟。
function looseHit(curated, input) {
  if (curated.length < 3 || input.length <= curated.length) return false;
  const gap = input.length - curated.length;
  if (gap > 2) return false;
  if (curated.length < 4 && gap > 1) return false;
  // 多出來的字不准在**結尾** ——「羅東觀光夜市」是中間插字（同一個地方），
  // 「台北101民宿」是後面接了另一種場所（不同的地方）。結尾一致才往下比。
  if (input[input.length - 1] !== curated[curated.length - 1]) return false;
  let i = 0;
  for (const ch of input) if (ch === curated[i]) i++;
  return i === curated.length;
}

// 自由文字比對到策展地點（行程文字解析用）
export async function matchPlace(name, cityHint = '') {
  await loadAllForSearch();
  return matchLoaded(name, cityHint);
}

// 可信類別（theme.js 的 trustedTheme）要的查表：景點庫全部載好之後，兩支都是同步的。
// 沒載好就是 null——trustedTheme 拿到 null 一律當作沒有可信類別（保守方向），不會退回照名字猜。
export async function loadPlaceLookup() {
  await loadAllForSearch();
  return placeLookupSync();
}
export function placeLookupSync() {
  return _allLoadedForSearch ? { placeById, matchPlace: matchLoaded } : null;
}

// 前面多出來的字要是「那一筆自己的地區」或泛稱才算同一個地方：「宜蘭幾米公園」算；
// 「鹿港龍山寺」「鳳山龍山寺」是別的廟，以前會被換成台北龍山寺（名字、介紹、座標、任務全錯；2026-12-18 查到）
const GENERIC_PRE = /^(?:國立|市立|縣立|私立|日本|台灣|臺灣|韓國)+/;
// 當地人加在前面的叫法，地區欄裡沒有的
const LOCAL_PRE = { 'taipei-longshan': ['艋舺'], 'nt-sunmoonlake': ['埔里'], 'kyoto-kiyomizu': ['音羽山'], 'kyoto-arashiyama': ['嵯峨野'], 'oki-churaumi': ['本部町'] };
function prefixFits(pre, p) {
  const rest = pre.replace(GENERIC_PRE, '');
  if (!rest) return true;
  const own = [p.cityName, p.region, p.district, p.cityName === '新北' ? '台北' : ''].concat(LOCAL_PRE[p.id] || []).map((x) => norm(x).replace(/臺/g, '台')).filter(Boolean);
  const r = rest.replace(/臺/g, '台').replace(/[市縣區鄉鎮町村]$/, '');
  return r.length >= 2 && own.some((x) => x.includes(r) || (x.replace(/[市縣區鄉鎮町村]$/, '').length >= 2 && r.includes(x.replace(/[市縣區鄉鎮町村]$/, ''))));
}

// Google 地址跟景點庫那一筆是不是同一個地方：地址裡有它的城市或行政區（小樽運河歸在「札幌」，地址寫的是小樽市）
function addrFits(addr, p) {
  const a = norm(addr).replace(/臺/g, '台');
  return [p.cityName, ...String(p.district || '').split(/[（()）]/)].map((x) => norm(x).replace(/臺/g, '台').replace(/(?:本島|[市縣])$/, ''))
    .some((x) => x.length >= 2 && a.includes(x));
}

function matchLoaded(name, cityHint = '') {
  const n = norm(name);
  if (n.length < 2) return null;
  const nb = norm(String(name).replace(BRANCH, ''));      // 去掉分店後綴的版本
  const tries = nb && nb !== n && nb.length >= 2 ? [n, nb] : [n];

  let best = null;
  for (const p of allLoadedPlaces()) {
    const names = [norm(p.name), ...(p.aliases || []).map(norm)];
    let score = 0;
    for (const q of tries) {
      let s = 0;
      if (names.includes(q)) s = 100;
      else if (q.length >= 3 && names.some((x) => x.includes(q))) s = 70;
      // 「輸入裡含有策展名」曾經一律算命中 —— 那會讓「台北101停車場」「士林夜市民宿」
      // 「太平山莊餐廳」全部對到那個景點，然後出那個景點的題。實測用策展名加八種店名
      // 後綴造 1080 個假店名，1032 個誤命中。現在要求策展名在**結尾**、而且前面多出來的
      // 字不超過 4 個：「宜蘭幾米公園」留得住（前面是地區），「幾米公園停車場」擋掉
      // （後面接的是另一個場所）。
      else if (names.some((x) => x.length >= 3 && q !== x && q.endsWith(x) && q.length - x.length <= 4 && prefixFits(q.slice(0, q.length - x.length), p))) s = 65;
      else if (names.some((x) => !q.endsWith(x) && looseHit(x, q))) s = 64;
      if (q !== n) s -= 3;                                 // 要去掉分店才對到的，稍微降一點
      score = Math.max(score, s);
    }
    if (score && cityHint && norm(p.cityName).includes(norm(cityHint))) score += 15;
    if (score && (!best || score > best._s)) best = { ...p, _s: score };
  }
  return best && best._s >= 60 ? best : null;
}

// ---------- 行程文字解析（進階模式）----------
export function parseItinerary(text, fallbackRegion = '') {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  let day = 1;
  for (let line of lines) {
    line = line.trim();
    if (!line) continue;
    const dm = line.match(/^(?:第\s*([0-9一二三四五六七八九十]+)\s*天|day\s*([0-9]+)|d([0-9]+))[：:.\s-]*/i);
    if (dm) {
      day = cnNum(dm[1] || dm[2] || dm[3]);
      line = line.slice(dm[0].length).trim();
      if (!line) continue;
    }
    for (let piece of line.split(/[、,，;；/｜|]+|\s{2,}/).map((s) => s.trim()).filter(Boolean)) {
      let region = fallbackRegion, name = piece;
      const m = piece.match(/^(\S{2,6})\s+(\S.+)$/);
      if (m && /[一-鿿ぁ-んァ-ヶ]/.test(m[1])) { region = m[1]; name = m[2]; }
      out.push({ name: name.trim(), region: region.trim(), day });
    }
  }
  return out;
}
function cnNum(s) {
  const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10, 十一: 11, 十二: 12 };
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  return map[s] || 1;
}

// ---------- 主流程 ----------
// items: [{ placeId?, name?, day }]  —— placeId 來自階層選擇；name 來自自由輸入
export async function generateForTrip({ tripId, items, itineraryText, region = '' }) {
  await Promise.all([loadPlaceIndex(), loadTemplates(), loadThemes(), loadPhrases()]);
  const list = [...(items || [])];
  if (itineraryText) {
    for (const p of parseItinerary(itineraryText, region)) list.push({ name: p.name, region: p.region, day: p.day });
  }
  // 依「第幾天、幾點」排好再產生 —— 匯入的行程有時間，排序對了行程頁才會照真的順序走。
  // 沒有時間的維持原本的相對次序（stable sort）。
  list.forEach((x, i) => { if (x) x._i = i; });
  list.sort((a, b) => {
    if (!a || !b) return 0;
    const d = (a.day || 1) - (b.day || 1);
    if (d) return d;
    const at = Number.isFinite(a.startMin) ? a.startMin : Infinity;
    const bt = Number.isFinite(b.startMin) ? b.startMin : Infinity;
    return at === bt ? a._i - b._i : at - bt;
  });

  const spots = [];
  const quests = [];
  let order = 0;
  const ctx = makeCtx(tripId);   // 同一趟共用：避免句型重複

  for (const it of list) {
    if (!it) continue;
    const spotId = uuid();
    const day = it.day || 1;
    let place = null, viaPick = false;
    if (it.placeId) { await loadAllForSearch(); place = placeById(it.placeId); viaPick = !!place; }
    if (!place && it.name) place = await matchPlace(it.name, it.region || region);
    // 使用者挑的那一筆有位置、或有地址：跟景點庫那一筆對不上（離 5 公里以上／不在同一個城市）就是同名的別處，不套景點庫
    if (place && !viaPick && it.at && place.lat != null && haversine(it.at, place) > 5000) place = null;
    if (place && !viaPick && it.addr && !addrFits(it.addr, place)) place = null;

    let spot;
    if (place) {
      spot = {
        id: spotId, type: 'spot', tripId, name: place.name, nameLocal: place.name,
        region: place.cityName || place.region || it.region || region,
        district: place.district || '', day, order: order++,
        lat: place.lat ?? null, lng: place.lng ?? null,
        wikiRef: place.wiki || null, commonsImg: place.img?.commons || null,
        emoji: primaryEmoji(place), blurb: place.blurb || '',
        must: place.must || [], primary: place.primary || '',
        tags: place.tags || [], source: 'curated', placeId: place.id,
      };
      // matchInput（v1.76.0，2026-11-10 投票＋Yolin 選 B）：送進 matchPlace 的那串字——景點名字在上面被換成景點庫的名字，
      // 原本的字以前沒留下，「當年就比錯」複核不出來（theme.js trustedTheme）。只在對上景點庫時寫：
      //   階層選擇（帶 placeId）→ null（使用者沒打字）；超過 40 字 → 不存（鍵不存在＝不知道，最少外流）。
      // 只准這裡寫（matchinputtest 用登記制守）；改名時不跟著變；不顯示給使用者；不進 merge.js 的 TRACKED；分享連結不帶。
      const input = matchInputFor(it.name, viaPick);
      if (input !== undefined) spot.matchInput = input;
    } else {
      // 沒對上策展資料庫：留白。不猜類型、不出題、不寫介紹，表情符號用中性的地點圖示
      // （v1.92.0 以前的 `nameEmoji()` 是照名字猜的 —— 牛排館「大佛牛排」會得到 🛕，那也是使用者看得到的猜測；已移除）。
      // `inferredType` 仍然留著，但只給「使用者看不到」的用途用（stayForSpot 推算停留分鐘數）。
      const name = it.name || '未命名景點';
      spot = {
        id: spotId, type: 'spot', tripId, name, nameLocal: name,
        region: it.region || region, day, order: order++,
        lat: null, lng: null, wikiRef: null,
        emoji: '📍',
        blurb: '', must: [], tags: [], source: 'auto', inferredType: inferType(name),
      };
    }

    // 匯入行程表帶進來的時間（沒有就不寫，別留一堆 null 欄位）
    if (Number.isFinite(it.startMin)) spot.startMin = it.startMin;
    if (Number.isFinite(it.stayMin)) spot.stayMin = it.stayMin;

    // 主題判定 + 依主題組文案（同一趟不重複句型）。
    // **只有策展命中的地點走這一段** —— 主題會決定外觀與文案語氣，對沒命中的地點
    // 那就是一個猜測，而 `themeForSpot()` 的 byName 規則正是把「白雲山鹿」變成山的那一條。
    // 命中的也不用 themeForSpot：它的名字正規式排第一，會蓋過景點庫自己的分類（「梧棲漁港」景點庫是美食、
    // 名字猜成海濱）。改用 trustedTheme，只從景點庫的 primary／tags 換（2026-10-27，Dispatch 核准）。
    const themed = [];
    if (place) {
      spot.theme = trustedTheme(spot, placeLookupSync()).key || 'journey';
      themed.push(...composeQuestSet(spot, spot.theme, ctx, place));
      if (!spot.blurb) spot.blurb = composeBlurb(spot, spot.theme, ctx);
    } else {
      spot.theme = 'journey';                // 中性；不是猜出來的類型
    }
    delete spot.must; delete spot.primary;   // 這兩個只是產生時用，不落地

    spots.push(spot);
    for (const q of themed) quests.push(mkQuest(tripId, spotId, q));
  }
  // items：排過順序的輸入，跟 spots 一對一（名字可能換成景點庫的，靠名字對不回來；重新匯入要知道哪一站是哪一列）
  return { spots, quests, items: list.filter(Boolean) };
}

// 人工題組（若有）優先，再補主題化任務，去重
function composeQuestSet(spot, theme, ctx, place) {
  const out = [];
  if (place && Array.isArray(place.quests) && place.quests.length) {
    place.quests.forEach((q, i) => out.push({
      title: q.title, hint: q.hint, kind: q.type || q.kind || 'thing', source: 'curated', order: i,
    }));
  }
  for (const q of composeQuests({ ...spot, must: (place && place.must) || spot.must || [] }, theme, ctx, { max: out.length ? 2 : 4 })) {
    if (out.length >= 6) break;
    if (out.some((o) => o.title === q.title)) continue;
    out.push({ ...q, order: out.length });
  }
  return out.slice(0, 6);
}

function mkQuest(tripId, spotId, q) {
  return {
    id: uuid(), type: 'quest', tripId, spotId,
    title: q.title, hint: q.hint, kind: q.kind || 'thing',
    source: q.source || 'template', order: q.order ?? 0, refImage: null,
    when: q.when || null,
  };
}

// 沒有任務的地點也要能放照片：照片仍然掛在任務底下（不動照片與同步的資料結構），
// 第一次按加照片時才建這一筆中性的任務。id 是**確定性**的、不是 uuid ——
// 兩台裝置離線各按一次，合併之後仍然只有這一筆（merge.js 逐筆 id 合併、沒有去重）。
export const photoQuestId = (spotId) => 'q-photo-' + spotId;

// 依主題補任務（trip.js「補齊任務」、spot.js 改時間換題用）。
// **只替策展命中的地點補** —— 其餘地點一律留白，由使用者自己新增（R1／R7）。
export async function themedQuestsForSpot(spot, tripId) {
  if (!spot || spot.source !== 'curated') return [];
  const [lookup] = await Promise.all([loadPlaceLookup(), loadThemes(), loadPhrases()]);
  // 存著的 spot.theme 不看（舊資料是照名字猜的），從景點庫重算；拿不到可信類別就用中性的 journey 句型
  const theme = trustedTheme(spot, lookup).key || 'journey';
  const ctx = makeCtx(String(tripId) + ':regen:' + spot.id);
  return composeQuests({ ...spot, must: spot.must || [] }, theme, ctx, { max: 4 });
}

const TAG_EMOJI = { sight: '🏛️', food: '🍜', nightmarket: '🏮', snack: '🍢', checkin: '📸', culture: '🎎', nature: '🌄', shopping: '🛍️', view: '🌇' };
// 景點庫那一筆的表情符號：景點庫自己寫的 emoji → 照它的 primary（類型）→ 都沒有就中性的 📍。
// v1.92.0（Yolin 2026-11-16）：拿掉「照名字配」（nameEmoji／NAME_EMOJI）——它排在 primary 前面，
// 景點庫 135 筆都沒有 emoji 欄，於是名字命中規則的那幾筆（清水寺 → 🛕、梧棲漁港 → 🌊）存進行程的是照名字猜的，
// 違反「猜的東西不准變成使用者看得到的字」。也不再拿 tags 的第一個頂替：沒有類型就是 📍。curatedtest 守。
export function primaryEmoji(place) {
  if (place.emoji) return place.emoji;
  return Object.prototype.hasOwnProperty.call(TAG_EMOJI, place.primary) ? TAG_EMOJI[place.primary] : '📍';
}

// ---------- 自由輸入景點：關鍵字型別判斷 ----------
export function inferType(name) {
  if (!_templates) return null;
  const n = String(name || '').toLowerCase();
  for (const rule of _templates.typeRules || []) {
    if (rule.match.some((kw) => n.includes(kw.toLowerCase()))) return rule.type;
  }
  return null;
}
// typeEmoji() 在 v1.74 移除：它是「猜出來的類型 → 圖示」，而猜出來的東西不准變成
// 使用者看得到的字（沒對上策展資料庫的地點一律用中性的 📍）。inferType() 仍然留著，
// 但只餵給 stayForSpot() 推算停留分鐘數（看不到的推算，畫面上也標明是推算）。


