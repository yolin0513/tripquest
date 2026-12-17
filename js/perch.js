// 吉祥物探頭（點陣圖版，v1.137.0；Yolin 2026-12-17「適當的再加入吉祥物融入，有適合加入的地方就讓他自己生成新圖片加入」）。
// 跟 js/peeks.js 同一套規矩：沒有底色、扣在按鈕／卡片的上緣、一個畫面一隻、不動（這幾張沒有動畫）。差別只有圖的來源：
// peeks.js 是向量，這裡是 Codex 照設定圖（docs/art-ref/）生的去背 PNG，放在 media/perch/。
// 位置沿用 ui.js 的 mountPose 與 css 的 .pose-host：--pk-rise＝露出來的高度、--pk-sink＝手掌垂過邊線幾 px。
// 圖是裝飾：alt 空、aria-hidden；意思由旁邊的字講。載不到就拿掉，宿主回到沒掛的樣子（不留破圖、不留空白）。
// 這張表跟離線清單（sw.js SHELL_ASSETS 的 media/perch）要一致，scripts/perchtest.mjs 守著。
import { mountPose, unmountPeek } from './ui.js';

// w、h＝畫面上的大小（px）；sink＝邊線離圖底幾 px
export const PERCH = Object.freeze({
  ticket: { src: './media/perch/ticket.png', w: 101, h: 95, sink: 5 },      // 航班：小鳳舉登機證
  key: { src: './media/perch/key.png', w: 96, h: 82, sink: 5 },            // 住宿：北北拿鑰匙
  basket: { src: './media/perch/basket.png', w: 97, h: 100, sink: 5 },      // 待買清單：棉棉提購物籃
  camera: { src: './media/perch/camera.png', w: 102, h: 81, sink: 5 },      // 任務詳情：阿灰拿相機
  umbrella: { src: './media/perch/umbrella.png', w: 96, h: 90, sink: 5 },  // 天氣查不到：湯圓撐傘看天
  clapper: { src: './media/perch/clapper.png', w: 101, h: 85, sink: 6 },    // 回顧與成就：菲菲拿場記板
  medal: { src: './media/perch/medal.png', w: 87, h: 84, sink: 5 },        // 成就徽章：菲菲舉獎牌
  lens: { src: './media/perch/lens.png', w: 81, h: 80, sink: 4 },          // 找附近查不到：北北拿放大鏡
});

// side：'l'、'r'、'c'（空白區塊裡的窄按鈕用 'c'，跟 peeks.js 的 pose() 一樣）
export function mountPerch(host, name, side = 'r') {
  const p = PERCH[name];
  if (!p) return host;
  const el = document.createElement('img');
  el.className = `gl-peek pose pose-${side} perch`;
  el.dataset.perch = name;
  el.alt = '';
  el.width = p.w;
  el.height = p.h;
  el.draggable = false;
  el.setAttribute('aria-hidden', 'true');
  el.style.setProperty('--pk-rise', `${p.h - p.sink}px`);
  el.style.setProperty('--pk-sink', `${p.sink}px`);
  el.style.zIndex = '1';       // 疊在按鈕的白色虛線上面（同 peeks.js 的 pose()）
  el.addEventListener('error', () => unmountPeek(el), { once: true });
  el.src = p.src;
  return mountPose(host, el);
}
