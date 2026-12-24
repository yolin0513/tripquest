// 當日真實地圖（2026-11-05，取代甲的示意插畫；規格 docs/SPEC_真實地圖.md）。
// 底圖是 OpenStreetMap 圖磚（js/tilemap.js）或 Google 地圖（js/gmapengine.js）；線、箭頭、編號、站名由 js/routeart.js 畫（v1.148.0）。
// 圖釘＝當天第幾站（沒座標的站跳號、列在圖下）；站與站之間沿路畫（js/legshape.js 拿得到路的形狀時），拿不到就是一條微彎的直連線。
// 地圖下一排站名標籤：「全」看整天、點一站看那一站；點地圖上的一段 → 只亮那一段，寫怎麼去、約幾分。
// 回放沿用 daymap.js 的 dayPlayer（時鐘只在到站時顯示、沒位置的站停下來寫明）。
// 沒網路、這一天的圖磚一張都載不到 → 整個換成示意圖，並寫明「目前沒有網路」（Yolin 2026-11-05 接受）。
import { h } from './ui.js';
import { tileMap } from './tilemap.js';
import { dayMapModel, dayMap, dayPlayer, missingNote, dayAreas } from './daymap.js';
import { LEG_ART, LEG_LABEL } from './legs.js';
import { listOnly } from './gmapengine.js';
import { routeArt, withRoads, dayLegs, legBetween, stayPt, near, dayHex } from './routeart.js';

export const Z_STOP = 15;                 // 點一站時至少放大到街區級
const H = 320, PAD = [26, 30];            // 地圖高；整天看得到時四周留的白（左右、上下）——留白越少站越散得開

