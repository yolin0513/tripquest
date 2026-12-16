// 每個行程的「自帶金鑰」設定（用在「旅程設定」）：AI（Claude）與地圖（Google）兩張卡。
// 只有行程建立者這台手機看得到金鑰輸入；其他人只看到「由建立者提供」。
//
// 地圖金鑰刻意**獨立於 AI 開關**：想查大眾運輸班次的人不一定想開 AI 加值。
//
// 文案原則（v1.71 使用者回報「太囉嗦」後重寫）：
//   · 「金鑰只存這支手機」這句**整頁只講一次**（keyNotice()，由 trip.js 放在兩張卡下面），
//     不要每張卡、每個對話框各講一次。
//   · 每張卡開頭最多一句話，說「開了會多什麼」，不解釋原理。
//   · 只留「照著做得到」的步驟（去哪申請、要開哪個 API、要加什麼限制）。
//   · v1.71 移除語音（TTS）：Google 金鑰從兩把（語音／地圖）合併成唯一一把。

import * as store from '../store.js';
import { h, toast, modal, confirmDialog, hintMore } from '../ui.js';
import { myDeviceId } from '../identity.js';
import { getTripKey, setTripKey, clearTripKey, usageOf, looksLikeAnthropicKey, looksLikeGoogleKey, maskKey, MAPS_CAP_DEFAULT } from '../aikeys.js';
import { aiTestKey } from '../ai.js';
import { navigate } from '../router.js';

// 文案沒更新時的原因對照表。trip.js 的狀態列與 aiStaleNote() 共用同一份 ——
// 兩邊講的話不一樣的話，使用者會更困惑。
export const AI_WHY = {
  notCreator: { t: '這趟的文案由建立者那台手機產生', a: '請他開一次這趟行程就會更新',
    short: '文案由建立者那台產生', act: '去設定' },
  noKey: { t: '這台手機沒有 Claude 金鑰', a: '在有貼金鑰的那台開啟這趟行程，或在上面貼一把',
    short: '這台手機沒有 AI 金鑰', act: '去設定' },
  cap: { t: '已達這趟的花費上限', a: '到上面的「AI 加值」調高上限',
    short: '這趟的 AI 額度用完了', act: '調整上限' },
  failed: { t: '上次產生失敗', a: '按「重新產生」再試一次',
    short: '上次產生失敗', act: '去處理' },
  pending: { t: '還沒更新到最新版的寫法', a: '按「重新產生」，或開一次行程頁',
    short: '文案還沒更新', act: '去設定' },
};

// 給「會顯示 AI 文案」的頁面用的一行提示（相簿／影片、海報）。
//
// 為什麼要放在這些頁面而不是只放設定頁：使用者是在**這裡**看到舊文字的。
// 額度用完時 aiOn 直接擋掉、零次 API、靜默沿用舊文案 —— 畫面上什麼都沒說，
// 使用者只能對著舊句子猜為什麼沒更新（實測確認：相簿頁與海報頁都沒有任何字樣）。
// 文案是最新的話回 null，什麼都不畫。
//
// showAiStaleNote() 是給呼叫端用的版本：自己找 .page 插進去。
// album 與 poster 都沒有現成的頁面節點變數可以 prepend（poster 的 `page` 是頁碼）。
export async function showAiStaleNote(tripId) {
  const root = document.querySelector('.page');
  if (!root) return false;
  root.querySelector('.ai-stale')?.remove();
  const note = await aiStaleNote(tripId);
  if (note) root.prepend(note);
  return !!note;
}

export async function aiStaleNote(tripId) {
  const trip = store.get(tripId);
  if (!trip || !trip.aiEnabled) return null;
  const { aiTextStatus } = await import('../aicontent.js');
  const st = await aiTextStatus(tripId);
  if (st.state !== 'stale') return null;
  const w = AI_WHY[st.why] || AI_WHY.pending;
  return h('p', { class: 'ai-stale' },
    `ℹ️ ${w.short}，文案沿用上一版。`,
    h('button', { class: 'btn btn-ghost sm-btn', onclick: () => navigate(`/trip/${tripId}/settings`) }, w.act));
}

export function isTripCreator(trip) {
  if (!trip) return false;
  if (!trip.createdByDevice) return true;        // 舊行程沒記錄 → 放行
  return trip.createdByDevice === myDeviceId();
}

// 整個設定區只出現一次的金鑰提示（trip.js 放在兩張卡的下面）
// 2026-12-09 地圖代理：開啟「Google 地圖全行程共用」時，Google 金鑰會加密存一份在同步伺服器——
// 原本那句「只存在這支手機」從那時起不是實話了（規格 §5），所以分開講。
export function keyNotice() {
  // 一行＋ⓘ（2026-12-10 定案順序 8）：補充收進 ⓘ，字跟原本一樣
  return hintMore('🔑 金鑰只存在這支手機。', '不同步、不進備份；換手機要重貼。'
    + '開全行程共用時，Google 金鑰會加密存一份在伺服器。');
}

async function mapsClient() { return (await import('../mapsproxy.js')).live(); }

