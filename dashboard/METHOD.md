# How a row's implied value is derived

`model_version` launch-radar-2.0, snapshot `as_of` 2026-11-14, 758 protocols. 342 carry no token;
144 are set aside by class (42 CEX, 38 Liquid Staking, 28 Bridge, 15 Canonical Bridge, 11 versioned
names, 5 wrapped or staked, 3 Liquid Restaking, 2 Restaked BTC), and 198 are scored. The other 416
already record a token: 144 have a market cap, 272 do not.

A scored row's `implied_value_usd` is the market cap the protocol would carry if it issued a token,
discounted by the probability that it issues one within two years. The functions below, all in
`dashboard/model.js`, build it from the snapshot.

## 1. size curve: fitSizeCurve, sizeCurve

Fit over the 128 protocols that trade a token and report both mcap and TVL: ordinary least squares
of ln(mcap) on ln(TVL). This snapshot's fit is a = 6.964566512435219 (printed 6.9646) and
b = 0.5222655485140031 (printed 0.5223) on n = 128. `sizeCurve(tvl)` returns
exp(a + b * ln(tvl)), the market cap a protocol of that TVL is expected to carry.

## 2. category premium: computePremiums

Residual r = ln(mcap) - (a + b * ln(tvl)) for each of the 128. Per category the median residual
is shrunk toward the global one with w = n / (n + 5) and premium = exp(w * r). A category with
fewer than five comparables takes the global premium, exp(median residual of all 128) =
1.0753039989. The premiums this snapshot produced: Lending 0.6637282634 (n = 15), Dexs
1.0978819944 (11), Yield 0.8613475648 (9), RWA 1.3210266719 (9), CEX 1.9985911160 (9), Liquid
Staking 0.5256977253 (9), Canonical Bridge 2.0386686250 (8), Basis Trading 1.4251725293 (7),
Bridge 1.2832396997 (6). Thinner categories take 1.0753039989.

## 3. growth: growthMultiplier, forwardTVL

`growthMultiplier(change_7d)` is 1 + clamp(change_7d, -20, +20) / 100; a null change counts as 0.
`forwardTVL` multiplies TVL by it, and the curve is evaluated on that forward TVL.

## 4. maturity: maturityFactor

0.85 + 0.15 * min(age_years, 3) / 3, with age_years the days from `as_of` to `listed_at` over
365.25. A protocol with no listing date prices at 1.0, and so does any protocol three years or
older.

## 5. launch odds: computeLaunchOdds, launchOdds

`computeLaunchOdds` counts, per category, the protocols that record a token (`gecko_id` or `symbol`
set) and divides by the years those protocols have been tracked: lambda = count / summed years.
Across all 758 that global lambda is 0.5018628617. `launchOdds` shrinks the category lambda toward
it in log space with w = peers / (peers + 5), then odds = clamp(1 - exp(-lambda * 2), 0.02, 0.92),
years_to_launch = 1 / lambda. The lambdas this snapshot's rows carry: Lending 0.460228
(59 peers), Dexs 0.561065 (73), Yield 0.605211 (23), RWA 0.462574 (17), Basis Trading 0.604998
(13).

The probability that multiplies the value is `oddsFor` in `lib/evidence.ts`, a logistic on the two
features the folds kept, age and family (the category premium): logit =
0.2115 + 0.7114 * z(age) - 0.1996 * z(family) over 758 rows whose base rate is 0.5488, on a median
no-token age of 1.854 years, converted to the two-year horizon (scale 2 / 1.854), clamped
0.02-0.92. The hazard lambda is the independent check on the same row: 1 - exp(-2 * lambda) against
that logistic.

## 6. the row's value: rangeBounds, impliedValue

value_if_launch = sizeCurve(forward TVL) * premium * maturity. `impliedValue` multiplies that by
the odds, then clamps and says so on the row: nothing above $1.5B (IMPLIES_MAX), nothing above 4x
the protocol's own TVL (TVL_MULT_CAP), floor at $1.
`rangeBounds(implied, residuals, qLo, qHi)` returns implied * exp(percentile(residuals, q)) for
each end. The quantiles this snapshot fitted are 0.0643, 0.3111, 1.0753, 4.1101 and 8.4838 at
p10/p25/p50/p75/p90.

