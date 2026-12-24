// 路線圖的畫法（npm run routearttest；在 test:chain 裡；v1.148.0）。
// 涵蓋的程式：js/routeart.js js/realmap.js js/overmap.js js/tilemap.js js/legshape.js js/route.js js/railpath.js css/style.css
// 前半（RA）純函式，不開瀏覽器；後半（RB）開真的 App、免費地圖，照使用者的操作走一遍：行程分頁 → 點那一天 → 打開「路線圖與播放」→ 用手指點地圖。
// 不打外網：圖磚、開車與走路的路線服務、鐵路資料都換成合成的（路線故意有轉角，直連線不會經過）。有開 Google 的行程在 gmaptest，路從哪裡拿、怎麼存在 legshapetest。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（RA／RB）給突變的 expect 當錨點。
//
// 合成的三天（地名都是假的；z＝12 時 1° 經度 2913px、1° 緯度約 3556px）：
//   第 1 天 甲（左下）→車→ 乙、丙、丁（左上擠在一起；乙→丙走路、丙→丁沒選）→鐵路→ 戊（右下）→ 今晚的旅館（戊旁邊約 900 公尺）。右上角是空的
//   第 2 天 旅館 → 子（甲旁邊）→車→ 丑（右上角）→車→ 寅（子旁邊約 280 公尺）→ 旅館。去程回程走同一條大路
//   第 3 天 旅館 → 卯 →沒選、又遠→ 辰 →船→ 巳
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { DAY_HEX, dayHex, stayPt, near, dayLegs, legBetween, arc, gapTo, shift, along, marks, nums, dayRuns, merc, unmerc, twins } from '../js/routeart.js';
import { encodeLine } from '../js/polyline.js';
import { buildNet } from './build-rail.mjs';

let pass = 0, fail = 0;
const yes = (c, m, x) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (x ? '｜' + x : '')); } };
const J = (v) => JSON.stringify(v);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const n1 = (v) => Math.round(v * 10) / 10;

// ==================== 前半：純函式 ====================
{
  const css = fs.readFileSync(ROOT + 'css/style.css', 'utf8');
  const inCss = DAY_HEX.map((_, i) => (new RegExp(`\\.om-c${i + 1}\\s*\\{\\s*background:\\s*(#[0-9a-f]{6})`, 'i').exec(css) || [])[1]);
  yes(DAY_HEX.length === 8 && J(inCss) === J(DAY_HEX), `RA01 地圖上的線與下面天數列是同一組顏色（css 讀到 ${inCss.filter(Boolean).length} 個）`, J({ inCss, DAY_HEX }));
  const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const onWhite = DAY_HEX.map((c) => 1.05 / (lum(c) + 0.05));
  yes(onWhite.every((v) => v >= 4.5) && new Set(DAY_HEX).size === 8, `RA02 八個顏色都不同，白字壓在上面都 ≥ 4.5（最低 ${Math.min(...onWhite).toFixed(2)}）`);
  yes(dayHex(1) === DAY_HEX[0] && dayHex(8) === DAY_HEX[7] && dayHex(9) === DAY_HEX[0], 'RA03 第 9 天從頭循環');

  yes(nums([1, 2, 3, 4]) === '1–4' && nums([1, 2, 5]) === '1·2·5' && nums([3, 4]) === '3·4', 'RA04 併在一起的幾站：連號三站以上寫「1–4」，不連號寫「1·2·5」（不能讓人以為中間那幾站也在）', J([nums([1, 2, 3, 4]), nums([1, 2, 5]), nums([3, 4])]));
  yes(J(dayRuns([6, 7, 8, 9, 11])) === J([[6, 9], [11, 11]]) && J(dayRuns([1, 2, 5, 6, 7])) === J([[1, 1], [2, 2], [5, 7]]) && J(dayRuns([2, 3, 4, 5])) === J([[2, 2], [3, 3], [4, 4], [5, 5]]), 'RA05 五天以上才把連著的收成「6–9」；兩天的不收、四天以內逐天寫', J([dayRuns([6, 7, 8, 9, 11]), dayRuns([1, 2, 5, 6, 7]), dayRuns([2, 3, 4, 5])]));

  // 畫面座標 y 向下：往右走時左手邊是上面（y 比較小）
  const go = arc([0, 0], [100, 0]), back = arc([100, 0], [0, 0]), far = arc([0, 0], [1000, 0]);
  const top = Math.min(...go.map((p) => p[1])), low = Math.max(...back.map((p) => p[1]));
  yes(J(go[0]) === '[0,0]' && J(go.at(-1)) === '[100,0]' && Math.abs(top + 13) < 0.3 && Math.abs(low - 13) < 0.3, `RA06 直連線兩端準確、往行進方向的左邊彎，去程和回程各在一邊（去 ${n1(top)}、回 ${n1(low)}）`);
  yes(Math.abs(Math.min(...far.map((p) => p[1])) + 26) < 0.3 && arc([0, 0], [0.4, 0]).length === 2, `RA06 再遠也只彎 26px（${n1(Math.min(...far.map((p) => p[1])))}）；同一個點不會算壞`);

  const road = [[0, 0], [100, 0], [100, 100]], out = shift(road, 4), ret = shift([...road].reverse(), 4);
  yes(J(out[0]) === '[0,-4]' && Math.hypot(out[1][0] - 104, out[1][1] + 4) < 0.01 && J(out[2]) === '[104,100]', 'RA07 整條往左平移 4px，轉角接得起來', J(out));
  yes([[50, 0], [100, 60]].every((p) => gapTo(p, out) > 3.9 && gapTo(p, ret) > 3.9) && gapTo([50, -4], out) < 0.01 && gapTo([50, 4], ret) < 0.01, 'RA07 同一條路的去程、回程各在一邊，隔 8px', J({ out, ret }));
  // 兩種鋸齒各走一條路：間隔 4 的碰到「最多推 1.5 倍」（不擋的話會甩到約 10px）；間隔 2 的幾乎折返，照前一段的方向推
  const moved = [4, 2].map((w) => { const z = Array.from({ length: 21 }, (_, i) => [i * w, i % 2 ? 9 : 0]); return shift(z, 4).map((p, i) => Math.hypot(p[0] - z[i][0], p[1] - z[i][1])); });
  yes(Math.abs(Math.max(...moved[0]) - 6) < 0.01 && moved[1].every((v) => Math.abs(v - 4) < 0.01) && shift(road, 0) === road, `RA07 很尖的彎不會甩出去（最遠 ${moved.map((m) => n1(Math.max(...m))).join('、')}px，上限 1.5 倍）`);

  const line = [[0, 0], [300, 0]], m0 = marks(line, 96, 0.66, 30), up = marks([[0, 0], [0, -200]], 96, 0.66, 30), corner = marks([[0, 0], [200, 0], [200, 200]], 96, 0.5, 30);
  yes(J(m0.map((m) => Math.round(m[0]))) === J([66, 166, 266]) && m0.every((m) => m[2] === 0) && up.length === 2 && up.every((m) => Math.abs(m[2] + Math.PI / 2) < 0.01), 'RA08 箭頭等距、朝行進方向（往右、往上）', J({ m0, up }));
  yes(corner.length === 4 && corner.every(([x, y, r]) => Math.abs(r - (y > 0 ? Math.PI / 2 : 0)) < 0.01), 'RA08 轉彎之後箭頭跟著轉', J(corner));
  const seat = marks(line, 96, 0.66, 30, ([x]) => x < 60 || x > 72), none = marks(line, 96, 0.66, 30, () => false);
  yes(J(seat.map((m) => Math.round(m[0]))) === J([76, 166, 266]) && none.length === 0 && marks([[0, 0], [20, 0]], 96, 0.66, 30).length === 0, 'RA08 位置被佔住就前後挪一點、整條都被佔住或線太短就不畫', J({ seat, none }));
  const at = along(road);
  yes(at.len === 200 && J(at(150)) === '[100,50]' && J(at(30)) === '[30,0]' && gapTo([5, 3], line) === 3, 'RA08 沿線取點與點到線的距離（往回問也對）');
}
{
  // 五站：第 3、5 站沒有位置。乙選了走路；丁記著「從乙來、搭車」，可是中間夾著沒位置的丙
  const spots = [{ id: 'a' }, { id: 'b', legFrom: 'a', legMode: 'walk' }, { id: 'c', legFrom: 'b', legMode: 'car' }, { id: 'd', legFrom: 'b', legMode: 'car' }, { id: 'e' }];
  const P = (id, n, lat, lng) => ({ id, n, name: id, lat, lng }), placed = [P('a', 1, 35, 139), P('b', 2, 35.02, 139), P('d', 4, 35.05, 139.02)];
  const hotel = stayPt({ name: '合成旅館', lat: 35.1, lng: 139.1 }), of = (id) => spots.find((s) => s.id === id), g = dayLegs(9, placed, 5, of, hotel, hotel);
  yes(J(g.map((x) => [x.from.split(':')[0], x.to.split(':')[0], x.stay, x.gap, x.mode])) === J([['stay', 'a', true, false, null], ['a', 'b', false, false, 'walk'], ['b', 'd', false, true, null], ['d', 'stay', true, true, null]]),
    'RA09 一天的每一段：從前一晚的住宿出發、最後接回今晚的住宿；中間夾著沒位置的站標成不知道怎麼走（也不寫交通方式）', J(g.map((x) => [x.from, x.to, x.stay, x.gap, x.mode])));
  yes(g.length === 4 && g.every((x) => x.color === DAY_HEX[0] && x.d === 9) && g[1].walk === true && g[0].walk === false && legBetween(g, { stay: true }, { id: 'a', d: 9 }) === g[0] && legBetween(g, { id: 'a' }, { id: 'b' }) === g[1] && legBetween(g, { id: 'a' }, { id: 'd' }) === null, 'RA09 回放找得到正在走的是哪一段');
  const by = stayPt({ name: '合成旅館', lat: 35.0003, lng: 139.0003 }), g2 = dayLegs(1, placed, 5, of, by, null), g3 = dayLegs(1, placed.slice(1), 5, of, hotel, null);
  yes(near(by, placed[0]) && g2.length === 2 && g2[0].from === 'a' && g3[0].stay && g3[0].gap && dayLegs(1, [], 3, of, hotel, hotel).length === 0, 'RA09 第一站就是住的那一間（60 公尺內）不多畫一段；第 1 站沒位置時「住宿→第 2 站」也算不知道怎麼走；整天沒位置就什麼都不畫', J([g2.length, g3[0]]));
  const s1 = stayPt({ name: '同名', lat: 35, lng: 139 }), s2 = stayPt({ name: '同名', lat: 35.01, lng: 139 });
  yes(stayPt(null) === null && stayPt({ name: '沒位置' }) === null && s1 && s2 && s1.key !== s2.key && s1.key === stayPt({ name: '別名', lat: 35, lng: 139 }).key && stayPt({ lat: 35, lng: 139 }).name === '住宿', 'RA10 住宿：沒有位置就不畫；同名、不同地方的是兩間');
  // v1.150.0：住宿那兩段選過怎麼去（節點由 js/staylegs.js 給：id 是住宿的鑰匙，回程選的掛在節點上）
  const node = (id, x) => stayPt({ id, name: '合成旅館', lat: 35.1, lng: 139.1, ...x }), home = { legFrom: 'b', legMode: 'bus' }, two = placed.slice(0, 2);
  const modes = (pl, total, from, to, a, b) => dayLegs(1, pl, total, (id) => ({ a: { id: 'a', ...a }, b: { id: 'b', legFrom: 'a', legMode: 'walk', ...b } })[id], from, to).map((x) => x.mode || '');
  const picked = modes(two, 2, node('st@1'), node('st@1', home), { legFrom: 'st@1', legMode: 'car' }), other = modes(two, 2, node('st@2'), node('st@2'), { legFrom: 'st@1', legMode: 'car' }), hole = modes([two[1]], 3, node('st@1'), node('st@1', home), {}, { legFrom: 'st@1', legMode: 'car' });
  yes(J([picked, other, hole]) === J([['car', 'walk', 'bus'], ['', 'walk', ''], ['', '']]), 'RA13 從住宿出發、回住宿選過怎麼去就照選的；選的是別間、或中間夾著沒位置的站，照舊不知道怎麼走', J([picked, other, hole]));
}
{
  // 哪幾段跟別段走同一條路（並排畫）。甲往北 2.2 公里；乙是回程，隔 15 公尺（上下行分開的大馬路）；丙前半跟著甲、後半往東轉；
  // 不算的：丁橫著穿過去、戊只有最後一成跟甲重疊、己是 60 公尺外平行的另一條路、庚還沒拿到路的形狀
  const e = (m) => 141 + m / (111320 * Math.cos((43 * Math.PI) / 180)), leg = (key, ...g) => ({ key, segs: g.length ? [{ walk: false, g }] : null });
  const got = twins([leg('甲', [43, 141], [43.02, 141]), leg('乙', [43.02, e(15)], [43, e(15)]), leg('丙', [43, 141], [43.012, 141], [43.012, e(1340)]), leg('丁', [43.01, e(-800)], [43.01, e(800)]),
    leg('戊', [43.02, 141], [43.018, 141], [43.018, e(2450)]), leg('己', [43, e(60)], [43.02, e(60)]), leg('庚')]);
  yes(J([...got].sort()) === J(['甲', '乙', '丙'].sort()), 'RA11 跟別段走同一條路的才並排：回程（上下行隔 15 公尺也算）、一半以上重疊的算；穿過去的、只碰到一小截的、旁邊平行的另一條路不算', J([...got]));
  const back = [[43.06, 141.35], [-33.9, 18.4], [0, -179.9]].map(([lat, lng]) => { const q = unmerc(merc(lat, lng)); return Math.hypot(q[0] - lat, q[1] - lng); });
  yes(back.every((v) => v < 1e-9), 'RA12 經緯度換成地圖座標再換回來，是同一個地方', J(back));
}

