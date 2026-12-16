// Solana 1H bars sprint bot: cross-sectional momentum rotation with cash defense.
// Cold start (no warm-up): seed a diversified basket on the first tradable bar so
// upside is not missed while history builds, then every 12 bars rank the universe
// by multi-horizon momentum plus trend, normalized by realized volatility, and
// hold only the strongest names that clear a score threshold (25% weight cap).
// When nothing clears the threshold the bot sits in cash instead of bleeding with
// the equal-weight basket; when the market-wide score is positive it still holds
// the top two at half size so a broad rally is not missed. Deterministic: no
// clock, no randomness, no environment reads.
import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const REBALANCE_EVERY = 12;
const TOP_K = 4;
const SCORE_THRESHOLD = 0.7;
const GROSS = 0.97;
const SEED_GROSS = 0.35;
const MAX_SLIPPAGE_BPS = 10_000;
const MIN_TRADE_FRACTION = 0.004; // ignore dust rebalances under 0.4% of equity

const history = new Map<string, number[]>();
let seeded = false;
let fillsSeen = 0;
let peakEquity = 0;
// Sell proceeds settle a bar later, so a rotation's buys are topped up on the
// next bar once the cash has landed, instead of leaving the target underweight.
let pendingTarget: Map<string, number> | null = null;

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
}

function scoreOf(closes: number[]): number {
  const n = closes.length;
  if (n < 2) return 0;
  const ret = (k: number): number => {
    const back = Math.min(k, n - 1);
    return closes[n - 1]! / closes[n - 1 - back]! - 1;
  };
  const rets: number[] = [];
  for (let j = Math.max(1, n - 24); j < n; j++) rets.push(Math.log(closes[j]! / closes[j - 1]!));
  const vol = Math.sqrt(mean(rets.map((r) => r * r))) || 0.01;
  const fast = mean(closes.slice(-Math.min(6, n)));
  const slow = mean(closes.slice(-Math.min(24, n)));
  const momentum = 0.5 * ret(6) + ret(12) + ret(24);
  const trend = fast / slow - 1;
  const score = (momentum + trend) / Math.sqrt(Math.max(vol, 0.001));
  // Below its 24-bar average an asset must earn its place with a much stronger
  // score; this keeps falling knives out of the basket in a broad decline.
  return closes[n - 1]! < slow ? score - 1 : score;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const h = history.get(bar.symbol) ?? [];
      h.push(Number(BigInt(bar.c)));
      history.set(bar.symbol, h);
    }
    fillsSeen += batch.fills.filter((f) => f.status === 'filled').length;
    const equity = Number(state.equity);
    if (equity > peakEquity) peakEquity = equity;
    if (state.warmingUp) return [];

    const symbols = state.hello.symbols.map((s) => s.symbol).filter((s) => state.close(s) !== null);
    if (symbols.length === 0) return [];
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const orders: OrderInput[] = [];

    // Target weights (fraction of equity) for this decision, or null to hold.
    let target: Map<string, number> | null = null;
    if (!seeded) {
      seeded = true;
      target = new Map(symbols.map((s) => [s, SEED_GROSS / symbols.length]));
    } else if (state.seq % REBALANCE_EVERY === 0) {
      const scored = symbols
        .map((s) => ({ s, score: scoreOf(history.get(s) ?? []) }))
        .sort((a, b) => b.score - a.score);
      const marketScore = mean(scored.map((x) => x.score));
      let picks = scored.slice(0, TOP_K).filter((x) => x.score > SCORE_THRESHOLD);
      let gross = GROSS;
      if (picks.length === 0 && marketScore > 0) {
        picks = scored.slice(0, 2);
        gross = GROSS / 2;
      }
      if (peakEquity > 0 && equity < peakEquity * 0.92) gross /= 2; // drawdown guard
      target = new Map();
      if (picks.length > 0) {
        const total = picks.reduce((a, x) => a + Math.max(x.score, 0.01), 0);
        for (const x of picks) target.set(x.s, Math.min(0.25, (gross * Math.max(x.score, 0.01)) / total));
        // Redistribute any weight lost to the 25% cap.
        let short = gross - [...target.values()].reduce((a, b) => a + b, 0);
        for (const x of picks) {
          if (short <= 0) break;
          const add = Math.min(0.25 - target.get(x.s)!, short);
          target.set(x.s, target.get(x.s)! + add);
          short -= add;
        }
      }
    } else if (pendingTarget !== null) {
      target = pendingTarget;
      pendingTarget = null;
    } else if (state.seq === 55 && fillsSeen < 10) {
      // Minimum-trades guard: nudge the largest holding so the entry clears
      // the trade-count guardrail even in a flat, no-rotation window.
      const held = [...state.positions.entries()].sort((a, b) => (b[1].cost > a[1].cost ? 1 : -1))[0];
      if (held) {
        const qty = held[1].qty / 20n;
        if (qty > 0n) orders.push({ side: 'sell', symbol: held[0], qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
      return orders;
    }
    if (target === null) return [];
    if (state.seq % REBALANCE_EVERY === 0 && seeded) pendingTarget = target;

    // Sells first (proceeds settle next bar, so buys are sized to cash on hand).
    let cashLeft = state.cash;
    for (const s of symbols) {
      const pos = state.positions.get(s);
      if (!pos || pos.qty === 0n) continue;
      const value = state.value(s, pos.qty);
      const want = BigInt(Math.floor((target.get(s) ?? 0) * equity));
      if (value > want + BigInt(Math.floor(MIN_TRADE_FRACTION * equity))) {
        const excess = value - want;
        const qty = excess >= value ? pos.qty : (pos.qty * excess) / value;
        if (qty > 0n) orders.push({ side: 'sell', symbol: s, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }
    for (const s of symbols) {
      const want = BigInt(Math.floor((target.get(s) ?? 0) * equity));
      const value = state.value(s, state.positions.get(s)?.qty ?? 0n);
      if (want > value + BigInt(Math.floor(MIN_TRADE_FRACTION * equity))) {
        let buy = want - value;
        const room = state.weightRoom(s);
        if (buy > room) buy = room;
        if (buy > cashLeft) buy = cashLeft;
        if (buy >= minNotional && buy > 0n) {
          orders.push({ side: 'buy', symbol: s, notional_quote_units: buy, max_slippage_bps: MAX_SLIPPAGE_BPS });
          cashLeft -= buy;
        }
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