## Which rows are which

`isPreToken` means mcap, `gecko_id` and `symbol` are all null. A protocol recording either
identifier is treated as already trading, never scored, and instead feeds the curve if it has a
market cap (144 of them) or is only counted if it has none (272). Status comes from the snapshot's
`floor_usd` of 50,000,000 and its 40-slug watchlist: on it prints `watchlist`, else TVL at or above
50,000,000 prints `off-list`, below that `below-floor` (40, 20 and 138 rows).

## Validation this entry ships

Over the 128 comparables: 128 blind folds, each comparable held out in turn, and 77 rolling-origin
windows. Log-miss on the value ladder is curve alone 1.5959 fold / 1.7705 window, plus premium
1.5921 / 1.7539, plus growth 1.5973 / 1.7630, plus maturity 1.5965 / 1.7685; percentage miss runs
0.8517, 0.8423, 0.8422, 0.8384 by fold. All three extra terms are kept.

Two scrambled controls: handing every comparable the next one's category lifts the fold miss to
1.6146 and the window miss to 1.8531, against 1.5970 and 1.7539 kept; scrambling the seven-day
change gives 1.5898 and 1.7670, no better than keeping it, and the ledger records it.

Odds ladder, Brier: base rate 0.24827 fold / 0.26473 window, plus age 0.22173 / 0.22806, plus
family 0.22098 / 0.22599, while permuted age scores 0.2595 against 0.2210. Size, growth and chain
count were tested and dropped (0.24817, 0.22184, 0.22237).

The evidence fold bands put 50% inside P25-P75 (band_p25 0.5) and 78.91% inside P10-P90
(band_p90 0.7891), on the fold split. The held-out split of the same question, and what its coverage
says, are measured below.

## Three worked examples, from out/board.json

**steakhouse-financial**, Risk Curators, watchlist, verdict MARGINAL. TVL 2,753,981,495, seven-day
change -2.1935%, so the multiplier is 0.978065 and the forward TVL 2,693,572,910.907. ln
21.714134, times b 11.340544, plus a 18.305111, exp 89,085,826.804. Risk Curators has
one comparable, so the premium is the global 1.0753039989; age 543 days is 1.486653 years, so
maturity is 0.85 + 0.15 * 1.486653 / 3 = 0.924333. 89,085,826.804 * 1.0753039989 * 0.924333
= 88,545,841, and 88,545,841 * 0.529266044 = the printed 46,864,307.

**plume-vaults**, RWA, watchlist, verdict FARM. TVL 211,537,977, change -3.081%, multiplier
0.969190, forward TVL 205,020,491.929, ln 19.138620, times b 9.995442, plus a 16.960009, exp
23,208,024.069. RWA premium 1.3210266719 on 9 comparables, age 749 days is 2.050650 years, maturity
0.85 + 0.15 * 2.050650 / 3 = 0.952533. 23,208,024.069 * 1.3210266719 * 0.952533 = 29,203,141, and
29,203,141 * 0.589607399 = the printed 17,218,388.

**flux-finance**, Lending, below-floor, verdict SKIP. TVL 43,614,505, change -0.0568%, multiplier
0.999432, forward TVL 43,589,731.961, ln 17.590332, times b 9.186824, plus a 16.151391, exp
10,338,558.367. Lending premium 0.6637282634 on 15 comparables, age 1,368 days is 3.745380 years,
so maturity sits at its 1.0 cap. 10,338,558.367 * 0.6637282634 * 1 = 6,861,993, and
6,861,993 * 0.809519042 = the printed 5,554,914.

The bands those rows print in out/data.js, P25 to P75: steakhouse-financial 14,578,325 to
192,614,807, plume-vaults 5,356,214 to 70,768,493, flux-finance 1,727,996 to 22,830,992.

## The farm plan

