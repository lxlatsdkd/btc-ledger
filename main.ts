// BTC Ledger bot: confirmed-trend follower with a drawdown guard.
//
// Strategy (see STRATEGY.md for the full reasoning):
//   - Buy 25% of total holdings when an asset's trend is confirmed on two horizons
//     (1h return > +0.4% AND 4h return > +1.5%), never into an already-extended run
//     (12h return > +6%), never in the last 8 steps, never during a cooldown.
//   - Exit the whole position on a stop (3% below entry, or 5% below the peak once
//     the trade is up), on a confirmed trend flip (1h return < -1.5% AND 4h return
//     negative), or when the portfolio equity falls 2% below its running peak
//     (drawdown guard: liquidate everything).
//   - All decisions are exact integer (BigInt) comparisons on the prices the harness
//     sends; the bot mirrors the harness ledger (fills at the next candle's open,
//     0.3% fee, 20-100% of holdings) so it always knows its own balance, positions
//     and equity. No randomness, no clock: the same input always gives the same output.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in per line on stdin,
// exactly one JSON decision line out per line on stdout, nothing else on either
// stream. Read lines until EOF, then exit.

const STEP_MS = 15 * 60_000;
const BUY_PCT = 25;
const SELL_PCT = 100;
const HOLD = '{"action":"hold"}'; // no trailing newline: the loop adds exactly one '\n'

// Trend windows, in candles (15 minutes each).
const SHORT_N = 4; // 1h
const MID_N = 16; // 4h
const LONG_N = 48; // 12h
const KEEP_N = 64; // history kept per asset

// Entry: short return > +0.4% and mid return > +1.5%, long return <= +6% (not extended).
// Exit: short return < -1.5% with mid return negative (confirmed flip).
// Stops: hard stop 3% below entry; trailing stop 5% below the peak since entry.
// Cooldowns: 8 steps after an exit before re-entering the same asset;
// 16 steps with no new buys after the drawdown guard fires.
// Late window: no new buys once 280 steps have been seen (288 steps per window).
const ENTRY_SHORT_NUM = 1004; // close * 1000 > close[-4] * 1004
const ENTRY_MID_NUM = 1015; // close * 1000 > close[-16] * 1015
const ENTRY_LONG_MAX = 1060; // close * 1000 <= close[-48] * 1060
const FLIP_NUM = 985; // close * 1000 < close[-4] * 985
const HARD_STOP_NUM = 970; // close * 1000 < entry * 970
const TRAIL_NUM = 95; // close * 100 < peak * 95
const EXIT_COOLDOWN = 16;
const GUARD_COOLDOWN = 16;
const GUARD_NUM = 98; // equity * 100 < peak * 98
const LATE_STEP = 280;

const P_BTC = 1000000000000n; // 1 BTC in pBTC
const FEE_NUM = 9970n;
const FEE_DEN = 10000n;

interface Pending {
  side: 'buy' | 'sell';
  t: number;
  spend: bigint; // buy: pBTC reserved; sell: unused (0n)
  qty: bigint; // sell: qty to sell; buy: unused (0n)
}

interface Position {
  qty: bigint; // in 1e-12 units
  entry: bigint; // fill open, pBTC per whole unit
  peak: bigint; // highest close since entry, pBTC per whole unit
}

interface AssetState {
  closes: bigint[]; // latest first, at most KEEP_N
  lastClose: bigint;
  lastT: number;
  pending: Pending | null;
  position: Position | null;
  cooldownUntil: number; // step index; no buys before this
}

const assets = new Map<string, AssetState>();
let btcBalance: bigint = P_BTC;
let reserved: bigint = 0n; // pBTC of pending buys
let stepIndex = -1; // increments on each new distinct t
let lastStepT = -1;
let equityPeak: bigint = P_BTC;
let guardUntil = -1; // step index; no buys before this

function assetState(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { closes: [], lastClose: 0n, lastT: -1, pending: null, position: null, cooldownUntil: -1 };
    assets.set(asset, s);
  }
  return s;
}

/** Total holdings E: balance + every position valued at its latest close. */
function totalHoldings(): bigint {
  let e = btcBalance;
  for (const s of assets.values()) {
    if (s.position !== null && s.lastClose > 0n) {
      e += (s.position.qty * s.lastClose) / P_BTC;
    }
  }
  return e;
}

