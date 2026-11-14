# Token Launch Radar

The radar estimates implied protocol value from snapshot data. Version two derives a market-cap-to-TVL multiplier for each category, removes extreme ratios before taking the category median, then shrinks that estimate toward the overall median. It also accounts for recent TVL change, protocol age, chain breadth, and token status.

The token status screen flags likely-trading products using category and name signals for stablecoins, wrapped or staked assets, exchanges, and chains. Flagged projects remain visible on the board with a reduced status factor and a reason explaining the signal.

Each board entry includes a seven-step farming plan tailored to the protocol category, primary chain, TVL tier, and age. The plan describes wallet setup, the main action, recurring activity, holding period, post-launch decisions, risks, and record keeping, with fee, time, and holding totals derived from the stated assumptions.

The dashboard reads the generated data file for the ranked board, category calibration, watchlist coverage, and the largest live-token market caps. The board and dashboard assets are written to the selected output folder when the program runs.