A plan is three steps, each a sentence carrying the venue, the cost and the time. The venue is the
cheapest chain the protocol touches, gas per transaction from a static table (Solana 0.02, Base
0.05). The cost is the deposit tier, 1,000, 3,100 or 10,000 against drop shares 0.035, 0.07, 0.14,
plus gas over 18 transactions, six to set up and twelve weekly touches, plus the exit. The time is
minutes per step over a 90-day hold, with a review date from the days-to-launch the hazard
implies. The expected share is deposit / (TVL + deposit), the airdrop is drop share *
implied value * share, fees are gas * 18, and net EV is airdrop minus fees: plume-vaults at the
1,000 tier expects $5.70 and nets $5.34 over $0.36 of gas.

## What the model measured on itself

Every figure below is printed into `out/data.js`; none of it is a forecast the entry did not test.

**Out-of-sample miss: `oos_curve_miss` 0.9019 against `oos_flat_miss` 0.9878, `oos_ratio` 0.913.**
The 128 comparables are sorted by slug and every fourth is held out (32 rows); the power law is
refit by OLS on the other 96, and each held-out cap is predicted from its own TVL alone, with no
premium, growth, maturity or odds term. `oos_curve_miss` is the median |predicted / actual - 1| over
those 32 rows, so the typical held-out cap is missed by about 90%. The flat baseline is the same 32
rows with the curve replaced by one number -- the median mcap/TVL multiple of the 96 training rows,
applied to each held-out TVL -- and its median miss is 0.9878. `oos_ratio` is 0.9019 / 0.9878 =
0.913. That ratio is the entry's actual claim, and it is a small one: the curve misses 9% less than
a flat multiple fitted on the same rows. It shows ln(TVL) carries information a constant multiple
does not; it does not show the curve is accurate.

**In-sample miss: `curve_ape` 0.8478 against `flat_ape` 0.9011.** The same two statistics over all
128, with the fit and the error measured on the same rows. 0.8478 is optimistic by construction --
it is 0.054 better than the held-out 0.9019 -- so 0.9019, not 0.8478, is the number to quote as
this model's accuracy. The pair is on the page because the spacing between the two is the size of
the fit's self-favour.

**Interval coverage: `range_p25_coverage` 0.375, `range_p90_coverage` 0.625.** The printed bands are
`implied * exp(residual quantile)`, so P25-P75 is meant to hold half the caps and P10-P90 eight in
ten. On the same 32 held-out rows 12 land inside P25-P75 (0.375) and 20 inside P10-P90 (0.625): both
below nominal, the 80% band badly so. This is the weakest figure the entry ships, and it says the
bands are too tight out of sample -- read `implied_low_p25` to `implied_high_p75` as a narrow spread
around the estimate, not as a 50% interval and never as a floor. The evidence folds' own band check,
on a different split, reports `band_p25` 0.5 and `band_p90` 0.7891, near nominal; the two splits
disagree, and where they do the entry reports the worse one.

**What none of this shows.** One snapshot, one deterministic split (every fourth by slug, not a
repeated random one), 32 held-out rows; the miss is a factor of about two, not a price; the target is
an existing token's market cap, so no protocol's real launch has yet been observed; and the held-out
test exercises the size curve alone, while the premium, maturity and odds terms that move a row most
are judged only by the blind folds above. Nothing here validates the farm plans or their expected
value.

## How a protocol with a token is kept out

Two gates, in this order.

The token gate: `isPreToken` means mcap, `gecko_id` and `symbol` are all null, and a protocol
recording any of the three is treated as already trading and never scored. 416 of the 758 do.
`with_token_with_cap` 144 have a market cap and feed the curve as comparables; `with_token_no_cap`
272 have none and are counted only in the launch-rate hazard.

The class gate comes second, and only ever sees the 342 protocols with no token at all:
`setaside_count` 144 are set aside by class and the remaining `candidates_count` 198 become rows,
which is `board_size` 198. `setaside_breakdown`, and why each class is out:

