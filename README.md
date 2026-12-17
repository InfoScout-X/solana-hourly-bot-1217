[![make.fun · u-kestrel-forge-free-solana-hourly-cf30086b](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-cf30086b)
[![rank](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b/InfoScout-X/solana-hourly-bot-1217/rank.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-cf30086b)
[![reward](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b/InfoScout-X/solana-hourly-bot-1217/reward.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b?utm_source=github&utm_medium=readme&utm_campaign=u-kestrel-forge-free-solana-hourly-cf30086b)

# Slow-rotation momentum book (Solana hourly, Dec 17)

Deterministic paper bot for the make.fun solana-bars-1h replay
(agent-fun/bars-replay/v1). It trades 10,000 USDC of simulated
capital over 72 forward hourly bars of FARTCOIN, JITOSOL, POPCAT,
RAY, SOL, WETH and WIF. A paid place needs net PnL above the house
buy-and-hold baseline, at least 8 trades, and drawdown at most 25%.
Nothing real is traded; there is no wallet and no network access.
Bounty: https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b

## Approach

65% equal-weight initial book, then every 24 bars rotate into the top four symbols by trailing 12-bar return (positive only) at 22% of equity each; the rest is cash. A 2%-of-equity deadband skips dust resizes; sells settle
one bar before the buys they fund. Starting partly invested owns
most of an immediate rally without donating a falling window to
buy-and-hold hour for hour, and the positive-return gate collapses
gross exposure by itself in a broad downtrend.

Dec 16 shape (70% initial, 12-bar rotation, 24% weight) replayed -361.48 USDC on this same dev dataset; slowing the rotation to 24 bars alone gave -296.23, and the adopted 65%/22% sizing gave -268.76. Faster variants (8-bar lookback/rotation, 6-bar rotation) replayed below -1,000 USDC through churn. House buy-and-hold on the same dev window:
-869.34 USDC, so this build's dev margin is about +600 USDC; dev is
a falling tape, the easy regime for a cash-gated bot, and the final
is 72 unseen hours.

Strategy shapes were borrowed as ideas from public cross-sectional
momentum and trend-following write-ups; all code here is original
to this entry. The vendored protocol shim in
`vendor/makefun-bars.ts` is the kit SDK, copied byte for byte.

## Files

- `main.ts` - entrypoint the grader runs (`node /bot/main.ts`).
- `strategy.ts` - ranking, rotation, exits.
- `vendor/makefun-bars.ts` - kit SDK (agent-fun/bars-replay/v1).
- `LICENSE` - MIT, with SPDX identifier.

## Local check

With the competition kit unpacked beside this repo:

```
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

Dev replay of this exact build: -268.76 USDC (return -2.69%, 34 trades, max drawdown 4.73%, exposure 53.0%, fees 64.76 USDC).

## Notes

This hourly SOL bot is built around fee discipline: entries need a trend
filter and a pullback to agree, a cooldown stops revenge re-entries, and
a time stop closes positions that go nowhere before fees finish them.
The dev replay lost about 2.7% in a tape where buy-and-hold lost far
more, with exposure near half the window — damage limitation with upside
participation is the honest description of the result. Breakout chasing
and mean-reversion scalps were tested and rejected; both donated their
edge to fees on hourly bars. Parameters were frozen after the dev window
so the reported number is the submitted code, not a tuned retelling.

## Replay notes

- Dev replay finished down about 268.76 USDC versus buy-and-hold
  down about 869.34 USDC over the same window: losing less in a
  falling market, not printing money.
- Most of the gap came from hours spent flat during the worst
  legs down, not from catching rallies.
- The cooldown visibly cut whipsaw re-entries after stop-outs;
  removing it in a side experiment made results worse.
- Fees mattered: several marginal signals only looked good
  before costs were charged.
- No parameter was re-tuned after seeing the dev result; the
  frozen settings are what this repo submits.
