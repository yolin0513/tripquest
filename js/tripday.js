// 今天在這趟旅程的哪個階段（純函式，不碰畫面；行程頁、首頁、測試共用）。
// 日期一律用當地的「日」比，不用時刻：晚上 11 點看，明天出發就是「還有 1 天」。

const dayMS = 86400000;
function localDay(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  if (!y || !m || !d) return null;
  const t = new Date(y, m - 1, d);
  // new Date 會把 13 月、2 月 30 日自動進位成別天；對不回原本的年月日就是不存在的日期
  if (t.getFullYear() !== y || t.getMonth() !== m - 1 || t.getDate() !== d) return null;
  return t;
}
function startOfDay(now) { const t = new Date(now); t.setHours(0, 0, 0, 0); return t; }

// 第幾天 → YYYY-MM-DD（沒有開始日就 null）。住宿、航班存的是實際日期（js/stays.js、js/flights.js 檔頭）
export function dayIso(trip, day) {
  const d = localDay(trip && trip.startDate);
  if (!d) return null;
  d.setDate(d.getDate() + (day - 1));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// { phase: 'none' | 'before' | 'during' | 'after', daysToGo, day }
//   none   沒設出發日（不猜，畫面什麼都不顯示）
//   before 還沒出發：daysToGo ≥ 1
//   during 進行中：day 是第幾天（出發當天 = 1）
//   after  回程日已過
export function tripPhase(startDate, endDate, now = new Date()) {
  const start = localDay(startDate);
  if (!start) return { phase: 'none', daysToGo: null, day: null };
  const end = localDay(endDate) || start;
  const today = startOfDay(now);
  // Math.round：夏令時間那一天只有 23 或 25 小時
  const diff = Math.round((start - today) / dayMS);
  if (diff > 0) return { phase: 'before', daysToGo: diff, day: null };
  if (today > end) return { phase: 'after', daysToGo: null, day: null };
  return { phase: 'during', daysToGo: null, day: Math.round((today - start) / dayMS) + 1 };
}

// 行程頁預設選中哪一天（v1.74.11 起一次顯示一天）。dayNums：有景點的天（日期列上的那幾格）。
// todayDay 照行程頁的慣例：null 沒設日期、0 還沒出發、-1 已結束、正整數 進行中第幾天。
// 使用者手動指定「現在這一站」時，那一天最優先——他自己講的，比日期推算準。
// 以前「已結束／全部完成」是全部收起來；一次只顯示一天之後，收起來就是一片空白，
// 所以改成第一天（行程從頭看起）。今天那天沒有景點（日期列上沒有那一格）也是第一天。
export function defaultDay({ dayNums, todayDay, focusDay }) {
  if (!dayNums || !dayNums.length) return null;
  if (focusDay && dayNums.includes(focusDay)) return focusDay;
  if (todayDay > 0 && dayNums.includes(todayDay)) return todayDay;
  return dayNums[0];
}

// 景點設定頁存檔 → 回行程頁停在那一站那一天。只用一次、10 分鐘內有效：
// 不限次數的話他之後每次打開都被拉回那天；不限時間的話隔天打開也不是「帶我到今天」。
// storage 是 localStorage 那種介面（getItem／setItem／removeItem），測試傳假的。
export const DAY_JUMP_MS = 10 * 60 * 1000;
const dayJumpKey = (tripId) => 'tripquest.dayJump.' + tripId;
export function markDayJump(storage, tripId, day, now = Date.now()) {
  storage.setItem(dayJumpKey(tripId), JSON.stringify({ day, at: now }));
}
// 回那一天（數字），沒有、過期、讀不懂、那天已經不在行程裡 → null。讀了就刪（不管用不用得上）。
export function takeDayJump(storage, tripId, dayNums, now = Date.now()) {
  const k = dayJumpKey(tripId);
  const raw = storage.getItem(k);
  storage.removeItem(k);
  let j = null;
  try { j = JSON.parse(raw || 'null'); } catch { return null; }
  if (!j || typeof j.at !== 'number' || now - j.at >= DAY_JUMP_MS || now < j.at) return null;
  return dayNums.includes(j.day) ? j.day : null;
}

// 「上次看哪一天」（任務頁、行程分頁的日期列，只記在這支手機）：連哪一天記的一起存。
// 旅程進行中只認今天記的——昨天看著第 2 天，今天打開要回到今天；出發前、結束後、沒設日期不看是哪天記的（排到第 5 天，明天接著排）。
// 2026-12-24 以前只存天數（'3'）：行程分頁沒有期限，隔天打開還停在昨天。舊格式在旅程中當成過期。
export const dayPickText = (day, iso) => `${day}|${iso}`;
export function dayPickOf(raw, { during, iso }) {
  const [v, on] = String(raw || '').split('|');
  if (!/^\d+$/.test(v) || (during && on !== iso)) return null;
  return Number(v);
}

// 第 day 天是星期幾（「週五」）。沒設出發日、日期不存在、天數不對 → ''（不猜）
const WEEK = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
export function weekdayLabel(startDate, day) {
  const start = localDay(startDate);
  if (!start || !(day >= 1)) return '';
  const t = new Date(start); t.setDate(t.getDate() + (day - 1));
  return WEEK[t.getDay()];
}

// 當日標題卡的「第一站 → 最後一站」。只用使用者排的景點名，不編一個當日標題。
export function dayRoute(spots) {
  const names = (spots || []).map((s) => String(s?.name || '').trim()).filter(Boolean);
  if (!names.length) return '';
  return names.length === 1 ? names[0] : `${names[0]} → ${names[names.length - 1]}`;
}

// 出發前還缺什麼（2026-12-24；主頁「每天的行程」那張卡用）。只算使用者自己填的東西，不猜。
//   span：整趟幾天（沒設日期是 0 → 不知道有幾天，什麼都不說）。spotDays：有景點的天。
//   stayNights：哪幾晚有住宿（第 d 晚＝第 d 天睡的那一晚；最後一天回家，不算一晚）。flyNights：在飛機上過夜的那幾晚（抵達日比起飛日晚），不算缺。
//   anyStay：填過任何一間沒有。一間都沒填時只回 noStay（逐晚列 9 個數字沒有意義）。
export function planGaps({ span, spotDays, stayNights, flyNights = new Set(), anyStay }) {
  if (!(span > 0)) return { days: [], nights: [], noStay: false };
  const all = Array.from({ length: span }, (_, i) => i + 1);
  const nights = all.slice(0, -1).filter((d) => !stayNights.has(d) && !flyNights.has(d));
  return { days: all.filter((d) => !spotDays.has(d)), nights: anyStay ? nights : [], noStay: !anyStay && nights.length > 0 };
}
// 缺的那幾個怎麼寫：三個以內列出來（「第 5、8 天還沒排景點」），再多就寫總數（「還有 6 天沒排景點」）
export const gapText = (list, unit, what) => (list.length <= 3 ? `第 ${list.join('、')} ${unit}還${what}` : `還有 ${list.length} ${unit}${what}`);

// 時間軸的三態：{ 景點 id: 'past' | 'now' | 'next' }。
// 只有 live（進行中、看的是今天）而且「現在這一站」就在這一天才分；否則回 {}——
// 不知道他走到哪就不淡化任何一站，淡錯了會讓人以為那一站不用去了。
export function timelineStates(ids, { live, nowId }) {
  const list = ids || [];
  const i = nowId ? list.indexOf(nowId) : -1;
  if (!live || i < 0) return {};
  const out = {};
  list.forEach((id, k) => { out[id] = k < i ? 'past' : k === i ? 'now' : 'next'; });
  return out;
}

// 出發倒數的字。只有「還沒出發」才有；其餘回 ''（不顯示，也不拿 0 冒充）
export function countdownText(startDate, endDate, now = new Date()) {
  const p = tripPhase(startDate, endDate, now);
  if (p.phase !== 'before') return '';
  return p.daysToGo === 1 ? '明天出發' : `還有 ${p.daysToGo} 天出發`;
}