// ==================== 後半：開真的 App ====================
const WEB = 5791, MAIN = 139.03;                                               // MAIN：合成大路的經度，開車都要先上那條路
const SPOTS = [
  ['甲', 1, '合成車站', 35.0000, 139.0000, null], ['乙', 1, '合成市場', 35.0600, 139.0000, 'car'], ['丙', 1, '合成神社', 35.0605, 139.0008, 'walk'], ['丁', 1, '合成公園', 35.0600, 139.0016, null], ['戊', 1, '合成湖畔', 35.0000, 139.0800, 'train'],
  ['子', 2, '合成牧場', 35.0040, 139.0040, null], ['丑', 2, '合成山頂', 35.0600, 139.0850, 'car'], ['寅', 2, '合成花田', 35.0055, 139.0065, 'car'],
  ['卯', 3, '合成橋頭', 35.0300, 139.0500, null], ['辰', 3, '合成碼頭', 35.0500, 139.0700, null], ['巳', 3, '合成小島', 35.0200, 139.0800, 'boat'],
];
const HOTEL = { name: '合成湖景旅館', lat: 34.9940, lng: 139.0870 };
const K = Object.fromEntries(SPOTS.map(([k, d, name, lat, lng]) => [k, { d, name, lat, lng }]));
// 合成鐵路：一條線、兩站（丁旁邊約 450 公尺 → 往右上繞一圈 → 戊旁邊約 280 公尺）
const BEND = [35.0500, 139.0650];
const RAIL = (() => {
  const p = { N02_001: '11', N02_002: '2', N02_003: '合成線', N02_004: '合成鐵道' }, F = (props, pts) => ({ type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: pts.map(([a, b]) => [b, a]) } });
  const s1 = [[35.0570, 139.0050], [35.0570, 139.0068]], s2 = [[35.0015, 139.0775], [35.0008, 139.0775]], way = [s1[1], [35.0540, 139.0350], BEND, [35.0300, 139.0720], s2[0]];
  const S = (name, g, pts) => F({ ...p, N02_005: name, N02_005c: g + '1', N02_005g: g }, pts);
  return JSON.stringify(buildNet([F(p, s1), F(p, way), F(p, s2)], [S('合成北', 'N', s1), S('合成南', 'S', s2)]).j);
})();
// 合成路線服務：開車一律先上大路（兩個轉角），走路走直角
const roadOf = (kind, a, b) => (kind === 'car' ? [a, [a[0], MAIN], [b[0], MAIN], b] : [a, [a[0], b[1]], b]);
const world = (lat, lng, z) => { const s = 256 * 2 ** z, r = (lat * Math.PI) / 180; return { x: ((lng + 180) / 360) * s, y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * s }; };