// 清掉這趟在本機的金鑰。開過 Google 地圖共用的：先刪伺服器那一份、成功才刪本機（規格 §5〔投票〕清除順序）。
// what：'maps'＝只清 Google 金鑰；'all'＝整筆（Claude 卡的清除原本就是整筆刪）。回傳 true＝清掉了。
export async function clearKeysSafely(tripId, what) {
  const old = await getTripKey(tripId);
  const ok = await clearKeysInner(tripId, what);
  if (ok && old && old.mapsKey) { try { await (await import('../aikeys.js')).forgetDeviceMapsKey(old.mapsKey); } catch { /* noop */ } }
  if (ok && what === 'all' && old && old.key) { try { await (await import('../aikeys.js')).forgetDeviceClaudeKey(old.key); } catch { /* noop */ } }
  return ok;
}
async function clearKeysInner(tripId, what) {
  const mp = await mapsClient();
  const r = await mp.clearLocal(tripId, what, { removeLocal: (id) => clearTripKey(id) });
  if (r.ok) return true;
  // 連不上：講明伺服器那份還沒刪到。真的要只刪本機也可以，但管理碼會跟著不見——伺服器那一份只能等到期自己刪
  const force = await confirmDialog(
    `${r.message}\n\n可以等連上網路再按一次。\n\n也可以現在只刪這支手機的金鑰：伺服器上那一份會繼續讓旅伴用到這趟行程結束後幾天（最多 60 天）自動刪除，期間沒有人能關掉它；要馬上停，得到 Google Cloud 後台把金鑰停用。`,
    { danger: true, okLabel: '只刪這支手機的' });
  if (!force) return false;
  // 管理碼要跟著不見了：旗標也關掉，旅伴就不再送（伺服器那份留著等到期，但沒人會再用到它）；
  // 不關的話，卡上會變成「是在另一台手機開的」，跟事實不符
  try { const tr = store.get(tripId); if (tr && tr.mapsShared) await store.patch(tripId, { mapsShared: false }); } catch { /* noop */ }
  if (what === 'all') await clearTripKey(tripId);
  else await setTripKey(tripId, { mapsKey: '' }).then(() => import('../aikeys.js')).then((a) => a.setTripSecretFields(tripId, { mapsOwner: '' }));
  return true;
}

// 回傳一個會自己更新的節點
export function aiConfigCard(tripId, refresh) {
  const trip = store.get(tripId);
  const card = h('div', { class: 'card about' });
  const creator = isTripCreator(trip);

  const draw = async () => {
    const t = store.get(tripId);
    const on = !!t.aiEnabled;
    const kids = [];

    kids.push(creator
      ? hintMore('補景點介紹、寫回憶影片文案。', '要自己的 Claude 金鑰。', { cls: 'sm muted' })
      : h('p', { class: 'sm muted' }, '這趟的 AI 由建立者提供。'));

    if (creator) {
      kids.push(h('label', { class: 'switch-row' },
        h('div', { style: 'font-weight:700' }, '為這趟開啟'),
        checkbox(on, async (v) => { await store.patch(tripId, { aiEnabled: v }); draw(); })));
    } else {
      kids.push(h('div', { class: 'setting-row' },
        h('span', { style: 'font-weight:700' }, 'AI 加值'),
        h('span', { class: 'tag ' + (on ? 'tag-ok' : 'tag-todo') }, on ? '已開啟' : '未開啟')));
    }

    if (on && creator) {
      const k = await getTripKey(tripId);
      const u = await usageOf(tripId);

      if (k && k.key) {
        kids.push(h('div', { class: 'setting-row' },
          h('div', {}, h('div', { style: 'font-weight:700' }, 'Claude 金鑰'),
            h('div', { class: 'form-hint mono' }, maskKey(k.key))),
          h('button', { class: 'btn btn-soft sm-btn', onclick: (e) => pasteKey(tripId, 'anthropic', draw, e.currentTarget) }, '更換')));

        const pct = u && u.capUsd ? Math.min(100, (u.usedUsd / u.capUsd) * 100) : 0;
        kids.push(
          h('div', { class: 'storage-bar', style: 'margin-top:6px' }, h('i', { style: `width:${pct}%` })),
          h('p', { class: 'sm muted' }, `已用 $${(u ? u.usedUsd : 0).toFixed(3)} / 上限 $${(u ? u.capUsd : 2).toFixed(2)}`
            + (u && u.overCap ? '（已達上限，暫停）' : '')),
          h('div', { class: 'key-acts' },
            h('button', { class: 'btn btn-ghost sm-btn', onclick: () => setCap(tripId, draw) }, '調整上限'),
            h('button', { class: 'btn btn-ghost sm-btn', onclick: async () => {
              if (await confirmDialog('清除這台手機上的 Claude 金鑰？\n\n已產生的內容會留著。\n這趟的 Google 金鑰也會一起清掉，全行程共用會關閉。\n本機刪除不等於停用，擔心外流請到 Anthropic 網站 Delete。',
                { danger: true, okLabel: '清除' })) {
                // 這一筆也裝著 Google 金鑰與共用的管理碼（v1.71 起同一筆）——走同一個清除順序
                if (await clearKeysSafely(tripId, 'all')) { toast('已清除'); draw(); }
              }
            } }, '🔑 清除')),
        );
      } else {
        kids.push(h('button', { class: 'btn btn-primary btn-block', onclick: (e) => pasteKey(tripId, 'anthropic', draw, e.currentTarget) }, '＋ 貼上 Claude 金鑰'));
        kids.push(h('p', { class: 'form-hint' }, '到 console.anthropic.com 申請，記得設 Billing 上限。先複製金鑰再按，' + PASTE_HINT_IOS));
      }
    }

    card.replaceChildren(...kids);
  };
  draw();
  return card;
}

