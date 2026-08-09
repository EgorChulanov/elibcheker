#!/usr/bin/env bash
# Собирает zip для загрузки в Chrome Web Store.
# Дев-файлы (превью, тесты, инструменты) в архив не попадают.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION=$(node -p "require('./manifest.json').version")
OUT="dist/proverka-citirovaniy-v${VERSION}.zip"

python3 tools/make-icons.py >/dev/null
node test/smoke.js >/dev/null || { echo "Тесты не прошли — сборка остановлена."; exit 1; }

rm -rf dist
mkdir -p dist

zip -r -q "$OUT" \
  manifest.json \
  icons \
  src \
  -x '*/_preview*' '*/.DS_Store' '*.map'

echo "Готово: $OUT ($(du -h "$OUT" | cut -f1))"
echo
echo "Дальше — вручную, под своим Google-аккаунтом:"
echo "  1. https://chrome.google.com/webstore/devconsole (разовый взнос \$5)"
echo "  2. «Новый элемент» -> загрузить $OUT"
echo "  3. Описание и обоснование разрешений — в store/listing.md"
echo "  4. Политика конфиденциальности — опубликовать store/privacy-policy.md и дать на неё ссылку"
