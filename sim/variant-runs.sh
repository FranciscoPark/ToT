#!/usr/bin/env bash
# What-if runs behind docs/BALANCE.md section "제안과 시뮬레이션". Game constants are never edited in the repo:
# each variant is a throw-away copy of the tree in a temp dir with one or two constants changed by sed.
# Usage: sim/variant-runs.sh [outdir]
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
OUT=$(cd "${1:-out}" && pwd)
C=shared/constants.ts

variant() { # name, sed-script...   (env: ONLY="a b" runs just those variants, SETS="mixed mid4 high4" picks the line-up sets)
  local name=$1; shift
  if [ -n "${ONLY:-}" ] && [[ " $ONLY " != *" $name "* ]]; then return; fi
  local dir; dir=$(mktemp -d)/tot
  mkdir -p "$dir"
  rsync -a --exclude node_modules --exclude out --exclude dist --exclude .git "$ROOT/" "$dir/"
  ln -s "$ROOT/node_modules" "$dir/node_modules"
  for expr in "$@"; do
    case $expr in validate:*) f=shared/validate.ts; e=${expr#validate:};; *) f=$C; e=$expr;; esac
    sed -i.bak -E "$e" "$dir/$f"
  done
  rm -f "$dir"/shared/*.bak
  diff -r "$ROOT/shared" "$dir/shared" | grep '^[<>]' >&2 || true
  echo "== variant $name" >&2
  if [ -n "${LADDER:-}" ]; then
    # Handicap what-ifs: A (1.6 pieces/s, 10% mistakes) against weaker B, with the variant's handicap values.
    for b in 1.3:0.1 1.0:0.1 1.6:0.2; do
      for h in "none:1.6:0.1,$b" "r75:1.6:0.1,$b+r75" "s75:1.6:0.1+s75,$b" "r50:1.6:0.1,$b+r" "both75:1.6:0.1+s75,$b+r75"; do
        (cd "$dir" && node scripts/sim.mjs run --server real --jobs 3 --seeds 60 --lineup "${h#*:}" --out "$OUT/var-$name-${b/:/_}-${h%%:*}.json" >/dev/null 2>&1) || echo "   violations/error (${h%%:*} $b)" >&2
      done
    done
  else
    for set in ${SETS:-mixed mid4 high4}; do
      case $set in
        mixed) args="--seeds 100" ;;
        mid4)  args="--seeds 60 --skills mid --players 4" ;;
        high4) args="--seeds 40 --skills high --players 4" ;;
      esac
      (cd "$dir" && node scripts/sim.mjs run --server real --jobs 3 $args --out "$OUT/var-$name-$set.json" >/dev/null 2>&1) || echo "   violations/error ($set)" >&2
    done
  fi
  rm -rf "$(dirname "$dir")"
}

variant base
variant atk-lite   's/^export const ATTACK_TABLE = .*/export const ATTACK_TABLE = [0, 0, 1, 1, 3] as const;/'
variant cap4       's/^export const GARBAGE_CAP_PER_LOCK = 8;/export const GARBAGE_CAP_PER_LOCK = 4;/'
variant sd180      's/^export const SUDDEN_DEATH_START_MS = .*/export const SUDDEN_DEATH_START_MS = 180_000;/'
variant sd-step45  's/^export const SUDDEN_DEATH_STEP_MS = .*/export const SUDDEN_DEATH_STEP_MS = 45_000;/'
variant atk-low2   's/^export const ATTACK_TABLE = .*/export const ATTACK_TABLE = [0, 0, 1, 1, 2] as const;/' 's/^export const B2B_BONUS = .*/export const B2B_BONUS = 0;/'
variant sd90       's/^export const SUDDEN_DEATH_START_MS = .*/export const SUDDEN_DEATH_START_MS = 90_000;/'
variant cap4-sd180 's/^export const GARBAGE_CAP_PER_LOCK = 8;/export const GARBAGE_CAP_PER_LOCK = 4;/' 's/^export const SUDDEN_DEATH_START_MS = .*/export const SUDDEN_DEATH_START_MS = 180_000;/'
variant lite-sd180 's/^export const ATTACK_TABLE = .*/export const ATTACK_TABLE = [0, 0, 1, 1, 3] as const;/' 's/^export const SUDDEN_DEATH_START_MS = .*/export const SUDDEN_DEATH_START_MS = 180_000;/'
# A 75% handicap step next to 50% (validate.ts only accepts 1 and 0.5 today).
LADDER=1 variant hcp75 'validate:s/v\.send === 0\.5\)/v.send === 0.5 || v.send === 0.75)/' 'validate:s/v\.receive === 0\.5\)/v.receive === 0.5 || v.receive === 0.75)/'