export function dayRealMap(daySpots, timeOf, opts = {}) {
  // engine：底圖。不給＝免費地圖（tileMap）；有開 Google 的行程由 js/gtrip.js 給 Google 那一個（v1.112）
  // day：第幾天，決定顏色（跟總覽同一天同一色）。
  // originStay（v1.129.0，Yolin 2026-12-15「路線圖自動從前一晚住宿出發」）、tonightStay（v1.148.0）：前一晚、今晚住的那一間（js/staylegs.js 的節點：name、lat?、lng?，加上那一段怎麼去）。
  // 有位置 → 地圖上多一個不編號的「住」、一條線接到當天第一個（最後一個）有位置的站，回放從前一晚那一間出發；它不是一站（不進標籤列、不佔編號、不產生任務）。
  // 前一晚那一間沒位置 → 不畫；Google 底圖時在圖下寫明（免費地圖的行程住宿本來就沒有位置資料，不每天提醒）。
  // legTime(前一站, 這一站)：行程頁那一段寫的「約 N 分」（沒有就空字串）；shapes：沿路的線從哪裡來（js/legshape.js）
  const { hasPhoto = () => false, photoOf = null, playKey = '', engine = null, day = 1, originStay = null, tonightStay = null, legTime = () => '', shapes = null } = opts;
  const m = dayMapModel(daySpots, timeOf, hasPhoto);
  if (!m.placed.length) return dayMap(daySpots, timeOf, opts);          // 全部沒座標：沿用示意圖那份「畫不出地圖」的說明

  const color = dayHex(day), spotOf = (id) => daySpots.find((s) => s.id === id);
  const origin = stayPt(originStay), tonight = stayPt(tonightStay);
  const wrap = h('div', { class: 'daymap is-real', dataset: { sel: '0', origin: origin ? 'stay' : (originStay ? 'nopos' : '') } });
  const stops = m.placed.map((p) => ({ key: p.id, id: p.id, n: p.n, d: day, name: p.name, lat: p.lat, lng: p.lng, color }));
  const stays = new Map();
  for (const s of [origin, tonight]) if (s && !stays.has(s.key)) stays.set(s.key, { ...s, days: [day] });
  const legs = dayLegs(day, m.placed, daySpots.length, spotOf, origin, tonight);
  // 牌子上只寫 App 裡有的：使用者選的交通方式、行程頁寫的分鐘數（住宿那兩段也是，v1.150.0）。沒選方式 → 不掛牌子
  for (const g of legs) if (g.mode) g.tag = { img: LEG_ART[g.mode], text: () => [LEG_LABEL[g.mode], legTime(g.sa, g.sb)].filter(Boolean).join('・') };
  const outLeg = legs.find((g) => g.a.stay), start = origin && { ...origin, mode: outLeg ? outLeg.mode : null };   // 回放從住宿出發時那一段怎麼去

  // 「整天」一律明講框進全部的站：引擎的 fit 會把「回家」改成最後一次 fit 的那幾點，放大過一區之後 home() 會回到那一區
  const allPts = [...stops, ...stays.values()].map((p) => ({ lat: p.lat, lng: p.lng }));
  const map = (engine || tileMap)({ height: H, slim: true, onHome: () => { all(); playZone = null; select(0, false); } });
  const all = () => map.fit(allPts, { pad: PAD, max: 16, nudge: art.nudge, home: true });
  const art = routeArt(map, { kind: 'day', height: H, onStop: (s) => select(s.n, true), onLeg: pickLeg });
  withRoads(map, art, legs, shapes);
  art.set({ stops, stays: [...stays.values()], legs });
  // 那一站拍過照：編號換成最新那一張（拿不到就維持編號）
  if (photoOf) for (const s of stops) {
    const sp = spotOf(s.id);
    if (hasPhoto(sp)) Promise.resolve(photoOf(sp)).then((url) => art.photo(s.key, url)).catch(() => {});
  }

  // 站名標籤列：「全」＋每一站（沒座標的也列，點了不移地圖、改寫明沒有位置）
  const steps = [...m.placed.map((p) => ({ ...p, pin: true })), ...m.missing.map((x) => ({ ...x, pin: false }))].sort((a, b) => a.n - b.n);
  const chip = (n, label, extra = '') => h('button', { class: 'rm-chip' + extra, type: 'button', dataset: { n: String(n) }, style: `--c:${color}`, 'aria-pressed': 'false', onclick: () => select(n, true) },
    h('span', { class: 'rm-chip-n' }, n ? String(n) : '全'), h('span', { class: 'rm-chip-t' }, label));
  // 分區（daymap.js 的 dayAreas）：同一天有長距離移動、之後幾站擠成一點時，回放走到那一區會自動放大（見下面 playView）。
  // v1.125.0 原本另有「N–M 站一帶」的按鈕，v1.126.0 Yolin 2026-12-15：「路線圖會自動放大的話就不需要按鈕了」，拿掉。
  // v1.129.0：有住宿出發點時把它當第 0 站一起算——換住宿那天長距離是「住宿→第 1 站」，只看景點的話看不到那一段，
  // 當天幾站擠在一起就不會放大（Yolin 以前是把飯店排成第 1 站才有那一段；現在不用排了，這裡要自己補上）。
  // v1.148.0：今晚的住宿同理當最後一點（玩完才拉車去下一間的那天，前面幾站也擠在一起）。
  const areas = dayAreas([...(origin ? [origin] : []), ...m.placed, ...(tonight ? [{ ...tonight, n: daySpots.length + 1 }] : [])]);
  const chips = [chip(0, '整天路線', ' is-all'), ...steps.map((s) => chip(s.n, s.name, s.pin ? '' : ' is-missing'))];
  const strip = h('div', { class: 'rm-strip', role: 'group', 'aria-label': '選一站看地圖' }, ...chips);
  const selNote = h('p', { class: 'rm-selnote', 'aria-live': 'polite' });
  selNote.hidden = true;

  // mark：只改選中的樣子；select：再加上移動地圖
  function mark(n) {
    wrap.dataset.sel = String(n);
    for (const c of chips) c.setAttribute('aria-pressed', String(c.dataset.n === String(n)));
    const s = steps.find((x) => x.n === n);
    legOn = null;
    art.solo(null);
    art.pick(s && s.pin ? s.id : null);
    selNote.hidden = true;
    if (s && !s.pin) { selNote.textContent = `${s.n}. ${s.name}：這一站沒有位置，地圖上沒畫`; selNote.hidden = false; }
    return s;
  }
  function select(n, fromUser) {
    const s = mark(n);
    if (n === 0) { if (fromUser) all(); }
    else if (s && s.pin) map.focus(s.lat, s.lng, Z_STOP);
    if (fromUser) playZone = null;   // 使用者自己換了畫面：回放下一步重新判斷要不要跟
    remember();
    const on = chips.find((c) => c.dataset.n === String(n));
    // 只橫向捲標籤列，把選中的那顆捲到中間；不用 scrollIntoView（標籤列不完全在畫面上時，它會連整頁一起上下捲、可能把地圖捲到黏住的日期列底下）
    if (on && fromUser) strip.scrollTo({ left: Math.max(0, on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2), behavior: 'smooth' });
  }
  // 點地圖上的一段：只亮那一段，鏡頭移到看得清楚那一段的地方；null（再點一次、點空白處）→ 回到整天
  let legOn = null;
  function pickLeg(key) {
    const g = legs.find((x) => x.key === key);
    mark(0);
    playZone = null;
    if (g) {
      legOn = g.key;
      art.solo(g.key);
      map.fit(g.segs ? g.segs.flatMap((s) => s.g.map(([lat, lng]) => ({ lat, lng }))) : [g.a, g.b].map((p) => ({ lat: p.lat, lng: p.lng })), { pad: [44, 58], max: 16, nudge: art.nudge });
    } else all();
    remember();
  }
  chips[0].setAttribute('aria-pressed', 'true');

  // 回放：游標沿著那一段的線走（使用者縮放、拖地圖時照樣跟得上）；標籤列跟著標出目前那一站，但不移動地圖（v1）
  // 回放跟著放大（v1.126.0；Yolin 2026-12-15 影片：播到長距離之後的那幾站，游標在同一個點上原地不動）：
  // 游標在某一區裡（停在區內的站、或在區內兩站之間移動）→ 地圖放大到那一區；離開那一區（長距離那一段）→ 回到整天。
  // 這一天沒有分區（dayAreas 回空）時完全不動地圖，照舊。playZone：null＝還沒開始、-1＝整天、其餘＝第幾區。
  let playZone = null;
  function playView(ns) {
    if (!areas.length) return;
    const z = areas.findIndex((a) => ns.every((n) => a.ns.includes(n)));
    if (z === playZone) return;
    playZone = z;
    if (z >= 0) map.fit(areas[z].pts); else all();
  }
  // 使用者點過某一段（鏡頭停在那一段）又按播放：先回到整天，不然游標在畫面外走
  const unpick = () => { if (legOn) { legOn = null; art.solo(null); all(); } };
  const player = dayPlayer(m, {
    // 到站：剛走完的那一段還亮著，出發往下一站才換
    show: (p, dim) => { unpick(); playView([p.n]); art.at({ a: p, stop: p.id, dim: !!dim }); },
    between: (a, b, t, mode) => {
      unpick();
      playView([a.n, b.n]);
      const g = legBetween(legs, a, b);
      art.solo(g ? g.key : null, false);
      art.at({ leg: g ? g.key : null, a, b, t, img: (mode && LEG_ART[mode]) || '' });
    },
    onStep: (s) => {
      for (const c of chips) c.classList.toggle('is-now', !!s && c.dataset.n === String(s.n));
      if (!s) { art.at(null); if (!legOn) art.solo(null); if (playZone !== null && playZone >= 0) all(); playZone = null; }   // 走完：回到整天
    },
    // 這一天第一個放得上地圖的站，從前一晚的住宿出發（還沒有「上一站」的時候）
    originOf: (s, last) => (start && !last && !near(start, s) ? start : null),
  }, map.el, playKey);

  const hasGap = legs.some((g) => g.gap);
  // 地圖底下那句直線說明 2026-12-11 10:01 Yolin 點名刪掉；有沒位置的站時那一句照留（它講的是淡色線，不是同一件事）
  const note = hasGap ? h('p', { class: 'dm-note' }, '淡色線中間有沒位置的站。') : null;
  wrap.append(map.el, strip, selNote, player, ...(note ? [note] : []));
  if (originStay && !origin && engine) wrap.append(h('p', { class: 'dm-note rm-staynote' }, originStay.picked
    ? `前一晚住「${originStay.name || '住宿'}」這次取不到地圖位置，地圖上沒畫出發點。`
    : `前一晚住「${originStay.name || '住宿'}」沒有地圖位置，地圖上沒畫出發點。住宿用「用 Google 找」選過就會有。`));
  const miss = missingNote(m);
  if (miss) wrap.append(miss);

  // 沒網路：這一天要的圖磚全部載不到 → 換成示意圖並寫明（看過的圖磚由 Service Worker 留著，那種情況不會走到這裡）
  let fell = false;
  map.onStatus(({ failed, total, reason }) => {
    if (fell || !total || failed < total) return;
    fell = true;
    // Google 底圖載不起來：只列站名，不退回示意圖（示意圖會把 Google 座標畫在非 Google 的圖上；條款 15.2）
    if (engine) { wrap.replaceWith(listOnly(steps.map((s) => `${s.n}. ${s.name}`), reason || 'error')); return; }
    const alt = dayMap(daySpots, timeOf, opts);
    alt.prepend(h('p', { class: 'rm-offline', role: 'status' }, '目前沒有網路，先顯示示意圖。有網路時看過的地方，之後沒網路也看得到。'));
    wrap.replaceWith(alt);
  });

  all();
  // 行程頁會因為同步進來整頁重畫：同一天重畫出來的地圖，接著用剛剛的視野、選中的那一站（用景點 id 對，站被重排也不會選錯）與亮著的那一段。
  // 看著整天、沒動過地圖時不記視野：重畫後照樣框整天就好（多了一站、換了螢幕寬也跟著變）
  function remember() {
    if (!playKey) return;
    const n = Number(wrap.dataset.sel), view = map.view();
    kept.set(playKey, { selId: n ? steps.find((x) => x.n === n)?.id || '' : '', leg: legOn, view: view && !map.el.classList.contains('is-home') ? { ...view } : null });
  }
  const saved = playKey && kept.get(playKey);
  if (saved) {
    const s = saved.selId ? steps.find((x) => x.id === saved.selId) : null;
    if (saved.view) map.setView(saved.view);
    mark(s ? s.n : 0);
    if (saved.leg && legs.some((g) => g.key === saved.leg)) { legOn = saved.leg; art.solo(legOn); }
  }
  map.onRender(remember);
  return wrap;
}
const kept = new Map();          // playKey（行程:第幾天）→ { selId, leg, view }
