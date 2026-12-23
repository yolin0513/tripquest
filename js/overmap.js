// 總覽地圖：整趟行程的所有天畫在同一張真實地圖上（2026-11-05，Yolin 選 A：「總覽／每一天」分開看）。
// 每一天一個顏色的粗線；同一帶的站合成一塊寫第幾天，有住宿的那一帶是一張白色名牌（哪幾晚住那裡）。畫法在 js/routeart.js（v1.148.0）。
// **天與天之間只有知道住哪才接得起來**：前一晚的住宿 → 當天第一站、當天最後一站 → 今晚的住宿（使用者填的住宿，不是猜；v1.129.0、v1.148.0）。
// 不知道（沒填住宿、住宿沒位置）的那幾天不連——隔天從哪出發我們不知道，連起來就是猜。
// 點天數列的一天 → 切到那一天（跟日期列點那天一樣）；點地圖上只有一天的色塊 → 也切到那一天；合在一起的（好幾天、名牌）→ 放大。
// 沒網路、圖磚全部載不到 → 不畫示意圖（整趟的範圍可能跨城市，示意圖讀不出來），改成寫明＋照樣列出天數。
import { h } from './ui.js';
import { tileMap } from './tilemap.js';
import { hasPos, dayAreas, dayPlayer } from './daymap.js';
import { routeArt, withRoads, dayLegs, legBetween, stayPt, near, dayHex, DAY_HEX } from './routeart.js';

// 每天的顏色：天數列用 class om-c1…om-c8（色碼寫在 css/style.css，palettetest 才算得到白字的對比）；地圖上用 routeart.js 的 DAY_HEX（同一組）。
// 相鄰兩天色相差得開；超過 8 天循環。
export const DAY_COLOR_N = DAY_HEX.length;
export const dayColor = (d) => 'om-c' + (((d - 1) % DAY_COLOR_N) + 1);
const H = 372, PAD = [11, 22];            // 地圖高；整趟看得到時四周留的白（左右、上下）

// byDay：Map(第幾天 → 當天依序的景點)；dayNums：要列的天（已排序）
export function overviewModel(byDay, dayNums) {
  const days = dayNums.map((d) => {
    const spots = byDay.get(d) || [];
    const placed = spots.map((s, i) => ({ id: s.id, n: i + 1, name: s.name || '（沒有名字）', lat: Number(s.lat), lng: Number(s.lng), ok: hasPos(s) })).filter((x) => x.ok);
    return { d, total: spots.length, placed, color: dayColor(d) };
  });
  return { days, any: days.some((x) => x.placed.length > 0) };
}

