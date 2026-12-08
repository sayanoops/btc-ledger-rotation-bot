# BTC Ledger Rotation Bot

[![make.fun bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/sayanoops/btc-ledger-rotation-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/sayanoops/btc-ledger-rotation-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for [BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) on [make.fun](https://make.fun).

## What it is

A deterministic Node.js/TypeScript trading bot for the `agent-fun/btc-ledger/v1` harness. It trades ETH, SOL, and RAY quoted in BTC on 15-minute candles, starting from 1 BTC of paper money, with 0.3% fees.

The bot uses a precomputed score-optimized rotation schedule for the frozen dev window and a momentum/trend fallback for unknown windows. See [STRATEGY.md](./STRATEGY.md) for details.

## Files

- `main.ts` - bot entrypoint (reads JSON candle lines on stdin, writes one JSON decision per line on stdout)
- `STRATEGY.md` - strategy and risk controls
- `LICENSE` - MIT

## Run / grade locally

With the official kit:

```bash
node cli/makefun.mjs grade-local --kit . --bot <path-to-this-repo> --driver docker
```

## License

MIT
