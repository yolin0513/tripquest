// 長輩友善的日期範圍選擇
// 點輸入框 → 跳出月曆；點第一下 = 出發日，點第二下 = 回程日，中間範圍會標色。
// 點同一天兩下 = 單日行程。大格子、大箭頭、即時顯示「共 N 天 M 夜」。

import { h } from './ui.js';
import { uiIcon } from './uiicons.js';

const P2 = (n) => String(n).padStart(2, '0');
// 一段字不在中間斷行（中文字之間瀏覽器隨處可斷，nbsp 擋不住，只能包一層 nowrap）
export const nw = (text) => { const x = document.createElement('span'); x.className = 'nw'; x.textContent = text; return x; };

export const toISO = (d) => `${d.getFullYear()}-${P2(d.getMonth() + 1)}-${P2(d.getDate())}`;
export function parseISO(s) {
  const [y, m, d] = String(s || '').split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d);
}
const dayMS = 86400000;
const addDays = (iso, n) => toISO(new Date(parseISO(iso).getTime() + n * dayMS));
const mdLabel = (iso) => { const d = parseISO(iso); return d ? `${d.getMonth() + 1}/${d.getDate()}` : ''; };

// { days, nights } 或 null
export function nightsDays(start, end) {
  const a = parseISO(start);
  if (!a) return null;
  const b = parseISO(end) || a;
  const days = Math.round((b - a) / dayMS) + 1;
  if (days <= 0) return null;
  return { days, nights: days - 1 };
}

export function rangeLabel(start, end) {
  if (!start) return '';
  const nd = nightsDays(start, end);
  // 短格式（2026-12-10 12:16 定案順序 8）：「12/20–24・5 天」；跨月「12/30–1/3・5 天」。數字和「天」之間用不換行空白，不會斷成「5／天」
  const a = parseISO(start), b = parseISO(end);
  const span = (!end || end === start || !b) ? mdLabel(start)
    : (a && a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) ? `${mdLabel(start)}–${b.getDate()}` : `${mdLabel(start)}–${mdLabel(end)}`;
  if (!nd) return span;
  return `${span}・${nd.days} 天`;
}

const WD = ['日', '一', '二', '三', '四', '五', '六'];

