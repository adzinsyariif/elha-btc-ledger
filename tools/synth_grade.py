#!/usr/bin/env python3
import sys, statistics
sys.path.insert(0, "/home/hatch/workspace/makefun/elha-btc-ledger-build/tools")
sys.path.insert(0, "/home/hatch/workspace/makefun/nw2134-elha-v2-build/tools")
from backtest import synthetic, PBTC
from split_grade import run_bot
REGIMES = ["uptrend","downtrend","sideways","crash","whipsaw","flat"]
SEEDS = [1,2,3,4,5,6,7,8]
bot = sys.argv[1]; kind = sys.argv[2] if len(sys.argv)>2 else "node"
all_scores=[]
for reg in REGIMES:
    ss=[]
    for seed in SEEDS:
        r,_a,_e = run_bot(bot, synthetic(reg, seed), kind)
        ss.append(r["score"]/PBTC)
    all_scores+=ss
    print(f"{reg:<10} median {statistics.median(ss):.4f} worst {min(ss):.4f} best {max(ss):.4f}")
print(f"ALL median {statistics.median(all_scores):.4f} worst {min(all_scores):.4f}")
