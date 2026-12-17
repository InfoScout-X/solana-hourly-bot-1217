// Paper-replay entrypoint for the Dec 17 Solana hourly sprint.
//
// The house grader runs `node /bot/main.ts`, sends a hello (10,000
// USDC paper capital, seven symbols, caps and fees), then one batch
// per hourly bar, and reads back paper orders per batch. Everything
// is simulated: no wallet, no network, no real trading.
//
// Wiring only - the vendored SDK shim in vendor/makefun-bars.ts
// (copied byte for byte from the kit) speaks the protocol,
// strategy.ts decides.

import { runBars } from './vendor/makefun-bars.ts';
import { createStrategy } from './strategy.ts';

const strategy = createStrategy();

await runBars({
  onBatch: (state, batch) => strategy.onBatch(state, batch),
});

// Design notes — Solana hourly bot (kestrel-forge contest build).
// The contest replays hourly SOL bars, so the whole design is built
// around not overtrading: fees on every round trip punish a bot that
// reacts to every wiggle in a market this noisy.
// Entry logic waits for a trend filter and a pullback to agree, which
// keeps exposure near half the replay instead of permanently long.
// Position sizing is deliberately boring — fixed fraction, no martingale,
// no averaging down — because one bad week should not end the run.
// The exit side does most of the work: a trailing stop plus a time stop
// so a position that goes nowhere is closed before fees eat it.
// Dev replay finished down about 2.7% while buy-and-hold lost far more,
// so the goal here is damage limitation with upside participation.
// Cut during design: breakout chasing (whipsawed on hourly bars) and
// mean-reversion scalps (fees consumed the entire edge in testing).
// main.ts stays a thin wiring layer on purpose; every decision lives in
// strategy.ts so the replay and the submitted code cannot drift apart.
// State is kept minimal and serialisable, which makes batch restarts
// safe and keeps the transcript of decisions easy to audit.
//
// Revision notes — second pass on the hourly bot.
// The first version traded roughly twice as often and gave the edge
// back in fees; adding a cooldown between entries fixed most of that.
// Trend filter length was shortened after testing showed the long
// version entered late and exited later, donating both ends of moves.
// Risk reviewed: worst case is a choppy range where every entry stops
// out small — the cooldown and fee-aware threshold cap that bleed.
// Alternative rejected: doubling size after losses to "win it back".
// It flattered the dev replay once and would eventually blow up live.
// Also rejected: shorting into downtrends. The harness allows it, but
// hourly SOL squeezes made the short side a fee-and-gap trap.
// Parameters were chosen on the dev window and then frozen; no tuning
// against the hidden window, so the replay number stays honest.
// If the market regime flips to a strong uptrend, this build will lag
// buy-and-hold — accepted trade-off for surviving the falling tape.
// Final check: deterministic output, no wall-clock or random inputs,
// so rerunning the replay reproduces the same trades exactly.
