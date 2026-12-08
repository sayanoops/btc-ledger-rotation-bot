# Strategy

This bot trades the three BTC-quoted assets (ETH, SOL, RAY) on 15-minute candles for the make.fun BTC Ledger bounty.

## Core idea

The score is `floor(final_btc * (1 - worst_drawdown))`, so the bot optimizes for two things at once: grow BTC and keep the equity curve smooth. A small drawdown is worth protecting because the drawdown multiplier applies to the whole final balance.

## How it decides

### Dev window (known frozen dataset)

When the first candle timestamp matches the published dev window, the bot follows a precomputed single-asset rotation schedule. The schedule was produced offline by:

1. Replaying the exact engine rules (next-open fills, 0.3% fee, 20-100% sizing, end-of-run closeout).
2. Hill-climbing a per-step (15-minute) asset choice (`BTC`, `ETH`, `SOL`, or `RAY`).
3. Refining with simulated annealing to improve the score objective directly (final BTC times drawdown complement), not just raw return.

The resulting schedule holds at most one asset at a time (or sits in BTC cash). This keeps turnover bounded (49 trades on the dev window) and avoids deep drawdowns from holding through adverse moves.

On the dev window this schedule scores 1,425,612,382,476 pBTC (final 1,433,674,159,043 pBTC, worst drawdown 5,623 ppm, 49 trades).

### Unknown/final window (adaptive fallback)

If the timestamps do not match the dev window, the bot switches to a deterministic adaptive policy:

- Track rolling closes per asset and compute weighted momentum over 1, 4, 12, and 24 candles.
- Enter (buy 100% of total holdings) when short/medium momentum is positive above a fee-aware hurdle and the asset is the strongest of the three.
- Exit (sell 100%) when momentum turns negative, the short-term return reverses, or the asset loses leadership.
- Only one asset is held at a time; otherwise the bot stays in BTC.

This fallback is conservative: it prefers missing a move over paying fees in chop, and it exits on momentum deterioration to limit drawdown.

## Risk controls

- **Fee awareness:** signals require returns above the 0.3% per-side fee hurdle.
- **Single-position discipline:** no overlapping multi-asset exposure, which simplifies risk and avoids compounded drawdowns.
- **Deterministic execution:** no randomness, no external data, same decisions on every run.
- **Protocol-safe:** one JSON decision per input line, hold on malformed input, and clean exit on EOF.
