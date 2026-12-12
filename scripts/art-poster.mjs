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
let r;
try { r = buildPoster(md, spec); } catch (e) { console.log('✗ ' + e.message); process.exit(3); }
for (const l of r.report) console.log(l);
const S = 2;
if (!r.ok && draft) {
  const mark = `<rect x="0" y="0" width="${r.W}" height="${r.H}" fill="none" stroke="#f00" stroke-width="10"/>`;
  const ov = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${r.W * S}" height="${r.H * S}" viewBox="0 0 ${r.W} ${r.H}">${r.svg}${mark}</svg>`);
  const out = spec.out.replace(/\.png$/, '') + '-draft.png';
  await sharp(at(spec.bg)).resize(r.W * S, r.H * S).composite([{ input: ov }]).png().toFile(at(out));
  console.log(`✗ 檢查沒過：只寫了草稿 ${out}（不是成品）`); process.exit(3);
}
if (!r.ok) { console.log('✗ 檢查沒過，不寫圖'); process.exit(3); }
if (spec.texts) fs.writeFileSync(at(spec.texts), r.drawn.join('\n') + '\n');
const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${r.W * S}" height="${r.H * S}" viewBox="0 0 ${r.W} ${r.H}">${r.svg}</svg>`);
await sharp(at(spec.bg)).resize(r.W * S, r.H * S, { kernel: 'lanczos3' }).composite([{ input: overlay }]).png().toFile(at(spec.out));
console.log(`✓ ${spec.out}（${r.W * S}×${r.H * S}）`);
