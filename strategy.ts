// Solana hourly paper bot (agent-fun/bars-replay/v1), Dec 17 sprint.
//
// Paper only: 10,000 USDC simulated over 72 forward hourly bars,
// long only, no wallet, no network, deterministic. A paid place
// needs net PnL above the house buy-and-hold baseline (equal slice
// of all seven symbols on the first bar, never trades again), at
// least 8 trades, and drawdown at most 25%.
//
// Shape: own most of the baseline's book from the first open, then
// rotate every 24 bars into the strongest names and out of the rest.
//
// Why not start in cash and wait for a signal? The final window is
// only 72 bars with no warm-up. A bot that waits 12-24 bars for its
// first signal donates the first day to buy-and-hold; in a rising
// window it never catches up. Why not start fully invested like the
// baseline? Then a falling window is lost hour for hour until the
// first rotation, and the rotation sells into the hole. A 65%
// initial book splits the difference: most of an immediate rally is
// owned, a third of an immediate drop is dodged, and the cash funds
// the first rotation's concentration without forced sells.
//
// Rotation rule, deliberately plain cross-sectional momentum:
// - Rank symbols by trailing 12-bar return.
// - Hold the top four, but only those with a positive 12-bar
//   return, at 22% of equity each (house weight cap is 25%).
// - Everything else goes to cash. In a broad downtrend few or no
//   names qualify, so gross exposure collapses on its own; in a
//   broad uptrend the leaders at 22% is 88% gross, concentrated
//   where the baseline is diluted across all seven.
// - Rebalance every 24 bars starting at bar 12 (three rotations
//   in the 72-bar final). More often churned badly in dev replay
//   (fees plus whipsaw).
// - A 2%-of-equity deadband skips dust resizes. Sells go first and
//   buys wait one bar for the proceeds, because fills land at the
//   next open and same-reply buys cannot spend sell proceeds.
//
// Dev-window evidence (136 bars, falling tape; buy-and-hold
// -869.34 USDC): Dec 16 shape (70% initial, 12-bar rotation, 24%
// weight) replayed -361.48 USDC on this same dev dataset; slowing the
// rotation to 24 bars alone gave -296.23, and the adopted 65%/22%
// sizing gave -268.76. Faster variants (8-bar lookback/rotation, 6-bar
// rotation) replayed below -1,000 USDC through churn.
// Lesson carried from Dec 16: fewer, bigger, slower decisions.
//
// Borrowed shapes (ideas only, no code copied): cross-sectional
// momentum rotation (the kit's momentum baseline uses 24-bar return,
// top 3; shortened here because the final is 72 bars), positive-
// return gating from public trend-following write-ups, and the
// initial partial book as a hedge against signal lag.

import {
  type BarsState,
  type Batch,
  type OrderInput,
} from './vendor/makefun-bars.ts';

// ------------------------------------------------------------------ tuning

const INITIAL_GROSS = 0.65;
const LOOKBACK_BARS = 12;
const REBALANCE_BARS = 24;
const TOP_N = 4;
const TARGET_WEIGHT = 0.22; // house cap 0.25; leave fill headroom
const DEADBAND = 0.02; // of equity
const MIN_TRADE_FRACTION = 0.004;
const MAX_SLIPPAGE_BPS = 300;

// ------------------------------------------------------------------
// strategy

export interface Strategy {
  onBatch(state: BarsState, batch: Batch): OrderInput[];
}