function checkbox(checked, onChange) {
  const el = h('input', { type: 'checkbox', checked });
  el.addEventListener('change', () => onChange(el.checked));
  return el;
}

// ---------- 地圖加值（Google，v1.68；v1.71 合併成唯一一把 Google 金鑰）----------
export function mapsConfigCard(tripId) {
  const card = h('div', { class: 'card about' });
  const creator = isTripCreator(store.get(tripId));

  const draw = async () => {
    const kids = [];
    const mp = await mapsClient();
    const t = store.get(tripId) || {};
    const canShare = mp.available(tripId);              // 只有雲端同步有代理（單機、自架 LAN 不出現）
    const shared = t.mapsShared === true;
    kids.push(creator
      ? h('p', { class: 'sm muted' }, '可用 Google 找地點、查班次。')
      : h('p', { class: 'sm muted' }, '這趟由建立者提供。'));
    if (!creator) {
      // 旅伴零設定（Yolin 2026-12-09 14:41）：不顯示金鑰、上限、開關，只講現在是什麼狀態
      if (canShare && shared) kids.push(h('p', { class: 'sm muted mp-mate' }, '✅ 建立者已為這趟開啟 Google 地圖。'), gmapsTermsLine());
      card.replaceChildren(...kids); return;
    }
    // v1.73.2：以前完全沒有講這件事。「分享位置給家人」有一整頁同意畫面，
    // 送給 Google 反而不提 —— 對象一致性上說不過去。
    // 2026-12-09：全行程共用之後旅伴查的也會送（規格 §5；旅伴那邊不另外顯示告知，Yolin 定）
    // 一行講重點（會送到 Google），其餘收進 ⓘ（定案順序 8）
    kids.push(hintMore('ℹ️ 查的地點會送到 Google。', '查的地點與景點座標會送到 Google'
      + (canShare ? '；開全行程共用時，旅伴查的也會送。' : '。'), { cls: 'sub-label' }));

    const k = await getTripKey(tripId);
    const u = await usageOf(tripId);
    const iOwn = !!(k && k.mapsOwner);
    if (k && k.mapsKey) {
      kids.push(h('div', { class: 'setting-row' },
        h('div', {}, h('div', { style: 'font-weight:700' }, 'Google 金鑰'),
          h('div', { class: 'form-hint mono' }, maskKey(k.mapsKey))),
        h('button', { class: 'btn btn-soft sm-btn', onclick: (e) => pasteKey(tripId, 'maps', draw, e.currentTarget) }, '更換')));

      // ---- 全行程共用（經同步伺服器代理）：一個動作開、一個動作關；上限收在次要位置 ----
      if (canShare) {
        if (shared && iOwn) {
          kids.push(h('div', { class: 'setting-row mp-on' },
            h('div', { style: 'font-weight:700' }, '✅ Google 地圖：全行程共用中'),
            h('button', { class: 'btn btn-soft sm-btn mp-off', onclick: async (e) => {
              const b = e.currentTarget; b.disabled = true;
              const r = await mp.disable(tripId);
              toast(r.ok ? '已關閉，伺服器上那一份已刪除' : r.message);
              draw();
            } }, '關閉')));
          // P1、P2 只有開行程者這台能跑（Worker 要管理碼）
          kids.push(h('div', { class: 'key-acts' },
            h('button', { class: 'btn btn-soft sm-btn mp-resolve', onclick: () => resolvePlaces(tripId, mp) }, '📍 幫景點配 Google 地點'),
            h('button', { class: 'btn btn-soft sm-btn mp-status', onclick: () => checkStatus(tripId, mp) }, '🕒 檢查歇業與營業時間')));
          // v1.112 第二把金鑰：畫 Google 地圖用（會到旅伴手機上，所以要另一把、鎖網址；Yolin 2026-12-11 15:27 A 同意）
          kids.push(k.mapsJsMask
            ? h('div', { class: 'setting-row mp-js' },
                h('div', {}, h('div', { style: 'font-weight:700' }, '畫地圖用的金鑰'), h('div', { class: 'form-hint mono' }, k.mapsJsMask)),
                h('div', { class: 'key-acts' },
                  h('button', { class: 'btn btn-soft sm-btn mp-js-set', onclick: (e) => pasteJsKey(tripId, mp, draw, e.currentTarget) }, '更換'),
                  h('button', { class: 'btn btn-ghost sm-btn mp-js-clear', onclick: async () => {
                    if (!(await confirmDialog('拿掉畫地圖用的金鑰？\n\n這趟的地圖會先只列站名，直到再貼一把。', { danger: true, okLabel: '拿掉' }))) return;
                    // 拿掉之前先向伺服器問這一把是哪一把（本機只有遮過的）：拿掉成功後記成「清過」，下一趟不再自動帶入
                    let cur = '';
                    try { const g = await mp.jsKey(tripId); if (g && g.ok) cur = g.key; } catch { /* 問不到就只清預設 */ }
                    const r = await mp.clearJsKey(tripId);
                    if (r.ok) {
                      const ak = await import('../aikeys.js');
                      await ak.setTripSecretFields(tripId, { mapsJsMask: '' });
                      await ak.forgetDeviceMapsJsKey(cur);
                    }
                    toast(r.ok ? '已拿掉' : r.message); draw();
                  } }, '拿掉')))
            : h('div', {},
                h('button', { class: 'btn btn-primary btn-block mp-js-set', onclick: (e) => pasteJsKey(tripId, mp, draw, e.currentTarget) }, '＋ 貼上畫地圖用的金鑰'),
                hintMore('地圖要用另一把金鑰才畫得出來。', '這把會到旅伴的手機上，所以要另外建、只勾 Maps JavaScript API、網站限制填 App 的網址。不要貼上面那一把。', { cls: 'sm muted' })));
          kids.push(gmapsTermsLine());
        } else if (shared && !iOwn) {
          kids.push(h('p', { class: 'sm muted' }, '共用是在另一台手機開的，要從那台關。'));
        } else {
          kids.push(h('button', { class: 'btn btn-primary btn-block mp-enable', onclick: async (e) => {
            const b = e.currentTarget; b.disabled = true; b.textContent = '開啟中…';
            const r = await mp.enable(tripId);
            if (r.ok && r.capDay) await (await import('../aikeys.js')).setTripSecretFields(tripId, { mapsCapDay: r.capDay });
            // v1.124.0：開成了就把畫地圖用的金鑰也帶入（這支手機貼過的那一把）
            let js = null;
            if (r.ok) { try { js = await (await import('../aikeys.js')).adoptDeviceMapsJsKey(tripId, mp); } catch (err) { console.error(err); } }
            toast(r.ok ? `已開啟：全行程共用 Google 地圖${js && js.ok ? '，畫地圖的金鑰也帶入了' : ''}` : r.message);
            draw();
          } }, '開啟 Google 地圖（全行程共用）'));
        }
      }

      const used = u ? u.mapsUsed : 0, cap = u ? u.mapsCap : MAPS_CAP_DEFAULT;
      kids.push(
        h('div', { class: 'storage-bar', style: 'margin-top:6px' },
          h('i', { style: `width:${Math.min(100, cap ? (used / cap) * 100 : 0)}%` })),
        // 用次數不用美金：免費額度是「每月幾千次」，換算成美金永遠是 $0，講了等於沒講
        // 兩條路各管各的（規格 §5）：這一行是這支手機直連的；全行程共用的是伺服器的每天上限
        h('p', { class: 'sm muted' }, `這支手機直連：這個月 ${used} / ${cap} 次`
          + (used >= cap ? '（已達上限，這個月先停）' : '')),
        (canShare && shared && iOwn) ? h('p', { class: 'sm muted mp-cap' },
          `全行程共用：每天最多 ${k.mapsCapDay || 100} 次（全部人合計）`) : null,
        h('div', { class: 'key-acts' },
          h('button', { class: 'btn btn-ghost sm-btn', onclick: () => setMapsCap(tripId, draw, canShare && shared && iOwn) }, '調整上限'),
          h('button', { class: 'btn btn-ghost sm-btn', onclick: async () => {
            const msg = (canShare && shared && iOwn)
              ? '清除這台手機上的 Google 金鑰？\n\n全行程共用會一起關閉（先刪伺服器上那一份）。大眾運輸會停用，開車估算照舊。'
              : '清除這台手機上的 Google 金鑰？\n\n大眾運輸會停用，開車估算照舊。';
            if (await confirmDialog(msg, { danger: true, okLabel: '清除' })) {
              if (await clearKeysSafely(tripId, 'maps')) { toast('已清除'); draw(); }
            }
          } }, '🔑 清除')),
      );
    } else {
      kids.push(h('button', { class: 'btn btn-primary btn-block', onclick: (e) => pasteKey(tripId, 'maps', draw, e.currentTarget) },
        '＋ 貼上 Google 金鑰'));
      kids.push(hintMore('先複製金鑰再按。', '沒有也照常用，只是查不到班次。' + PASTE_HINT_IOS));
      if (canShare && shared) kids.push(h('p', { class: 'sm muted' }, '共用是在另一台手機開的，要從那台關。'));
    }
    card.replaceChildren(...kids.filter(Boolean));
  };
  draw();
  return card;
}

