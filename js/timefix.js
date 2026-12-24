// 改了一站的時間之後：有沒有任務跟新時段不合（例：改成早上、任務卻是「夜裡點燈」），問要不要換。
// 景點設定頁（js/views/spot.js）與一站的快速面板（js/stopsheet.js）共用；2026-12-24 從 spot.js 搬出來，規則沒變：
// 已拍照片的任務絕不動；使用者不換也尊重（提示一次，不強迫）。
import * as store from './store.js';
import { confirmDialog, toast } from './ui.js';

export async function offerTimeFix(tripId, spotId) {
  try {
    const { timeWindow, phraseOk } = await import('./quests/compose.js');
    const cur = store.getRaw(spotId);
    // v1.74：只有策展命中的地點才有系統出的題，也只有它補得出新的題。
    // 其餘地點若讓它往下走，會把不合時段的舊任務刪掉、又補不回任何一個。
    if (!cur || cur.source !== 'curated') return;
    const win = timeWindow(cur);
    const clash = store.questsOf(spotId).filter((q) =>
      q.when && !phraseOk({ when: q.when }, win) && !store.submissionsOf(q.id).length);
    if (!clash.length) return;
    const ok = await confirmDialog(
      `有 ${clash.length} 個任務跟新的時間不太合（例如「${clash[0].title}」）。要換成合適時段的任務嗎？

已拍照片的任務不會動。`,
      { okLabel: '幫我換' });
    if (!ok) return;
    const { themedQuestsForSpot } = await import('./quests/generate.js');
    const fresh = await themedQuestsForSpot(cur, tripId);   // cur 已帶新時間 → 句型已過濾
    const keep = new Set(store.questsOf(spotId).map((q) => q.title));
    let i = 0;
    for (const q of clash) await store.remove(q.id);
    for (const nq of fresh) {
      if (i >= clash.length) break;
      if (keep.has(nq.title)) continue;
      const { uuid } = await import('./ids.js');
      await store.put({
        id: uuid(), type: 'quest', tripId, spotId,
        title: nq.title, hint: nq.hint, kind: nq.kind || 'view',
        source: 'template', when: nq.when || null, order: clash[i].order ?? 0, refImage: null,
      });
      i++;
    }
    toast('已換上合適時段的任務');
  } catch { /* 換不成就算了，儲存本身不受影響 */ }
}
