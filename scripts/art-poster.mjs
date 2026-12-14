// 行程圖疊字（v1.117.0；docs/ART_行程海報生圖流程.md 第 1.1 節）。排版與檢查在 scripts/art-poster-lib.mjs。
//   node scripts/art-poster.mjs <spec.json>          → 疊字：讀 spec 裡的資料表與背景，檢查 A～G 全過才寫圖（2 倍大）
//   node scripts/art-poster.mjs <spec.json> --draft  → 量位置時用：檢查沒過也寫一張「草稿」（檔名加 -draft、四角標紅），不寫成品檔名
//   node scripts/art-poster.mjs guide <spec.json>    → 沿路示意版的版面示意圖（無字色塊，給生圖當第三張參考）
// spec 裡的檔名（table、bg、out、texts、guide.out）照 spec 檔所在的資料夾算；生圖與成品都放 .logs/ 或 art-inbox/，不進 repo。
// 回傳值：0 出圖；1 用法或讀檔錯；3 檢查沒過（不寫圖）。
import fs from 'node:fs';
import path from 'node:path';
import { buildPoster, guideSvg } from './art-poster-lib.mjs';
import { loadSharp } from './art-lib.mjs';

const draft = process.argv.includes('--draft');
const args = process.argv.slice(2).filter((a) => a !== '--draft');
const guide = args[0] === 'guide';
const specFile = guide ? args[1] : args[0];
if (!specFile) { console.log('用法：node scripts/art-poster.mjs [guide] <spec.json>'); process.exit(1); }
const dir = path.dirname(path.resolve(specFile));
const at = (f) => path.resolve(dir, f);
let spec;
try { spec = JSON.parse(fs.readFileSync(specFile, 'utf8')); } catch (e) { console.log('✗ 讀不到 spec：' + e.message); process.exit(1); }
const sharp = await loadSharp();

if (guide) {
  if (!spec.guide) { console.log('✗ spec 沒有 guide（sky、bottom、pockets、out）'); process.exit(1); }
  const g = spec.guide;
  const road = spec.snake ? { points: spec.snake.points, width: (spec.road || 14) + 14 } : null;
  await sharp(Buffer.from(guideSvg({ size: spec.size, sky: g.sky, bottom: g.bottom, pockets: g.pockets, road }))).png().toFile(at(g.out));
  console.log('✓ ' + g.out);
  process.exit(0);
}

const md = fs.readFileSync(at(spec.table), 'utf8');
// 資訊區的內容（美食、天氣）從另外的檔案帶入（v1.121.0）：spec.infoFile 是 JSON（{ sections: [...] }），位置寫在 spec.info.boxes
if (spec.infoFile) {
  try { spec.info = { ...(spec.info || {}), sections: JSON.parse(fs.readFileSync(at(spec.infoFile), 'utf8')).sections }; }
  catch (e) { console.log('✗ 讀不到資訊區的檔：' + e.message); process.exit(1); }
}
let r;
try { r = buildPoster(md, spec); } catch (e) { console.log('✗ ' + e.message); process.exit(3); }
for (const l of r.report) console.log(l);
const S = 2;
// 美食小圖（spec.stickers）：去背好的 PNG 先切掉四周透明、等比縮進 at 那一格（底部置中），腳下一圈淡淡的模糊橢圓當陰影；貼在背景上、字與路的底下
async function stickerLayers() {
  const out = [];
  for (const s of r.stickers || []) {
    const [x, y, w, h] = s.box.map((v) => v * S);
    let img;
    try { img = await sharp(at(s.file)).trim({ threshold: 1 }).resize(Math.round(w), Math.round(h), { fit: 'inside' }).png().toBuffer({ resolveWithObject: true }); }
    catch (e) { console.log(`✗ 讀不到美食小圖 ${s.file}：${e.message}`); process.exit(1); }
    const iw = img.info.width, ih = img.info.height, left = Math.round(x + (w - iw) / 2), top = Math.round(y + h - ih);
    const sw = Math.round(iw * 0.8), sh = Math.max(8, Math.round(ih * 0.08));
    const shadow = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${sw + 40}" height="${sh + 40}"><defs><filter id="b"><feGaussianBlur stdDeviation="6"/></filter></defs><ellipse cx="${(sw + 40) / 2}" cy="${(sh + 40) / 2}" rx="${sw / 2}" ry="${sh / 2}" fill="#3d4a55" opacity="0.18" filter="url(#b)"/></svg>`);
    out.push({ input: shadow, left: Math.round(left + iw / 2 - (sw + 40) / 2), top: Math.round(top + ih - (sh + 40) / 2 - sh * 0.15) });
    out.push({ input: img.data, left, top });
    console.log(`  美食小圖 ${s.name}：${s.file} → ${iw / S}×${ih / S}（格子 ${s.box.join(',')}）`);
  }
  return out;
}
if (!r.ok && draft) {
  const mark = `<rect x="0" y="0" width="${r.W}" height="${r.H}" fill="none" stroke="#f00" stroke-width="10"/>`;
  const ov = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${r.W * S}" height="${r.H * S}" viewBox="0 0 ${r.W} ${r.H}">${r.svg}${mark}</svg>`);
  const out = spec.out.replace(/\.png$/, '') + '-draft.png';
  await sharp(at(spec.bg)).resize(r.W * S, r.H * S).composite([...(await stickerLayers()), { input: ov }]).png().toFile(at(out));
  console.log(`✗ 檢查沒過：只寫了草稿 ${out}（不是成品）`); process.exit(3);
}
if (!r.ok) { console.log('✗ 檢查沒過，不寫圖'); process.exit(3); }
if (spec.texts) fs.writeFileSync(at(spec.texts), [...r.drawn, ...(r.infoDrawn || [])].join('\n') + '\n');
const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${r.W * S}" height="${r.H * S}" viewBox="0 0 ${r.W} ${r.H}">${r.svg}</svg>`);
await sharp(at(spec.bg)).resize(r.W * S, r.H * S, { kernel: 'lanczos3' }).composite([...(await stickerLayers()), { input: overlay }]).png().toFile(at(spec.out));
console.log(`✓ ${spec.out}（${r.W * S}×${r.H * S}）`);
