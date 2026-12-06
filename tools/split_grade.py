#!/usr/bin/env python3
"""Split grading: full practice + halves 1-144 / 145-288, same Engine semantics.
Usage: python3 split_grade.py <bot_path> [py|node]
For node bots, bot_path is main.ts run via `node --experimental-strip-types` (Node 22+)
or plain `node` if .mjs. Here: .ts -> node --experimental-strip-types, .py -> python.
Each half is graded as an independent 144-step run starting from 1 BTC (fresh engine,
fresh bot process) fed only that half's candles — stated explicitly per task spec.
"""
import sys, subprocess
sys.path.insert(0, "/home/hatch/workspace/makefun/elha-btc-ledger-build/tools")
from backtest import Engine, candle_line, load_practice, PBTC

def run_bot(bot_path, steps, kind):
    if kind == "py":
        cmd = [sys.executable, "-P", "-s", bot_path]
    else:
        cmd = ["node", "--experimental-strip-types", bot_path]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    answers = []
    def decide(k, cd):
        proc.stdin.write(candle_line(cd) + "\n"); proc.stdin.flush()
        ans = proc.stdout.readline()
        if ans == "":
            raise RuntimeError(f"bot exited early at step {k} asset {cd['asset']}")
        answers.append(ans.strip()); return ans.strip()
    eng = Engine(steps)
    try:
        result = eng.run(decide)
    finally:
        try: proc.stdin.close()
        except BrokenPipeError: pass
        try: proc.wait(timeout=30)
        except subprocess.TimeoutExpired: proc.kill(); raise RuntimeError("bot did not exit")
    err = proc.stderr.read()
    return result, answers, err

def fmt(r):
    return f"final {r['final']} ({r['final']/PBTC:.6f})  score {r['score']} ({r['score']/PBTC:.6f})  DD {r['dd_ppm']}ppm ({r['dd_ppm']/10000:.3f}%)  trades {r['trades']}"

def main():
    bot = sys.argv[1]
    kind = sys.argv[2] if len(sys.argv) > 2 else ("py" if bot.endswith(".py") else "node")
    steps = load_practice()
    for name, sub in [("FULL 1-288", steps), ("HALF1 1-144", steps[:144]), ("HALF2 145-288", steps[144:])]:
        r, _a, err = run_bot(bot, sub, kind)
        print(f"{name}: {fmt(r)}")
        if err.strip(): print(f"  stderr: {err.strip()[:300]}")

if __name__ == "__main__":
    main()
