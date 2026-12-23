// 編碼 polyline：把一串經緯度壓成一段字（Google 路線、OSRM、App 自帶的鐵路資料都用這一種，精度 5 位）。純函式。
// from：從哪一點開始算差（預設 0,0，就是公開的那種格式）；鐵路資料每一段都從前一個車站算起，省字
export function decodeLine(str, from = [0, 0]) {
  const out = [];
  let i = 0, lat = Math.round(from[0] * 1e5), lng = Math.round(from[1] * 1e5);
  const next = () => {
    let r = 0, s = 0, b;
    do { b = str.charCodeAt(i++) - 63; r |= (b & 31) << s; s += 5; } while (b >= 32 && i < str.length);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < str.length) { lat += next(); lng += next(); out.push([lat / 1e5, lng / 1e5]); }
  return out;
}
export function encodeLine(pts, from = [0, 0]) {
  let out = '', la = Math.round(from[0] * 1e5), ln = Math.round(from[1] * 1e5);
  const put = (d) => { let v = d < 0 ? ~(d << 1) : d << 1; while (v >= 32) { out += String.fromCharCode((32 | (v & 31)) + 63); v >>= 5; } out += String.fromCharCode(v + 63); };
  for (const [lat, lng] of pts) { const a = Math.round(lat * 1e5), b = Math.round(lng * 1e5); put(a - la); put(b - ln); la = a; ln = b; }
  return out;
}
// 點太密就省略（Douglas–Peucker）。P：平面上的點 [x, y]，tol 跟 P 同一個單位；留下來的是原本那幾個點物件
export function slim(P, tol = 1.1) {
  if (P.length < 3) return P;
  const keep = new Uint8Array(P.length);
  keep[0] = keep[P.length - 1] = 1;
  const todo = [[0, P.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    const ax = P[a][0], ay = P[a][1], dx = P[b][0] - ax, dy = P[b][1] - ay, L = dx * dx + dy * dy;
    let far = 0, k = -1;
    for (let i = a + 1; i < b; i++) {
      const px = P[i][0] - ax, py = P[i][1] - ay, t = L ? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > far) { far = d; k = i; }
    }
    if (far > tol * tol) { keep[k] = 1; todo.push([a, k], [k, b]); }
  }
  return P.filter((_, i) => keep[i]);
}
// 經緯度版：差不到 tol 公尺的點拿掉。2 公尺＝放大到第 17 級差約 2px（v1.148.0 用 5 公尺，放大後看得出離開路面）
export function thinLine(pts, tol = 2) {
  if (pts.length < 3) return pts;
  const k = Math.cos((pts[0][0] * Math.PI) / 180);
  return slim(pts.map(([lat, lng]) => { const q = [lng * 111320 * k, lat * 110540]; q.at = [lat, lng]; return q; }), tol).map((q) => q.at);
}
