# Strategy

## Goal

The score is `final BTC × (1 − worst drawdown)`. A 2% drawdown costs exactly as
much as a 2% gain earns, so this bot is risk-first: it only trades confirmed
trends, exits patiently, and liquidates everything the moment the portfolio
dips 2% below its peak. It would rather sit in BTC than churn.

## Entries (buy 25% of total holdings)

For each asset independently, on its candle line:

- **Trend confirmed on two horizons:** 1h return (close vs 4 candles ago)
  above +0.4% AND 4h return (close vs 16 candles ago) above +1.5%.
  One-candle momentum whipsaws — the house momentum baseline, which buys every
  up candle, scores 0.621 on the practice window with 440 trades. Requiring
  the 4h trend to agree cuts entries to the moves that persist.
- **Not extended:** 12h return (close vs 48 candles ago) at or below +6%.
  Buying after a 12h vertical run is buying the top.
- **Not late:** no new buys once 280 of the window's 288 steps have been seen
  (an order decided on the last step never fills, and a late buy pays the
  0.6% round-trip fee for two or three candles of trend).
- **No cooldown:** 16 steps after any exit of that asset, and 16 steps after
  the drawdown guard fires.
- **Affordable:** the spend (25% of total holdings) must fit the BTC balance
  minus the spends of buys still waiting to fill; otherwise the harness would
  reject the order, so the bot stays out instead.
- **Enough history:** needs more than 16 closes before the first entry.

At most one position per asset; at most three positions, 75% of holdings
invested, 25% always in BTC.

## Exits (sell 100% of the position)

- **Hard stop:** close 3% below the entry fill price.
- **Trailing stop:** close 5% below the highest close since entry. Once a
  trade is up more than ~2%, the trailing stop sits above the hard stop and
  protects the gain.
- **Confirmed flip:** 1h return below −1.5% AND 4h return negative. A single
  bad hour does not exit a position; the medium trend has to turn too.
- **Drawdown guard (portfolio level):** if total holdings fall 2% below their
  running peak, sell every position as its line arrives and stop opening new
  positions for 16 steps. This bounds the score's drawdown term directly.

## Bookkeeping (mirrors the harness)

The bot keeps its own ledger in exact integers (BigInt, pBTC):

- Balance starts at 1,000,000,000,000 pBTC; positions are quantities in
  10^-12 units with their fill open and peak close.
- An order decided on a line fills at that asset's next candle open, and only
  if the next line closes exactly 15 minutes later; otherwise it was rejected
  (no candle) and nothing changes.
- Buy: spend = floor(E × 25 / 100); quantity =
  floor(floor(spend × 9970 / 10000) × 10^12 / open); the balance falls by the
  spend at the fill, and a quantity that floors to 0 rejects the buy.
- Sell: the whole position; proceeds =
  floor(value(qty, open) × 9970 / 10000); the balance rises at the fill.
- Total holdings E = balance + every position at its latest close. The
  running peak of E drives the drawdown guard.

## Determinism

No randomness and no clock: every decision is a pure function of the candles
seen so far (integer comparisons only). The same input always produces the
same decisions, so the two grading runs agree byte for byte.

## Backtests

Practice window (kit data, Dec 1–4 2026, verified with the kit's own
`grade-local --driver process`): score **1.025853 BTC** — final BTC 1.042364,
worst drawdown 1.58%, 8 trades, 0 rejected decisions. House momentum baseline
on the same window: 0.620796 (440 trades, 21.21% drawdown).

Synthetic 288-step regimes (seeded, 3 seeds averaged, local replay
implementing the same ledger rules): uptrend 1.142, downtrend 0.981, chop
0.958, crash 0.972, mixed 0.983. The bot never beats buy-and-hold in a pure
uptrend — it is not supposed to; it wins by giving back far less in every
other regime, and its worst drawdown stays near 2% throughout.

Parameters were tuned once on the practice window plus these synthetic
regimes and then frozen; nothing is fitted to the final window, which is
recorded after entries close.
