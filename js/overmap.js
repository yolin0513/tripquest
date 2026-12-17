// 總覽地圖：整趟行程的所有天畫在同一張真實地圖上（2026-11-05，Yolin 選 A：「總覽／每一天」分開看）。
// 每一天一個顏色；同一天的站用直線虛線連起來（不是真的路線），**天與天之間不連線**——
// 我們不知道晚上住哪、隔天從哪出發，連起來就是猜。
// v1.129.0（Yolin 2026-12-15「路線圖自動從前一晚住宿出發」）：**知道前一晚住哪、而且那一間有位置時**，那一天從住宿畫一條點線到當天第一站，
// 回放也從住宿出發——這是使用者填的住宿，不是猜。不知道（沒填住宿、住宿沒位置）的那幾天照舊不連。圖釘只寫「第幾天」（數字），站名在地圖下的天數列裡。
// 點天數列的一天 → 切到那一天（跟日期列點那天一樣）；點圖釘 → 也切到那一天。
// 沒網路、圖磚全部載不到 → 不畫示意圖（整趟的範圍可能跨城市，示意圖讀不出來），改成寫明＋照樣列出天數。
import { h } from './ui.js';
import { tileMap } from './tilemap.js';
import { hasPos, dayAreas, dayPlayer } from './daymap.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; };
// 每天的顏色：用 class om-c1…om-c8（色碼寫在 css/style.css，palettetest 才算得到白字的對比）；
// 相鄰兩天色相差得開；超過 8 天循環。
export const DAY_COLOR_N = 8;
export const dayColor = (d) => 'om-c' + (((d - 1) % DAY_COLOR_N) + 1);

// byDay：Map(第幾天 → 當天依序的景點)；dayNums：要列的天（已排序）
export function overviewModel(byDay, dayNums) {
  const days = dayNums.map((d) => {
    const spots = byDay.get(d) || [];
    const placed = spots.map((s, i) => ({ id: s.id, n: i + 1, name: s.name || '（沒有名字）', lat: Number(s.lat), lng: Number(s.lng), ok: hasPos(s) })).filter((x) => x.ok);
    return { d, total: spots.length, placed, color: dayColor(d) };
  });
  return { days, any: days.some((x) => x.placed.length > 0) };
}