// 「使用 Google 地圖」一行＋條款連結（條款要求告知；Yolin 2026-12-11 15:27 A 同意：一行、不跳窗）
function gmapsTermsLine() {
  const a = (href, t) => h('a', { href, target: '_blank', rel: 'noopener' }, t);
  return h('p', { class: 'sm muted mp-terms' }, '這趟使用 Google 地圖（',
    a('https://maps.google.com/help/terms_maps/', 'Google 地圖服務條款'), '、', a('https://policies.google.com/privacy', 'Google 隱私權政策'), '）');
}

// 貼上第二把（畫地圖用）。不向 Google 測：它鎖了網址，只有從 App 的網址載地圖才會過。
// 擋掉「貼成代理那一把」：那把沒鎖網址，到旅伴手機上就等於交出去了。
async function pasteJsKey(tripId, mp, refresh, btn) {
  const val = await readPastedKey(true, btn, async () => '儲存', {
    title: '貼上畫地圖用的金鑰',
    hint: 'Google Cloud 另建一把：API 限制只勾 Maps JavaScript API；應用程式限制選「網站」，填 App 的網址（…/tripquest/*）。這把會到旅伴的手機上，不要貼代理用的那一把。',
  });
  if (!val) return;
  const sec = await getTripKey(tripId);
  if (sec && sec.mapsKey && val === sec.mapsKey) { toast('這是代理用的那一把（沒鎖網址），不能拿來畫地圖。請另建一把。'); return; }
  const r = await mp.setJsKey(tripId, val);
  if (r.ok) {
    const ak = await import('../aikeys.js');
    await ak.setTripSecretFields(tripId, { mapsJsMask: r.jsMask || maskKey(val) });
    await ak.rememberDeviceMapsJsKey(val);   // v1.124.0：記成這支手機的預設，之後的新行程自動帶入
  }
  toast(r.ok ? '已存好，旅伴下次開地圖就會用 Google 地圖；之後的新行程會自動帶入這一把' : r.message);
  refresh();
}