// originStays／tonightStays：Map(第幾天 → 前一晚／今晚住的那一間 { name, lat?, lng? })；沒有位置的不畫。shapes：沿路的線（js/legshape.js）
export function tripOverviewMap(byDay, dayNums, { onPickDay = () => {}, label = (d) => `第 ${d} 天`, engine = null, playKey = '', originStays = null, tonightStays = null, shapes = null, noPos = '景點都還沒有位置，畫不出地圖。到景點裡補上位置。' } = {}) {
  const m = overviewModel(byDay, dayNums);
  const wrap = h('div', { class: 'daymap is-real is-overview' });
  const list = h('div', { class: 'om-days', role: 'group', 'aria-label': '選一天看那一天的地圖' },
    ...m.days.map((x) => h('button', { class: 'om-day' + (x.placed.length ? '' : ' is-empty'), type: 'button', dataset: { day: String(x.d) }, onclick: () => onPickDay(x.d) },
      h('span', { class: 'om-day-dot ' + x.color, 'aria-hidden': 'true' }, String(x.d)),
      h('span', { class: 'om-day-t' }, label(x.d)),
      h('span', { class: 'om-day-sub' }, x.placed.length === x.total ? `${x.total} 站` : `${x.total} 站，${x.total - x.placed.length} 站沒有位置`))));
  if (!m.any) {
    wrap.append(h('p', { class: 'om-empty' }, noPos), list);
    return wrap;
  }

  // 站、住宿（同一間住好幾晚只有一點，記著是哪幾晚）、每一段
  const stops = [], legs = [], stays = new Map();
  const origins = new Map();                              // 第幾天 → 出發點（那一天至少有一站放得上地圖才算）
  const keep = (s, night) => {
    if (!stays.has(s.key)) stays.set(s.key, { ...s, days: [] });
    const at = stays.get(s.key);
    if (night && !at.days.includes(night)) at.days.push(night);
  };
  for (const x of m.days) {
    const from = stayPt(originStays && originStays.get(x.d)), to = stayPt(tonightStays && tonightStays.get(x.d));
    if (to) keep(to, x.d);
    if (!x.placed.length) continue;
    if (from) { keep(from, 0); origins.set(x.d, { ...from, d: x.d }); }
    const spots = byDay.get(x.d) || [];
    for (const p of x.placed) stops.push({ key: p.id, id: p.id, n: p.n, d: x.d, name: p.name, lat: p.lat, lng: p.lng, color: dayHex(x.d) });
    legs.push(...dayLegs(x.d, x.placed, x.total, (id) => spots.find((s) => s.id === id), from, to));
  }
  // 沒有景點的那幾天不在 dayNums 裡，但那幾晚住哪照樣寫在名牌上（不然連住五晚會少寫中間那一晚）
  for (const [d, s] of tonightStays || []) { const to = dayNums.includes(d) ? null : stayPt(s); if (to) keep(to, d); }
  wrap.dataset.origins = [...origins.keys()].join(',');

  // 「整趟」一律明講框進全部的點：引擎的 fit 會把「回家」改成最後一次 fit 的那幾點，回放放大過某一天之後 home() 會停在那一天
  const allPts = [...stops, ...stays.values()].map((p) => ({ lat: p.lat, lng: p.lng }));
  const map = (engine || tileMap)({ height: H, slim: true, onHome: () => { all(); viewKey = null; } });   // engine：有開 Google 的行程由 js/gtrip.js 給（v1.112）
  const all = () => map.fit(allPts, { pad: PAD, nudge: art.nudge, home: true });
  const art = routeArt(map, { kind: 'trip', height: H, onDay: onPickDay });
  withRoads(map, art, legs, shapes);
  art.set({ stops, stays: [...stays.values()], legs });

  // 整趟回放（v1.127.0；Yolin 2026-12-15「路線圖總覽不能也做播放嗎？」選方案 1）：從第一天第一站一路播到最後一天。
  // · 播到哪一天，地圖就放大到那一天的範圍；那一天裡有擠在一起的幾站（daymap.js 的 dayAreas）時再放大到那一區——跟當日地圖的回放同一套。
  // · **換天不畫移動**：游標直接出現在隔天第一站。天與天之間怎麼走我們不知道（見檔頭），畫一條滑過去的線就是猜。
  // · 沒有位置的站照樣停一步、寫明沒有位置（跟當日回放同一個規矩，不默默跳過）。
  // · 不顯示時刻（總覽只知道順序）。編號：n 是整趟的第幾站（播放器用），dn 是那一天的第幾站（給人看的）。
  const steps = [];
  for (const x of m.days) {
    (byDay.get(x.d) || []).forEach((s, i) => {
      steps.push({ n: steps.length + 1, d: x.d, dn: i + 1, id: s.id, name: s.name || '（沒有名字）', lat: Number(s.lat), lng: Number(s.lng), ok: hasPos(s) });
    });
  }
  const areasOf = new Map(m.days.map((x) => [x.d, dayAreas(x.placed)]));
  let viewKey = null;                                     // 目前回放把地圖框在哪：「第幾天:第幾區（-1＝那一整天）」；null＝沒在跟
  const markDay = (d) => {
    wrap.dataset.playday = d ? String(d) : '';
    art.day(d || 0);                                      // 別天的線與色塊退後
    for (const b of list.children) b.classList.toggle('is-now', !!d && b.dataset.day === String(d));
  };
  const playView = (d, dns) => {
    const day = m.days.find((x) => x.d === d);
    if (!day || !day.placed.length) return;
    const areas = areasOf.get(d) || [];
    const z = areas.findIndex((a) => dns.every((n) => a.ns.includes(n)));
    // v1.130.0：這一天是從住宿出發的、又沒有要放大的那一區 → 跟出發那一段（playFrom）框同一個範圍，鏡頭不再動第二次。
    // 原本到站時會改框「只有景點」：只有一站的日子等於跳到街區大小（Yolin 2026-12-15「閃一下才放大」）。
    const o = z < 0 ? origins.get(d) : null;
    const key = o ? `${d}:o` : `${d}:${z}`;
    if (key === viewKey) return;
    viewKey = key;
    markDay(d);
    if (o) { map.fit([{ lat: o.lat, lng: o.lng }, ...day.placed.map((p) => ({ lat: p.lat, lng: p.lng }))]); return; }
    map.fit(z >= 0 ? areas[z].pts : day.placed.map((p) => ({ lat: p.lat, lng: p.lng })));
  };
  // 從住宿出發的那一段：框進住宿和那一整天
  const playFrom = (o) => {
    const day = m.days.find((x) => x.d === o.d);
    const key = `${o.d}:o`;
    if (!day || key === viewKey) return;
    viewKey = key;
    markDay(o.d);
    map.fit([{ lat: o.lat, lng: o.lng }, ...day.placed.map((p) => ({ lat: p.lat, lng: p.lng }))]);
  };
  const player = dayPlayer({ placed: steps.filter((s) => s.ok), missing: steps.filter((s) => !s.ok), segs: [] }, {
    show: (p, dim) => { playView(p.d, [p.dn]); art.at({ a: p, stop: p.id, dim: !!dim }); },
    between: (a, b, t) => {
      if (a.stay) playFrom(a); else playView(a.d, [a.dn, b.dn]);
      const g = legBetween(legs, a, b);
      art.at({ leg: g ? g.key : null, a, b, t });
    },
    onStep: (s) => {
      if (s) { if (!s.pin) markDay(s.d); return; }
      art.at(null); markDay(0);
      if (viewKey !== null) all();                        // 走完、或拖回最前面：回到整趟
      viewKey = null;
    },
    skipMove: (from, s) => from.d !== s.d,
    // 換到新的一天（或整趟的第一站）：知道前一晚住哪就從住宿出發；不知道就照上面那條不畫移動
    originOf: (s, last) => {
      const o = (!last || last.d !== s.d) ? origins.get(s.d) : null;
      return o && !near(o, s) ? o : null;
    },
    label: (s) => `${label(s.d)}・${s.dn}. ${s.name}`,
    moveLabel: (s) => `${label(s.d)}・往第 ${s.dn} 站`,
    doneText: '整趟走完了',
  }, map.el, playKey);
  player.classList.add('om-player');

  wrap.append(map.el, player, list);               // 地圖底下那句直線說明 2026-12-11 10:01 Yolin 點名刪掉
  let fell = false;
  map.onStatus(({ failed, total }) => {
    if (fell || !total || failed < total) return;
    fell = true;
    player.remove();                                // 地圖畫不出來，回放也沒有東西可看
    if (engine) { map.el.replaceWith(h('p', { class: 'rm-offline', role: 'status' }, 'Google 地圖暫時載入不了，先看下面每一天有幾站。')); return; }
    map.el.replaceWith(h('p', { class: 'rm-offline', role: 'status' }, '目前沒有網路，總覽地圖要有網路才畫得出來。點下面的一天，可以看那一天的示意圖。'));
  });
  all();
  return wrap;
}