// originStays：Map(第幾天 → 前一晚住的那一間 { name, lat?, lng? })；沒有位置的不畫
export function tripOverviewMap(byDay, dayNums, { onPickDay = () => {}, label = (d) => `第 ${d} 天`, engine = null, playKey = '', originStays = null, noPos = '到景點裡補上位置。' } = {}) {
  const m = overviewModel(byDay, dayNums);
  const wrap = h('div', { class: 'daymap is-real is-overview' });
  const list = h('div', { class: 'om-days', role: 'group', 'aria-label': '選一天看那一天的地圖' },
    ...m.days.map((x) => h('button', { class: 'om-day' + (x.placed.length ? '' : ' is-empty'), type: 'button', dataset: { day: String(x.d) }, onclick: () => onPickDay(x.d) },
      h('span', { class: 'om-day-dot ' + x.color, 'aria-hidden': 'true' }, String(x.d)),
      h('span', { class: 'om-day-t' }, label(x.d)),
      h('span', { class: 'om-day-sub' }, x.placed.length === x.total ? `${x.total} 站` : `${x.total} 站，${x.total - x.placed.length} 站沒有位置`))));
  if (!m.any) {
    wrap.append(h('p', { class: 'om-empty' },'景點都還沒有位置，畫不出地圖。' + noPos), list);
    return wrap;
  }
  // 「整趟」一律明講框進全部的站：引擎的 fit 會把「回家」改成最後一次 fit 的那幾點，回放放大過某一天之後 home() 會停在那一天
  const origins = new Map();                              // 第幾天 → 出發點（那一天至少有一站放得上地圖才算）
  for (const x of m.days) {
    const st = originStays && originStays.get(x.d);
    if (st && hasPos(st) && x.placed.length) origins.set(x.d, { stay: true, d: x.d, name: st.name || '住宿', lat: Number(st.lat), lng: Number(st.lng) });
  }
  wrap.dataset.origins = [...origins.keys()].join(',');
  const allPts = [...m.days.flatMap((x) => x.placed.map((p) => ({ lat: p.lat, lng: p.lng }))), ...[...origins.values()].map((o) => ({ lat: o.lat, lng: o.lng }))];
  const map = (engine || tileMap)({ height: 300, onHome: () => { map.fit(allPts); viewKey = null; } });   // engine：有開 Google 的行程由 js/gtrip.js 給（v1.112）
  const lines = svg('svg', { class: 'rm-lines', 'aria-hidden': 'true' });
  const pinLayer = h('div', { class: 'rm-pins' });
  const cursor = h('div', { class: 'rm-cursor', 'aria-hidden': 'true' });
  cursor.hidden = true;
  map.over.append(lines, pinLayer, cursor);
  const pins = [], segs = [];
  for (const x of m.days) {
    const o = origins.get(x.d);
    if (o) {
      const el = h('div', { class: 'om-stay', role: 'img', dataset: { day: String(x.d) }, 'aria-label': `${label(x.d)}從前一晚的住宿 ${o.name} 出發` }, h('span', { class: 'om-stay-dot' }, '住'));
      pinLayer.append(el);
      pins.push({ p: o, el, d: x.d });
      const ln = svg('line', { class: 'om-seg is-stay ' + x.color, 'data-day': x.d, 'data-from': 'stay' });
      lines.append(ln);
      segs.push({ a: o, b: x.placed[0], ln, d: x.d });
    }
    x.placed.forEach((p, i) => {
      const el = h('button', { class: 'om-pin', type: 'button', dataset: { day: String(x.d), spot: p.id },
        'aria-label': `${label(x.d)}第 ${p.n} 站 ${p.name}，點了看這一天`, onclick: () => onPickDay(x.d) },
        h('span', { class: 'om-pin-dot ' + x.color }, String(x.d)));
      pinLayer.append(el);
      pins.push({ p, el, d: x.d });
      if (i > 0) {
        const a = x.placed[i - 1];
        const ln = svg('line', { class: 'om-seg ' + x.color + (p.n - a.n > 1 ? ' is-gap' : ''), 'data-day': x.d });
        lines.append(ln);
        segs.push({ a, b: p, ln, d: x.d });
      }
    });
  }
  let cur = null;                                         // 回放游標的經緯度
  const draw = () => {
    lines.setAttribute('width', map.el.clientWidth || 340); lines.setAttribute('height', 300);
    for (const { p, el } of pins) { const q = map.project(p.lat, p.lng); el.style.transform = `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px)`; }
    for (const { a, b, ln } of segs) {
      const qa = map.project(a.lat, a.lng), qb = map.project(b.lat, b.lng);
      ln.setAttribute('x1', qa.x.toFixed(1)); ln.setAttribute('y1', qa.y.toFixed(1)); ln.setAttribute('x2', qb.x.toFixed(1)); ln.setAttribute('y2', qb.y.toFixed(1));
    }
    if (cur) { const q = map.project(cur.lat, cur.lng); cursor.style.transform = `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px)`; }
  };
  map.onRender(draw);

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
    for (const pn of pins) pn.el.classList.toggle('is-dim', !!d && pn.d !== d);
    for (const sg of segs) sg.ln.classList.toggle('is-dim', !!d && sg.d !== d);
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
    show: (p, dim) => { playView(p.d, [p.dn]); cur = { lat: p.lat, lng: p.lng }; cursor.hidden = false; cursor.classList.toggle('is-dim', !!dim); draw(); },
    between: (a, b, t) => { if (a.stay) playFrom(a); else playView(a.d, [a.dn, b.dn]); cur = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }; cursor.hidden = false; cursor.classList.remove('is-dim'); draw(); },
    onStep: (s) => {
      if (s) { if (!s.pin) markDay(s.d); return; }
      cur = null; cursor.hidden = true; markDay(0);
      if (viewKey !== null) map.fit(allPts);              // 走完、或拖回最前面：回到整趟
      viewKey = null;
    },
    skipMove: (from, s) => from.d !== s.d,
    // 換到新的一天（或整趟的第一站）：知道前一晚住哪就從住宿出發；不知道就照上面那條不畫移動
    originOf: (s, last) => ((!last || last.d !== s.d) ? (origins.get(s.d) || null) : null),
    label: (s) => `${label(s.d)}・${s.dn}. ${s.name}`,
    moveLabel: (s) => `${label(s.d)}・往第 ${s.dn} 站`,
    doneText: '整趟走完了',
  }, map.el, playKey);
  player.classList.add('om-player');

  const hint = h('p', { class: 'rm-hint' }, '一天一色，圖釘數字是第幾天。');
  wrap.append(map.el, player, list, hint);         // 地圖底下那句直線說明 2026-12-11 10:01 Yolin 點名刪掉
  let fell = false;
  map.onStatus(({ failed, total }) => {
    if (fell || !total || failed < total) return;
    fell = true;
    player.remove();                                // 地圖畫不出來，回放也沒有東西可看
    if (engine) { map.el.replaceWith(h('p', { class: 'rm-offline', role: 'status' }, 'Google 地圖暫時載入不了，先看下面每一天有幾站。')); hint.remove(); return; }
    map.el.replaceWith(h('p', { class: 'rm-offline', role: 'status' }, '目前沒有網路，總覽地圖要有網路才畫得出來。點下面的一天，可以看那一天的示意圖。'));
  });
  map.fit(allPts);
  return wrap;
}
