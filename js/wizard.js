// 建好行程的設定精靈（2026-12-10 Yolin 12:16 定案優先 1）：① 航班 → ② 住宿 → ③ 景點。
//
// 建行程（js/views/create.js，沒匯入行程表時）建好就直接進 ①，網址帶 ?setup=1：
//   · 三頁頁首都是同一條進度條（wizardBar），看得出在第幾步；
//   · 每步底下「下一步」與「略過，之後再設定」（wizardNav）——兩顆都往下一步，只是字不一樣（有沒有填都能走）；
//   · 流程中底部導覽列藏起來（app.js renderTabs 看 ?setup=1），不會一路跳亮不同分頁；
//   · ③ 找景點的「✔ 完成」結束精靈、進「行程」分頁。
// 不是新路由：航班、住宿、找景點還是原本那三頁，帶 setup=1 才多這兩塊；重新整理也還在精靈裡，不會重建行程。
import { h } from './ui.js';

export const STEPS = ['航班', '住宿', '景點'];

export function wizardBar(step) {
  return h('ol', { class: 'wiz-bar', 'aria-label': `設定步驟：第 ${step} 步，共 ${STEPS.length} 步` },
    ...STEPS.map((name, i) => h('li', {
      class: 'wiz-step' + (i + 1 === step ? ' is-on' : i + 1 < step ? ' is-done' : ''),
      'aria-current': i + 1 === step ? 'step' : null,
    }, h('span', { class: 'wiz-n' }, String(i + 1)), h('span', { class: 'wiz-name' }, name))));
}

export function nextPath(tripId, step) {
  if (step === 1) return `/trip/${tripId}/stays?setup=1`;
  if (step === 2) return `/trip/${tripId}/findspot?day=1&setup=1`;
  return `/trip/${tripId}/itinerary`;
}

export function wizardNav(tripId, step) {
  const go = async () => (await import('./router.js')).navigate(nextPath(tripId, step), { replace: true });
  return h('div', { class: 'wiz-nav' },
    h('button', { class: 'btn btn-primary btn-block setup-next', type: 'button', onclick: go }, `下一步：${STEPS[step]} ›`),
    h('button', { class: 'btn btn-ghost btn-block setup-skip', type: 'button', onclick: go }, '略過，之後再設定'));
}
