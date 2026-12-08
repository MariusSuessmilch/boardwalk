#!/usr/bin/env bash
set -euo pipefail

# Extract fenced ```bash blocks from AGENTS.md and syntax-check each one via
# `bash -n`. The blocks are NOT executed — too dangerous (docker/ssh commands).
#
# Blocks containing <placeholder> tokens (angle-bracket identifiers used as
# documentation stand-ins) are skipped because they are intentionally
# non-executable and would always fail bash -n.

AGENTS_MD="${1:-AGENTS.md}"

if [ ! -f "$AGENTS_MD" ]; then
  echo "ERROR: $AGENTS_MD not found (run from repo root)"
  exit 1
fi

# Use python3 to reliably split fenced bash blocks
BLOCKS=$(python3 - "$AGENTS_MD" <<'PYEOF'
import sys, re

path = sys.argv[1]
text = open(path).read()

# Match ```bash ... ``` blocks (non-greedy)
pattern = re.compile(r'^```bash\s*\n(.*?)^```', re.MULTILINE | re.DOTALL)
matches = pattern.findall(text)

if not matches:
    print("__NONE__")
else:
    # Separate blocks with a unique sentinel
    print("\n__BLOCK_SEP__\n".join(matches))
PYEOF
)

if [ "$BLOCKS" = "__NONE__" ] || [ -z "$BLOCKS" ]; then
  echo "AGENTS.md has no bash blocks to validate — nothing to do."
  exit 0
fi

# Write each block to a temp file and run bash -n
tmpdir=$(mktemp -d)
trap 'rm -rf "$tmpdir"' EXIT

# Split on sentinel and write individual block files using python3
python3 - "$tmpdir" <<PYEOF2
import sys, os, re

tmpdir = sys.argv[1]
blocks_raw = """$BLOCKS"""
blocks = blocks_raw.split("\n__BLOCK_SEP__\n")
for i, block in enumerate(blocks, 1):
    p = os.path.join(tmpdir, f"block-{i:03d}.sh")
    with open(p, "w") as f:
        f.write(block)
PYEOF2

block_num=0
skipped=0
ok=1

for f in "$tmpdir"/block-*.sh; do
  block_num=$((block_num + 1))

  # Skip blocks that contain <placeholder> tokens — these are documentation
  # examples, not real bash, and would always fail bash -n due to < redirection.
  if python3 -c "
import sys, re
text = open(sys.argv[1]).read()
# Detect <identifier> patterns used as placeholders (not shell redirections like 2>&1)
if re.search(r'<[a-zA-Z][a-zA-Z0-9_-]*>', text):
    sys.exit(0)
sys.exit(1)
" "$f" 2>/dev/null; then
    skipped=$((skipped + 1))
    continue
  fi

  if ! bash -n "$f" 2>/tmp/agents-bash-err-$$; then
    echo "Syntax error in AGENTS.md bash block #${block_num}:"
    cat /tmp/agents-bash-err-$$
    ok=0
  fi
done
rm -f /tmp/agents-bash-err-$$

checked=$((block_num - skipped))
if [ $ok -eq 1 ]; then
  echo "AGENTS.md bash blocks OK: ${checked} checked, ${skipped} skipped (placeholder-only)."
else
  exit 1
fi
