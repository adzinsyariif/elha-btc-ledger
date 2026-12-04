# Strategy — BTC Ledger bot

## The problem

The bot starts with 1 BTC (1,000,000,000,000 pBTC), trades ETH, SOL and RAY quoted in BTC on
15-minute candles for 288 steps, pays 0.3% on every fill, and must size every trade at 20–100% of
total holdings. Orders fill at the next candle's open. The score is **final BTC × (1 − worst
drawdown)** of the equity curve, and an entry with no filled trade ranks below every entry that
traded. The graded window is recorded after entries close, so the strategy has to survive a market
nobody has seen.

Two consequences drive the whole design:

1. **Drawdown is multiplied into the score.** Ending +10% with a 20% drawdown scores 0.88 — worse
   than holding BTC. Capital preservation is worth as much as return.
2. **Fees punish activity.** A round trip costs 0.6% of the traded amount. At 15-minute bars the
   practice window's lag-1 return autocorrelation is slightly negative (−0.13 to −0.16 for ETH/SOL),
   so fast signals mostly buy noise. The kit's own candle-momentum baseline makes ~440 trades on the
   practice window and scores 0.62.

Holding BTC (cash) scores exactly 1.0 with zero drawdown but is prize-ineligible. The bot therefore
aims to beat 1.0 in trending-up-against-BTC windows while staying close to 1.0 — never far below —
in every other regime.

## Decision rules

All prices are BTC-quoted closes, so "trend" here means relative strength against BTC. The bot keeps
an internal ledger that mirrors the engine's integer arithmetic (positions, pending fills at the next
open, equity, drawdown from peak).

**Entry** (per asset, flat, at least 64 bars of history, before step 260) — all must hold:

- EMA(16) > EMA(64), and close > EMA(64) × 1.008 (a 0.8% buffer so marginal crosses don't trigger);
- 48-bar (12 h) momentum > +1%;
- the asset ranks in the top 2 of the three by 48-bar momentum;
- 16-bar log-return standard deviation < 0.8% (skip chaotic tapes);
- portfolio drawdown from peak < 2%, and total exposure after the buy ≤ ~52%.

Size: **buy 25** (25% of total holdings). At most two positions, no pyramiding.

**Exit** (sell 100, which always closes the position) — any one triggers:

- trailing stop: close falls 4% below the best close since entry;
- hard stop: close falls 4% below the fill price;
- trend break: EMA(16) < EMA(64) after at least 8 bars held;
- portfolio drawdown from peak > 3% (exit everything).

After an exit, the asset is on a 16-bar cooldown before it can be re-entered.

**Fallback trade:** if no order has filled by step 200, the bot buys 20 of the strongest asset by
48-bar momentum and sells it 24 bars later (stops still apply). This guarantees the entry clears the
one-trade bar even in a window where no trend signal ever fires, at a bounded cost of roughly the
0.6% round-trip fee on 20% of holdings.

## Revision history

- **v1** — EMA(8/32) per asset, buy 30 on cross-up, sell on cross-down. Backtests: 21–34 trades per
  window; whipsaw plus fees scored below hold-cash in most regimes (practice 0.978).
- **v2** — slowed to EMA(16/64) with the entry filters, exposure cap, stops, cooldown and fallback
  above (trailing stop 3%). Trades fell to 4–10 per window; practice score 1.007, max drawdown 1.2%.
- **v3** — trailing stop widened 3% → 4%. Tested as single-change variants across 8 seeds × 6
  synthetic regimes plus the practice window: the 4% trail raised the practice score (1.007 → 1.011),
  the all-regime median (0.9739 → 0.9743) and the worst case (0.9378 → 0.9495) at once. Other variants
  tried and rejected: dual-horizon (96-bar) momentum filter (no material change), stricter 1.5%
  momentum threshold (better sideways, worse practice and worst case), 30% position size (better
  uptrend/practice, worse crash and median), 5% trail (median down), 24-bar cooldown (no change).

## Local testing

`tools/backtest.py` is an exact integer port of the kit's `sim/btc-ledger/ledger.ts` engine. It was
verified integer-for-integer against the kit's own TypeScript engine (run under Node) on three
datasets — practice window with this bot (final 1,024,660,356,015 pBTC, score 1,011,082,985,127,
6 trades), practice window with the kit momentum baseline (440 trades), and a synthetic crash window.
All three matched exactly. The bot is driven as a subprocess over the real line protocol, so the
tests also cover lockstep I/O, determinism (two runs byte-identical), execution from other working
directories, malformed input lines (answered with hold), and missing-candle gaps. Runtime for the
full 864-line window is ~0.1 s against a 300 s budget.

Practice window (1–4 Dec, real data; BTC fell 11.3% in USD, alts rose 7–10% against BTC):
bot final 1.0247 BTC, score **1.0111**, max drawdown 1.32%, 6 trades. Buy-and-hold scored 1.069
(ETH), 1.026 (SOL), 1.040 (RAY) on that window — the bot deliberately gives up part of a benign
uptrend (50% exposure cap, late entries) in exchange for shallow drawdowns elsewhere.

Synthetic regimes (8 seeds each, medians): uptrend 1.029, downtrend 0.974, sideways 0.963,
crash 0.961, whipsaw 0.965, flat 0.974; worst single run 0.950. The bot loses to hold-cash (1.0,
ineligible) in downtrend/sideways/crash windows — any filled trade risks that — but stays within
~5% of it, while buy-and-hold falls to 0.71–0.87 in downtrend/crash windows and the kit momentum
baseline scores 0.54–0.66 everywhere. The honest summary: this bot trades a slice of upside in
strong alt-versus-BTC rallies for a floor near 0.95 in hostile windows.