// ---------- P1：景點配 Google place ID（只由開行程者這台跑一次，結果同步出去）----------
// 規格 §5：配對要使用者確認、不自動寫入；預選評論數最多的；區域型景點與菜名不硬配（使用者選「不配」）。
// 只寫 place ID 進景點記錄（v1.104 起 spot.googlePlaceId，merge.js 的 gpid 組；以前寫 placeId）；名稱、地址、評論數只在這個對話框裡。
async function resolvePlaces(tripId, mp) {
  const { pickDefault, fallbackNotice } = await import('../mapsproxy.js');
  const { googlePlaceIdOf } = await import('../maps.js');
  // Worker 一次最多 20 個，而且會濾掉 trim 後是空的名稱——送出前先濾，回來的結果才跟 todo 一一對齊。
  // v1.104：待配的是「還沒有 Google 地點」的景點（以前是「沒有 placeId」——景點庫的景點 placeId 是景點庫編號，從來不會被列進來；
  // 現在景點庫的景點也會列進來配 Google 地點，導航才開得到對的那一間）
  const todo = store.spotsOf(tripId).filter((s) => !googlePlaceIdOf(s) && typeof s.name === 'string' && s.name.trim()).slice(0, 20);
  if (!todo.length) { toast('每個景點都已經配好了'); return; }
  toast(`向 Google 查 ${todo.length} 個景點…`);
  const r = await mp.resolve(tripId, todo.map((s) => (s.lat != null && s.lng != null ? { q: s.name.trim(), lat: s.lat, lng: s.lng } : { q: s.name.trim() })));
  if (!r.ok) { toast(fallbackNotice(r.reason) || 'Google 查詢暫時不能用'); return; }
  if (r.results.length !== todo.length) { toast('Google 回傳筆數不對，請再試一次'); return; }
  const sels = [];
  const rows = todo.map((s, i) => {
    const res = r.results[i] || { candidates: [] };
    const def = pickDefault(res.candidates);
    // v1.132.0（Yolin 2026-12-16 實機截圖）：以前是一個下拉——這一列用的 class（mp-row）跟配樂挑選器撞名，下拉被擠成 52px 的空框，
    // 看起來像沒有資料；就算不擠，「店名｜地址｜評論數」一行也放不下。改成每個候選一顆看得到全文的按鈕（店名一行、地址與評論數一行，會折行），
    // 點哪顆選哪顆；最後一顆是「不配」。sel.value＝選到的 place ID（空字串＝不配）。
    const sel = { value: def ? def.placeId : '' };
    const opts = [...res.candidates.map((c) => ({ v: c.placeId, name: c.name, meta: [c.addr, `${c.reviews || 0} 則評論`].filter(Boolean).join('｜') })),
      { v: '', name: '不配', meta: res.candidates.length ? '區域、菜名，或上面都不對' : 'Google 找不到這個名字' }];
    const group = h('div', { class: 'gp-opts', role: 'radiogroup', 'aria-label': `${s.name} 的 Google 地點` });
    const paint = () => { for (const b of group.children) { const on = b.dataset.pid === sel.value; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); } };
    group.append(...opts.map((o) => h('button', { class: 'gp-opt', type: 'button', role: 'radio', dataset: { pid: o.v },
      onclick: () => { sel.value = o.v; paint(); } },
    h('span', { class: 'gp-name' }, o.name), h('span', { class: 'gp-meta' }, o.meta))));
    paint();
    sels.push([s, sel]);
    return h('div', { class: 'gp-row' }, h('span', { class: 'form-label' }, `第 ${s.day || 1} 天 · ${s.name}`), group);
  });
  const ok = await modal({
    title: '確認 Google 地點',
    body: h('div', {}, h('p', { class: 'form-hint' }, '已先選評論最多的那間（打勾的），不對就點別間，或點「不配」。'), ...rows),
    actions: [{ label: '取消', value: false }, { label: '存起來', value: true, primary: true }],
  });
  if (!ok) return;
  let n = 0;
  for (const [s, sel] of sels) if (sel.value) { await store.patch(s.id, { googlePlaceId: sel.value }); n++; }
  toast(`配好 ${n} 個景點`);
}

