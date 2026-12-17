// 把邀請從 iPhone 的 Safari 帶到主畫面 App（v1.136.0；Yolin 2026-12-17：旅伴在 Safari 打開連結，加到主畫面後行程不見了）。
//
// 主畫面 App 跟 Safari 的儲存空間是分開的，但 iOS 17.2 起「加到主畫面」那一刻會把這個網站的 cookie 複製過去
//（WebKit「Features in Safari 17.2」；IndexedDB、localStorage 不複製）。所以在 Safari 打開邀請頁時先把短邀請放進 cookie，
// 主畫面 App 第一次打開、一個旅程都沒有時讀出來，直接帶到加入頁（只帶路、不自動加入：是誰的行程、要不要加入，照樣由本人按）。
// iOS 17.2 以前、或沒帶到：照舊按「貼上邀請連結」。
//
// 代價：cookie 會跟著請求送到放這個網頁的伺服器（GitHub Pages），邀請祕鑰原本只在網址 # 後面、不會送出去。
// 所以只在 iPhone 的 Safari、打開邀請頁時才放，限這個 App 的路徑，最多留 7 天，加入成功或按「先不要」就刪。
const NAME = 'tq_invite';
const DAYS = 7;
const KEYS = ['g', 'k', 't', 'n', 'u'];
const MAX = 3000;                                   // 瀏覽器單一 cookie 上限約 4KB

const attrs = (loc) => `; path=${loc.pathname.replace(/[^/]*$/, '')}; SameSite=Strict${loc.protocol === 'https:' ? '; Secure' : ''}`;

// query：加入頁的網址參數（router 已解碼）。放進去回 true
export function putInvite(query, doc = document, loc = location) {
  const q = new URLSearchParams();
  for (const k of KEYS) if (query[k]) q.set(k, query[k]);
  const v = encodeURIComponent(q.toString());
  if (!q.get('g') || !q.get('k') || v.length > MAX) return false;
  doc.cookie = `${NAME}=${v}; max-age=${DAYS * 86400}${attrs(loc)}`;
  return true;
}
// 回加入頁的網址參數字串（g=…&k=…），沒有或壞掉回空字串
export function takeInvite(doc = document) {
  const hit = String(doc.cookie || '').split('; ').find((c) => c.startsWith(NAME + '='));
  if (!hit) return '';
  try {
    const q = new URLSearchParams(decodeURIComponent(hit.slice(NAME.length + 1)));
    return q.get('g') && q.get('k') ? q.toString() : '';
  } catch { return ''; }
}
export function dropInvite(doc = document, loc = location) {
  doc.cookie = `${NAME}=; max-age=0${attrs(loc)}`;
}
