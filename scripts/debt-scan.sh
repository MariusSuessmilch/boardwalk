#!/usr/bin/env bash
set -euo pipefail
find . -type f \( -name '*.ts' -o -name '*.tsx' \) \
  -not -path '*/node_modules/*' \
  -not -path '*/dist/*' \
  -not -path '*/server/data/*' \
  -not -path '*/docs/*' \
  -not -path '*/workflows/*' \
  -not -path '*/.worktrees/*' \
  -exec grep -Hn -w 'TODO\|FIXME\|HACK\|XXX' {} \; | head -100 || echo "No debt markers found."