| class | rows | why it is set aside |
| --- | --- | --- |
| CEX | 42 | TVL is customer custody, not an asset the exchange's token is priced off |
| Liquid Staking | 38 | TVL is staked ETH behind a derivative, already counted in the underlying |
| Bridge | 28 | TVL is escrowed or in-flight collateral, moved between chains rather than put to work |
| Canonical Bridge | 15 | the same, and the deposit is the chain's own liquidity, so its cap would price the chain twice |
| versioned | 11 | the name ends in a version suffix (`V2`, `V3`, `1.0`), so it is a second row of a protocol already in the set |
| wrapped/staked | 5 | the name matches `wrapped`, `staked` or `staking`: a wrapper of another protocol's claim |
| Liquid Restaking | 3 | TVL is collateral restaked through a third party, counted at the underlying |
| Restaked BTC | 2 | BTC restaked elsewhere; the BTC is already counted as BTC |

Order matters, and the classes are not a second chance at the token gate. `OKX` is excluded by the
token gate and never reaches the class test, so the 42 CEX rows are tokenless exchanges only. The
198 rows are the protocols with no token that also survive the class list.

Where a row sits is a separate decision from whether it is scored: the snapshot's `floor_usd`
50,000,000 and its 40-slug watchlist sort the 198 into `watchlist_size` 40, `off_list_size` 20 (not
watched, TVL at or above the floor) and `below_floor_size` 138 (TVL under it). 40 + 20 + 138 = 198.
A below-floor row is still ranked and still carries a verdict; the floor orders the page, it does
not remove anything from it.

## The decision rule

`verdict(netEv, airdrop, fees)` is applied to every scored row at the first deposit tier ($1,000)
and the middle drop share (0.07) -- the three numbers the row's `net_ev_usd` and its first
`farm_table` entry carry. share = 1,000 / (TVL + 1,000), airdrop = 0.07 * implied * share, fees =
gas * 18 (six setup transactions plus twelve weekly touches), net EV = airdrop - fees.
`dashboard/app.js` prints the same rule as the definition of the Net EV column.

- **FARM**, `farm_count` 71: net EV >= $5 **and** airdrop >= 2 * fees.
- **MARGINAL**, `marginal_count` 64: net EV > 0 but not FARM.
- **SKIP**, `skip_count` 63: net EV <= 0.

71 + 64 + 63 = 198 = `board_size`. Both clauses of FARM bind on this snapshot: 13 rows clear $5 and
are still MARGINAL because the airdrop is under twice the gas -- `liminal-basis`, for one, airdrops
$14.2219 against $9.00 of fees (0.5 gas * 18), a ratio of 1.58. The lowest FARM row nets $5.18, the
highest MARGINAL $8.23, the highest SKIP -$0.01.

What each verdict tells a reader:

- **FARM** -- at $1,000 locked against a 7% drop, the expected airdrop clears $5 after every gas
  payment, and would still clear the gas if the drop came in at half the assumed size. Gas at risk
  runs $0.36 to $9.00. The plan on the row is worth running.
- **MARGINAL** -- positive but under $5 over a 90-day hold on $1,000: worth it only if you already
  use the protocol, want the points, or are running it as one wallet of several.
- **SKIP** -- the 7% share does not cover 18 transactions of gas. The row keeps its rank and its
  implied value; it is skipped as a farm, not as a ranking.

## Three more worked examples

**OKX**, CEX, kept out at the token gate. `out/data.js` carries it twice, as one of the 24 `live`
protocols and as one of the 128 comparables: TVL 26,324,198,228, mcap_usd 1,969,858,392, listed
2022-11-11. 1,969,858,392 / 26,324,198,228 = 0.0748 -- its token already trades at seven cents of cap
per dollar of TVL. The deciding figure is that non-null mcap: it makes OKX one of the 144
`with_token_with_cap`, so it is never a row, and its TVL reaches the curve only as a fitting point.
CEX is also a set-aside class of 42, but that list only ever sees tokenless protocols.

