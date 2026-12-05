[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/lxlatsdkd/btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/lxlatsdkd/btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger Bot

A trading bot for the [BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) bounty. It starts with 1 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, answering each candle line with one decision (`hold`, `buy` or `sell`, 20–100% of total holdings, 0.3% fee per trade). Scored on final BTC × (1 − worst drawdown). See [STRATEGY.md](STRATEGY.md) for how it decides.

## How it works

- **Confirmed-trend entries:** buys 25% of total holdings only when an asset's trend is confirmed on two horizons (1h return > +0.4% and 4h return > +1.5%), never into an already-extended run (12h return > +6%), never in the last 8 steps, never during a cooldown.
- **Patient exits:** sells the whole position on a stop (3% below entry, or 5% below the peak once the trade is up) or on a confirmed trend flip (1h return < −1.5% with the 4h return negative).
- **Drawdown guard:** if portfolio equity falls 2% below its running peak, it liquidates every position and stops opening new ones for 16 steps. The score multiplies final BTC by (1 − drawdown), so capping the drawdown is worth as much as chasing gains.
- **Own ledger:** it mirrors the harness exactly (fills at the next candle's open, 0.3% fee, exact integer math with BigInt), so it always knows its balance, positions and equity.
- **Deterministic:** no randomness, no clock; the same candles always give the same decisions. Two runs reproduce byte for byte.

## Run

```sh
node main.ts
```

Reads candle lines on stdin, writes one decision line per line on stdout, exits at EOF. Plain TypeScript in one file; Node 22 runs it as-is, no dependencies, no network.

## Practice window

Scores **1,025,853,431,142 pBTC (1.025853 BTC)** on the kit's practice window (Dec 1–4, 2026): final BTC 1.042364, worst drawdown 1.58%, 8 trades (ETH 1, SOL 1, RAY 6), 0 of 864 decisions rejected. Verified with the kit's own grader (`grade-local --driver process`, L1 regrade reproduced byte for byte). The house momentum baseline scores 0.620796 on the same window.

## License

MIT
