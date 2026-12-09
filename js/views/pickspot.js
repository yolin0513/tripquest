// 調整行程 →「📖 從景點清單挑」：跟建行程時一樣的「國家 → 地區 → 城市 → 地點」選法，選到的加進**現有行程**的某一天。
// （2026-12-09 Yolin 實機回報 #3：調整行程沒辦法回到一開始建行程的畫面，只能用搜尋景點。）
//
// 不重建行程、不動既有的景點與任務：只新增。新景點排在那一天的最後面；走既有的 generateForTrip
// （景點庫的才出題，v1.74）；日期不夠長就順手延長（跟 findspot.js 同一條規則）；之後背景補圖。
// 選法本身在 js/placepicker.js（建行程頁同一份）。

import * as store from '../store.js';
import { h, toast } from '../ui.js';
import { navigate } from '../router.js';
import { generateForTrip } from '../quests/generate.js';
import { enrichTrip } from '../enrich.js';
import { createPlacePicker, pickedItems, applyPickedCoords } from '../placepicker.js';

export default async function pickspot(tripId, query = {}, { drawPage, setTop }) {
  const t = store.get(tripId);
  if (!t) { navigate('/', { replace: true }); return; }
  setTop({ title: '從景點清單挑' });

  const spotsNow = () => store.spotsOf(tripId);
  const tripDays = () => {
    if (!t.startDate || !t.endDate) return 1;
    const n = Math.round((new Date(t.endDate) - new Date(t.startDate)) / 86400000) + 1;
    return Number.isFinite(n) && n > 0 ? n : 1;
  };
  const maxDay = Math.max(tripDays(), ...spotsNow().map((s) => s.day || 1), 1);
  const day0 = Math.min(maxDay + 1, Math.max(1, parseInt(query.day, 10) || 1));
  const daySel = h('select', { class: 'field' },
    ...Array.from({ length: maxDay + 1 }, (_, i) => i + 1).map((d) => h('option', { value: d, selected: d === day0 }, `第 ${d} 天`)));

  const already = new Set(spotsNow().filter((s) => s.source === 'curated' && s.placeId).map((s) => s.placeId));
  const addLabel = h('span', {}, '先選景點');
  const addBtn = h('button', { class: 'btn btn-primary btn-block btn-big', disabled: true, onclick: () => add() }, addLabel);
  const pp = await createPlacePicker({ startCity: t.region || '', already, onChange: () => label() });
  function label() {
    const n = pp.picked.size;
    addBtn.disabled = !n;
    addLabel.textContent = n ? `加入第 ${daySel.value} 天（${n} 個）` : '先選景點';
  }
  daySel.addEventListener('change', label);

  async function add() {
    const n = pp.picked.size;
    if (!n) return;
    const d = Math.max(1, parseInt(daySel.value, 10) || 1);
    addBtn.disabled = true;
    addLabel.textContent = '加入中…';
    try {
      const items = pickedItems(pp.picked, () => d);
      const { spots, quests } = await generateForTrip({ tripId, items, region: t.region || '' });
      if (!spots.length) { toast('沒有加成，再試一次'); label(); return; }
      applyPickedCoords(spots, pp.picked);
      // 排在那一天最後面，不動既有的順序。用「最大的 order＋1」不用「那天有幾個」：建行程時 order 是整趟連號的
      // （第 2 天可能是 3、4、5），用個數會插到中間（pickertest P07 抓到）
      let order = spotsNow().filter((x) => (x.day || 1) === d).reduce((m, x) => Math.max(m, Number.isFinite(x.order) ? x.order : -1), -1) + 1;
      for (const sp of spots) { sp.day = d; sp.order = order++; await store.put(sp); }
      for (const q of quests) await store.put(q);
      if (t.startDate) {
        const need = new Date(new Date(t.startDate).getTime() + (d - 1) * 86400000).toISOString().slice(0, 10);
        if (!t.endDate || need > t.endDate) await store.patch(tripId, { endDate: need }).catch(() => {});
      }
      enrichTrip(tripId).catch(() => {});
      toast(`加入了 ${spots.length} 個景點到第 ${d} 天`);
      navigate(`/trip/${tripId}/plan`, { replace: true });
    } catch (e) {
      toast('加入失敗：' + e.message);
      label();
    }
  }

  drawPage(h('div', { class: 'page form' },
    h('label', { class: 'form-field' }, h('span', { class: 'form-label' }, '加到哪一天'), daySel),
    h('div', { class: 'section-label' }, '選景點'),
    pp.crumb,
    pp.picker,
    pp.searchBox,
    pp.pickedBar,
    h('div', { style: 'margin-top:14px' }, addBtn),
    h('button', { class: 'btn btn-ghost btn-block', style: 'margin-top:8px', onclick: () => navigate(`/trip/${tripId}/plan`) }, '取消'),
  ));
  label();
}
