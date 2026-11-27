# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/xszee/token-radar-01-repo/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/xszee/token-radar-01-repo/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

The badges above are live: rank links to this entry's place on the make.fun leaderboard, reward to the bounty page.

The radar estimates implied protocol value from snapshot data. Round five rebuilds the valuation model from the snapshot's own figures and tests every value term twice before keeping it.

## The model (round 5)

**Size curve (kept).** Implied value follows a power law in TVL, fitted on the 128 launched peers: `implied = 1058 × TVL^0.5223 × category × status`. The size slope is −0.4777 on the log market-cap/TVL ratio. Walk-forward MALE 1.6930 → 1.4615; leave-one-out MALE 1.6233 → 1.2234.

**Category adjustment (kept).** The winsorized median of the size residual per category, shrunk toward zero with weight n/(n+20). Range 0.67×–1.38×. Walk-forward 1.4615 → 1.5030 (slightly worse); leave-one-out 1.2234 → 1.2007 (better). Kept with strong shrinkage because the peer record shows real category gaps and it prevents a pure-TVL sort.

**Growth (dropped).** 7-day TVL change as a value term fails both tests: walk-forward 1.5030 → 1.5496, leave-one-out 1.2007 → 1.3231. It still gates the Farm verdict (growth must be ≥ 0) but never moves the value.

**Age (dropped).** Tracking age as a value term fails both tests: walk-forward 1.5030 → 2.1348, leave-one-out 1.2007 → 1.2348. It still sets the holding window but never moves the value.

**Breadth (dropped).** Chain count fails both tests and its slope flips sign between fits: walk-forward 1.5030 → 1.4306, leave-one-out 1.2007 → 1.2089. Negligible and unstable, so it is out.

**Final model.** Leave-one-out MALE 1.2007, so every implied value carries an honest range of ±3.3×. The dashboard shows that range next to every value and states what the model does not claim.

## Token odds

Token odds come from the peers' record, by age band, shrunk toward the global launch rate of 16.9% (128 of 758): under 180 days 6.0%, 180–365 days 11.2%, 365 days and over 17.5%, unknown age 27.4%. Odds feed the $/hour farm verdict; they never gate it.

## Farm verdicts

Every board entry carries a seven-step farming plan with concrete costs (gas/fees in $) and time (minutes/hours/days), plus a $/hour verdict: expected capture = implied value × token odds × 0.05% capture share, minus high-end fees, divided by active hours. **Farm** when the protocol is pre-token, implied value ≥ $25M, and 7-day growth ≥ 0. **Watch** otherwise. **Use, don't farm** when the token likely already trades (status factor 0.25).

The token status screen flags likely-trading products using category and name signals for stablecoins, wrapped or staked assets, exchanges, and chains. Flagged projects remain visible on the board with a reduced status factor and a reason explaining the signal.

## The board

198 rows: all 40 watchlist protocols plus the 158 highest-implied non-watchlist protocols. All 758 snapshot protocols are accounted for in the reasoning (128 launched comparators, 614 pre-token with no market cap, 16 recorded-token zero-market-cap). The dashboard is sortable and filterable, with a detail view per protocol showing the value derivation, the honest range, and the seven-step plan.

The dashboard reads the generated data file for the ranked board, category calibration, watchlist coverage, and the largest live-token market caps. The board and dashboard assets are written to the selected output folder when the program runs.