// ---------- P2：歇業與營業時間（只有開行程者；結果只顯示、不存）----------
async function checkStatus(tripId, mp) {
  const { openAt, fallbackNotice } = await import('../mapsproxy.js');
  const { googlePlaceIdOf } = await import('../maps.js');
  const t = store.get(tripId) || {};
  const spots = store.spotsOf(tripId).filter((s) => googlePlaceIdOf(s)).slice(0, 20);
  if (!spots.length) { toast('先按「幫景點配 Google 地點」'); return; }
  toast(`檢查 ${spots.length} 個景點…`);
  const r = await mp.status(tripId, spots.map((s) => googlePlaceIdOf(s)));
  if (!r.ok) { toast(fallbackNotice(r.reason) || 'Google 查詢暫時不能用'); return; }
  const by = new Map(r.results.map((x) => [x.placeId, x]));
  const lines = [];
  for (const s of spots) {
    const x = by.get(googlePlaceIdOf(s));
    if (!x || x.error) continue;
    if (x.closed === 'permanent') { lines.push(`⛔ ${s.name}：Google 標示已永久歇業`); continue; }
    if (x.closed === 'temporary') { lines.push(`⚠️ ${s.name}：Google 標示暫停營業`); continue; }
    // 預計幾點到 vs 營業時間：要有行程日期與「幾點到」才算得出來
    if (t.startDate && s.startMin != null && x.regular) {
      const d = new Date(t.startDate + 'T00:00:00');
      if (!Number.isNaN(d.getTime())) {
        d.setDate(d.getDate() + ((s.day || 1) - 1));
        const open = openAt(x.regular.periods, d.getDay(), s.startMin);
        if (open === false) lines.push(`🕒 ${s.name}：第 ${s.day || 1} 天 ${String(Math.floor(s.startMin / 60)).padStart(2, '0')}:${String(s.startMin % 60).padStart(2, '0')} 到的時候可能沒營業`);
      }
    }
  }
  await modal({
    title: '歇業與營業時間',
    body: h('div', {},
      ...(lines.length ? lines.map((l) => h('p', {}, l)) : [h('p', {}, `查了 ${spots.length} 個景點，沒有看到歇業或打烊的。`)]),
      h('p', { class: 'form-hint' }, '資料來源 Google，以現場為準。')),
    actions: [{ label: '知道了', value: true }],
  });
}

// ---------- 貼上金鑰 ----------
// 2026-12-09 Yolin 實機 #1：「按了沒反應，要再點一次出現的貼上才可以，像是那個按鈕變成對話框了」。
// 原本是兩段：按「＋ 貼上金鑰」只開對話框，再按對話框裡的「📋 貼上」才讀剪貼簿——而 iPhone 的 readText()
// 會在按鈕旁跳出系統的「貼上」小框、要再點一下（Apple 規定、跳不掉，join.js 也有寫），看起來就像按鈕沒反應。
// 現在：按「＋ 貼上金鑰」那一下就讀剪貼簿（必須在第一個 await 之前發出，才算在使用者的這一下裡），
// 讀到像金鑰的就直接填好打開；讀不到（拒絕、沒權限、剪貼簿是別的東西）才開空的對話框，用一句話教長按貼上。
// 對話框裡不再放那顆會變成系統小框的「📋 貼上」。
// 2026-12-10 Yolin 實機（v1.103）：「點了貼上按鈕後還是會先跑出貼上，且在貼上頁面處貼上按鈕不見了」。
// 原因（推論，沒有 iPhone 可實測）：那時按下去同時做兩件事——readText() 叫出系統「貼上」小框、App 馬上開對話框；
// 對話框一蓋上來，系統小框就不見了（或被蓋住），剪貼簿永遠讀不到，只剩空的輸入框。
// 系統小框是 iOS 對「網頁用程式讀剪貼簿」強制的確認，網頁關不掉（user-select／-webkit-touch-callout 管的是長按文字的
// 「拷貝」選單，不是這個）。所以改成最少步驟：按鈕 → 點系統「貼上」→ 是金鑰就直接測試並存好（不開對話框、不用再按儲存）；
// 讀不到、不是金鑰、或 PASTE_WAIT_MS 內沒點，才開對話框教長按貼上。
const PASTE_HINT_IOS = 'iPhone 會跳出「貼上」，點它就好。';
const PASTE_WAIT_MS = 5000;
async function pasteKey(tripId, provider, refresh, btn) {
  const isMaps = provider === 'maps';
  // 對話框的按鈕字要問 mapsClient（會 await）——放進函式、開對話框時才算：在 readText 之前 await 會讓 iPhone 不認這一下是使用者按的
  const saveLabel = async () => (isMaps && (await peekMapsAvailable(tripId)) && !(store.get(tripId) || {}).mapsShared ? '測試、儲存並開啟共用' : '測試並儲存');
  const val = await readPastedKey(isMaps, btn, saveLabel);
  if (val) await saveKey(tripId, isMaps, val, refresh);
}
async function peekMapsAvailable(tripId) { try { return (await mapsClient()).available(tripId); } catch { return false; } }