/** Apply a pending order that fills at this line's open (only when this is the next step). */
function applyPending(s: AssetState, open: bigint): void {
  const p = s.pending;
  s.pending = null;
  if (p === null) return;
  if (p.side === 'buy') {
    reserved -= p.spend;
    const afterFee = (p.spend * FEE_NUM) / FEE_DEN;
    if (open <= 0n) return;
    const qty = (afterFee * P_BTC) / open;
    if (qty <= 0n) return; // rejected at the fill: takes no BTC
    btcBalance -= p.spend;
    s.position = { qty, entry: open, peak: open };
  } else {
    if (s.position === null) return;
    const qty = p.qty > s.position.qty ? s.position.qty : p.qty;
    if (qty <= 0n) return;
    const proceeds = (((qty * open) / P_BTC) * FEE_NUM) / FEE_DEN;
    btcBalance += proceeds;
    s.position = null;
    s.cooldownUntil = stepIndex + EXIT_COOLDOWN;
  }
}

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const tNum = t as number;
  const openB = BigInt(open);
  const closeB = BigInt(close);
  if (tNum !== lastStepT) {
    lastStepT = tNum;
    stepIndex += 1;
  }
  const s = assetState(asset as string);

  // The order decided on this asset's previous line filled at this candle's open
  // only when this is the very next step; otherwise it was rejected (no candle).
  if (s.pending !== null) {
    if (tNum === s.pending.t + STEP_MS) applyPending(s, openB);
    else {
      if (s.pending.side === 'buy') reserved -= s.pending.spend;
      s.pending = null;
    }
  }

  // Record this close.
  s.closes.unshift(closeB);
  if (s.closes.length > KEEP_N) s.closes.length = KEEP_N;
  s.lastClose = closeB;
  s.lastT = tNum;
  if (s.position !== null && closeB > s.position.peak) s.position.peak = closeB;

  const e = totalHoldings();
  if (e > equityPeak) equityPeak = e;

  const held = s.position !== null;
  const guardHit = e * 100n < equityPeak * BigInt(GUARD_NUM);

  // Drawdown guard: liquidate everything, then no new buys for a while.
  if (guardHit) {
    guardUntil = stepIndex + GUARD_COOLDOWN;
    if (held) {
      s.pending = { side: 'sell', t: tNum, spend: 0n, qty: s.position!.qty };
      return '{"action":"sell","pct":100}';
    }
    return HOLD;
  }

  // Exit checks.
  if (held) {
    const pos = s.position!;
    const stopHit = closeB * 1000n < pos.entry * BigInt(HARD_STOP_NUM);
    const trailHit = closeB * 100n < pos.peak * BigInt(TRAIL_NUM);
    let flipHit = false;
    if (s.closes.length > MID_N) {
      const oldS = s.closes[SHORT_N];
      const oldM = s.closes[MID_N];
      flipHit = closeB * 1000n < oldS * BigInt(FLIP_NUM) && closeB < oldM;
    }
    if (stopHit || trailHit || flipHit) {
      s.pending = { side: 'sell', t: tNum, spend: 0n, qty: pos.qty };
      return '{"action":"sell","pct":100}';
    }
    return HOLD;
  }

  // Entry checks.
  if (stepIndex >= LATE_STEP) return HOLD;
  if (stepIndex < guardUntil) return HOLD;
  if (stepIndex < s.cooldownUntil) return HOLD;
  if (s.closes.length <= MID_N) return HOLD; // not enough history yet
  const cShort = s.closes[SHORT_N];
  const cMid = s.closes[MID_N];
  if (!(closeB * 1000n > cShort * BigInt(ENTRY_SHORT_NUM))) return HOLD;
  if (!(closeB * 1000n > cMid * BigInt(ENTRY_MID_NUM))) return HOLD;
  if (s.closes.length > LONG_N) {
    const cLong = s.closes[LONG_N];
    if (closeB * 1000n > cLong * BigInt(ENTRY_LONG_MAX)) return HOLD; // already extended
  }
  const spend = (e * BigInt(BUY_PCT)) / 100n;
  if (spend <= 0n) return HOLD;
  if (spend > btcBalance - reserved) return HOLD; // would be rejected; stay out
  reserved += spend;
  s.pending = { side: 'buy', t: tNum, spend, qty: 0n };
  return '{"action":"buy","pct":25}';
}

async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  if (!process.stdout.write(`${decide(line)}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
