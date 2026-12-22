// 住宿清單頁（#/trip/:id/stays）。資料規矩見 js/stays.js 檔頭。
// 一間一張卡：名稱（大字）、入住→退房＋幾晚、在不在行程裡、地址（可開地圖）、備註；點「修改」改或刪。
// 一間都沒有：一行說明＋「＋ 加一間住宿」，不顯示「0 間」。

import * as store from '../store.js';
import { h, mount, toast, toastDone, confirmDialog } from '../ui.js';
import { uiIcon } from '../uiicons.js';
import { staysOf, nightsOf, tripNights, checkStay, saveStay, removeStay, normDate, stayMapUrl } from '../stays.js';
import { datePickField, nw } from '../daterange.js';
import { wizardBar, wizardNav } from '../wizard.js';
import { mountPerch } from '../perch.js';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const md = (iso) => { const d = new Date(iso + 'T00:00:00'); return `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`; };

export default async function staysView(tripId, { drawPage, setTop, query = {} }) {
  const t = store.get(tripId);
  setTop({ title: query && query.setup ? '設定新旅程' : '住宿' });   // 精靈中三步同一個頁首（js/wizard.js）
  if (!t) { drawPage(h('div', { class: 'page' }, h('div', { class: 'empty' }, h('p', {}, '找不到這個旅程')))); return; }
  const page = h('div', { class: 'page stay-page' });
  const listBox = h('div', { class: 'stay-list' });
  const formBox = h('div', { class: 'stay-formbox' });
  const addBtn = h('button', { class: 'btn btn-primary btn-block stay-addbtn', type: 'button', onclick: () => openForm(null) }, '＋ 加一間住宿');
  mountPerch(addBtn, 'key');   // 同航班頁：只掛一次、掛在按鈕上
  page.append(listBox, addBtn, formBox, h('p', { class: 'sm muted stay-foot' }, '住宿跟旅伴同步。'));
  if (query && query.setup) { page.prepend(wizardBar(2)); page.append(wizardNav(tripId, 2)); }
  drawPage(page);
  draw();
  const off = store.subscribe(() => { if (!page.isConnected) { off(); return; } if (!formBox.firstChild) draw(); });

  function draw() {
    const items = staysOf(tripId);
    if (!items.length) { mount(listBox, h('p', { class: 'stay-empty' }, '還沒加住宿。')); return; }
    mount(listBox, ...items.map((s) => {
      const n = nightsOf(s);
      const tn = tripNights(s, store.get(tripId) || t);
      // 每一段各自不換行（定案順序 8：窄螢幕把「退房」斷成「退／房」）；整串字跟原本一樣
      const dates = s.checkIn && s.checkOut ? [nw(`${md(s.checkIn)} 入住`), ' → ', nw(`${md(s.checkOut)} 退房`)]
        : s.checkIn ? [nw(`${md(s.checkIn)} 入住`), '・', nw('退房日期還沒填')]
          : s.checkOut ? [nw(`退房 ${md(s.checkOut)}`), '・', nw('入住日期還沒填')] : ['入住、退房日期還沒填'];
      const where = tn == null ? '' : (tn.inTrip ? (tn.from === tn.to ? `行程第 ${tn.from} 晚` : `行程第 ${tn.from}～${tn.to} 晚`) : '不在行程日期內');
      return h('article', { class: 'stay-card' + (tn && !tn.inTrip ? ' is-out' : ''), dataset: { id: s.id } },
        h('div', { class: 'stay-head' },
          h('span', { class: 'stay-ic', 'aria-hidden': 'true' }, uiIcon('hotel', 24)),
          h('h3', { class: 'stay-name' }, s.name),
          h('button', { class: 'btn btn-soft stay-edit', type: 'button', onclick: () => openForm(s) }, '修改')),
        h('p', { class: 'stay-dates' }, ...dates, n ? h('b', { class: 'stay-n nw' }, `・${n} 晚`) : null),
        where ? h('p', { class: 'stay-where' + (tn.inTrip ? '' : ' is-out') }, where) : null,
        s.address ? h('p', { class: 'stay-addr' }, uiIcon('pin', 18, true), s.address, ' ',
          // 跟行程頁「今晚住」同一支網址：有存 Google 地點代號就直接開那一間，不是只查地址（v1.146.0）
          h('a', { class: 'stay-map', href: stayMapUrl(s, 'search'), target: '_blank', rel: 'noopener' }, '開地圖')) : null,
        s.note ? h('p', { class: 'stay-note' }, s.note) : null);
    }));
  }

  function openForm(existing) {
    const v = existing ? { ...existing } : { name: '', checkIn: '', checkOut: '', address: '', note: '' };
    const inp = (k, label, props = {}) => h('label', { class: 'stay-field' }, h('span', { class: 'stay-label' }, label),
      h('input', { class: 'field', value: v[k] || '', oninput: (e) => { v[k] = e.target.value; if (k === 'name') { v.placeId = ''; v.lat = null; v.lng = null; } }, ...props }));
    const err = h('p', { class: 'stay-err', role: 'alert' });
    // 「用 Google 找」（2026-12-10 Yolin 11:34 第 5 點）：這趟開著全行程共用、這支是開的那支（search 只准開行程者，同找景點）才有。
    // 走現有的 /maps search（算 Google 額度），點一列填正式名稱、地址、placeId；查不到或沒共用就照舊手動打
    const gBox = h('div', { class: 'stay-gbox' });
    (async () => {
      try {
        const { live, fallbackNotice } = await import('../mapsproxy.js');
        const mp = await live();
        // 看行程的共用旗標、不看 mp.shared：今天額度用完時鈕照樣在，按了講明原因（v1.135.0；以前整顆鈕不見，看不出為什麼）
        if (!((store.get(tripId) || {}).mapsShared === true && mp.available(tripId) && await mp.isOwner(tripId))) return;
        const btn = h('button', { class: 'btn btn-soft btn-sm stay-google', type: 'button', onclick: async () => {
          const q = String(v.name || '').trim();
          if (!q) { toast('先打飯店或民宿的名字'); return; }
          btn.disabled = true; btn.textContent = 'Google 找中…';
          const r = await mp.search(tripId, q, null);
          btn.disabled = false; btn.textContent = '🔎 用 Google 找';
          const list = h('div', { class: 'stay-glist' });
          gBox.querySelector('.stay-glist')?.remove();
          gBox.append(list);
          if (!r.ok) {
            const why = (fallbackNotice(r.reason) || '').replace(/[，；]先用免費的地圖資料/, '') || 'Google 搜尋暫時不能用。';
            list.append(h('p', { class: 'form-hint stay-gwhy' }, why + '可以先直接手動輸入。')); return;
          }
          if (!r.results.length) { list.append(h('p', { class: 'form-hint' }, `Google 找不到「${q}」，請直接手動輸入。`)); return; }
          list.append(...r.results.slice(0, 5).map((g) => h('button', { class: 'stay-grow', type: 'button', onclick: async () => {
            v.name = g.name; v.address = g.addr || v.address || ''; v.placeId = g.placeId || ''; v.lat = null; v.lng = null;
            const set = (k, val) => { const i = formBox.querySelector(`input[data-k="${k}"]`); if (i) i.value = val; };
            set('name', v.name); set('address', v.address);
            list.replaceChildren(h('p', { class: 'form-hint stay-gpicked' }, `已填入 Google 上的「${g.name}」`));
            // 2026-12-11 Yolin 定案「住宿的座標改用 Google」：不再拿免費地圖去查座標（v1.103.6～v1.106 的做法）。
            // 位置交給存下的 place ID（js/stays.js stayMapUrl）；Google 的座標照條款不存。mapsuitest U22。
            // （舊做法是：座標（定案 1「帶入名稱和座標」）：Google 的 search 結果不含座標，跟找景點一樣用免費地圖查「名稱＋地址」、再只查地址；查不到就沒座標（地圖連結照用地址））
          } }, h('div', { class: 'fs-name' }, g.name), g.addr ? h('div', { class: 'fs-meta' }, g.addr) : null)));
        } }, '🔎 用 Google 找');
        gBox.append(btn);
      } catch { /* 沒有地圖代理就只能手動打 */ }
    })();
    addBtn.hidden = true;
    let saving = false;
    mount(formBox, h('form', { class: 'stay-form', onsubmit: async (e) => {
      e.preventDefault();
      const msg = checkStay(v);
      err.textContent = msg;
      if (msg || saving) return;
      saving = true;                                   // 連點兩下不要存成兩筆
      await saveStay(tripId, v, existing);
      // 2026-12-11 (A) 完成時刻：存好一間住宿 → 鬍鬍從行李箱探頭（扣在提示上緣，js/ui.js 的 toastDone）
      toastDone(existing ? '已更新' : '已加上去', 'stay');
      close();
    } },
    h('h3', { class: 'stay-form-t' }, existing ? '修改住宿' : '加一間住宿'),
    inp('name', '住哪裡', { placeholder: '飯店或民宿的名字', maxlength: 80, 'data-k': 'name' }),
    gBox,
    // 入住→退房用同一個區間月曆、旅程日期標底線（2026-12-10 12:16 定案 2）
    h('div', { class: 'stay-field', role: 'group', 'aria-label': '入住 → 退房' }, h('span', { class: 'stay-label' }, '入住 → 退房'),
      datePickField(v, 'checkIn', { kEnd: 'checkOut', title: '選入住、退房日', startWord: '入住日', endWord: '退房日', placeholder: '選入住、退房日',
        // 這趟其他間住宿住的晚上換底色（修改時不算自己）
        busy: () => staysOf(tripId).filter((s) => !existing || s.id !== existing.id).filter((s) => nightsOf(s))
          .map((s) => ({ start: normDate(s.checkIn), end: normDate(s.checkOut), label: s.name || '' })),
        mark: (store.get(tripId) || t).startDate ? { start: (store.get(tripId) || t).startDate, end: (store.get(tripId) || t).endDate || (store.get(tripId) || t).startDate } : null })),
    inp('address', '地址（可不填）', { maxlength: 160, 'data-k': 'address' }),
    inp('note', '備註（可不填）', { placeholder: '例如：訂房代號、幾點前入住', maxlength: 200, 'data-k': 'note' }),
    err,
    h('div', { class: 'stay-actions' },
      h('button', { class: 'btn btn-primary', type: 'submit' }, '儲存'),
      h('button', { class: 'btn', type: 'button', onclick: () => close() }, '取消'),
      existing ? h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => {
        if (await confirmDialog(`把「${existing.name}」刪掉？`, { danger: true, okLabel: '刪除' })) { await removeStay(existing.id); toast('已刪除'); close(); }
      } }, '刪除') : null)));
    formBox.querySelector('input').focus();
    formBox.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function close() { mount(formBox); addBtn.hidden = false; draw(); }
}
