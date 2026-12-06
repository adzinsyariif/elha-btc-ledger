# Strategy — BTC Ledger bot v2 (rebuild)

## The problem

The bot starts with 1 BTC (1,000,000,000,000 pBTC), trades ETH, SOL and RAY quoted in BTC on
15-minute candles for 288 steps, pays 0.3% on every fill, and must size every trade at 20–100% of
total holdings. Orders fill at the next candle's open. The score is **final BTC × (1 − worst
drawdown)** of the equity curve, and an entry with no filled trade ranks below every entry that
traded. The graded window (2026-12-11T12:15Z → 2026-12-14T12:00Z) is recorded after entries
close, so the strategy has to survive a market nobody has seen; the practice window
(2026-12-01 → 2026-12-04) is only a sanity check, and overfitting it is the main risk.

Two consequences drive the design:

1. **Drawdown is multiplied into the score.** Ending +10% with a 20% drawdown scores 0.88 — worse
   than holding BTC. Capital preservation is worth as much as return.
2. **Fees punish activity.** A round trip costs 0.6% of the traded amount, so fast signals mostly
   buy noise. Holding BTC (cash) scores exactly 1.0 with zero drawdown but is prize-ineligible.

## Decision rules

All prices are BTC-quoted closes, so "trend" means relative strength against BTC. The bot keeps an
internal ledger that mirrors the engine's integer arithmetic (positions, pending fills at the next
open, equity, drawdown from peak).

**Entry** (per asset, flat, at least 48 bars of history, before step 260) — all must hold:

- EMA(16) > EMA(48), and close > EMA(48) × 1.008 (0.8% buffer so marginal crosses don't trigger);
- 48-bar (12 h) momentum > +1%;
- the asset ranks in the top 2 of the three by 48-bar momentum;
- 16-bar log-return standard deviation < 0.8% (skip chaotic tapes);
- portfolio drawdown from peak < 2%, and total exposure after the buy ≤ ~52%.

Size: **buy 25** (25% of total holdings). At most two positions, no pyramiding.

**Exit** (sell 100, which always closes the position) — any one triggers:

- trailing stop: close falls 4% below the best close since entry;
- hard stop: close falls 4% below the fill price;
- trend break: EMA(16) < EMA(48) after at least 8 bars held;
- portfolio drawdown from peak > 3% (exit everything).

After an exit, the asset is on a 16-bar cooldown before it can be re-entered.

**Fallback trade:** if no order has filled by step 200, the bot buys 20 of the strongest asset by
48-bar momentum and sells it 24 bars later (stops still apply). This guarantees the entry clears
the one-trade bar even in a window where no trend signal ever fires.

## Revision history (this rebuild session, 2026-12-05)

- **v2a** — faster/larger: EMA(12/48), 32-bar momentum > +0.6%, buy 35 (25 when volatile),
  72% exposure cap, 3.5% trail. Practice full 0.9503, DD 2.74% — whipsaw in the first half.
  Rejected.
- **v2b** — EMA(16/64) with buy 30 / 62% cap / looser filters. Practice full 0.9554, DD 2.38%.
  Rejected: bigger size amplified first-half churn.
- **v2c** — stricter than v1 (momentum > 1.5%, buffer 1.010, vol < 0.7%). Practice full 1.0033,
  first half 0.9762. Rejected: selectivity alone did not recover the first half.
- **Port parity check** — the TypeScript bot with exact v1 parameters reproduced v1's Python
  scores integer-for-integer on the full window and both halves (1.011083 / 0.983877 / 1.022298),
  confirming the port and the local engine agree.
- **Single-change sweep on top of v1 parameters:** trail 5% (no change), buy 30 (full 1.0131
  but both halves worse — fails), drawdown-exit 2.5% (no change), cooldown 8 (no change),
  momentum > 0.5% (no change), buffer 1.004 (full 0.9976 — fails), vol < 1.0% (no change),
  last entry 272 (no change), pyramiding into +3% winners (never fired), slow EMA 56 (full
  identical to v1 — fails the strict improvement bar), slow EMA 48 + buy 30 (first half worse —
  fails).
- **v2 final** — slow EMA 64 → **48**, everything else identical to v1. This was the only
  single change that beat v1 on the full practice window and on both halves with lower
  drawdown (see numbers below). Honest caveat: on 48 synthetic windows (6 regimes × 8 seeds)
  its median score (0.9639) is below the EMA64 variant's (0.9743), worst case similar
  (0.9502 vs 0.9495) — the practice gain is small (+0.26%) and may not transfer to the unseen
  final window. It is submitted as a measured, rule-passing improvement, not a proven edge.

## Local testing

`tools/split_grade.py` grades a bot on the full practice window and on each half separately
(steps 1–144 and 145–288, each as an independent run from 1 BTC fed only that half's candles),
using an exact integer port of the kit's ledger engine, driving the bot as a subprocess over the
real line protocol. `tools/synth_grade.py` runs the 6-regime × 8-seed synthetic suite.

Practice window (1–4 Dec, real data):

| run | final BTC | score | max DD | trades |
|---|---|---|---|---|
| v1 full 1–288 | 1.024660 | **1.011083** (1011082985127) | 1.325% | 6 |
| v2 full 1–288 | 1.025981 | **1.013692** | 1.198% | 6 |
| v1 half 1–144 | 0.993287 | 0.983877 | 0.947% | 3 |
| v2 half 1–144 | 0.993287 | 0.983877 | 0.947% | 3 |
| v1 half 145–288 | 1.033366 | 1.022298 | 1.071% | 2 |
| v2 half 145–288 | 1.036255 | 1.025109 | 1.075% | 2 |

Decision rule fixed before testing — v2 counts as stronger only if: (a) full score > v1,
(b) each half ≥ v1's same half, (c) full drawdown ≤ v1 + 0.5 pp. v2 passes all three
(1.013692 > 1.011083; 0.983877 = 0.983877; 1.025109 > 1.022298; DD 1.198% ≤ 1.825%).

Synthetic regimes (8 seeds each, medians): v2 uptrend 1.018, downtrend 0.969, sideways 0.960,
crash 0.960, whipsaw 0.957, flat 0.974; worst single run 0.950. The bot stays within ~5% of
hold-cash (1.0, ineligible) in hostile windows while buy-and-hold falls to 0.71–0.87 there.

Determinism and execution were verified by running the bot from a different working directory
(`/tmp`) over the full 864-line practice feed twice: outputs byte-identical, every line valid
decision JSON. Runtime is ~1 s against a 300 s budget. Standard library only, no network,
no clock, no file I/O.
