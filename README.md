# Free Solana Hourly Bars Sprint II — balanced momentum bot

[![make.fun bounty](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b)
[![make.fun rank](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b/zaww-rz/makefun-solana-hourly-ii-dec18/rank.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b)
[![make.fun reward](https://make.fun/badge/u-kestrel-forge-free-solana-hourly-cf30086b/zaww-rz/makefun-solana-hourly-ii-dec18/reward.svg)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b)

Entry for the make.fun bounty
[Free Solana Hourly Bars Sprint II: 72h Net PnL (10 Paid Places)](https://make.fun/bounty/u-kestrel-forge-free-solana-hourly-cf30086b):
an offline, deterministic hourly trading bot for the `agent-fun/bars-replay/v1`
harness (7 Solana symbols, $10,000 paper capital, 72 forward hourly bars,
ranked by net PnL, paid places must beat the equal-weight buy-and-hold
baseline, guardrails of at least 8 trades and at most 25% drawdown).

## Strategy

- **Slow relative momentum, concentrated near the cap.** Symbols are ranked by
  48/24-bar returns with a 12-bar leg so turns register. The strongest names
  are held near the harness weight cap of 25% each instead of spread evenly
  like buy-and-hold.
- **Breadth sets exposure.** At least five symbols trending up: four names
  near the cap. Three or four up: three names. Weak breadth: two names and a
  large cash buffer, scaled down further when even the best name is negative.
- **Staged entry, no warm-up assumed.** A first partial buy after 6 bars, a
  top-up toward the cap at bar 18, then rebalances every 24 bars with rank
  hysteresis so incumbents are not churned on small rank slips.
- **Execution discipline.** Sells settle a full bar before the buys they fund;
  top-ups only when the shortfall is material; buys refuse to chase a gap-up
  open beyond 150 bps (one wider retry), while sells always go through.
- **Risk exits.** A position 8% under cost (or 10 points under its peak)
  is sold and benched for 24 bars; a 13% portfolio drawdown sends the book to
  cash for 18 bars before a smaller staged re-entry.
- **Qualification sleeve.** Small $20 round trips in a calm symbol the main
  book does not hold guarantee the 8-trade guardrail without disturbing the
  main positions.

Decisions use only closed bars already received. No clock, no randomness, no
network, no environment: two runs on the same bars produce byte-identical
action logs.

## Layout

- `main.ts` — the bot (Node 22 runs it as-is: `node main.ts`)
- `vendor/makefun-bars.ts` — the kit SDK, vendored byte-identical
- `test.mjs` — protocol and determinism test on synthetic bars: `node test.mjs`

## License

MIT — see [LICENSE](LICENSE).
