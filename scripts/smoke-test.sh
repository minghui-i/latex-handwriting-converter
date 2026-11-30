#!/usr/bin/env bash
# End-to-end checks against a running deployment.
#
#   scripts/smoke-test.sh http://localhost                 # local Compose stack
#   scripts/smoke-test.sh https://1.2.3.4.sslip.io         # production
#
# EXPECT_RECOGNITION=mock  (default) expects /api/recognize to answer from the mock provider (CI)
# EXPECT_RECOGNITION=skip  skips the recognition call (production: avoids spending AI quota)
set -euo pipefail

BASE_URL="${1:-http://localhost}"
BASE_URL="${BASE_URL%/}"
EXPECT_RECOGNITION="${EXPECT_RECOGNITION:-mock}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

pass=0
fail=0
ok() { echo "  ok   $1"; pass=$((pass + 1)); }
bad() { echo "  FAIL $1"; fail=$((fail + 1)); }

echo "Smoke testing $BASE_URL"

# 1. Health (retry while containers start)
status=000
for _ in $(seq 1 30); do
  status=$(curl -sk -o "$TMP/health.json" -w '%{http_code}' "$BASE_URL/api/health" || true)
  [ "$status" = "200" ] && break
  [ "$EXPECT_RECOGNITION" = "skip" ] && [ "$status" = "503" ] && grep -q '"compiler":"ok"' "$TMP/health.json" && break
  sleep 2
done
if [ "$status" = "200" ]; then
  ok "GET /api/health -> 200 $(cat "$TMP/health.json")"
elif [ "$EXPECT_RECOGNITION" = "skip" ] && [ "$status" = "503" ] && grep -q '"compiler":"ok"' "$TMP/health.json"; then
  # Production before the AI key is stored in SSM: degraded, but the deploy itself is fine.
  ok "GET /api/health -> 503 degraded (compiler ok; AI key not configured yet) $(cat "$TMP/health.json")"
else
  bad "GET /api/health -> $status $(cat "$TMP/health.json" 2>/dev/null)"
fi

# 2. Home page
status=$(curl -sk -o "$TMP/index.html" -w '%{http_code}' "$BASE_URL/")
if [ "$status" = "200" ] && grep -q "Ink2TeX" "$TMP/index.html"; then ok "GET / renders the app"; else bad "GET / -> $status"; fi

# 3. Compile a real document through web -> compiler
doc='\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\n\\[ \\int_0^1 x^2\\,dx = \\frac{1}{3} \\]\nsmoke '"$RANDOM$RANDOM"'\n\\end{document}\n'
status=$(curl -sk -o "$TMP/out.pdf" -w '%{http_code}' -H 'Content-Type: application/json' \
  --data "{\"source\":\"$doc\"}" "$BASE_URL/api/compile")
if [ "$status" = "200" ] && head -c 4 "$TMP/out.pdf" | grep -q '%PDF'; then ok "POST /api/compile -> PDF ($(wc -c < "$TMP/out.pdf") bytes)"; else bad "POST /api/compile -> $status $(head -c 300 "$TMP/out.pdf")"; fi

# 3b. The app's 11pt template with \text in math needs fonts at every optical
#     size; the compiler is offline, so they must already be in the image.
# shellcheck disable=SC2016  # $...$ is TeX math, not shell
doc='\\documentclass[11pt]{article}\n\\usepackage{amsmath, amssymb, mathtools, bm}\n\\begin{document}\n\\[ \\text{mock transcription of a } 126 \\times 127 \\text{ px image} \\]\n{\\tiny tiny $x_{\\text{a}}$} {\\Huge huge}\nfonts '"$RANDOM$RANDOM"'\n\\end{document}\n'
status=$(curl -sk -o "$TMP/fonts.pdf" -w '%{http_code}' -H 'Content-Type: application/json' \
  --data "{\"source\":\"$doc\"}" "$BASE_URL/api/compile")
if [ "$status" = "200" ] && head -c 4 "$TMP/fonts.pdf" | grep -q '%PDF'; then ok "POST /api/compile with \\text in math and all font sizes -> PDF"; else bad "font coverage compile -> $status $(head -c 300 "$TMP/fonts.pdf")"; fi

# 4. LaTeX errors come back as 422 with a line number
status=$(curl -sk -o "$TMP/err.json" -w '%{http_code}' -H 'Content-Type: application/json' \
  --data '{"source":"\\documentclass{article}\n\\begin{document}\n\\undefinedmacro\n\\end{document}\n"}' "$BASE_URL/api/compile")
if [ "$status" = "422" ] && grep -q '"line":3' "$TMP/err.json"; then ok "LaTeX error -> 422 on line 3"; else bad "LaTeX error -> $status $(cat "$TMP/err.json")"; fi

# 5. File-reading commands are refused
status=$(curl -sk -o "$TMP/sec.json" -w '%{http_code}' -H 'Content-Type: application/json' \
  --data '{"source":"\\documentclass{article}\n\\begin{document}\n\\input{/etc/passwd}\n\\end{document}\n"}' "$BASE_URL/api/compile")
if [ "$status" = "422" ] && grep -q 'disabled for security' "$TMP/sec.json"; then ok "\\input{/etc/passwd} is refused"; else bad "\\input -> $status $(cat "$TMP/sec.json")"; fi

# 6. Recognition
if [ "$EXPECT_RECOGNITION" = "mock" ]; then
  png='iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAAAAACMmsGiAAAAEElEQVR4nGP4////fwZUAgCfdA/xHM5T5AAAAABJRU5ErkJggg=='
  hash=$(printf '%s' "$png" | base64 -d | sha256sum | cut -d' ' -f1)
  status=$(curl -sk -o "$TMP/rec.json" -w '%{http_code}' -H 'Content-Type: application/json' \
    --data "{\"imageHash\":\"$hash\",\"imageBase64\":\"$png\"}" "$BASE_URL/api/recognize")
  if [ "$status" = "200" ] && grep -q '"latex"' "$TMP/rec.json"; then ok "POST /api/recognize -> $(head -c 120 "$TMP/rec.json")"; else bad "POST /api/recognize -> $status $(cat "$TMP/rec.json")"; fi
fi

echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