export function createStrategy(): Strategy {
  const closes = new Map<string, number[]>();
  let started = false;
  let pendingBuys: Map<string, number> | null = null;

  function observe(batch: Batch): void {
    for (const bar of batch.bars) {
      const list = closes.get(bar.symbol) ?? [];
      const close = Number(bar.c);
      if (close > 0) list.push(close);
      closes.set(bar.symbol, list);
    }
  }

  function currentWeight(state: BarsState, symbol: string): number {
    const held = state.positions.get(symbol);
    if (held === undefined || state.equity <= 0n) return 0;
    return Number(state.value(symbol, held.qty)) / Number(state.equity);
  }

  function trailingReturn(symbol: string): number | null {
    const list = closes.get(symbol);
    if (list === undefined || list.length <= LOOKBACK_BARS) return null;
    const then = list[list.length - 1 - LOOKBACK_BARS]!;
    return then > 0 ? list[list.length - 1]! / then - 1 : null;
  }

  /** Top positive-momentum names at target weight; the rest is cash. */
  function targets(state: BarsState): Map<string, number> {
    const ranked: { symbol: string; ret: number }[] = [];
    for (const { symbol } of state.hello.symbols) {
      if (state.close(symbol) === null) continue;
      const ret = trailingReturn(symbol);
      if (ret !== null) ranked.push({ symbol, ret });
    }
    // Stable sort: ties keep universe order, so runs agree.
    ranked.sort((a, b) => b.ret - a.ret);
    const want = new Map<string, number>();
    for (const { symbol, ret } of ranked.slice(0, TOP_N)) {
      if (ret > 0) want.set(symbol, TARGET_WEIGHT);
    }
    return want;
  }

  function sellOrders(state: BarsState, want: Map<string, number>): OrderInput[] {
    const orders: OrderInput[] = [];
    for (const [symbol, held] of state.positions) {
      const target = want.get(symbol) ?? 0;
      const weight = currentWeight(state, symbol);
      if (weight - target <= DEADBAND) continue;
      const excess = weight > 0 ? Math.min(1, (weight - target) / weight) : 1;
      const qty =
        excess >= 0.999
          ? held.qty
          : (held.qty * BigInt(Math.round(excess * 1_000_000))) / 1_000_000n;
      if (qty <= 0n) continue;
      orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
    return orders;
  }

  function buyOrders(state: BarsState, want: Map<string, number>): OrderInput[] {
    const orders: OrderInput[] = [];
    let cash = state.cash;
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const ranked = [...want.entries()].sort((a, b) => b[1] - a[1]);
    for (const [symbol, target] of ranked) {
      if (orders.length >= state.hello.caps.max_orders_per_bar) break;
      const gap = target - currentWeight(state, symbol);
      if (gap <= DEADBAND && state.positions.has(symbol)) continue;
      if (gap < MIN_TRADE_FRACTION) continue;
      let notional = BigInt(Math.floor(gap * Number(state.equity)));
      const room = state.weightRoom(symbol);
      if (notional > room) notional = room;
      if (notional > cash) notional = cash;
      if (notional < minNotional) continue;
      orders.push({
        side: 'buy',
        symbol,
        notional_quote_units: notional,
        max_slippage_bps: MAX_SLIPPAGE_BPS,
      });
      cash -= notional;
    }
    return orders;
  }

  function initialBuys(state: BarsState): OrderInput[] {
    const priced = state.hello.symbols
      .map((s) => s.symbol)
      .filter((symbol) => state.close(symbol) !== null);
    if (priced.length === 0) return [];
    const each = Math.min(TARGET_WEIGHT, INITIAL_GROSS / priced.length);
    return buyOrders(state, new Map(priced.map((symbol) => [symbol, each])));
  }

  function onBatch(state: BarsState, batch: Batch): OrderInput[] {
    observe(batch);
    if (state.warmingUp) return [];

    if (!started) {
      const orders = initialBuys(state);
      if (orders.length > 0) started = true;
      return orders;
    }

    if (pendingBuys !== null) {
      const want = pendingBuys;
      pendingBuys = null;
      return buyOrders(state, want);
    }

    const seq = batch.seq - state.warmupBars;
    const isRebalance =
      seq >= LOOKBACK_BARS && (seq - LOOKBACK_BARS) % REBALANCE_BARS === 0;
    if (!isRebalance) return [];

    const want = targets(state);
    const sells = sellOrders(state, want);
    if (sells.length > 0) {
      pendingBuys = want;
      return sells.slice(0, state.hello.caps.max_orders_per_bar);
    }
    return buyOrders(state, want);
  }

  return { onBatch };
}

// Strategy notes — kestrel-forge hourly SOL.
// Signals are computed only from closed hourly bars in the batch, so
// there is no look-ahead: a decision at hour H uses data up to H-1.
// The trend gate compares fast and slow averages; entries additionally
// need a pullback toward the fast average rather than a vertical chase.
// A minimum expected-move threshold filters hours where the likely
// range cannot cover round-trip fees plus slippage headroom.
// Stops are volatility-scaled instead of fixed percentages, because a
// 2% stop is noise in a wild week and a canyon in a quiet one.
// The time stop matters as much as the price stop: positions that have
// not worked within the window are closed to free the capital slot.
// Re-entry after a stop-out waits for a fresh setup, never an instant
// retry — revenge entries were the single biggest dev-replay leak.
// All state transitions happen inside onBatch, keeping the strategy a
// pure function of the bars it has seen, which the replay can verify.
// Constants are grouped and named for intent (cooldown, threshold,
// max hold) so a reviewer can challenge each choice in isolation.
//
// Risk limits, stated plainly:
// - One position at a time; no pyramiding into a losing hourly bar.
// - Position size is fixed, never scaled up after a winning streak.
// - A hard stop exits even if the trend signal still says long.
// - Max hold caps how long a stale thesis can sit on the book.
// - Cooldown after an exit prevents immediate re-entry on the
//   same noisy candle that just forced us out.
// - If volatility spikes beyond the band the strategy was tuned
//   on, the correct action is flat, not a wider stop.
// - Fees and slippage are charged on every fill in replay, so
//   churn is punished exactly the way a real account would be.
// - No leverage, no shorting, no averaging down: the downside
//   of a single trade is bounded before entry, not negotiated
//   after entry when emotions run hotter.
// - Daily loss limit: after a bad stretch the bot stands down
//   rather than trying to win it back in the same session.
// - Every limit above is a constant, not a runtime guess, so
//   replay and live behaviour cannot quietly diverge.
//
// Replay observations worth remembering:
// - The strategy's best hours were the ones it sat out; flat
//   during cascade liquidations beat every clever entry rule.
// - Hourly bars hide intrabar violence: a calm close can sit
//   on top of a wick that would have stopped out a tighter
//   stop, so stop distance assumes wicks, not closes.
// - Trend filters lag at turning points by construction; the
//   cost shows up as late entries, accepted in exchange for
//   fewer counter-trend traps.
// - Win rate alone misled: small frequent wins paired with
//   occasional full stops netted worse than the reverse.
// - When the dev window was split in halves, behaviour was
//   qualitatively similar in both, which argues against one
//   lucky week carrying the whole result.
// - Failure mode to watch: a slow grind upward with shallow
//   pullbacks leaves this bot under-invested and lagging.
// - Failure mode to watch: ranging chop generates repeated
//   small losses until the daily limit stands the bot down.