const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(900);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });

// 開一頁、放好合成行程，走到行程分頁。osrm：路線服務活著嗎；road：它回的路長什麼樣。calls：問過路線服務的每一次 { t, what:'route'|'table', kind, a, b }
async function open({ osrm = true, spots = SPOTS, hotel = HOTEL, road = roadOf } = {}) {
  const ctx = await browser.createBrowserContext(), page = await ctx.newPage(), calls = [];
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.setBypassServiceWorker(true);
  page.on('pageerror', (e) => { fail++; console.log('✗ pageerror ' + e.message); });
  await page.evaluateOnNewDocument((o) => { window.__TQ_TILE_URL = `${o}/__tiles/{z}/{x}/{y}.png`; window.__TQ_OSRM_ENDPOINT = `${o}/__osrm`; }, `http://localhost:${WEB}`);
  await page.setRequestInterception(true);
  page.on('request', (rq) => {
    const u = new URL(rq.url()), json = (v, status = 200) => rq.respond({ status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(v) });
    if (u.hostname === 'tile.openstreetmap.org' || u.hostname === 'routing.openstreetmap.de') { fail++; console.log('✗ 打到真的地圖服務：' + rq.url()); return rq.abort(); }
    if (u.protocol.startsWith('http') && u.hostname !== 'localhost') return rq.abort();
    if (u.pathname.startsWith('/__tiles/')) return rq.respond({ status: 200, contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#e4ebe2" stroke="#b9c4b6"/></svg>' });
    if (u.pathname === '/data/rail/jp.json') return rq.respond({ status: 200, contentType: 'application/json', body: RAIL });
    if (!u.pathname.startsWith('/__osrm/')) return rq.continue();
    const m = /^\/__osrm\/routed-(car|foot)\/(route|table)\/v1\/\w+\/(.+)$/.exec(decodeURIComponent(u.pathname)), pts = m[3].split(';').map((s) => s.split(',').map(Number).reverse());
    calls.push({ t: Date.now(), what: m[2], kind: m[1], a: pts[0], b: pts.at(-1) });
    if (!osrm) return json({ message: 'busy' }, 503);
    if (m[2] === 'table') return json({ code: 'Ok', durations: pts.map((_, i) => pts.map((_x, k) => (i === k ? 0 : m[1] === 'car' ? 720 : 240))) });
    return json({ code: 'Ok', routes: [{ geometry: encodeLine(road(m[1], ...pts)) }] });
  });
  await page.goto(`http://localhost:${WEB}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');
  const tid = await page.evaluate(async ({ spots, hotel }) => {
    const s = await import('./js/store.js'), tid = 'ra-trip';
    await s.put({ id: 'ra-group', type: 'group', name: '合成家族' });
    await s.put({ id: tid, type: 'trip', groupId: 'ra-group', title: '合成三天', startDate: '2031-04-12', endDate: '2031-04-14' });
    let last = null;
    for (const [i, [k, day, name, lat, lng, mode]] of spots.entries()) {
      await s.put({ id: 'ra-' + k, type: 'spot', tripId: tid, name, emoji: '📍', day, order: i, startTime: '', lat, lng, ...(mode ? { legFrom: last, legMode: mode } : {}) });
      last = 'ra-' + k;
    }
    if (hotel) await s.put({ id: 'ra-hotel', type: 'stay', tripId: tid, ...hotel, checkIn: '2031-04-12', checkOut: '2031-04-14' });
    return tid;
  }, { spots, hotel });
  await page.goto(`http://localhost:${WEB}/#/trip/${tid}`, { waitUntil: 'networkidle0' });
  await toPlan(page);
  return { page, ctx, calls };
}
async function toPlan(page) {
  const tab = '#tabbar a.tab[href$="/itinerary"]';
  await page.waitForSelector(tab, { timeout: 10000 });
  if (!(await page.$eval(tab, (e) => e.textContent)).includes('行程')) throw new Error('「行程」那一格換了網址');
  await press(page, tab);
  await page.waitForFunction(() => /\/itinerary$/.test(location.hash), { timeout: 10000 });
  await page.waitForSelector('.daystrip .ds-day', { timeout: 10000 });
}
// 真的點一下；剛好碰上整頁重畫（找到之後節點被換掉；puppeteer 有兩種說法）就重找一次再點，最多 5 次
async function press(page, q) {
  for (let k = 1; ; k++) try { return await page.click(q); } catch (e) { if (k >= 5 || !/detached|not clickable/.test(e.message)) throw e; await sleep(120); }
}
// 點日期列的那一天（0＝總覽），那一天的「路線圖與播放」沒開就點開，再把地圖捲到黏住的日期列下面
async function showDay(page, d) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await press(page, `.daystrip .ds-day[data-day="${d}"]`);
  await page.waitForSelector(`.daycollapse.open[data-day="${d}"]`, { timeout: 10000 });
  if (d) {
    const fold = `.daycollapse.open[data-day="${d}"] .itin-mapfold`;
    if (!(await page.$eval(fold, (e) => e.open))) await press(page, `${fold} > summary`);
  }
  await page.waitForSelector('.daycollapse.open .daymap .ra-pin', { timeout: 10000 });
  await bring(page);
}
// 剛好碰上整頁重畫（舊的地圖拿掉了、新的還沒放上去）就等新的那一張（2026-12-24 碰到一次：當時直接讀，讀到 null 整支停掉）
async function bring(page) {
  await page.waitForFunction(() => {
    const el = document.querySelector('.daycollapse.open .daymap'), stuck = (document.getElementById('topbar')?.offsetHeight || 0) + (document.querySelector('.daystrip')?.offsetHeight || 0);
    if (!el) return false;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - stuck - 8, behavior: 'instant' });
    return true;
  }, { timeout: 10000, polling: 100 });
  await sleep(500);
}
// 現在打開的那張地圖：圖釘、線（每 3px 一點）、箭頭、站名、牌子、按鈕，座標都是地圖框裡的 px
const read = (page) => page.evaluate(() => {
  const dm = document.querySelector('.daycollapse.open .daymap'), tm = dm && dm.querySelector('.tm');
  if (!tm) return null;
  const r = tm.getBoundingClientRect(), X = r.left + tm.clientLeft, Y = r.top + tm.clientTop;
  const box = (el) => { const b = el.getBoundingClientRect(); return [b.left - X, b.top - Y, b.right - X, b.bottom - Y]; };
  const seen = (el) => (el.classList.contains('ra-pin') && !el.classList.contains('is-days') ? el.querySelector('b') : el);
  const walk = (el) => { const L = el.getTotalLength(), M = el.getScreenCTM(), out = []; for (let s = 0; ; s = Math.min(L, s + 3)) { const p = el.getPointAtLength(s).matrixTransform(M); out.push([p.x - X, p.y - Y]); if (s >= L) break; } return out; };
  const lines = (q) => [...dm.querySelectorAll(q)].map((e) => ({ leg: e.dataset.leg, day: e.dataset.day, from: e.dataset.from, to: e.dataset.to, kind: e.dataset.kind, road: e.dataset.road === '1', dots: (e.getAttribute('stroke-dasharray') || 'none') !== 'none', pts: walk(e) }));
  const M = dm.querySelector('.ra-lines').getScreenCTM();
  // 箭頭：尖端與後面的凹口（路徑的第 1、3 個點）
  const heads = [...dm.querySelectorAll('.ra-head path')].flatMap((e) => (e.getAttribute('d').match(/M[^M]+/g) || []).map((d) => { const v = d.match(/-?[\d.]+/g).map(Number); return { leg: e.dataset.leg, tip: [v[0] + M.e - X, v[1] + M.f - Y], tail: [v[4] + M.e - X, v[5] + M.f - Y] }; }));
  const tag = dm.querySelector('.ra-tag'), img = tag && tag.querySelector('img'), cur = dm.querySelector('.rm-cursor');
  return {
    day: document.querySelector('.daycollapse.open').dataset.day, z: Number(tm.dataset.z), w: tm.clientWidth, h: tm.clientHeight, left: X, top: Y,
    pins: [...dm.querySelectorAll('.ra-pin')].map((e) => ({ cls: [...e.classList].find((c) => /^is-(num|pill|stay|base|days)$/.test(c)), n: e.dataset.n || '', t: e.textContent, spots: (e.dataset.spots || '').split(',').filter(Boolean), days: e.dataset.days, dim: e.classList.contains('is-dim'), box: box(seen(e)), pic: [...e.querySelectorAll('img')].filter((i) => i.complete && i.naturalWidth > 0).map(box)[0] || null })),
    names: [...dm.querySelectorAll('.ra-name')].map((e) => ({ t: e.textContent, off: e.classList.contains('is-off'), box: box(e) })),
    cards: [...dm.querySelectorAll('.ra-card')].map((e) => ({ t: e.querySelector('.ra-card-n').textContent, days: [...e.querySelectorAll('i')].map((i) => i.textContent).join(), off: e.classList.contains('is-off'), box: box(e) })),
    lines: lines('.ra-line path'), dim: lines('.ra-dim path'), heads, leads: lines('.ra-lead path').map((l) => l.pts),
    tag: tag && !tag.hidden ? { t: tag.textContent, img: img ? img.getAttribute('src') : '', loaded: !!img && img.complete && img.naturalWidth > 0, box: box(tag) } : null,
    cur: cur && !cur.hidden ? box(cur) : null,
    ctrls: box(dm.querySelector('.tm-ctrls')), ctrlLeft: tm.classList.contains('is-ctrl-left'), home: tm.classList.contains('is-home'),
    attr: dm.querySelector('.tm-attr').textContent, links: [...dm.querySelectorAll('.tm-attr a')].map((a) => a.href),
    tiles: [...dm.querySelectorAll('.tm-tile')].map((e) => ({ key: e.src.split('/').slice(-3).join('/').replace('.png', ''), m: /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(e.style.transform).slice(1).map(Number) })),
    text: dm.innerText,
  };
});
// 一個經緯度落在地圖框的哪裡：node 自己算在哪一張圖磚的哪一點，對 App 擺的圖磚位置（不靠 App 的投影）
const spotAt = (r, lat, lng) => { const p = world(lat, lng, r.z), t = r.tiles.find((q) => q.key === `${r.z}/${Math.floor(p.x / 256)}/${Math.floor(p.y / 256)}`); return t ? [t.m[0] + (p.x % 256), t.m[1] + (p.y % 256)] : null; };
const NEAR = 8;                                                                // 線離路的轉角多近算經過（px）：線往左平移 3.6，轉角外側最多 5.1，圖磚位置取整再差 1
const legOf = (r, from, to, list = 'lines') => r[list].filter((l) => l.from === from && l.to === to);
const miss = (r, segs, lat, lng) => { const p = spotAt(r, lat, lng); return p && segs.length ? Math.min(...segs.map((s) => gapTo(p, s.pts))) : 999; };
const hit = (a, b, m = 0) => a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;
const sid = (k) => 'ra-' + k, STAY = stayPt(HOTEL).key;
async function until(page, ok, ms = 12000) {
  let r = null;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { r = await read(page); if (r && ok(r)) break; }
  return r;
}
// 用手指點地圖上的一點；要點的那個東西不在（p 是 null）就不點，讓後面的斷言紅，不要在這裡丟例外、後面都不跑了
const tapAt = async (page, r, p) => { const now = await read(page); if (p) await page.touchscreen.tap(now.left + p[0], now.top + p[1]); await sleep(450); return read(page); };
// 用手指點某個元素的正中間。不用 page.tap：它要等瀏覽器說那個元素在不在畫面上，碰上跳出別的分頁就一直等不到（3 分鐘逾時）
const tapOn = async (page, q) => { const p = await page.evaluate((s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b && b.width ? [b.left + b.width / 2, b.top + b.height / 2] : null; }, q); if (p) await page.touchscreen.tap(...p); };
// 離線、圖釘、按鈕、字都夠遠的一個空白點
function blank(r) {
  const boxes = [...r.pins.map((p) => p.box), ...r.names.filter((n) => !n.off).map((n) => n.box), ...r.cards.map((c) => c.box), r.ctrls, ...(r.tag ? [r.tag.box] : [])];
  let best = null;
  for (let y = 30; y < r.h - 30; y += 12) for (let x = 20; x < r.w - 20; x += 12) {
    const d = Math.min(...[...r.lines, ...r.dim].map((l) => gapTo([x, y], l.pts)), ...boxes.map((b) => Math.hypot(Math.max(b[0] - x, 0, x - b[2]), Math.max(b[1] - y, 0, y - b[3]))));
    if (!best || d > best.d) best = { d, p: [x, y] };
  }
  return best;
}
const routes = (calls) => calls.filter((c) => c.what === 'route');
const askedFor = (calls, kind, a, b) => routes(calls).some((c) => c.kind === kind && Math.abs(c.a[0] - a.lat) + Math.abs(c.a[1] - a.lng) + Math.abs(c.b[0] - b.lat) + Math.abs(c.b[1] - b.lng) < 1e-4);