// 建行程頁（2026-12-10 Yolin 11:34 第 4 點）：行程還不存在，貼的金鑰測過就記成這支手機的預設，建好時複製進那一趟。回 { ok, message }
export async function pasteDeviceKey(provider, btn) {
  const isMaps = provider === 'maps';
  const val = await readPastedKey(isMaps, btn, async () => '測試並儲存');
  if (!val) return { ok: false };
  toast('測試中…');
  const t = isMaps ? await (await import('../transit.js')).testMapsKey(val) : await aiTestKey(val);
  if (!t.ok) { toast(t.message); return { ok: false, message: t.message }; }
  const ak = await import('../aikeys.js');
  if (isMaps) await ak.rememberDeviceMapsKey(val); else await ak.setDeviceKey({ key: val });
  toast(t.message);
  return { ok: true };
}

// 一步貼上：按鈕 → 點系統「貼上」→ 是金鑰就回它；讀不到、不是金鑰、PASTE_WAIT_MS 內沒點才開對話框。按取消或沒貼東西回 null
// （readText 必須在第一個 await 之前發出——呼叫端在這之前不能 await 任何東西）
async function readPastedKey(isMaps, btn, saveLabel, copy = null) {
  const looks = isMaps ? looksLikeGoogleKey : looksLikeAnthropicKey;
  let clip = null;
  // readText 必須在第一個 await 之前發出，才算在使用者按的這一下裡
  try { if (navigator.clipboard && navigator.clipboard.readText) clip = navigator.clipboard.readText().catch(() => null); } catch { /* 沒有剪貼簿 API */ }
  let why = 'none';
  if (clip) {
    const label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = '點系統跳出來的「貼上」…'; }
    // 瀏覽器沒給權限時 readText() 可能一直不回（桌機 Chrome 等權限框、headless 永遠不回）：等 PASTE_WAIT_MS 就改開對話框
    const raw = await Promise.race([clip, new Promise((r) => setTimeout(() => r(undefined), PASTE_WAIT_MS))]);
    if (btn) { btn.disabled = false; btn.textContent = label; }
    const got = raw === undefined ? '' : String(raw || '').trim();
    if (got && looks(got)) return got;
    why = raw === undefined ? 'wait' : (got ? 'notkey' : 'denied');
  }
  const field = h('input', {
    class: 'field mono', type: 'password', autocomplete: 'off', spellcheck: false,
    placeholder: isMaps ? 'AIza...' : 'sk-ant-...', value: '',
  });
  const status = h('p', { class: 'form-hint key-paste-status' }, {
    wait: '還沒讀到剪貼簿。請長按上面的輸入框，選「貼上」。',
    notkey: '剪貼簿裡的不像金鑰。請長按上面的輸入框，選「貼上」。',
    denied: '讀不到剪貼簿（瀏覽器沒給權限）。請長按上面的輸入框，選「貼上」。',
    none: '請長按上面的輸入框，選「貼上」。',
  }[why]);
  // 等太久才點系統「貼上」的：對話框開了之後剪貼簿才回來，還沒手動貼的話就幫他填上
  if (clip && why === 'wait') clip.then((raw) => {
    const got = String(raw || '').trim();
    if (got && looks(got) && !field.value.trim()) { field.value = got; status.textContent = '已從剪貼簿貼上（為了安全只顯示成點點）。'; }
  });

  // 這裡不再重複「只存這支手機」—— 設定頁底下已經講過一次了
  const res = await modal({
    title: copy ? copy.title : (isMaps ? '貼上 Google 金鑰' : '貼上 Claude 金鑰'),
    body: h('div', {},
      field,
      status,
      h('p', { class: 'form-hint' }, copy ? copy.hint : isMaps
        // 2026-12-09 地圖代理（規格 §6）：經同步伺服器代查的請求不是瀏覽器發的，鎖了 HTTP 參照網址會被 Google 拒絕。
        ? 'Google Cloud 要先啟用 Routes API 與 Places API (New)。金鑰的「API 限制」只勾這兩支，並把每支 API 的每日配額調低（不要低於 App 裡設的每天上限）。'
          + '「應用程式限制」：要開「全行程共用」就選「無」（鎖 HTTP 參照網址會被拒）；只在這支手機用的話可以鎖參照網址。'
          + 'Google 的預算警示只會通知、不會停止計費。'
        : 'sk-ant- 開頭那一長串。'),
    ),
    actions: [{ label: '取消', value: null }, { label: await saveLabel(), value: 'save', primary: true }],
  });
  if (res !== 'save') return null;
  const val = field.value.trim();
  if (!val) { toast('沒有貼上東西'); return null; }
  if (isMaps && !looksLikeGoogleKey(val)) { toast('看起來不像 Google 金鑰（AIza 開頭）'); return null; }
  if (!isMaps && !looksLikeAnthropicKey(val)) { toast('看起來不像 Claude 金鑰（sk-ant- 開頭）'); return null; }
  return val;
}