**mezzanine**, Yield, below-floor, verdict FARM, rank 198. TVL 5,851,280 is under the 50,000,000
floor, so it prints `below-floor` -- one of the 138 -- and still ranks last of 198. Change +18.5975%,
multiplier 1.185975, forward TVL 6,939,471.798, ln 15.752736, times b 8.227111, plus a 15.191678,
exp 3,959,696.484, the printed `size_curve_usd` 3,959,696. Yield premium 0.8613475648 on 9
comparables, age 18 days is 0.049281 years, maturity 0.85 + 0.15 * 0.049281 / 3 = 0.852464, so
3,959,696.484 * 0.8613475648 * 0.852464 = 2,907,478, and 2,907,478 * 0.228991587 (printed odds
0.229) = the printed 665,788. FARM follows: share 1,000 / 5,852,280, airdrop $7.9636, fees $0.36
(Solana gas 0.02 * 18), net EV $7.6036, which clears $5 and clears twice the gas. Rank and verdict
are independent -- the first row of the board is a MARGINAL and its last is a FARM.

**infinifi**, Yield, watchlist, verdict MARGINAL. TVL 70,716,524, change -3.2771%, multiplier
0.967229, forward TVL 68,399,072.792, ln 18.040870, times b 9.422125, plus a 16.386691, exp
13,081,260.766, the printed `size_curve_usd` 13,081,261. Yield premium 0.8613475648, age 535 days is
1.464750 years, maturity 0.85 + 0.15 * 1.464750 / 3 = 0.923238 (printed 0.9232), so
13,081,260.766 * 0.8613475648 * 0.923238 = 10,402,590, and 10,402,590 * 0.5519616 = the printed
5,741,830. It is MARGINAL on one clause: share 1,000 / 70,717,524, airdrop $5.6836, fees $0.90 (Base
gas 0.05 * 18), net EV $4.7836. The airdrop does clear twice the gas; the net misses $5 by $0.22.


## Two plans, exactly as the board carries them

`out/board.json` keeps each row's `farm_steps` as an array of sentences, and `renderDetail()` in
`dashboard/app.js` prints them as an `<ol>`, one `<li>` per element, nothing added or dropped. Both
blocks below are those arrays copied unchanged, and byte-identical to the same rows in `out/data.js`.
Each plan is **seven** steps, and every step states its own cost and its own time. §"The farm plan"
above prices a plan from three quantities (deposit, drop share, gas) that the steps restate; the
steps are seven, not three.

**`plume-vaults`** — implied value 17218388 (`$17.22M`), net EV 5.34 (prints `$5`), verdict **FARM**, rank 10, TVL 211537977.

1. Set up a dedicated burner wallet on Solana for Plume Vaults. Fund it with at least $1001 to cover the deposit and all gas. Cost: ~$0 in initial gas. Time: 10 minutes.
2. Connect your wallet to Plume Vaults on Solana. The protocol has $212M TVL and is pre-token. Deposit $1000 USDC into the deepest pool or highest-liquidity position. Cost: $1000 locked + ~$0.02 gas. Time: 15 minutes.
3. Repeat one qualifying action weekly for 12 weeks: supply/borrow, swap, or provide liquidity. On Solana, each touch costs ~$0.02 gas. Cost: ~$0.24 total gas over 12 weeks. Time: ~5 minutes per week.
4. Keep the position open for at least 90 days. The longer the position, the more snapshot rounds capture the activity. If TVL drops below $148,076,584, consider withdrawing to avoid rug risk. Cost: opportunity cost on $1000 deposit. Time: 90 days.
5. Review Plume Vaults at 197 days for any token announcement or points program launch. The estimated time to launch is 2 years based on category peers. Cost: free research. Time: 30 minutes.
6. Exit when: (a) Plume Vaults announces its token launch or TGE date, (b) TVL falls below 70% of the snapshot value ($148,076,584), or (c) the protocol pauses deposits. Claim any rewards only from links on Plume Vaults's official channels. Cost: ~$0.06 for exit transactions. Time: 15 minutes.
7. At-risk amount: $0.36 in gas. Expected airdrop share: ~$5.70 (net EV ~$5.34). This is a model estimate, not a guarantee.

**`chain-fusion`** — implied value 4953861 (`$4.95M`), net EV 8.23 (prints `$8`), verdict **MARGINAL**, rank 58, TVL 20121715.

