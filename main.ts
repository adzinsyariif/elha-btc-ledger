// BTC Ledger bot v2 (rebuild): relative-strength trend following with volatility-scaled
// sizing and a portfolio drawdown governor. Node 22, stdlib only, no network.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle per stdin line, one JSON decision
// per stdout line. Prices are integer strings in pBTC per whole unit. Decisions: hold,
// or buy/sell a whole pct 20..100 of total holdings, filled at the asset's next candle
// open with a 0.3% fee. Score = final BTC x (1 - worst drawdown).
//
// Design (own composition for this rebuild; see STRATEGY.md revision log):
//   - Mirrors the engine's integer ledger internally (pending fills at next open,
//     equity marked at latest close, drawdown from running peak).
//   - Entry (flat, >=48 bars history, before step 260): EMA16 > EMA48, close above
//     EMA48 by 0.8%, 48-bar momentum > +1%, asset in top 2 by 48-bar momentum,
//     16-bar return stdev < 0.8%, equity drawdown < 2%, exposure after buy <= 52%.
//     Size: buy 25. (v1 used EMA64; v2 shortens the slow EMA to 48 — the only
//     single change that beat v1 on the full practice window AND both halves.)
//   - Exit (sell 100): trailing stop 4% below best close since entry, hard stop 4%
//     below fill price, EMA16 < EMA48 after >=8 bars held, or equity drawdown > 3%
//     (exit everything). 16-bar cooldown after an exit. No pyramiding.
//   - Fallback: if no trade has filled by step 200, buy 20 of the strongest asset by
//     48-bar momentum and sell it 24 bars later (stops still apply).
// Deterministic: no randomness, no clock, no file I/O. Malformed lines -> hold.

import * as readline from "node:readline";

const STEP_MS = 15 * 60_000;
const PBTC = 1e12;
const QTY = 10n ** 12n;
const START = 1_000_000_000_000n;

const FAST = 16, SLOW = 48, MOM = 48;
const BUY_PCT = 25, BUY_PCT_VOL = 25;
const MAX_EXPOSURE = 0.52;
const TREND_BUFFER = 1.008;
const MOM_MIN = 0.01;
const VOL_MAX = 0.008;
const VOL_SCALE_AT = 0.005;
const TRAIL_STOP = 0.96;
const HARD_STOP = 0.96;
const MIN_HOLD_BARS = 8;
const COOLDOWN_BARS = 16;
const DD_ENTRY_BLOCK = 0.02;
const DD_EXIT_ALL = 0.03;
const LAST_ENTRY_STEP = 260;
const FALLBACK_STEP = 200;
const FALLBACK_HOLD_BARS = 24;

type Decision = { action: "hold" } | { action: "buy" | "sell"; pct: number };
const HOLD: Decision = { action: "hold" };

function afterFee(x: bigint): bigint {
  return (x * 9970n) / 10000n;
}
function value(qty: bigint, price: bigint): bigint {
  return (qty * price) / QTY;
}

interface Pending { side: "buy" | "sell"; amount: bigint; t: number }

class Asset {
  closes: number[] = []; // float closes in BTC per unit
  emaF: number | null = null;
  emaS: number | null = null;
  qty = 0n;
  pending: Pending | null = null;
  latest = 0n; // latest close, pBTC int
  entryPrice: number | null = null; // weighted avg fill (float BTC/unit)
  peakClose: number | null = null;
  barsHeld = 0;
  cooldownUntil = -1;
  fallback = false;

  momentum(): number | null {
    if (this.closes.length <= MOM) return null;
    return this.closes[this.closes.length - 1] / this.closes[this.closes.length - 1 - MOM] - 1.0;
  }
  vol16(): number | null {
    const n = this.closes.length;
    if (n < 17) return null;
    const rets: number[] = [];
    for (let i = n - 16; i < n; i++) rets.push(Math.log(this.closes[i] / this.closes[i - 1]));
    const m = rets.reduce((s, r) => s + r, 0) / rets.length;
    return Math.sqrt(rets.reduce((s, r) => s + (r - m) ** 2, 0) / rets.length);
  }
}

class Bot {
  btc = START;
  assets = new Map<string, Asset>();
  step = -1;
  lastT: number | null = null;
  tradesFilled = 0;
  peakEquity = Number(START);