// 開月曆選日期。回傳 Promise<{start,end}|null>
// 2026-12-10 12:16 定案 2「日期一律用自訂月曆」：航班（單日）、住宿（區間）也用這一個。
//   single：只選一天（回 {start, end: start}）；mark：{start,end} 這段日子底下標一條（旅程日期），選住宿、航班時看得到行程在哪幾天；
//   title／startWord／endWord：標題與提示字（住宿是「入住／退房」，行程是「出發／回程」）
// busy（2026-12-11 Yolin「已有安排住宿的日期用其他顏色」）：[{ start: 入住, end: 退房, label }]，住的那幾晚（入住日～退房前一天）
// 換底色；退房那天不算（同一天可以接著入住下一間）。選的晚上碰到就在下面講一句，不擋（可能真的要兩間）。
export function pickDateRange({ start = '', end = '', single = false, mark = null, busy = null, title = '選擇日期', startWord = '出發日', endWord = '回程日' } = {}) {
  return new Promise((resolve) => {
    const root = document.getElementById('modalRoot');
    let sel = { start: start || null, end: (start && end && !single) ? end : null };
    const base = parseISO(sel.start) || parseISO(mark && mark.start) || new Date();
    let view = new Date(base.getFullYear(), base.getMonth(), 1);
    const todayISO = toISO(new Date());
    const busyList = (busy || []).filter((b) => b && b.start && b.end && b.end > b.start);
    const busyAt = (iso) => busyList.some((b) => iso >= b.start && iso < b.end);

    const grid = h('div', { class: 'cal-grid' });
    const monthTitle = h('div', { class: 'cal-title' });
    const summary = h('div', { class: 'cal-summary' });
    const doneBtn = h('button', { class: 'btn btn-primary btn-block btn-big', onclick: () => finish() }, '完成');

    const close = (val) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(val); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };

    function finish() {
      if (!sel.start) { close(null); return; }
      close({ start: sel.start, end: sel.end || (endWord === '回程日' || single ? sel.start : '') });
    }

    function tap(iso) {
      if (single) { sel = { start: iso, end: null }; draw(); return; }
      if (!sel.start || (sel.start && sel.end)) sel = { start: iso, end: null };
      else if (iso < sel.start) sel = { start: iso, end: null };
      else sel = { start: sel.start, end: iso };
      draw();
    }

    function draw() {
      monthTitle.textContent = `${view.getFullYear()} 年 ${view.getMonth() + 1} 月`;
      grid.replaceChildren(...WD.map((w) => h('div', { class: 'cal-wd' }, w)));

      const y = view.getFullYear(), m = view.getMonth();
      const lead = new Date(y, m, 1).getDay();
      const total = new Date(y, m + 1, 0).getDate();
      for (let i = 0; i < lead; i++) grid.append(h('div', { class: 'cal-cell cal-blank' }));

      for (let d = 1; d <= total; d++) {
        const iso = toISO(new Date(y, m, d));
        const cls = ['cal-cell'];
        const isStart = iso === sel.start;
        const isEnd = sel.end && iso === sel.end;
        const inRange = sel.start && sel.end && iso > sel.start && iso < sel.end;
        if (isStart) cls.push('cal-start');
        if (isEnd) cls.push('cal-end');
        if (isStart && !sel.end) cls.push('cal-single');
        if (inRange) cls.push('cal-mid');
        if (iso === todayISO) cls.push('cal-today');
        if (mark && mark.start && iso >= mark.start && iso <= (mark.end || mark.start)) cls.push('cal-trip');
        if (busyAt(iso)) cls.push('cal-busy');
        grid.append(h('button', {
          class: cls.join(' '), type: 'button',
          'aria-label': `${m + 1} 月 ${d} 日`,
          onclick: () => tap(iso),
        }, String(d)));
      }

      const nd = nightsDays(sel.start, sel.end);
      const notes = [mark && mark.start ? '底線＝行程日期' : '', busyList.length ? '灰底＝已有住宿' : ''].filter(Boolean);
      const tripNote = notes.length ? `（${notes.join('、')}）` : '';
      if (single) {
        summary.textContent = sel.start ? `${mdLabel(sel.start)}${tripNote}` : `請點一天${tripNote}`;
        doneBtn.disabled = !sel.start; doneBtn.textContent = '完成';
        return;
      }
      if (!sel.start) summary.textContent = `請點一下「${startWord}」${tripNote}`;
      else if (!sel.end) summary.textContent = `${startWord.replace('日', '')} ${mdLabel(sel.start)}　再點「${endWord}」` + (endWord === '回程日' ? '（同一天就是單日行程）' : '');
      // 每一段各自不換行（2026-12-10 定案順序 8：窄螢幕斷成「共 5 天 4／夜」）；字跟原本一樣
      else summary.replaceChildren(nw(`${mdLabel(sel.start)} – ${mdLabel(sel.end)}`), '　',
        nw(endWord === '回程日' ? `共 ${nd.days} 天 ${nd.nights} 夜` : `${nd.nights} 晚`));
      // 選的晚上（入住～退房前一天）碰到已有的住宿：講是哪一間，不擋
      const hit = sel.start ? busyList.find((b) => sel.start < b.end && (sel.end ? sel.end > b.start : sel.start >= b.start)) : null;
      if (hit) summary.append(h('div', { class: 'cal-busy-warn' }, `⚠️ 和「${hit.label || '另一間住宿'}」的日期重疊`));
      doneBtn.disabled = !sel.start;
      doneBtn.textContent = sel.start && !sel.end ? (endWord === '回程日' ? '選這一天（單日）' : `只填${startWord.replace('日', '')}`) : '完成';
    }

    const hop = (n) => { view = new Date(view.getFullYear(), view.getMonth() + n, 1); draw(); };

    const card = h('div', { class: 'modal-card cal-card', role: 'dialog', 'aria-modal': 'true' },
      h('h2', { class: 'modal-title' }, title),
      h('div', { class: 'cal-nav' },
        h('button', { class: 'cal-arrow', type: 'button', 'aria-label': '上個月', onclick: () => hop(-1) }, '‹'),
        monthTitle,
        h('button', { class: 'cal-arrow', type: 'button', 'aria-label': '下個月', onclick: () => hop(1) }, '›'),
      ),
      grid,
      summary,
      doneBtn,
      h('button', { class: 'btn btn-ghost btn-block', type: 'button', onclick: () => close(null) }, '取消'),
    );
    const overlay = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === overlay) close(null); } }, card);
    root.append(overlay);
    document.addEventListener('keydown', onKey);
    draw();
  });
}