// 測試、存進這支手機；Google 金鑰再順手開／換全行程共用（貼上＝一個動作，Yolin 2026-12-09 14:41 的 2a）
async function saveKey(tripId, isMaps, val, refresh) {
  toast('測試中…');
  const t = isMaps ? await (await import('../transit.js')).testMapsKey(val) : await aiTestKey(val);
  if (!t.ok) { toast(t.message); return; }
  await setTripKey(tripId, isMaps ? { mapsKey: val } : { key: val });
  // 兩種金鑰都記成這支手機的預設，下一趟建行程時帶入（Claude 金鑰原本只在匯入行程表時記；2026-12-10 Yolin 11:34 第 4 點）
  try {
    const ak = await import('../aikeys.js');
    if (isMaps) await ak.rememberDeviceMapsKey(val); else await ak.setDeviceKey({ key: val });
  } catch { /* 記不住只是下一趟要再貼 */ }
  toast(t.message);
  // 換了 Google 金鑰、而這趟正在全行程共用：伺服器上那一份也要換，不然旅伴還在用舊的（同一個管理碼重新 PUT＝覆蓋）
  // 還沒共用、而這趟有雲端同步：貼上＝為這趟開啟全行程共用，一個動作（Yolin 2026-12-09 14:41 的 2a）
  if (isMaps) {
    const sec = await getTripKey(tripId);
    const tr = store.get(tripId);
    const mp = await mapsClient();
    if (sec && sec.mapsOwner && tr && tr.mapsShared) {
      const r = await mp.enable(tripId, { key: val });
      toast(r.ok ? '全行程共用也換成新金鑰了' : `新金鑰已存，但伺服器那份沒換成：${r.message}`);
    } else if (tr && !tr.mapsShared && mp.available(tripId)) {
      const r = await mp.enable(tripId, { key: val });
      if (r.ok && r.capDay) await (await import('../aikeys.js')).setTripSecretFields(tripId, { mapsCapDay: r.capDay });
      toast(r.ok ? '已開啟：全行程共用 Google 地圖' : `金鑰已存，但共用沒開成：${r.message}`);
    }
  }
  refresh();
}

async function setCap(tripId, refresh) {
  const { promptDialog } = await import('../ui.js');
  const u = await usageOf(tripId);
  const v = await promptDialog('AI 每月上限（美金）', { value: String(u ? u.capUsd : 2) });
  if (v === null) return;
  const n = Math.max(0.5, Math.min(50, parseFloat(v) || 2));
  await setTripKey(tripId, { capUsd: n });
  toast(`上限設為 $${n.toFixed(2)}`);
  refresh();
}

async function setMapsCap(tripId, refresh, sharedOn = false) {
  const { promptDialog } = await import('../ui.js');
  const u = await usageOf(tripId);
  if (sharedOn) {
    // 全行程共用中：兩個上限各管各的（規格 §5）。先問要調哪一個，免得一次跳兩個輸入框
    const which = await modal({
      title: '調整哪一個上限？',
      body: h('p', { class: 'form-hint' }, '共用：伺服器每天上限（全部人合計）；直連：本機每月上限。'),
      actions: [{ label: '取消', value: null }, { label: '直連每月', value: 'month' }, { label: '共用每天', value: 'day', primary: true }],
    });
    if (which === null || which === undefined) return;
    if (which === 'day') {
      const sec = await getTripKey(tripId);
      const v = await promptDialog('全行程共用：每天最多查幾次？', {
        value: String((sec && sec.mapsCapDay) || 100),
        hint: '全部人合計，10～1000。Google 這幾種查詢每月免費約 1,000 次，超過會計費。這是防止程式跑迴圈的保險絲；真正的花費上限要到 Google Cloud 把每支 API 的每日配額調低。',
      });
      if (v === null) return;
      const n = Math.max(10, Math.min(1000, parseInt(v, 10) || 100));
      const r = await (await mapsClient()).setCap(tripId, n);
      if (r.ok) {
        await (await import('../aikeys.js')).setTripSecretFields(tripId, { mapsCapDay: r.capDay });
        toast(`每天上限設為 ${r.capDay} 次`);
      } else toast(r.message || '沒有改成（連不上同步伺服器？）');
      refresh();
      return;
    }
  }
  const v = await promptDialog('每月最多查幾次？', {
    value: String(u ? u.mapsCap : MAPS_CAP_DEFAULT),
    hint: 'Google 每月有數千次免費額度。這個上限是防止程式跑迴圈的保險絲，不是預算。',
  });
  if (v === null) return;
  const n = Math.max(10, Math.min(5000, parseInt(v, 10) || MAPS_CAP_DEFAULT));
  await setTripKey(tripId, { mapsCap: n });
  toast(`上限設為 ${n} 次`);
  refresh();
}
