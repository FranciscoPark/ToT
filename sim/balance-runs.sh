#!/usr/bin/env bash
# The runs behind docs/BALANCE.md. Usage: sim/balance-runs.sh [outdir]   (needs `node` >= 22.18; JOBS=6 parallel processes by default; about 40 minutes on 6 cores)
# Everything runs in process on the virtual clock against the real room service (--server real).
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=${1:-out}
mkdir -p "$OUT"
run() { # name, args...
  local name=$1; shift
  echo "== $name" >&2
  node scripts/sim.mjs run --server real --jobs ${JOBS:-6} --out "$OUT/$name.json" "$@" >/dev/null 2>&1 || echo "   (exit $? : violations or error in $name)" >&2
}
# 1. The field as players would meet it: 2-6 players, random skills, 25% handicap halves, random targeting.
run baseline --seeds 200
# 2. Pools of equal skill (the plan's round/match length targets assume people of similar level).
for k in low mid high; do run pool-$k --seeds 60 --skills $k --players 4; done
# 3. Skill gap, two players.
for l in mid,mid low,mid low,high mid,high; do run gap-${l/,/-} --seeds 60 --lineup $l; done
# 4. Handicap on a gap: does it make the weaker player competitive?
run hcp-low-high-none --seeds 60 --lineup high,low
run hcp-high-send     --seeds 60 --lineup high+s,low
run hcp-low-recv      --seeds 60 --lineup high,low+r
run hcp-both          --seeds 60 --lineup high+s,low+r
run hcp-mid-high-both --seeds 60 --lineup high+s,mid+r
run hcp-low-mid-recv  --seeds 60 --lineup mid,low+r
# 4b. A finer ladder: A = 1.6 pieces/s with 10% mistakes against weaker B, each with the handicap settings.
for b in 1.3:0.1 1.0:0.1 1.6:0.2 1.6:0.3 1.0:0.25; do
  n=${b/:/_}
  run ladder-$n-none  --seeds 60 --lineup "1.6:0.1,$b"
  run ladder-$n-s     --seeds 60 --lineup "1.6:0.1+s,$b"
  run ladder-$n-r     --seeds 60 --lineup "1.6:0.1,$b+r"
  run ladder-$n-sr    --seeds 60 --lineup "1.6:0.1+s,$b+r"
done
# 5. Targeting mode, equal skill, 4 players.
for t in random retaliate manual; do run target-$t --seeds 80 --skills mid --players 4 --targeting $t; done
run target-mixed --seeds 300 --skills mid --players 4 --targeting mixed
# 6. Fault profiles (6 players).
for f in none lag lossy flaky brutal longcut; do run faults-$f --seeds 40 --players 6 --faults $f; done
# 7. Match length against the win target (4 players of equal skill).
for w in 2 4 5; do run wins-$w --seeds 60 --skills mid --players 4 --wins $w; done
for w in 2 3 4 5; do run wins-high-$w --seeds 40 --skills high --players 4 --wins $w; done
