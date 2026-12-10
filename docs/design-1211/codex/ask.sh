#!/usr/bin/env bash
# 用法：bash docs/design-1211/codex/ask.sh <輸出檔> <提示詞檔...> -- <圖...>
# Codex 唯讀沙箱（-s read-only）；提示詞從 stdin 餵（中文不經指令列）。
set -u
cd "$(dirname "$0")/../../.."
out="$1"; shift
prompts=()
while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do prompts+=("$1"); shift; done
[ "${1:-}" = "--" ] && shift
imgs=()
for f in "$@"; do imgs+=(-i "$f"); done
mkdir -p .logs
log=".logs/codex-$(basename "$out" .md).log"
cat "${prompts[@]}" | timeout 900 codex exec -s read-only --skip-git-repo-check "${imgs[@]}" -o "$out" - > "$log" 2>&1
rc=$?
echo "$out rc=$rc"
exit $rc