try {
  const { page, calls } = await open();

  // ---------- 第 1 天 ----------
  await showDay(page, 1);
  let r = await until(page, (q) => legOf(q, sid('甲'), sid('乙')).some((l) => l.road) && legOf(q, sid('丁'), sid('戊')).some((l) => l.road) && legOf(q, sid('戊'), STAY).some((l) => l.road));
  await sleep(1500); r = await read(page);                                       // 再等一下：看它有沒有多問別段
  const pill = r.pins.find((p) => p.cls === 'is-pill');
  yes(r.day === '1' && r.home && !!pill && pill.t === '2–4' && J([...pill.spots].sort()) === J([sid('乙'), sid('丙'), sid('丁')].sort()) && J(r.pins.filter((p) => p.cls === 'is-num').map((p) => p.n).sort()) === J(['1', '5']),
    `RB01 擠在一起的第 2、3、4 站合成一塊寫「2–4」，另外兩站照樣各一個編號（z ${r.z}）`, J(r.pins.map((p) => [p.cls, p.t])));
  const car = legOf(r, sid('甲'), sid('乙')), corner = [miss(r, car, K.甲.lat, MAIN), miss(r, car, K.乙.lat, MAIN)], straight = [{ pts: arc(spotAt(r, K.甲.lat, K.甲.lng), spotAt(r, K.乙.lat, K.乙.lng)) }], far = miss(r, straight, 35.03, MAIN);
  yes(car.length === 1 && car[0].road && !car[0].dots && corner.every((d) => d < NEAR) && far > 40, `RB02 搭車那一段沿著路畫：經過路的兩個轉角（離 ${corner.map(n1).join('、')}px；直連線離那條路 ${n1(far)}px）`, J({ corner, far, n: car.length }));
  yes(corner.every((d) => d < 2), `RB35 沒有別段走同一條路：線畫在路的正上方，不往旁邊讓（離路的轉角 ${corner.map(n1).join('、')}px），放大來看才不會歪在路旁邊`, J(corner));
  const rail = legOf(r, sid('丁'), sid('戊')), bend = miss(r, rail.filter((l) => !l.dots), ...BEND);
  yes(rail.length === 3 && rail.every((l) => l.road) && J(rail.map((l) => l.dots)) === J([true, false, true]) && bend < NEAR, `RB03 鐵路那一段沿著鐵軌畫（離鐵軌的彎 ${n1(bend)}px），站到車站之間是點線`, J(rail.map((l) => [l.dots, l.pts.length])));
  const home1 = legOf(r, sid('戊'), STAY);
  yes(home1.length === 1 && home1[0].kind === 'stay' && home1[0].road && !home1[0].dots && r.pins.filter((p) => p.cls === 'is-stay').length === 1, 'RB04 最後一站接回今晚的旅館；旁邊不到 1.5 公里，沿走路的路畫、但畫實線（沒選方式，不說是走路）', J(home1.map((l) => [l.kind, l.road, l.dots])));
  yes(routes(calls).length === 2 && askedFor(calls, 'car', K.甲, K.乙) && askedFor(calls, 'foot', K.戊, HOTEL), 'RB05 只問畫面上看得出形狀的那兩段：併在「2–4」裡的、還沒打開的第 2、3 天都沒問', J(routes(calls).map((c) => [c.kind, c.a, c.b])));
  yes(r.attr.includes('© OpenStreetMap contributors') && r.attr.includes('FOSSGIS') && r.attr.includes('回報錯誤') && r.links.some((l) => l.includes('routing.openstreetmap.de')) && r.links.some((l) => l.includes('openstreetmap.org/fixthemap')), 'RB06 用了免費路線服務的線：地圖角落標出處，附「回報錯誤」的連結', r.attr);
  const shown = r.names.filter((n) => !n.off), clash = shown.flatMap((n, i) => [...r.pins.filter((p) => hit(n.box, p.box, -1)).map((p) => [n.t, p.t]), ...shown.slice(i + 1).filter((q) => hit(n.box, q.box, -1)).map((q) => [n.t, q.t]), ...(hit(n.box, r.ctrls, -1) ? [[n.t, '按鈕']] : [])]);
  yes(['合成車站', '合成湖畔'].every((t) => shown.some((n) => n.t === t)) && clash.length === 0, `RB07 站名看得到，沒有壓到編號、按鈕或別的站名（畫出 ${shown.length} 個）`, J({ shown: shown.map((n) => n.t), clash }));
  const onPin = (box) => r.pins.filter((p) => hit(p.box, box)).map((p) => p.t);
  yes(!r.ctrlLeft && onPin(r.ctrls).length === 0, 'RB08 右上角空著：放大縮小的按鈕在右邊，沒有蓋住任何一站', J([r.ctrlLeft, onPin(r.ctrls)]));

  // 點搭車那一段 → 只亮那一段；點空白 → 回整天
  const whole = J(r.lines.map((l) => l.leg).sort());
  r = await tapAt(page, r, spotAt(r, 35.03, MAIN));
  yes(J([...new Set(r.lines.map((l) => l.from + '>' + l.to))]) === J([sid('甲') + '>' + sid('乙')]) && r.dim.length > 0 && J(r.pins.filter((p) => !p.dim).map((p) => p.t).sort()) === J(['1', '2–4']) && !!r.tag && r.tag.t === '搭車・約 12 分' && r.tag.img.endsWith('car.png') && r.tag.loaded && !r.home,
    `RB09 用手指點路上那一段：只亮那一段，牌子寫「${r.tag && r.tag.t}」、圖示載得到`, J({ lit: r.lines.map((l) => l.leg), dim: r.dim.length, pins: r.pins.map((p) => [p.t, p.dim]), tag: r.tag }));
  yes(!!r.tag && !hit(r.tag.box, r.ctrls) && r.pins.filter((p) => !p.dim).every((p) => !hit(p.box, r.tag.box)) && r.tag.box[0] >= 0 && r.tag.box[2] <= r.w, 'RB09 牌子在畫面裡，沒有蓋住那兩站與按鈕', J(r.tag));
  let b = blank(r);
  r = await tapAt(page, r, b.p);
  yes(b.d > 20 && J(r.lines.map((l) => l.leg).sort()) === whole && r.dim.length === 0 && !r.tag && r.home, `RB10 點空白的地方（離最近的東西 ${n1(b.d)}px）回到整天`, J({ lit: r.lines.length, dim: r.dim.length, tag: r.tag, home: r.home }));
  r = await tapAt(page, r, spotAt(r, ...BEND));
  yes(J([...new Set(r.lines.map((l) => l.from + '>' + l.to))]) === J([sid('丁') + '>' + sid('戊')]) && !!r.tag && r.tag.t === '鐵路' && r.tag.img.endsWith('train.png'), 'RB11 點鐵路那一段：牌子只寫「鐵路」（沒填幾分鐘就不寫）', J({ lit: r.lines.map((l) => l.leg), tag: r.tag }));
  b = blank(r); r = await tapAt(page, r, b.p);

  // 點「2–4」→ 放大、三站散開；散開之後才去問中間那兩段怎麼走
  const asked = routes(calls).length;
  await tapOn(page, '.daycollapse.open .ra-pin.is-pill b');
  r = await until(page, (q) => legOf(q, sid('乙'), sid('丙')).some((l) => l.road) && legOf(q, sid('丙'), sid('丁')).some((l) => l.road));
  const three = r.pins.filter((p) => ['2', '3', '4'].includes(p.n)), apart = Math.min(...three.flatMap((p, i) => three.slice(i + 1).map((q) => Math.hypot(p.box[0] - q.box[0], p.box[1] - q.box[1]))));
  yes(three.length === 3 && !r.pins.some((p) => p.cls === 'is-pill') && apart > 30 && r.z > 13, `RB12 點「2–4」放大，三站散開（最近的兩站隔 ${n1(apart)}px）`, J(r.pins.map((p) => [p.cls, p.t])));
  const foot = legOf(r, sid('乙'), sid('丙')), blankMode = legOf(r, sid('丙'), sid('丁'));
  yes(foot.length === 1 && foot[0].road && foot[0].dots && blankMode.length === 1 && blankMode[0].road && !blankMode[0].dots && miss(r, foot, K.乙.lat, K.丙.lng) < NEAR, 'RB13 走路那一段是點線、沿著路；沒選方式的近距離那一段也沿著路，但畫實線', J([foot, blankMode].map((l) => l.map((x) => [x.road, x.dots]))));
  yes(asked === 2 && routes(calls).length === 4 && askedFor(calls, 'foot', K.乙, K.丙) && askedFor(calls, 'foot', K.丙, K.丁), 'RB13 中間那兩段放大之後才去問', J([asked, routes(calls).length]));
  await tapOn(page, '.daycollapse.open .tm-home');
  await sleep(400);

  // 回放：從第 1 站走到第 2 站，游標走在路上（不是走直線）
  await page.evaluate(() => {
    const dm = document.querySelector('.daycollapse.open .daymap'), box = dm.querySelector('.dm-player'), cur = dm.querySelector('.rm-cursor');
    window.__walk = [];
    const tick = () => {
      if (box.dataset.phase === 'move' && box.dataset.step === '2' && !cur.hidden) {
        const c = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(cur.style.transform), lit = [...dm.querySelectorAll('.ra-line path')];
        if (c && lit.length) { const at = [Number(c[1]), Number(c[2])], e = lit[0], L = e.getTotalLength(); let off = 999; for (let s = 0; s <= L; s += 1) { const q = e.getPointAtLength(s); off = Math.min(off, Math.hypot(q.x - at[0], q.y - at[1])); } window.__walk.push({ at, off, n: lit.length, img: cur.querySelector('img')?.getAttribute('src') || '' }); }
      }
      if (box.dataset.step !== '3') requestAnimationFrame(tick);
    };
    tick();
  });
  await page.evaluate(() => { const b = document.querySelector('.daycollapse.open .dm-play').getBoundingClientRect(); window.scrollBy({ top: Math.max(0, b.bottom - innerHeight + 140), behavior: 'instant' }); });
  await sleep(200);
  await tapOn(page, '.daycollapse.open .dm-play');
  await page.waitForFunction(() => document.querySelector('.daycollapse.open .dm-player').dataset.step === '3', { timeout: 20000, polling: 100 }).catch(() => {});
  const w = await page.evaluate(() => window.__walk), east = w.length ? Math.max(...w.map((q) => q.at[0])) : 0;
  yes(w.length > 10 && w.every((q) => q.off < 2 && q.n === 1 && q.img.endsWith('car.png')) && east > 60, `RB14 回放時游標（搭車的圖示）沿著路走，不是走直線（記到 ${w.length} 格，離線最遠 ${n1(Math.max(...w.map((q) => q.off)))}px，往東繞了 ${n1(east)}px）`, J(w.slice(0, 3)));
  await tapOn(page, '.daycollapse.open .dm-play');                               // 停

  // ---------- 第 2 天：去程回程走同一條路；右上角有站 ----------
  await showDay(page, 2);
  r = await until(page, (q) => q.lines.length >= 4 && q.lines.every((l) => l.road));
  const covered = (box) => r.pins.filter((p) => hit(p.box, box)).map((p) => p.t), right = [r.w - r.ctrls[2], r.ctrls[1], r.w - r.ctrls[0], r.ctrls[3]];
  yes(r.day === '2' && r.home && r.ctrlLeft && covered(r.ctrls).length === 0 && covered(right).length > 0, 'RB15 右上角有站、左上角空著：按鈕換到左邊，沒有蓋住任何一站（放在右邊會蓋住一站）', J({ left: r.ctrlLeft, now: covered(r.ctrls), right: covered(right) }));
  // 子、寅真正的位置只差幾 px：編號互相推開，用短線指回真正的位置
  const center = (b) => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const two = ['子', '寅'].map((k) => ({ at: spotAt(r, K[k].lat, K[k].lng), pin: r.pins.find((p) => p.spots.includes(sid(k))) })), real = dist(two[0].at, two[1].at), now2 = two.every((q) => q.pin) ? dist(center(two[0].pin.box), center(two[1].pin.box)) : 0;
  yes(real < 15 && now2 >= 30 && two.every((q) => r.leads.some((l) => dist(l[0], center(q.pin.box)) < 3 && dist(l.at(-1), q.at) < 3)), `RB31 靠得太近的兩站（真正只隔 ${n1(real)}px）互相推開到隔 ${n1(now2)}px，看得到各自的編號，各有一條短線指回真正的位置`, J({ two, leads: r.leads.map((l) => [l[0], l.at(-1)]) }));
  const xAt = (segs, y) => { for (const s of segs) for (let i = 1; i < s.pts.length; i++) { const [p, q] = [s.pts[i - 1], s.pts[i]]; if ((p[1] - y) * (q[1] - y) <= 0 && p[1] !== q[1]) return p[0] + ((y - p[1]) / (q[1] - p[1])) * (q[0] - p[0]); } return NaN; };
  const mid = spotAt(r, 35.03, MAIN), goX = xAt(legOf(r, sid('子'), sid('丑')), mid[1]), backX = xAt(legOf(r, sid('丑'), sid('寅')), mid[1]);
  yes(goX < mid[0] && backX > mid[0] && Math.abs(backX - goX - 7.2) < 1.2, `RB16 同一條路的去程、回程並排（去程往北走在左邊、回程在右邊，隔 ${n1(backX - goX)}px）`, J({ goX, backX, mid }));
  // 每一個箭頭：在自己那條線上，方向跟那條線走的方向一樣
  const dirs = r.heads.map((q) => {
    const P = r.lines.filter((l) => l.leg === q.leg).flatMap((l) => l.pts), c = [(q.tip[0] + q.tail[0]) / 2, (q.tip[1] + q.tail[1]) / 2];
    let k = 0; P.forEach((p, i) => { if (Math.hypot(p[0] - c[0], p[1] - c[1]) < Math.hypot(P[k][0] - c[0], P[k][1] - c[1])) k = i; });
    const a = P[Math.max(0, k - 2)], z = P[Math.min(P.length - 1, k + 2)], u = [z[0] - a[0], z[1] - a[1]], v = [q.tip[0] - q.tail[0], q.tip[1] - q.tail[1]];
    return { leg: q.leg, off: Math.hypot(P[k][0] - c[0], P[k][1] - c[1]), cos: (u[0] * v[0] + u[1] * v[1]) / (Math.hypot(...u) * Math.hypot(...v)), up: v[1] < -4, down: v[1] > 4 };
  });
  const goLeg = legOf(r, sid('子'), sid('丑'))[0].leg, backLeg = legOf(r, sid('丑'), sid('寅'))[0].leg;
  yes(dirs.length >= 4 && dirs.every((q) => q.cos > 0.9 && q.off < 3) && dirs.some((q) => q.leg === goLeg && q.up) && !dirs.some((q) => q.leg === goLeg && q.down) && dirs.some((q) => q.leg === backLeg && q.down), `RB17 ${dirs.length} 個箭頭都在自己那條線上、朝行進方向；同一條路上去程往北、回程往南`, J(dirs));
  yes(r.pins.filter((p) => p.cls === 'is-stay').length === 1 && legOf(r, STAY, sid('子')).length === 1 && legOf(r, sid('寅'), STAY).length === 1 && askedFor(calls, 'car', HOTEL, K.子) && askedFor(calls, 'car', K.寅, HOTEL), 'RB18 從昨晚的旅館出發、最後回到今晚的旅館（同一間只畫一個）；這兩段沒選方式時，照那一天最常用的「搭車」沿路畫', J(r.lines.map((l) => [l.from, l.to, l.road])));
  // 去程回程疊在同一條路上：同一個地方一直點，輪流亮，都亮過就回整天
  const seq = [];
  for (let i = 0; i < 3; i++) {
    const q = await read(page), p = spotAt(q, 35.03, MAIN);
    if (p) { r = await tapAt(page, q, p); seq.push([...new Set(r.lines.map((l) => l.leg))].join('+')); }
  }
  yes(seq.length === 3 && J([seq[0], seq[1]].sort()) === J([goLeg, backLeg].sort()) && r.home && r.dim.length === 0 && r.lines.length >= 4, 'RB19 去程回程疊在同一條路：同一個地方點一下亮一段、再點換另一段、第三下回到整天', J(seq));

  // ---------- 第 3 天：不知道怎麼走的 ----------
  const before = routes(calls).length;
  await showDay(page, 3);
  r = await until(page, (q) => legOf(q, STAY, sid('卯')).some((l) => l.road));
  await sleep(1600); r = await read(page);
  const none = legOf(r, sid('卯'), sid('辰')), boat = legOf(r, sid('辰'), sid('巳'));
  yes(none.length === 1 && !none[0].road && !none[0].dots && boat.length === 1 && !boat[0].road && routes(calls).length === before + 1 && askedFor(calls, 'car', HOTEL, K.卯), 'RB20 沒選方式又離得遠、搭船的那兩段：畫直連線，也不拿去問路線服務；那一天沒選過開車或鐵路時，出發那段照整趟最常用的「搭車」', J({ none: none.map((l) => l.road), boat: boat.map((l) => l.road), n: routes(calls).length - before }));
  const gaps = calls.slice(1).map((c, i) => c.t - calls[i].t);
  yes(calls.length >= 9 && gaps.every((g) => g >= 1000), `RB21 對免費路線服務一秒最多一次（問了 ${calls.length} 次，最短隔 ${Math.min(...gaps)} 毫秒）`, J(gaps));

  // ---------- 總覽 ----------
  const beforeAll = routes(calls).length;
  await showDay(page, 0);
  r = await until(page, (q) => q.cards.length === 1 && legOf(q, sid('甲'), sid('乙')).some((l) => l.road));
  const card = r.cards[0], both = r.pins.find((p) => p.cls === 'is-days' && p.days === '1,2');
  yes(r.day === '0' && r.home && !!card && card.t === HOTEL.name && card.days === '1,2' && !card.off, 'RB22 總覽：旅館一張名牌，寫第 1、2 晚住那裡', J(r.cards));
  yes(!!both && [sid('甲'), sid('子'), sid('寅')].every((k) => both.spots.includes(k)) && both.t === '12', 'RB22 同一帶、不同天的站合成一塊，寫第 1、2 天', J(r.pins.map((p) => [p.cls, p.days])));
  yes(legOf(r, sid('戊'), STAY).length + legOf(r, sid('寅'), STAY).length === 2 && legOf(r, STAY, sid('子')).length === 1 && legOf(r, STAY, sid('卯')).length === 1 && !r.lines.some((l) => l.from === sid('戊') && l.to === sid('子')), 'RB23 總覽的線也接到每晚的旅館；天與天之間沒有直接連', J(r.lines.map((l) => l.from + '>' + l.to)));
  yes(r.lines.filter((l) => l.road).length >= 6 && routes(calls).length === beforeAll, 'RB23 看過的那幾段在總覽直接沿路畫，不用再問一次', J([r.lines.map((l) => l.road), routes(calls).length - beforeAll]));
  const z0 = r.z;
  await tapOn(page, '.daycollapse.open .ra-pin.is-days[data-days="1,2"]');
  await sleep(500); r = await read(page);
  yes(r.day === '0' && r.z > z0 && !r.pins.some((p) => p.cls === 'is-days' && p.spots.includes(sid('甲')) && p.spots.includes(sid('子'))), `RB24 點好幾天合在一起的那一塊：放大、兩天分開（z ${z0} → ${r.z}），沒有切到別天`, J(r.pins.map((p) => [p.cls, p.days, p.spots])));
  await tapOn(page, '.daycollapse.open .tm-home');
  await sleep(500); r = await read(page);
  const c = r.cards[0]?.box;
  r = await tapAt(page, r, c && [(c[0] + c[2]) / 2, (c[1] + c[3]) / 2]);
  yes(r.z > z0 && r.day === '0' && r.cards.length === 1, `RB25 點旅館的名牌：放大到那一帶（z ${z0} → ${r.z}）`, J([r.z, r.day]));

  // ---------- 關掉重開 ----------
  const beforeReload = routes(calls).length;
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/ra-trip`, { waitUntil: 'networkidle0' });
  await toPlan(page);
  await showDay(page, 1);
  r = await until(page, (q) => q.lines.length > 0 && q.lines.every((l) => l.road), 6000);
  await sleep(1500);
  yes(r.lines.length === 5 && r.lines.every((l) => l.road) && routes(calls).length === beforeReload && beforeReload >= 9, `RB26 重新打開 App：沿路的線還在，沒有再問一次（先前問過 ${beforeReload} 段）`, J([r.lines.map((l) => l.road), routes(calls).length - beforeReload]));

  // ---------- 看到一半，旅伴改了行程、整頁重畫 ----------
  // 重畫＝地圖換成新的一張（舊的那張先做記號，等記號不見）
  const redraw = async (rec, pg = page) => {
    await pg.evaluate(async (v) => { document.querySelector('.daycollapse.open .daymap').dataset.old = '1'; const s = await import('./js/store.js'); await s.put({ ...(s.get(v.id) || {}), ...v }); }, rec);
    const swapped = await pg.waitForFunction(() => { const d = document.querySelector('.daycollapse.open .daymap'); return !!d && !d.dataset.old && !!d.querySelector('.ra-pin'); }, { timeout: 8000, polling: 100 }).then(() => true, () => false);
    await bring(pg);
    return swapped;
  };
  r = await tapAt(page, r, spotAt(r, 35.03, MAIN));
  const one = { z: r.z, legs: J([...new Set(r.lines.map((l) => l.leg))]), at: spotAt(r, 35.03, MAIN), home: r.home }, redrawn1 = await redraw({ id: sid('丁'), startTime: '15:00' });
  r = await read(page);
  const at2 = spotAt(r, 35.03, MAIN);
  yes(redrawn1 && !one.home && r.z === one.z && J([...new Set(r.lines.map((l) => l.leg))]) === one.legs && r.dim.length > 0 && !!at2 && !!one.at && Math.hypot(at2[0] - one.at[0], at2[1] - one.at[1]) <= 2,
    'RB29 放大看著某一段時整頁重畫：還是同一個位置與大小、同一段亮著', J({ redrawn1, z: [one.z, r.z], legs: [one.legs, r.lines.map((l) => l.leg)], at: [one.at, at2] }));
  await tapOn(page, '.daycollapse.open .tm-home');
  await sleep(500); r = await read(page);
  const FAR = { lat: 35.0100, lng: 139.3000 }, was = spotAt(r, FAR.lat, FAR.lng), inFrame = (p) => !!p && p[0] >= 0 && p[1] >= 0 && p[0] <= r.w && p[1] <= r.h;
  const outside = r.home && !inFrame(was), redrawn2 = await redraw({ id: 'ra-far', type: 'spot', tripId: 'ra-trip', name: '合成遠方', emoji: '📍', day: 1, order: 4.5, startTime: '', ...FAR });
  r = await read(page);
  const newPin = r.pins.find((p) => p.spots.includes('ra-far'));
  yes(outside && redrawn2 && r.home && !!newPin && newPin.box[0] >= 0 && newPin.box[1] >= 0 && newPin.box[2] <= r.w && newPin.box[3] <= r.h, 'RB30 看著整天時旅伴加了一站（原本在畫面外）：重畫出來的地圖框得到新的那一站', J({ outside, redrawn2, home: r.home, pin: newPin && newPin.box, w: r.w, h: r.h }));
  // 拍過照的站：編號換成照片，號碼縮在角上
  const bare5 = r.pins.find((p) => p.n === '5');
  await page.evaluate(async (spotId) => {
    const s = await import('./js/store.js'), db = await import('./js/db.js'), c = document.createElement('canvas');
    c.width = 40; c.height = 40; c.getContext('2d').fillRect(0, 0, 40, 40);
    const blob = await new Promise((f) => c.toBlob(f, 'image/png'));
    await db.putBlob({ hash: 'ra-photo', blob, w: 40, h: 40, bytes: blob.size, kind: 'photo' });
    await s.put({ id: 'ra-me', type: 'member', groupId: 'ra-group', displayName: '合成旅伴' });
    await s.put({ id: 'ra-quest', type: 'quest', tripId: 'ra-trip', spotId, title: '合成任務', kind: 'thing', order: 0 });
    await s.put({ id: 'ra-shot', type: 'submission', tripId: 'ra-trip', questId: 'ra-quest', memberId: 'ra-me', photoHash: 'ra-photo', thumbHash: 'ra-photo', createdAt: 1 });
  }, sid('戊'));
  r = await until(page, (q) => q.pins.some((p) => p.pic), 8000);
  const shot = r.pins.find((p) => p.spots.includes(sid('戊')));
  yes(!!bare5 && bare5.spots.includes(sid('戊')) && !bare5.pic && !!shot && !!shot.pic && Math.round(shot.pic[2] - shot.pic[0]) === 42 && shot.t === '5' && r.pins.filter((p) => p.pic).length === 1, 'RB32 拍過照的那一站：編號換成照片，號碼還在角上；別站照舊', J(r.pins.map((p) => [p.t, p.pic])));
  await page.close();

  // ---------- 路繞到兩站下方很遠（海邊的高速公路、鐵路） ----------
  // 兩站同一個緯度、隔約 233px（z＝12）。午→未 的路先往南約 240px：照兩站置中來框，最低的那一段在畫面外，往上挪就放得下；申→酉 往南約 330px：怎麼挪都放不下
  const SOUTH = { 1: 0.0675, 2: 0.0928 }, sea = await open({
    spots: [['午', 1, '合成燈塔', 35, 139, null], ['未', 1, '合成漁港', 35, 139.08, 'car']], hotel: null,
    road: (kind, a, b) => { const y = a[0] - SOUTH[a[0] > 35.0005 ? 2 : 1]; return [a, [y, a[1]], [y, b[1]], b]; },
  });
  const onRoad = (q) => q.lines.length > 0 && q.lines.every((l) => l.road), low = (q) => Math.max(...q.lines.flatMap((l) => l.pts.map((p) => p[1]))), top = (q) => Math.min(...q.pins.map((p) => p.box[1]));
  const held = (q) => q.pins.length === 2 && q.pins.every((p) => p.box[0] >= 0 && p.box[1] >= 0 && p.box[2] <= q.w && p.box[3] <= q.h), where = (q) => [q.day, q.home, q.h, n1(low(q)), n1(top(q))];
  await showDay(sea.page, 0);
  const late = await until(sea.page, onRoad);                                    // 第一次看：線是後來才到的，畫面不自己動
  await sea.page.goto('about:blank');
  await sea.page.goto(`http://localhost:${WEB}/#/trip/ra-trip`, { waitUntil: 'networkidle0' });
  await toPlan(sea.page);
  await showDay(sea.page, 0);
  const whole0 = await until(sea.page, onRoad);
  await showDay(sea.page, 1);
  const whole1 = await until(sea.page, onRoad);
  yes(late.home && held(late) && low(late) > late.h + 20 && [whole0, whole1].every((q) => q.home && held(q) && low(q) <= q.h), `RB33 路繞到兩站下方：線後來才到時畫面不自己動（最低點在畫面下面 ${n1(low(late) - late.h)}px）；之後再打開，總覽與那一天都把整條線框進來、兩站也都在`, J([late, whole0, whole1].map(where)));
  await sea.page.evaluate(async () => {
    const s = await import('./js/store.js'), at = { type: 'spot', tripId: 'ra-trip', emoji: '📍', day: 2, startTime: '', lat: 35.001 };
    await s.put({ ...at, id: 'ra-申', name: '合成沙灘', order: 0, lng: 139 });
    await s.put({ ...at, id: 'ra-酉', name: '合成岬角', order: 1, lng: 139.08, legFrom: 'ra-申', legMode: 'car' });
  });
  await sleep(600);
  await showDay(sea.page, 2);
  r = await until(sea.page, onRoad);
  r = await tapAt(sea.page, r, spotAt(r, 34.985, 139));                          // 點那一段（放大），再按「回到整天」。點在站下面約 57px：再低會點到左下角的出處連結
  const zoomed = !r.home && !!r.tag;
  await tapOn(sea.page, '.daycollapse.open .tm-home');
  await sleep(500); r = await read(sea.page);
  yes(zoomed && r.home && low(r) > r.h && held(r) && top(r) < 20, `RB34 路繞得太遠、整條放不下：往上挪到兩站快碰到畫面上緣（離 ${n1(top(r))}px）為止，不為了線把站擠出畫面`, J([zoomed, where(r)]));
  await sea.page.close();

  // ---------- 住宿那兩段選過怎麼去（v1.150.0） ----------
  // 第 2 天：旅館 →搭車 25 分→ 子 …… 寅 →走路 40 分→ 旅館。在行程頁怎麼選、存在哪，由 legviewtest 第九節驗；這裡只驗地圖照著畫
  const inn = await open();
  await inn.page.evaluate(async () => {
    const s = await import('./js/store.js'), { stayEnds, legSlot } = await import('./js/staylegs.js');
    const day = s.spotsOf('ra-trip').filter((x) => x.day === 2), { out, back } = stayEnds(s.get('ra-trip'), 2, day), a = legSlot(out, day[0]), b = legSlot(day.at(-1), back);
    await s.patch(a.spot, a.set('car', 25)); await s.patch(b.spot, b.set('walk', 40));
  });
  await showDay(inn.page, 2);
  r = await until(inn.page, (q) => q.lines.length >= 4 && q.lines.every((l) => l.road));
  const outLeg = legOf(r, STAY, sid('子')), backInn = legOf(r, sid('寅'), STAY), words = await inn.page.evaluate(() => ['is-out', 'is-back'].map((c) => { const b = document.querySelector(`.daycollapse.open .tl-leg.${c} .tl-leg-btn`); return `${b.querySelector('.tl-leg-lbl')?.textContent}・${b.querySelector('.tl-leg-min')?.textContent}`; }));
  yes(outLeg.length === 1 && !outLeg[0].dots && backInn.length === 1 && backInn[0].dots && askedFor(inn.calls, 'car', HOTEL, K.子) && askedFor(inn.calls, 'foot', K.寅, HOTEL) && !askedFor(inn.calls, 'car', K.寅, HOTEL),
    'RB36 住宿那兩段照選的方式畫：搭車那一段沿車路、實線；走路那一段沿走路的路、點線', J([outLeg, backInn].map((l) => l.map((x) => [x.road, x.dots]))));
  // 點那一段：牌子寫的跟行程頁那一列一字不差。取的兩點只有那一段經過（旅館那條緯線、寅往東那條緯線）
  r = await tapAt(inn.page, r, spotAt(r, HOTEL.lat, 139.06));
  const tagOut = r.tag;
  await tapOn(inn.page, '.daycollapse.open .tm-home'); await sleep(500); r = await read(inn.page);
  r = await tapAt(inn.page, r, spotAt(r, K.寅.lat, 139.06));
  const tagBack = r.tag;
  yes(J(words) === J(['搭車・約 25 分', '走路・約 40 分']) && tagOut?.t === words[0] && tagOut.img.endsWith('car.png') && tagBack?.t === words[1] && tagBack.img.endsWith('walk.png'), `RB37 用手指點那兩段：牌子寫「${tagOut?.t}」「${tagBack?.t}」，跟行程頁那兩列一樣`, J({ words, tagOut, tagBack }));
  // 亮著那一段時旅伴改了別的，整頁重畫：同一段還亮著，牌子上的分鐘也還在（v1.150.0 以前重畫後分鐘會不見）
  const swapped = await redraw({ id: sid('丑'), startTime: '15:00' }, inn.page);
  r = await read(inn.page);
  yes(swapped && J([...new Set(r.lines.map((l) => l.from + '>' + l.to))]) === J([sid('寅') + '>' + STAY]) && r.tag?.t === words[1], `RB38 亮著那一段時整頁重畫：同一段還亮著、牌子還是「${r.tag?.t}」`, J({ swapped, lit: r.lines.map((l) => l.leg), tag: r.tag }));
  await tapOn(inn.page, '.daycollapse.open .tm-home'); await sleep(400);
  // 播放：第一步從住宿出發，寫怎麼去、游標換成那一種的圖示
  await inn.page.evaluate(() => { const b = document.querySelector('.daycollapse.open .dm-play').getBoundingClientRect(); window.scrollBy({ top: Math.max(0, b.bottom - innerHeight + 140), behavior: 'instant' }); });
  await sleep(200);
  await tapOn(inn.page, '.daycollapse.open .dm-play');
  const first = await inn.page.waitForFunction(() => {
    const dm = document.querySelector('.daycollapse.open .daymap'), b = dm.querySelector('.dm-player'), img = dm.querySelector('.rm-cursor:not([hidden]) img');
    return b.dataset.phase === 'move' && b.dataset.from === 'stay' && img ? { step: b.dataset.step, mode: b.dataset.mode, text: b.querySelector('.dm-where').textContent, img: img.getAttribute('src') } : false;
  }, { timeout: 15000, polling: 30 }).then((v) => v.jsonValue(), () => null);
  await tapOn(inn.page, '.daycollapse.open .dm-play');
  yes(!!first && first.step === '1' && first.mode === 'car' && first.text.includes('從住宿往第 1 站') && first.text.includes('搭車') && first.img.endsWith('car.png'), 'RB39 播放的第一步：寫「從住宿往第 1 站」和搭車，游標是搭車的圖示', J(first));
  // 總覽也照選的畫
  await showDay(inn.page, 0);
  r = await until(inn.page, (q) => legOf(q, sid('寅'), STAY).some((l) => l.road));
  const all2 = [legOf(r, STAY, sid('子')), legOf(r, sid('寅'), STAY)].map((l) => l.map((x) => x.dots));
  yes(J(all2) === J([[false], [true]]), 'RB40 總覽也照選的畫：搭車那一段實線、走路那一段點線', J(all2));
  await inn.page.close();

  // ---------- 路線服務連不上 ----------
  const off = await open({ osrm: false });
  await showDay(off.page, 1);
  r = await until(off.page, (q) => legOf(q, sid('丁'), sid('戊')).some((l) => l.road));   // 鐵路不靠那個服務，照樣沿鐵軌
  for (let i = 0; i < 80 && !routes(off.calls).length; i++) await sleep(150);             // 車程的查詢排在前面，等輪到它
  await sleep(3600); r = await read(off.page);                                           // 要再問的話，這段時間夠它問三次
  const alone = legOf(r, sid('甲'), sid('乙')), toast = await off.page.evaluate(() => { const t = document.getElementById('toast'); return t && t.classList.contains('show') ? t.textContent : ''; });
  yes(alone.length === 1 && !alone[0].road && legOf(r, sid('丁'), sid('戊')).every((l) => l.road) && routes(off.calls).length === 1, 'RB27 路線服務連不上：那幾段照樣畫直連線、鐵路不受影響；試一次就先休息，不一直敲', J({ alone: alone.map((l) => l.road), asked: routes(off.calls).length }));
  yes(!r.attr.includes('FOSSGIS') && !toast && !/連不上|失敗|錯誤|無法/.test(r.text), 'RB28 沒用到路線服務的線就不標它的出處；畫面上沒有任何錯誤訊息', J({ attr: r.attr, toast, text: r.text.slice(0, 200) }));
  await off.page.close();
} catch (e) {
  fail++; console.log('✗ 例外 ' + (e && e.stack || e));
} finally {
  await browser.close();
  web.kill();
}
console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exitCode = fail ? 1 : 0;
