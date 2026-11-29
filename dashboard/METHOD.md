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

Held-out size check with every fourth comparable dropped: median absolute ratio miss 0.9019 for
the curve against 0.9878 for a flat mcap/TVL multiple, ratio 0.913, and on that split 0.375 of
actual caps land inside the printed P25-P75 band, 0.625 inside P10-P90. In-sample mean absolute
ratio error is 0.8478 against 0.9011 flat. The evidence fold bands put 50% inside
P25-P75 (band_p25 0.5) and 78.91% inside P10-P90 (band_p90 0.7891), a different split.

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