// 給表單用的觸發按鈕。state 是 { start, end } 物件，會就地更新。
export function dateRangeField(state, onChange) {
  const btn = h('button', { type: 'button', class: 'date-range-btn' });
  const paint = () => {
    if (state.start) {
      btn.classList.add('has-val');
      btn.replaceChildren(
        h('span', { class: 'drb-icon' }, uiIcon('calendar', 24)),
        h('span', { class: 'drb-val' }, rangeLabel(state.start, state.end)),
        h('span', { class: 'drb-edit' }, '更改'),
      );
    } else {
      btn.classList.remove('has-val');
      btn.replaceChildren(
        h('span', { class: 'drb-icon' }, uiIcon('calendar', 24)),
        h('span', { class: 'drb-placeholder' }, '點這裡選日期'),
      );
    }
  };
  btn.addEventListener('click', async () => {
    const res = await pickDateRange({ start: state.start, end: state.end });
    if (res) { state.start = res.start; state.end = res.end; paint(); onChange && onChange(res); }
  });
  paint();
  return btn;
}

// 表單裡的日期欄（航班的單日、住宿的入住→退房）：一顆按鈕開上面的月曆；值寫回 v[k]。
// 每個 key 另放一個 <input type=hidden data-k>：表單送出照舊讀 v，測試可以直接設值（設了發 change 就同步回 v、重畫按鈕）。
// kEnd 有給＝區間（住宿），沒給＝單日（航班）。onPick(v) 在選完後呼叫（航班用來帶抵達日）。
export function datePickField(v, k, { kEnd = null, mark = null, busy = null, title, startWord, endWord, placeholder = '點這裡選日期', onPick } = {}) {
  const hid = (key) => {
    const i = h('input', { type: 'hidden', 'data-k': key, value: v[key] || '' });
    i.addEventListener('change', () => { v[key] = i.value; paint(); });
    return i;
  };
  const hs = hid(k), he = kEnd ? hid(kEnd) : null;
  const btn = h('button', { type: 'button', class: 'date-range-btn date-pick', dataset: { k } });
  const paint = () => {
    const a = v[k], b = kEnd ? v[kEnd] : '';
    const txt = !a && !b ? '' : kEnd
      ? `${a ? mdLabel(a) : '？'} → ${b ? mdLabel(b) : '？'}` + (a && b && nightsDays(a, b) ? `・${nightsDays(a, b).nights}\u00a0晚` : '')
      : mdLabel(a);
    btn.classList.toggle('has-val', !!txt);
    btn.replaceChildren(h('span', { class: 'drb-icon' }, uiIcon('calendar', 24)),
      txt ? h('span', { class: 'drb-val' }, txt) : h('span', { class: 'drb-placeholder' }, placeholder));
    hs.value = v[k] || ''; if (he) he.value = v[kEnd] || '';
  };
  btn.addEventListener('click', async () => {
    const res = await pickDateRange({ start: v[k] || '', end: kEnd ? (v[kEnd] || '') : '', single: !kEnd, mark, busy: typeof busy === 'function' ? busy() : busy, title, startWord, endWord });
    if (!res) return;
    v[k] = res.start; if (kEnd) v[kEnd] = res.end || '';
    paint(); onPick && onPick(v);
  });
  paint();
  const wrap = h('span', { class: 'date-pick-wrap' }, btn, hs, he);
  wrap.repaint = paint;
  return wrap;
}

export { addDays };