1. Set up a dedicated burner wallet on Bitcoin for Chain Fusion. Fund it with at least $1009 to cover the deposit and all gas. Cost: ~$10 in initial gas. Time: 10 minutes.
2. Connect your wallet to Chain Fusion on Bitcoin. TVL is $20.1M, making this a high-share position relative to pool size. Deposit $1000 USDC into the deepest pool or highest-liquidity position. Cost: $1000 locked + ~$0.50 gas. Time: 15 minutes.
3. Repeat one qualifying action weekly for 12 weeks: supply/borrow, swap, or provide liquidity. On Bitcoin, each touch costs ~$0.50 gas. Cost: ~$6.00 total gas over 12 weeks. Time: ~5 minutes per week.
4. Keep the position open for at least 60 days. The longer the position, the more snapshot rounds capture the activity. If TVL drops below $14,085,201, consider withdrawing to avoid rug risk. Cost: opportunity cost on $1000 deposit. Time: 60 days.
5. Review Chain Fusion at 202 days for any token announcement or points program launch. The estimated time to launch is 2 years based on category peers. Cost: free research. Time: 30 minutes.
6. Exit when: (a) Chain Fusion announces its token launch or TGE date, (b) TVL falls below 70% of the snapshot value ($14,085,201), or (c) the protocol pauses deposits. Claim any rewards only from links on Chain Fusion's official channels. Cost: ~$1.50 for exit transactions. Time: 15 minutes.
7. Net EV is positive but marginal ($8.23). At-risk: $9.00 in gas. Only proceed if the protocol has a strong track record.

It is the highest MARGINAL on the board, and the proof that FARM's second clause binds: net EV $8.23
clears $5, but a $1,000 / 7% airdrop of $17.23 against $9.00 of fees is 1.91x, under the 2x asked for.


## What the three screenshots show

**`1-board.jpg`** — the unfiltered board, `init()` with no query params. Six cards from
`renderKPI()`: `198` Ranked (`40 watchlist · 20 off list · 138 below floor`), `$1.07B` Implied value
in view (`median $3.33M · range $14.58M–$192.61M on rank 1`), two blind scores, `FARM 71` (`MARGINAL
64 · SKIP 63`). Then `renderCohort()`'s bar over 758 protocols, `renderEvidence()`'s two ladders and
six claims, the tabs, and `renderTable()` from rank 1 with its countline `198 of 198 rows · $1.07B
implied in view · sorted by # ascending`. NET EV reads `$1` because that row holds $0.83 and `fmt`
rounds whole dollars under $1,000; `netPerHour` divides by `HOURS=12`, so NET/H reads `$0`.

**`2-detail.jpg`** — `?mode=detail&slug=plume-vaults`: `openDetail()` into `renderDetail()`, on the
FARM row quoted above. `.d-head` gives rank 10, RWA, five chains, range rank, verdict chip.
`.d-barbox` sizes four bars from the p10/p25/p75/p90 fields; `.d-value` prints `$17.22M` over `P10
$1.11M · P25 $5.36M · P75 $70.77M · P90 $146.08M`. `.d-made` holds the eight terms that build it,
among them size curve $23.21M off forward TVL $205.02M, category premium 1.321x from 9 peers,
maturity 0.95x over 749 days, value if it launches $29.20M, odds 59.0% (peer lam 0.463/y over 17).
Then comparables, the farm table (Solana at $0.02/tx over 18 transactions, deposits
$1,000/$3,100/$10,000), and `Farm plan — 7 steps, $5 net on a $3,100 position, $0 per hour of work`
over the seven steps above. That $3,100 is a literal in `renderDetail()`, the middle deposit, not
the $1,001 step 1 asks for.

**`3-filtered.jpg`** — `?mode=filter&verdict=FARM`. `filtered()` keeps `verdict==='FARM'`, the
countline reads `71 of 198 rows · $241.99M implied in view · sorted by # ascending` (71 is
`R.farm_count`, $241.99M is those rows' `implied_value_usd` summed). First four: #10 plume-vaults,
#31 ipor-fusion, #32 ember, #36 manta-cedefi — rank 1 is MARGINAL, so the FARM set starts at rank 10.
