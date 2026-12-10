// 2026-12-11 提示字精簡用的盤點（不是測試、不在鏈上）：從 js/ 抽出畫面上看得到的說明類文字，寫成 docs/hints-1211/inventory.tsv。
// 抓的種類：灰字說明（class 含 hint／form-hint／muted／tip／note／empty）、hintMore(短, 長)、toast(…)、confirmDialog(…)、placeholder。
// 只抓字面字串（'…'、"…"、`…`）裡含中文的；組出來的字串只抓得到字面那幾段——照實標「部分」。
// 用法：node scripts/hintinventory.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) files.push(p);
  }
})(path.join(ROOT, 'js'));

const HAN = /[一-鿿]/;
const STR = /'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g;
const KINDS = [
  ['hintMore', /hintMore\(/],
  ['toast', /\btoast\(/],
  ['confirm', /confirmDialog\(|promptDialog\(|\bmodal\(\{/],
  ['placeholder', /placeholder:/],
  ['hint', /class:\s*['"`][^'"`]*\b(form-hint|hint|hint1|muted|tip|note|empty|sub|desc|explain|plan-tip|fs-gwhy|cr-keyhint)\b/],
];
const rows = [];
for (const f of files.sort()) {
  const rel = path.relative(ROOT, f).replace(/\\/g, '/');
  const lines = fs.readFileSync(f, 'utf8').split('\n');
  lines.forEach((ln, i) => {
    const t = ln.trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
    const kind = (KINDS.find(([, re]) => re.test(ln)) || [])[0];
    if (!kind) return;
    const strs = [];
    for (const m of ln.matchAll(STR)) { const s = m[1] ?? m[2] ?? m[3] ?? ''; if (HAN.test(s)) strs.push(s.replace(/\s+/g, ' ')); }
    if (!strs.length) return;
    rows.push({ file: rel, line: i + 1, kind, text: strs.join(' ／ '), len: strs.join('').length });
  });
}
const out = path.join(ROOT, 'docs', 'hints-1211');
fs.mkdirSync(out, { recursive: true });
const head = 'id\tfile\tline\tkind\tlen\ttext\n';
fs.writeFileSync(path.join(out, 'inventory.tsv'), head + rows.map((r, i) => [`H${String(i + 1).padStart(3, '0')}`, r.file, r.line, r.kind, r.len, r.text.replace(/\t/g, ' ')].join('\t')).join('\n') + '\n');
const by = {}; for (const r of rows) by[r.kind] = (by[r.kind] || 0) + 1;
const chars = rows.reduce((a, r) => a + r.len, 0);
console.log(`掃了 js/ 底下 ${files.length} 支 .js；抓到 ${rows.length} 條、${chars} 字（${Object.entries(by).map(([k, v]) => k + ' ' + v).join('、')}）`);
if (!rows.length) { console.log('✗ 一條都沒抓到——盤點壞了'); process.exit(1); }
