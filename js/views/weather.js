// 目的地天氣 —— 每天預報 + 「跟出發地差多少、要帶什麼」的提醒。

import * as store from '../store.js';
import { h, toast, spinnerBox, mountPeek } from '../ui.js';
import { navigate, refreshPage } from '../router.js';
import { forecast, buildAdvice, wxIcon, wxText, hereTempNow, getHome } from '../weather.js';
import { currentPosition } from '../geo.js';
import { mountPerch } from '../perch.js';
import { isGoogleTrip } from '../gtrip.js';

// 目的地代表座標：有座標的景點取平均
export function destCoords(tripId) {
  const spots = store.spotsOf(tripId).filter((s) => s.lat != null && s.lng != null);
  if (!spots.length) return null;
  const lat = spots.reduce((a, s) => a + s.lat, 0) / spots.length;
  const lng = spots.reduce((a, s) => a + s.lng, 0) / spots.length;
  return { lat: +lat.toFixed(3), lng: +lng.toFixed(3), maxElev: 0 };
}

// 有日期、但預報裡沒有這趟的任何一天：'early'（還沒到）｜'past'（已經結束）；其餘 null
export function outOfForecast(trip, allDays) {
  if (!trip || !trip.startDate || !allDays || !allDays.length) return null;
  if (trip.startDate > allDays[allDays.length - 1].date) return 'early';
  return (trip.endDate || trip.startDate) < allDays[0].date ? 'past' : null;
}

// 行程日期 → 對應到預報的哪幾天（帶 _tripDay）
export function tripForecastDays(trip, allDays) {
  if (!allDays || !allDays.length) return [];
  if (trip && trip.startDate) {
    const s = trip.startDate, e = trip.endDate || trip.startDate;
    const start = new Date(s + 'T00:00:00');
    const picked = allDays.filter((d) => d.date >= s && d.date <= e);
    // _tripDay = 該日期相對出發日的第幾天（不是陣列序號，行程從過去開始也對）
    if (picked.length) return picked.map((d) => ({
      ...d,
      _tripDay: Math.round((new Date(d.date + 'T00:00:00') - start) / 86400000) + 1,
    }));
  }
  // 沒日期或超出預報範圍：給接下來 5 天，**不標第幾天**（那幾天不是行程的日子）
  return allDays.slice(0, 5).map((d) => ({ ...d }));
}

// 這裡現在幾度（有設居住地用居住地，沒有就問手機定位）：跟目的地比「差多少」用。回傳 { temp, name } 或 null。
// 定位在手機上常常要等幾秒，叫的人先畫、問到了再補（v1.146.0；之前主頁天氣條最久晚 5 秒才出現、天氣頁最久轉圈 6 秒，都在等它）
export async function hereNow() {
  const home = getHome();
  if (home && home.lat != null) return { temp: await hereTempNow(home.lat, home.lng), name: home.name || '居住地' };
  const pos = await currentPosition({ timeout: 6000, maxAgeMs: 900000 }).catch(() => null);
  return pos ? { temp: await hereTempNow(pos.lat, pos.lng), name: '你的位置' } : null;
}
// 等一個 Promise，最多等 ms 毫秒；還沒好就回 undefined（那個 Promise 自己照跑，之後還可以再接）
export const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);

