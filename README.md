# pre-token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/rivaly07/pre-token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/rivaly07/pre-token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Ranks the 198 pre-token protocols in the token-radar-01 snapshot by implied value, using a power-law size curve fitted on the snapshot's own comparables and hazard-based launch odds, with a per-row farm plan across three deposits and three drop shares.

## What it does

The snapshot holds 758 protocols. Only 198 are honest candidates:

| Cohort | Count | Why |
|---|---|---|
| Candidates ranked | **198** | no token, no cap, not a derivative |
| Set aside: CEX | 42 | exchange product, not a protocol |
| Set aside: Liquid Staking | 38 | derivative of a base asset |
| Set aside: Bridge | 28 | infrastructure, not a launch candidate |
| Set aside: Canonical Bridge | 15 | same |
| Set aside: versioned name | 11 | `V2`/`2.0` — a version, not a new protocol |
| Set aside: wrapped/staked | 5 | derivative by name |
| Set aside: Liquid Restaking | 3 | derivative |
| Set aside: Restaked BTC | 2 | derivative |
| With token + cap | 144 | already trading, shown separately |
| Token records, no cap | 272 | unknown size, excluded from the fit |

The old failure mode was ranking `Binance CEX` first at a $9.98B implied value. A CEX is excluded by the snapshot's own rules, so it cannot be a launch candidate at all.

## The model

```
mcap ≈ exp(6.9646) × TVL^0.5223          fitted on 128 comparables with a token and a cap
premium = category median residual       shrunk w = n/(n+5) toward the snapshot-wide 1.0753
growth  = 1 + clamp(Δ7d − category Δ7d, ±20%)/100
maturity = 0.85 + 0.15 × min(age,3)/3    1.0 when the listing date is not tracked
value_if_launch = curve × premium × growth × maturity
odds    = 1 − exp(−exp(β·x)·2y)          β on [age, family premium], fitted on 758 protocols
implied = value_if_launch × odds
```

Growth is measured against the protocol's own category, so a lending protocol down 3% in a week where
its peers are down 8% is not counted as shrinking.

## Out-of-sample evidence

Both halves of the model are re-fitted inside blind folds and each term is kept or dropped on what the
folds say — no term is carried because it sounds right.

| Value term | leave-one-out | walk-forward | verdict |
|---|---|---|---|
| size curve | 1.596 | 1.771 | baseline |
| + category premium | **1.592** | **1.754** | kept |
| + 7-day growth | 1.597 | 1.763 | kept, within 0.4% |
| + maturity (age) | 1.597 | 1.769 | kept, within 0.3% |
| control: another protocol's category | 1.615 | 1.853 | it must *not* help — it does not |
| control: another protocol's growth | 1.590 | 1.767 | growth carries ~no signal, and this is printed rather than hidden |

Loss is mean absolute log error of the predicted cap over the held-out comparables; 1.0 = a factor of *e*.

| Odds feature, added in order | Brier LOO | Brier WF | verdict |
|---|---|---|---|
| base rate (0.549) | 0.2483 | 0.2647 | baseline |
| + ln TVL | 0.2482 | 0.2639 | dropped |
| + age with no token | **0.2217** | **0.2281** | kept |
| + 7-day growth | 0.2218 | 0.2276 | dropped |
| + chain count | 0.2224 | 0.2280 | dropped |
| + family premium | **0.2210** | **0.2260** | kept |

Final weights on standardised features: age 0.71, family premium −0.20. A permuted-age control scores
0.2595, so the two kept features earn their place.

Calibration on held-out caps: **50% inside P25–P75 and 79% inside P10–P90** (nominal 50% and 80%).
P25 is ×0.311 and P75 is ×4.110 of the point estimate — the board shows that width instead of hiding it.

Guards, asserted in code: no row exceeds 4× its own TVL, nothing above $1.5B, ranks 1..198 non-increasing.

## Farm plan

Every row gets 7 steps generated from its own numbers — chain and why, deposit, onboarding, 12 separate weekly touches, a review date from `1/λ`, an exit rule on TVL, and a closing line with at-risk capital, fees and expected airdrop. Heuristic EV across 3 deposits × 3 drop shares with per-chain gas: Solana $0.02, Base $0.05, Arbitrum $0.10, Optimism/Polygon $0.30, Ethereum $3.00.

Verdict split: **FARM 71**, MARGINAL 64, SKIP 63 over $1.07B of implied value in view.


Deterministic: two runs produce byte-identical `board.json` (`1a98ba05…`).

## Layout

```
lib/model.ts      classification, size curve, premium, odds, farm plan
lib/evidence.ts   blind folds, the two ladders, and the claims the page prints
main.ts           wiring and output
dashboard/        3 files, 33 KB, zero network addresses
screenshots/      3 frames: board, detail view, FARM filter
```

Dashboard: KPI strip, the two evidence tables with kept/dropped/control marks, a claims ledger computed at build time, cohort accounting, sortable table with filters and search, and a per-protocol detail panel with its own arithmetic. Renders offline.

## Limits

- Odds are a hazard estimate, not a promise. A protocol with 89% odds can still never launch.
- The comparables are TVL-matched, not sector-matched at small n; categories with fewer than 5 comparable use the global premium.
- Farm EV is a heuristic with assumed drop share, not a forecast.
- Not investment advice.

MIT.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out1 node main.ts --input input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
