# token-launch-radar-v3

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Monitorrusak/token-launch-radar-v3/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Monitorrusak/token-launch-radar-v3/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

**Launch Radar** reads DefiLlama's sealed snapshot and accounts for all 758 protocols exactly once: 198 that record no token are ranked, 416 whose token already trades are the price comparables (128 with a market cap, grouped into 91 tokens), and 144 are set aside by a stated rule and listed with their reasons (bridges, liquid staking and restaking, exchange products, versioned and wrapped names). All 40 watchlist protocols are on the board.

An implied value is built from the protocol's own figures:

`implied value = TVL x 7-day carry x multiple x launch odds`

- **Carry**: TVL carried four weeks at half its 7-day pace, kept only because it lowers both held-out misses.
- **Multiple**: a Huber ridge fit of log(market cap / TVL) on the 91 traded tokens. Candidate terms (size curve, category, 7-day growth, months tracked, chain count, products per token) are tried in a fixed order and kept only if they lower both the leave-one-out and the walk-forward miss. Two survive. The held-out miss is x4.3 against x5.4 for a flat multiple; the page prints every verdict.
- **Odds**: a ridge logit of which protocols record a token, by months with no token, TVL tier, category and 7-day growth, turned into the chance of a launch in 12 months. Odds are halved for a traded sibling name and for an inferred parent (at or above the floor, passing every visible rule, yet off the watchlist). Both guards are labelled as inferences on the page.
- **Farm plan**: ten steps per protocol, each with its dollar cost and its hands-on and elapsed time (verify, size, fund, position, points, weekly cadence, holding cost, risk cap, exit trigger in dollars of TVL, verdict). At a stated scenario every row carries the expected drop, fees, holding cost, expected loss, hands-on hours, net dollars and net dollars an hour, and a FARM, MARGINAL or SKIP call whose rule is printed under the board. Most calls are SKIP: that is what the figures say.

Each implied value carries a P25–P75 range, the held-out miss of the multiple only; the page checks that this band holds 55% of walk-forward misses against the 50% it should. A rank band from 100 seeded refits (P10–P90) sits under every rank. The board filters by chain, category, tier, call and quick chips (rising 7 days, under 6 months, odds halved), re-costs every farm at a chosen deposit ($1,000 to $50,000) and drop share (5%, 10%, 15%), and exports the rows in view as CSV.

One file, `dashboard/model.js`, holds the whole model. `main.ts` runs it in Node to write `board.json`, and the static page runs the same file in the browser on the same snapshot and shows whether its table equals `board.json` row for row. That check proves file, page and code agree; it does not prove the model right, and the page says so. There is no clock and no network, so two runs write the same bytes.

## Run it

```sh
mkdir out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
```

Open `out/dashboard/index.html` (no network needed). `node tools/shoot.mjs --out out` retakes the three screenshots at 1440x900 with headless Edge or Chrome; run `main.ts` again afterwards so they land in the dossier.

- `main.ts`: the entrypoint (Node 22, standard library only): board.json, data.js, dashboard/, screenshots/, dossier.json.
- `dashboard/model.js`: buckets, token families, term tests, odds, pricing and the farm plans.
- `dashboard/page.js`, `style.css`, `index.html`: the board, the filters, the set-aside and traded lists, and the detail view (`#/p/<slug>`).
- `lib/gate.ts`: the gate's board rules, checked before anything is written.
- `vendor/makefun-board.ts`: make.fun's dossier library, unchanged from the kit.

Implied values are this board's own claim from the snapshot, not a forecast that any token will launch, and not financial advice. DefiLlama recording no token is not proof that none exists.

---

<sub>Entered on [make.fun](https://make.fun/?ref=p10r0j8a&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
