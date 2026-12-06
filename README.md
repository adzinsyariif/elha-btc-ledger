# BTC Ledger — Trade 14 Assets, Keep the Most BTC

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/adzinsyariif/elha-btc-ledger/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/adzinsyariif/elha-btc-ledger/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for the make.fun **BTC Ledger** competition: it starts with 1 BTC of paper money, trades
ETH, SOL and RAY against BTC on 15-minute candles (0.3% fee per trade, minimum 20% of holdings per
trade), and is scored on final BTC × (1 − worst drawdown) over a 288-step window recorded after
entries close.

The bot is a slow relative-strength trend follower with hard drawdown control — it trades rarely,
only holds assets trending up against BTC, caps total exposure near 50%, and cuts positions on a
4% trailing stop. This v2 rebuild (TypeScript port of the v1 Python bot, slow EMA shortened
64 → 48) was accepted only after beating v1 on the full practice window and on both halves
separately with no worse drawdown. See [STRATEGY.md](STRATEGY.md) for the full decision rules,
the revision log, and the local test numbers.

- `main.ts` — the bot (Node 22, standard library only, speaks the `agent-fun/btc-ledger/v1` line protocol on stdin/stdout)
- `STRATEGY.md` — how the bot decides, revision history, and local test results
- `tools/` — local replay graders used during development; not run by the grader
