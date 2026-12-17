// Protocol + determinism test: feed the bot the same synthetic bars-replay/v1
// stream twice and require byte-identical replies, well-formed orders, and
// at least 8 filled trades under a simple fill model (next-bar open, fee and
// slippage charged, positions flattened at the end like the harness).
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const SYMBOLS = ['FARTCOIN', 'JITOSOL', 'POPCAT', 'RAY', 'SOL', 'WETH', 'WIF'];
const CAPITAL = 10_000_000_000n; // $10,000 in micro-USDC
const BARS = 72;

// Deterministic synthetic prices: distinct drifts so momentum has a ranking.
function priceAt(symbol, bar) {
  const i = SYMBOLS.indexOf(symbol);
  const drift = [0.004, 0.001, -0.002, 0.003, 0.002, 0.0005, -0.001][i];
  const wave = 1 + 0.01 * Math.sin(bar / 5 + i);
  return Math.round(100 * (1 + drift) ** bar * wave * 1e7); // price_scale 7
}

function hello() {
  return {
    type: 'hello',
    protocol: 'agent-fun/bars-replay/v1',
    seed: '42',
    symbols: SYMBOLS.map((symbol) => ({ symbol, mint: '11111111111111111111111111111111', price_scale: 7, qty_scale: 9 })),
    capital: { quote: 'USDC', quote_scale: 6, quote_units: CAPITAL.toString() },
    bar_interval: '1h',
    first_close_ms: 1_800_000_000_000,
    caps: { max_open_positions: 10, max_orders_per_bar: 16, max_weight_bps: 2500, shorts: false, leverage: false },
    fees: { fee_bps: 10, slippage_bps: 5, min_notional_quote_units: '1000000' },
    latency_bars: 1,
  };
}

// qty (scale 9) * price (scale 7) -> micro-USDC (scale 6)
const value = (qty, price) => (qty * price) / 10n ** 10n;

async function runOnce() {
  const child = spawn(process.execPath, ['main.ts'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d; });
  const lines = [];
  let buffer = '';
  const waiters = [];
  child.stdout.on('data', (d) => {
    buffer += d;
    let idx;
    while ((idx = buffer.indexOf('\n')) >= 0) {
      lines.push(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 1);
      waiters.splice(0).forEach((resolve) => resolve());
    }
  });
  const nextLine = async (n) => {
    while (lines.length <= n) await new Promise((resolve) => waiters.push(resolve));
    return lines[n];
  };

  let cash = CAPITAL;
  const positions = new Map(); // symbol -> {qty, cost}
  let pendingOrders = [];
  let filled = 0;
  const replies = [];

  child.stdin.write(`${JSON.stringify(hello())}\n`);
  for (let seq = 0; seq < BARS; seq++) {
    const fills = [];
    // Orders decided on the previous bar fill at this bar's open.
    for (const order of pendingOrders) {
      const open = BigInt(priceAt(order.symbol, seq));
      if (order.side === 'buy') {
        const notional = BigInt(order.notional_quote_units);
        const fee = (notional * 10n) / 10_000n;
        const price = (open * 10_005n) / 10_000n;
        const qty = ((notional - fee) * 10n ** 10n) / price;
        cash -= notional;
        const held = positions.get(order.symbol) ?? { qty: 0n, cost: 0n };
        held.qty += qty;
        held.cost += notional;
        positions.set(order.symbol, held);
        fills.push({ client_id: order.client_id, symbol: order.symbol, side: 'buy', status: 'filled', reason: null, decided_bar: seq - 1, fill_bar: seq, price: price.toString(), qty: qty.toString(), notional_quote_units: notional.toString(), fee_quote_units: fee.toString() });
        filled++;
      } else {
        const held = positions.get(order.symbol);
        const qty = held && held.qty < BigInt(order.qty) ? held.qty : BigInt(order.qty);
        const price = (open * 9_995n) / 10_000n;
        const gross = value(qty, price);
        const fee = (gross * 10n) / 10_000n;
        cash += gross - fee;
        if (held) {
          held.cost = held.qty > 0n ? (held.cost * (held.qty - qty)) / held.qty : 0n;
          held.qty -= qty;
          if (held.qty === 0n) positions.delete(order.symbol);
        }
        fills.push({ client_id: order.client_id, symbol: order.symbol, side: 'sell', status: 'filled', reason: null, decided_bar: seq - 1, fill_bar: seq, price: price.toString(), qty: qty.toString(), notional_quote_units: gross.toString(), fee_quote_units: fee.toString() });
        filled++;
      }
    }
    pendingOrders = [];
    let equity = cash;
    for (const [symbol, held] of positions) equity += value(held.qty, BigInt(priceAt(symbol, seq)));
    const batch = {
      type: 'batch',
      seq,
      t: 1_800_000_000_000 + seq * 3_600_000,
      bars: SYMBOLS.map((symbol) => {
        const p = priceAt(symbol, seq).toString();
        return { symbol, t: 1_800_000_000_000 + seq * 3_600_000, o: p, h: p, l: p, c: p, v: '0', o_depth: ['3000000000000'], c_depth: ['3000000000000'] };
      }),
      fills,
      account: {
        cash_quote_units: cash.toString(),
        positions: [...positions].map(([symbol, held]) => ({ symbol, qty: held.qty.toString(), cost_quote_units: held.cost.toString() })),
        equity_quote_units: equity.toString(),
      },
    };
    child.stdin.write(`${JSON.stringify(batch)}\n`);
    const replyLine = await nextLine(seq);
    replies.push(replyLine);
    const reply = JSON.parse(replyLine);
    assert.equal(reply.type, 'reply');
    assert.equal(reply.seq, seq);
    assert.ok(Array.isArray(reply.orders) && reply.orders.length <= 16, 'order cap');
    for (const order of reply.orders) {
      assert.ok(SYMBOLS.includes(order.symbol), `unknown symbol ${order.symbol}`);
      assert.ok(Number.isInteger(order.max_slippage_bps) && order.max_slippage_bps >= 0 && order.max_slippage_bps <= 10_000);
      if (order.side === 'buy') assert.ok(BigInt(order.notional_quote_units) >= 1_000_000n, 'min notional');
      else assert.equal(order.side, 'sell');
    }
    if (seq < BARS - 1) pendingOrders = reply.orders;
  }
  child.stdin.write(`${JSON.stringify({ type: 'done', seq: BARS, reason: 'end_of_data', account: { cash_quote_units: cash.toString(), positions: [], equity_quote_units: cash.toString() } })}\n`);
  child.stdin.end();
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0, `bot exited ${code}: ${stderr}`);
  return { replies, filled };
}

const first = await runOnce();
const second = await runOnce();
assert.deepEqual(second.replies, first.replies, 'replies must be byte-identical across runs');
assert.ok(first.filled >= 8, `expected >= 8 filled trades, got ${first.filled}`);
const orderCount = first.replies.reduce((n, line) => n + JSON.parse(line).orders.length, 0);
console.log(`ok: ${BARS} synthetic bars, ${orderCount} orders, ${first.filled} filled trades, replies byte-identical across 2 runs`);