  asset(name: string): Asset {
    let a = this.assets.get(name);
    if (!a) { a = new Asset(); this.assets.set(name, a); }
    return a;
  }
  equity(): bigint {
    let e = this.btc;
    for (const a of this.assets.values()) if (a.qty > 0n) e += value(a.qty, a.latest);
    return e;
  }
  exposure(): number {
    const e = this.equity();
    if (e <= 0n) return 0;
    let invested = 0n;
    for (const a of this.assets.values()) if (a.qty > 0n) invested += value(a.qty, a.latest);
    return Number(invested) / Number(e);
  }
  drawdown(): number {
    const e = Number(this.equity());
    this.peakEquity = Math.max(this.peakEquity, e);
    return 1 - e / this.peakEquity;
  }
  applyPending(a: Asset, t: number, open: bigint): void {
    if (!a.pending) return;
    const { side, amount, t: pt } = a.pending;
    a.pending = null;
    if (t !== pt + STEP_MS) return; // no candle at next step: rejected
    if (side === "buy") {
      const q = (afterFee(amount) * QTY) / open;
      if (q <= 0n) return;
      this.btc -= amount;
      const fillPrice = Number(open) / PBTC;
      if (a.qty > 0n && a.entryPrice !== null) {
        a.entryPrice = (a.entryPrice * Number(a.qty) + fillPrice * Number(q)) / (Number(a.qty) + Number(q));
      } else {
        a.entryPrice = fillPrice;
        a.peakClose = fillPrice;
        a.barsHeld = 0;
      }
      a.qty += q;
      this.tradesFilled += 1;
    } else {
      const gross = value(amount, open);
      this.btc += afterFee(gross);
      a.qty -= amount;
      this.tradesFilled += 1;
      if (a.qty <= 0n) {
        a.qty = 0n;
        a.entryPrice = null;
        a.peakClose = null;
        a.fallback = false;
        a.cooldownUntil = a.closes.length + COOLDOWN_BARS;
      }
    }
  }
  sellAll(a: Asset, t: number): Decision {
    const e = this.equity();
    if (a.latest <= 0n) return HOLD;
    const q = (e * QTY) / a.latest;
    if (q <= 0n) return HOLD;
    a.pending = { side: "sell", amount: q < a.qty ? q : a.qty, t };
    return { action: "sell", pct: 100 };
  }
  decide(line: string): Decision {
    let c: unknown;
    try { c = JSON.parse(line); } catch { return HOLD; }
    if (typeof c !== "object" || c === null) return HOLD;
    const rec = c as Record<string, unknown>;
    const asset = rec.asset, t = rec.t, openS = rec.open, closeS = rec.close;
    if (typeof asset !== "string" || typeof t !== "number" || !Number.isInteger(t)) return HOLD;
    const isDigits = (s: unknown): s is string =>
      typeof s === "string" && s.length > 0 && s.length <= 20 && /^[0-9]+$/.test(s);
    if (!isDigits(openS) || !isDigits(closeS)) return HOLD;
    const o = BigInt(openS), k = BigInt(closeS);
    if (o <= 0n || k <= 0n) return HOLD;

    if (t !== this.lastT) { this.lastT = t; this.step += 1; }

    const a = this.asset(asset);
    this.applyPending(a, t, o);
    a.latest = k;
    const price = Number(k) / PBTC;
    a.closes.push(price);
    const kf = 2 / (FAST + 1), ks = 2 / (SLOW + 1);
    a.emaF = a.emaF === null ? price : a.emaF + kf * (price - a.emaF);
    a.emaS = a.emaS === null ? price : a.emaS + ks * (price - a.emaS);
    if (a.qty > 0n) {
      a.barsHeld += 1;
      if (a.peakClose === null || price > a.peakClose) a.peakClose = price;
    }

    const dd = this.drawdown();

    // --- exits first ---
    if (a.qty > 0n) {
      if (dd > DD_EXIT_ALL) return this.sellAll(a, t);
      if (a.entryPrice !== null && price < a.entryPrice * HARD_STOP) return this.sellAll(a, t);
      if (a.peakClose !== null && price < a.peakClose * TRAIL_STOP) return this.sellAll(a, t);
      if (a.fallback && a.barsHeld >= FALLBACK_HOLD_BARS) return this.sellAll(a, t);
      if (a.barsHeld >= MIN_HOLD_BARS && a.emaF !== null && a.emaS !== null && a.emaF < a.emaS)
        return this.sellAll(a, t);
      return HOLD;
    }

    // --- fallback trade ---
    if (this.step >= FALLBACK_STEP && this.tradesFilled === 0 && a.pending === null) {
      let best: string | null = null, bestMom = -Infinity;
      for (const [n, x] of this.assets) {
        const m = x.momentum();
        if (m !== null && m > bestMom) { bestMom = m; best = n; }
      }
      if (best === null && asset === "ETH") best = asset;
      if (best === asset) {
        const e = this.equity();
        const spend = (e * 20n) / 100n;
        let waiting = 0n;
        for (const x of this.assets.values()) if (x.pending?.side === "buy") waiting += x.pending.amount;
        if (spend > 0n && spend <= this.btc - waiting) {
          a.pending = { side: "buy", amount: spend, t };
          a.fallback = true;
          return { action: "buy", pct: 20 };
        }
      }
      return HOLD;
    }

    // --- entries ---
    if (a.closes.length < SLOW || this.step >= LAST_ENTRY_STEP) return HOLD;
    if (a.closes.length < a.cooldownUntil) return HOLD;
    if (dd >= DD_ENTRY_BLOCK) return HOLD;
    if (a.emaF === null || a.emaS === null || a.emaF <= a.emaS) return HOLD;
    if (price <= a.emaS * TREND_BUFFER) return HOLD;
    const mom = a.momentum();
    if (mom === null || mom <= MOM_MIN) return HOLD;
    const vol = a.vol16();
    if (vol === null || vol >= VOL_MAX) return HOLD;
    const ranked = [...this.assets.values()]
      .map((x) => x.momentum()).filter((m): m is number => m !== null)
      .sort((x, y) => y - x);
    if (ranked.length >= 3 && mom < ranked[1]) return HOLD;
    const pct = vol >= VOL_SCALE_AT ? BUY_PCT_VOL : BUY_PCT;
    if (this.exposure() + pct / 100 > MAX_EXPOSURE) return HOLD;
    const e = this.equity();
    const spend = (e * BigInt(pct)) / 100n;
    let waiting = 0n;
    for (const x of this.assets.values()) if (x.pending?.side === "buy") waiting += x.pending.amount;
    if (spend <= 0n || spend > this.btc - waiting) return HOLD;
    a.pending = { side: "buy", amount: spend, t };
    return { action: "buy", pct };
  }
}

const bot = new Bot();
const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  process.stdout.write(JSON.stringify(bot.decide(line.replace(/\r$/, ""))) + "\n");
});
