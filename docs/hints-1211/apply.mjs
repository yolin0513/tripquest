// 2026-12-11 提示字精簡：把 decided.tsv 的結論套進 js/（一次性，不是測試、不在鏈上）。
//   node docs/hints-1211/apply.mjs --dry   只列會改什麼、哪些測試或突變提到舊字
//   node docs/hints-1211/apply.mjs         真的改
// 規則：
//   · 縮：old 換成 new。old 在檔裡剛好一處才換；不只一處的，每一處的上下文相同才全換（否則列出、不改）。
//   · 刪：整行只有這一個說明元素（h('p'|'div'|'span'|'small', {…}, '舊字'),）就刪整行；
//         否則把字面換成空字串並列出「要人看」。
//   · override.tsv（同目錄）可以蓋過結論：file<TAB>old<TAB>result<TAB>new<TAB>理由
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = path.join(ROOT, 'docs', 'hints-1211');
const dry = process.argv.includes('--dry');
const rows = fs.readFileSync(path.join(DIR, 'decided.tsv'), 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => {
  const c = l.split('\t');
  return { file: c[0], old: c[1], result: c[3], neu: c[4] || '' };
});
const ovPath = path.join(DIR, 'override.tsv');
const ov = fs.existsSync(ovPath) ? fs.readFileSync(ovPath, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')) : [];
for (const [file, old, result, neu, why] of ov) {
  const r = rows.find((x) => x.file === file && x.old === old);
  if (!r) { console.log(`✗ override 對不到：${file} ${old}`); process.exit(1); }
  r.result = result; r.neu = neu || ''; r.override = why;
}
const testFiles = [
  ...fs.readdirSync(path.join(ROOT, 'scripts')).filter((f) => f.endsWith('.mjs')).map((f) => 'scripts/' + f),
  ...fs.readdirSync(path.join(ROOT, 'tools', 'mutations')).filter((f) => f.endsWith('.json')).map((f) => 'tools/mutations/' + f),
];
const testText = new Map(testFiles.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));
const files = new Map();
const get = (f) => { if (!files.has(f)) files.set(f, fs.readFileSync(path.join(ROOT, f), 'utf8')); return files.get(f); };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const stat = { 縮: 0, 刪行: 0, 刪字: 0, 跳過: 0 };
const manual = [];
const touched = [];
for (const r of rows) {
  if (r.result !== '縮' && r.result !== '刪') continue;
  let s = get(r.file);
  const n = s.split(r.old).length - 1;
  if (n === 0) { manual.push(`找不到：${r.file}｜${r.old}`); stat.跳過++; continue; }
  // 測試、突變裡提到舊字的
  const hits = [...testText].filter(([, t]) => t.includes(r.old)).map(([f]) => f);
  if (r.result === '縮') {
    if (n > 1) {
      const ctx = [...s.matchAll(new RegExp('.{0,12}' + esc(r.old) + '.{0,12}', 'g'))].map((m) => m[0].replace(/^\s+/, ''));
      if (new Set(ctx).size > 1) { manual.push(`不只一處、上下文不同（${n} 處）：${r.file}｜${r.old}`); stat.跳過++; continue; }
    }
    s = s.split(r.old).join(r.neu);
    stat.縮++;
    touched.push({ ...r, kind: '縮', n, hits });
  } else {
    if (n > 1) { manual.push(`刪：不只一處（${n} 處）：${r.file}｜${r.old}`); stat.跳過++; continue; }
    const lines = s.split('\n');
    const li = lines.findIndex((l) => l.includes(r.old));
    const L = lines[li];
    const whole = new RegExp(`^\\s*h\\('(p|div|span|small)', \\{[^{}]*\\}, ['\`]${esc(r.old)}['\`]\\),?\\s*$`);
    if (whole.test(L)) { lines.splice(li, 1); s = lines.join('\n'); stat.刪行++; touched.push({ ...r, kind: '刪整行', n, hits }); }
    else { s = s.replace(r.old, ''); stat.刪字++; manual.push(`刪字面（要人看那一行還留不留）：${r.file}:${li + 1}｜${L.trim().slice(0, 140)}`); touched.push({ ...r, kind: '刪字面', n, hits }); }
  }
  files.set(r.file, s);
}
for (const t of touched) console.log(`${t.kind}${t.n > 1 ? `×${t.n}` : ''}｜${t.file}｜${t.old.slice(0, 50)}${t.kind === '縮' ? ' → ' + t.neu.slice(0, 40) : ''}${t.override ? '（override：' + t.override + '）' : ''}${t.hits.length ? '｜⚠ 測試提到：' + t.hits.join('、') : ''}`);
console.log('\n要人看：\n' + (manual.join('\n') || '（沒有）'));
console.log(`\n縮 ${stat.縮}、刪整行 ${stat.刪行}、刪字面 ${stat.刪字}、跳過 ${stat.跳過}`);
if (!dry) { for (const [f, s] of files) fs.writeFileSync(path.join(ROOT, f), s); console.log('已寫入 ' + files.size + ' 支'); }