export default async function weather(tripId, { drawPage, setTop }) {
  const trip = store.get(tripId);
  if (!trip) { navigate('/', { replace: true }); return; }
  setTop({ title: '天氣提醒' });

  const dc = destCoords(tripId);
  const page = h('div', { class: 'page' });
  drawPage(page);

  if (!dc) {
    page.append(h('div', { class: 'empty' }, h('p', {}, '這個行程的景點沒有座標，無法查天氣。'),
      isGoogleTrip(trip, store.spotsOf(tripId)) ? null : h('p', { class: 'muted sm' }, '可到景點頁補位置。')));
    return;
  }

  page.append(spinnerBox('正在查天氣…', '第一次要跟氣象網站要資料，大概 3～10 秒'));

  const f = await forecast(dc.lat, dc.lng);
  if (!f) {
    page.replaceChildren(h('div', { class: 'empty' }, h('p', {}, '查不到天氣（可能離線）。'),
      mountPerch(h('button', { class: 'btn btn-soft', onclick: () => refreshPage() }, '重試'), 'umbrella', 'c')));
    return;
  }

  const days = tripForecastDays(trip, f.days);

  // 預報裡沒有這趟的日子：不提醒要帶什麼（那是別的日子的天氣），也就不用問這裡幾度
  const off = outOfForecast(trip, f.days);
  const asking = off ? null : hereNow().catch(() => null);
  const here = asking ? await within(asking, 500) : null;      // undefined＝還在問：先畫，問到了補進提醒卡（下面）

  const out = h('div', {});

  // ---- 提醒卡 ----
  const card = h('div', { class: 'wx-advice' });
  // 照「這裡幾度」（可能還不知道）填提醒卡；探頭的吉祥物留著不動
  const fillAdvice = (got) => {
    const temp = got && got.temp != null ? got.temp : null;
    const list = buildAdvice({ dest: { elevation: f.elevation }, destDays: days, hereTemp: temp, hereName: got ? got.name : '出發地' });
    const base = temp != null ? `對照基準：${got.name}目前約 ${temp} 度。`
      : got === undefined ? '正在看你這裡現在幾度，等一下補上差幾度。' : '開定位或設居住地，就能比家裡溫度。';
    for (const x of card.querySelectorAll(':scope > :not(.gl-peek)')) x.remove();
    card.classList.toggle('wx-ok', !list.length);
    card.prepend(...(list.length ? [
      h('div', { class: 'wx-advice-head' }, '🧳 出門提醒'),
      h('ul', { class: 'wx-advice-list' }, ...list.map((t) => h('li', { class: 'wx-tip wx-' + t.level }, t.text))),
      h('p', { class: 'form-hint' }, base),
    ] : [
      h('div', { class: 'wx-advice-head' }, '🙂 天氣還算舒服'),
      h('p', { class: 'sm' }, '這幾天沒有特別要注意的，帶件薄外套備用就好。'),
    ]));
    return list;
  };
  const tips = off ? [] : fillAdvice(here);
  if (asking && here === undefined) asking.then(fillAdvice);
  if (tips.length) {
    // 提醒裡有下雪或下雨：吉祥物從提醒卡上緣探頭（下雪優先，跟 weather.js 的規則同一條；2026-11-13 第四段之二）。
    // 每一條提醒照舊是字＋前面的小圖，不另外放圖。
    const wxKind = tips.some((t) => t.level === 'snow') ? 'snow' : tips.some((t) => t.level === 'rain') ? 'rain' : null;
    const pk = wxKind ? await import('../peeks.js').catch(() => null) : null;   // 圖載不到：提醒卡照樣出
    // 0.34＝顯示縮放（畫布 1 單位畫成幾 px），照提醒卡的大小挑的；參考數字掃描撞到它是巧合，理由見 peeks.js 的 peek() 上方
    if (pk) {
      const el = pk.peek(pk.WEATHER_PEEK[wxKind], 0.34);
      mountPeek(card, el);
      pk.cheer(el, { soft: true });   // 從卡片後面慢慢探上來，傘輕晃／雪板左右滑一下（v1.85.0）；減少動態效果時不動
    }
  }
  if (!off) out.append(card);

  // ---- 每天預報 ----
  out.append(h('div', { class: 'section-label' }, `${trip.region || '目的地'}　未來天氣`));
  out.append(h('div', { class: 'wx-days' }, ...days.map((d) => {
    const p = d.date.split('-');
    return h('div', { class: 'wx-day' },
      h('div', { class: 'wx-day-date' }, d._tripDay ? `第 ${d._tripDay} 天` : `${+p[1]}/${+p[2]}`),
      h('div', { class: 'wx-day-sub' }, `${+p[1]}/${+p[2]}`),
      h('div', { class: 'wx-day-icon' }, wxIcon(d.code)),
      h('div', { class: 'wx-day-txt' }, wxText(d.code)),
      h('div', { class: 'wx-day-temp' },
        h('b', {}, `${d.tmax}°`), h('span', { class: 'muted' }, ` / ${d.tmin}°`)),
      d.rainProb >= 30 ? h('div', { class: 'wx-day-rain' }, `☔ ${d.rainProb}%`) : null,
      d.snowCm > 0.2 ? h('div', { class: 'wx-day-rain' }, `❄️ ${d.snowCm}cm`) : null,
    );
  })));

  out.append(h('p', { class: 'form-hint' },
    `海拔約 ${f.elevation} 公尺。資料：Open-Meteo（每 3 小時更新）${f.stale ? '・目前顯示快取' : ''}。`));

  if (off) {
    out.insertBefore(h('p', { class: 'form-hint wx-off', style: 'margin-bottom:10px' },
      off === 'early' ? '出發日還早，預報還看不到那幾天。下面是目的地接下來幾天的天氣，接近出發再回來看。'
        : '這趟已經結束了。下面是目的地接下來幾天的天氣。'), out.firstChild);
  }

  page.replaceChildren(out);
}
