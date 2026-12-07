/* Launch radar model. main.ts runs build() in Node for board.json; the page runs this file on the same snapshot and
   compares. Pure: no clock, network or randomness. Order: sortIntoBuckets, groupTradedTokens, chooseTerms, price, costFarm. */
(function (root) {
'use strict';

// stated assumptions (the page prints them)
const SCENARIO = { deposit: 10000, share: 0.1, months: 12, billRate: 0.04 };
const CARRY = { weeks: 4, halfPace: 0.5, clampPct: 25 };       // TVL carried 4 weeks at half its 7-day pace
const UNDATED_MONTHS = 24;                                      // no listing date: counted as 24 months old
const BOOT = 100, RIDGE = 4, MIN_ODDS = 0.005, MAX_ODDS = 0.6, GUARD = 0.5, FARM_PER_HOUR = 10;   // GUARD halves odds for a traded sibling or an inferred parent
const PAYOUT_CHAINS = new Set(['Ethereum', 'Solana', 'Arbitrum', 'Optimism', 'Base', 'Avalanche', 'Polygon', 'Binance', 'Tron', 'TON', 'Sui', 'Aptos', 'Near', 'Bitcoin', 'Stellar', 'Sei', 'Hyperliquid L1']); // exchanges pay USDC out to these directly (assumed)
const GAS = { Ethereum: 4, Bitcoin: 2.5, Tron: 1.2, Avalanche: 0.1, Binance: 0.08, Arbitrum: 0.06, Linea: 0.06, Scroll: 0.06,
  Optimism: 0.05, Base: 0.04, Berachain: 0.05, TON: 0.04, Mantle: 0.03, Sonic: 0.03, Unichain: 0.03, Monad: 0.03, Polygon: 0.02,
  Sui: 0.02, Sei: 0.02, Plasma: 0.02, 'Hyperliquid L1': 0.02, Solana: 0.01, Aptos: 0.01, Near: 0.01, Stellar: 0.01 }; // $ per transaction (house estimate)
const SET_ASIDE = ['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX'];
const VERSION_MARK = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/, DERIVED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_NAME = /^(binance|coinbase|bybit|kraken|bitget|okx|bitfinex|gemini)/i;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const sum = (a) => a.reduce((s, x) => s + x, 0);
const mean = (a) => (a.length ? sum(a) / a.length : 0);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const sigmoid = (t) => 1 / (1 + Math.exp(-t));
const round = (x, d) => Math.round(x * 10 ** d) / 10 ** d;
const quantile = (a, q) => { const s = [...a].sort((x, y) => x - y), at = (s.length - 1) * q, i = Math.floor(at);
  return s.length ? s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (at - i) : 0; };
function usd(n) { const a = Math.abs(n), sign = n < 0 ? '-$' : '$';
  if (a >= 1e9) return sign + (a / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return sign + (a / 1e6).toFixed(1) + 'M';
  if (a >= 1e4) return sign + (a / 1e3).toFixed(1) + 'k';
  return sign + (a >= 100 ? Math.round(a).toLocaleString('en-US') : a.toFixed(2)); }

// 1. every protocol in exactly one bucket
const recordsToken = (p) => p.gecko_id !== null || p.symbol !== null;
function setAsideReason(p) {
  if (SET_ASIDE.includes(p.category)) return p.category;
  if (VERSION_MARK.test(p.name)) return 'Versioned name';
  if (DERIVED_WORD.test(p.name)) return 'Wrapped or staked name';
  if (EXCHANGE_NAME.test(p.name)) return 'Exchange product';
  return null;
}
function monthsWithoutToken(p, asOf) { return p.listed_at ? round((Date.parse(asOf) - Date.parse(p.listed_at)) / 864e5 / 30.44, 1) : null; }
/** traded: records a token; setAside: no token, left out by a stated rule; ranked: the rest. */
function sortIntoBuckets(snap) {
  const watch = new Set(snap.watchlist), b = { traded: [], setAside: {}, ranked: [] };
  for (const p of snap.protocols) {
    const why = recordsToken(p) ? null : setAsideReason(p);
    if (recordsToken(p)) b.traded.push(p); else if (why) (b.setAside[why] = b.setAside[why] || []).push(p); else b.ranked.push(p);
  }
  b.watchlist = b.ranked.filter((p) => watch.has(p.slug));
  // At or above the floor, passing every visible rule, yet off the list: a parent is inferred.
  b.parented = b.ranked.filter((p) => !watch.has(p.slug) && p.tvl_usd >= snap.floor_usd);
  return b;
}

// 2. what traded tokens were worth, against their TVL
/** Protocols sharing a ticker are one token: TVL adds, market cap is the token's, age is the oldest listing. */
function groupTradedTokens(snap) {
  const bySymbol = new Map();
  for (const p of snap.protocols) if (recordsToken(p)) { const k = p.symbol || p.gecko_id; bySymbol.set(k, [...(bySymbol.get(k) || []), p]); }
  const families = [];
  for (const [key, members] of [...bySymbol].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const lead = members.reduce((best, p) => (p.tvl_usd > best.tvl_usd ? p : best));
    if (setAsideReason(lead)) continue;                         // a wrapped, staked or bridged product is no comparable launch
    const dated = members.map((p) => p.listed_at).filter(Boolean).sort(), withChange = members.filter((p) => p.change_7d !== null);
    families.push({ key, name: lead.name, category: lead.category || 'Other', members: members.length, tvl: sum(members.map((p) => p.tvl_usd)),
      mcap: Math.max(0, ...members.map((p) => p.mcap_usd || 0)), growth: withChange.length ? sum(withChange.map((p) => p.change_7d * p.tvl_usd)) / sum(withChange.map((p) => p.tvl_usd)) : 0,
      months: monthsWithoutToken({ listed_at: dated[0] }, snap.as_of), chains: new Set(members.flatMap((p) => p.chains)).size,
      leadWord: (lead.name.toLowerCase().match(/[a-z0-9]+/) || [''])[0] });
  }
  return families;
}

// regression: ridge least squares, a robust (Huber) version, ridge logistic
function solveLinear(A, b) {                                      // Gaussian elimination with partial pivoting
  const n = b.length, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / (M[c][c] || 1e-12); for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / (M[r][r] || 1e-12); }
  return x;
}
/** Weighted ridge normal equations (X'WX + diag(penalty)) b = X'Wz. */
function weightedRidge(X, z, w, penalty) {
  const k = penalty.length, A = penalty.map((p, i) => Object.assign(new Array(k).fill(0), { [i]: p })), b = new Array(k).fill(0);
  X.forEach((x, n) => { const on = []; for (let i = 0; i < k; i++) if (x[i]) on.push(i);
    for (const i of on) { b[i] += w[n] * x[i] * z[n]; for (const j of on) A[i][j] += w[n] * x[i] * x[j]; } });
  return solveLinear(A, b);
}
/** Huber-weighted ridge, ten reweighting rounds, so a few outlier tokens cannot drag the curve. */
function fitHuberRidge(X, y, penalty) {
  let w = y.map(() => 1), b = null;
  for (let round_ = 0; round_ < 10; round_++) {
    b = weightedRidge(X, y, w, penalty);
    const miss = X.map((x, n) => y[n] - dot(x, b)), cut = 1.345 * Math.max(0.05, 1.4826 * quantile(miss.map(Math.abs), 0.5));
    w = miss.map((e) => (Math.abs(e) <= cut ? 1 : cut / Math.abs(e)));
  }
  return b;
}
/** Ridge logistic regression, eight Newton steps. */
function fitRidgeLogit(X, y, penalty) {
  let b = penalty.map(() => 0);
  for (let step = 0; step < 8; step++) {
    const p = X.map((x) => sigmoid(dot(x, b))), w = p.map((q) => Math.max(q * (1 - q), 1e-6));
    b = weightedRidge(X, X.map((x, n) => dot(x, b) + (y[n] - p[n]) / w[n]), w, penalty);
  }
  return b;
}

// candidate terms, each kept only if it lowers BOTH held-out misses
const logTvl = (f) => Math.log(f.tvl) - Math.log(1e8);
const momentum = (f) => clamp(f.growth, -30, 30) / 10;
const VALUE_TERMS = [
  { key: 'size', label: 'Size curve (log TVL)', columns: (f) => [logTvl(f)] },
  { key: 'category', label: 'Category (ridge)', byCategory: true },
  { key: 'growth', label: '7-day TVL growth', columns: (f) => [momentum(f)] },
  { key: 'age', label: 'Months tracked', columns: (f) => [Math.log1p(f.months === null ? UNDATED_MONTHS : f.months)] },
  { key: 'chains', label: 'Chain count', columns: (f) => [Math.log(Math.max(1, f.chains))] },
  { key: 'breadth', label: 'Products per token', columns: (f) => [Math.log(f.members)] },
];
const ODDS_TERMS = [
  { key: 'age', label: 'Months with no token', columns: (f) => [Math.log1p(f.months === null ? UNDATED_MONTHS : f.months), f.months === null ? 1 : 0] },
  { key: 'size', label: 'TVL tier (log)', columns: (f) => [logTvl(f)] },
  { key: 'category', label: 'Category (ridge)', byCategory: true },
  { key: 'growth', label: '7-day TVL growth', columns: (f) => [momentum(f)] },
  { key: 'chains', label: 'Chain count', columns: (f) => [Math.log(Math.max(1, f.chains))] },
];
/** Intercept, each term's columns, one ridge column per category. */
function designFor(terms, categories) {
  const penalty = [0], spans = [];
  for (const t of terms) {
    const from = penalty.length;
    if (t.byCategory) categories.forEach(() => penalty.push(RIDGE)); else t.columns({ tvl: 1e8, growth: 0, months: 0, chains: 1, members: 1 }).forEach(() => penalty.push(0.01));
    spans.push({ key: t.key, from, to: penalty.length });
  }
  const row = (f) => [1, ...terms.flatMap((t) => (t.byCategory ? categories.map((c) => (f.category === c ? 1 : 0)) : t.columns(f)))];
  return { penalty, spans, row };
}
// Value target: log(market cap / TVL); with no terms it is the flat-multiple baseline.
const valueTarget = (f) => Math.log(f.mcap) - Math.log(f.tvl);
const fitValue = (items, terms, cats) => { const d = designFor(terms, cats); return { d, b: fitHuberRidge(items.map(d.row), items.map(valueTarget), d.penalty) }; };
const fitOdds = (items, terms, cats) => { const d = designFor(terms, cats); return { d, b: fitRidgeLogit(items.map(d.row), items.map((f) => f.y), d.penalty) }; };

/** Walk-forward folds: oldest listings first; train on the past, test the next block. */
function walkForwardFolds(items) {
  const order = items.map((f, i) => [f.months === null ? 1e9 : f.months, i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map((e) => e[1]);
  const n = order.length, start = Math.floor(n * 0.4), step = Math.ceil((n - start) / 3), folds = [];
  for (let s = start; s < n; s += step) folds.push({ train: order.slice(0, s), test: order.slice(s, s + step) });
  return folds;
}
const everyKth = (n, k) => Array.from({ length: k }, (_, f) => ({ train: [...Array(n).keys()].filter((i) => i % k !== f), test: [...Array(n).keys()].filter((i) => i % k === f) }));
function heldOut(items, folds, fit, miss, loss) {
  const misses = [];
  for (const { train, test } of folds) { const m = fit(train.map((i) => items[i])); for (const i of test) misses.push(miss(m, items[i])); }
  return { loss: mean(misses.map(loss)), misses };
}
function testValueTerms(fams, terms, cats) {
  const fit = (tr) => fitValue(tr, terms, cats), miss = (m, f) => valueTarget(f) - dot(m.d.row(f), m.b);
  const loo = heldOut(fams, everyKth(fams.length, fams.length), fit, miss, Math.abs), wf = heldOut(fams, walkForwardFolds(fams), fit, miss, Math.abs);
  return { cv: loo.loss, wf: wf.loss, misses: loo.misses, wfMisses: wf.misses };
}
function testOddsTerms(pop, terms, cats) {
  const fit = (tr) => fitOdds(tr, terms, cats), miss = (m, f) => sigmoid(dot(m.d.row(f), m.b)) - f.y, sq = (e) => e * e;
  return { cv: heldOut(pop, everyKth(pop.length, 10), fit, miss, sq).loss, wf: heldOut(pop, walkForwardFolds(pop), fit, miss, sq).loss };
}
/** Forward selection in a fixed order: a term stays only if both held-out misses fall; every verdict is kept. */
function chooseTerms(candidates, test) {
  let kept = [], now = test([]); const table = [{ key: 'flat', kept: true, cv: now.cv, wf: now.wf }];
  for (const t of candidates) {
    const trial = test([...kept, t]), ok = trial.cv < now.cv && trial.wf < now.wf;
    table.push({ key: t.key, label: t.label, kept: ok, cv: trial.cv, wf: trial.wf });
    if (ok) { kept = [...kept, t]; now = trial; }
  }
  return { kept, table, final: now };
}

// 4. price each pre-token protocol
const asPeer = (p, asOf) => ({ tvl: p.tvl_usd, growth: p.change_7d ?? 0, months: monthsWithoutToken(p, asOf), chains: Math.max(1, p.chains.length), category: p.category || 'Other', members: 1 });
/** TVL carried four weeks at half its 7-day pace (clamped at +-25%): the factor on today's TVL. */
const carryFactor = (growth) => (1 + (clamp(growth, -CARRY.clampPct, CARRY.clampPct) / 100) * CARRY.halfPace) ** CARRY.weeks;
const firstWord = (name) => (name.toLowerCase().match(/[a-z0-9]+/) || [''])[0];

/** Held-out term choices, both fits, and every pre-token row priced and sorted. */
function price(snap) {
  const buckets = sortIntoBuckets(snap), fams = groupTradedTokens(snap), comps = fams.filter((f) => f.mcap > 0 && f.tvl > 0);
  const valueCats = [...new Set(comps.map((f) => f.category))].sort(), valueRun = chooseTerms(VALUE_TERMS, (t) => testValueTerms(comps, t, valueCats));
  // Carry TVL by its 7-day pace only if both held-out misses fall (same terms and folds, TVL swapped).
  const carried = comps.map((f) => ({ ...f, tvl: f.tvl * carryFactor(f.growth) })), carryRun = testValueTerms(carried, valueRun.kept, valueCats);
  const useCarry = carryRun.cv < valueRun.final.cv && carryRun.wf < valueRun.final.wf, training = useCarry ? carried : comps;
  const valueFit = fitValue(training, valueRun.kept, valueCats), valueTest = useCarry ? carryRun : valueRun.final;
  // who records a token: every traded family (y = 1) against every ranked protocol (y = 0)
  const pop = [...fams.map((f) => ({ ...f, y: 1 })), ...buckets.ranked.map((p) => ({ ...asPeer(p, snap.as_of), y: 0 }))];
  const oddsCats = [...new Set(pop.map((f) => f.category))].sort(), oddsRun = chooseTerms(ODDS_TERMS, (t) => testOddsTerms(pop, t, oddsCats));
  if (!oddsRun.kept.some((t) => t.key === 'age')) oddsRun.kept.unshift(ODDS_TERMS[0]);   // the horizon needs an age
  const oddsFit = fitOdds(pop, oddsRun.kept, oddsCats);
  /** Share of peers that record a token now and 12 months older, and the launch odds between them. */
  const oddsAt = (fit, peer) => { const at = (extra) => sigmoid(dot(fit.d.row({ ...peer, months: (peer.months ?? UNDATED_MONTHS) + extra }), fit.b)), now = at(0), later = at(SCENARIO.months);
    return { now, later, hazard: clamp((later - now) / (1 - now), MIN_ODDS, MAX_ODDS) }; };
  const missQ = [0.25, 0.75].map((q) => quantile(valueTest.misses, q)), sibling = new Map(), parented = new Set(buckets.parented);
  // Honesty of that band: the share of walk-forward misses (a different split from the one that set it) inside it.
  const inBand = valueTest.wfMisses.filter((m) => m >= missQ[0] && m <= missQ[1]).length / valueTest.wfMisses.length;
  for (const f of fams) if (f.leadWord.length >= 4) sibling.set(f.leadWord, f);
  const rows = buckets.ranked.map((p) => {
    const peer = asPeer(p, snap.as_of), tvl4w = useCarry ? p.tvl_usd * carryFactor(peer.growth) : p.tvl_usd, g = { ...peer, tvl: tvl4w };
    const multiple = Math.exp(dot(valueFit.d.row(g), valueFit.b)), { now, later, hazard } = oddsAt(oddsFit, peer);
    const twin = sibling.get(firstWord(p.name)) || null, guard = twin || parented.has(p) ? GUARD : 1;
    return { p, peer, g, tvl4w, multiple, launchValue: tvl4w * multiple, now, later, hazard, guard, twin, parent: parented.has(p), odds: hazard * guard, implied: tvl4w * multiple * hazard * guard };
  }).sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : 1));
  // How far the order moves with the fit: BOOT seeded refits on resampled tokens and peers, terms fixed.
  let seed = 20261214; const rand = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const resample = (a) => a.map(() => a[Math.floor(rand() * a.length)]), ranks = rows.map(() => []);
  for (let b = 0; b < BOOT; b++) {
    const vf = fitValue(resample(training), valueRun.kept, valueCats), of = fitOdds(resample(pop), oddsRun.kept, oddsCats);
    const vals = rows.map((r) => r.tvl4w * Math.exp(dot(vf.d.row(r.g), vf.b)) * oddsAt(of, r.peer).hazard * r.guard);
    vals.forEach((v, i) => ranks[i].push(1 + vals.filter((w) => w > v).length));
  }
  rows.forEach((r, i) => { r.band = [0.1, 0.9].map((q) => Math.round(quantile(ranks[i], q))); });
  return { buckets, fams, comps, valueRun, valueFit, valueTest, carryRun, useCarry, valueCats, oddsRun, oddsFit, oddsCats, pop, rows, missQ, inBand, asOf: snap.as_of };
}

// 5. cost the farm: dollars and time for every step
const KINDS = [[/Lending|Collateral/, 'lend'], [/CDP/, 'cdp'], [/Dex|Liquidity|Launchpad|OTC/, 'dex'], [/Derivatives|Options|Prediction/, 'perp'],
  [/RWA|CeDeFi|Card|Payments/, 'rwa'], [/Staking|Restaking|Governance/, 'stake'], [/Chain|Privacy/, 'chain']];
const ACTIONS = {                                  // [what to do, transactions, hands-on minutes, elapsed, holding cost a year, what that cost is]
  lend: ["supply USDC to {n}'s largest market and borrow at most 30% against it once, health factor above 2.5", 3, 25, '2 h', 0.003, 'borrow interest above the supply yield'],
  cdp: ['lock the accepted collateral in {n}, mint its stablecoin at no more than 40% of the limit, park it in the savings or pool product if there is one, repay at exit', 4, 30, '2 h', 0.003, 'stability fees on the minted debt'],
  dex: ["add liquidity to {n}'s deepest stable pair and make two small swaps through it", 3, 20, '1 h', 0.005, 'slippage and impermanent loss'],
  perp: ['deposit USDC as margin on {n} and place two small maker orders a week at 2x leverage or less', 3, 25, '1 h', 0.005, 'funding and trading fees'],
  rwa: ["finish {n}'s onboarding (KYC where asked) and subscribe the minimum to its flagship fund", 2, 45, '1-3 days', 0.002, 'fund fees above the T-bill yield'],
  stake: ['deposit the accepted asset into {n} and delegate it to one active operator', 2, 20, '1 h', 0.002, 'operator fees and unbonding lag'],
  chain: ['bridge into {n} and use five native apps once each (swap, lend, mint, stake, vote)', 5, 35, '2 h', 0.005, 'bridge slippage and an idle balance'],
  vault: ["deposit USDC into {n}'s largest vault or strategy that publishes a risk report", 2, 15, '1 h', 0.002, 'vault fees'],
};
const kindOf = (category) => (KINDS.find(([re]) => re.test(category || '')) || [0, 'vault'])[1];
/** Expected yearly loss to a hack, depeg or rug, from the snapshot's own figures (tiers stated on the page). */
function riskPerYear(p) {
  const months = p.months_no_token;
  return (p.tvl_usd >= 1e8 ? 0.003 : p.tvl_usd >= 2e7 ? 0.006 : 0.012) + (months !== null && months < 6 ? 0.005 : 0) + ((p.change_7d ?? 0) <= -15 ? 0.005 : 0);
}
const hours = (min) => (min >= 90 ? (min / 60).toFixed(1) + ' h' : Math.round(min) + ' min');
const step = (name, cost, min, elapsed, text) => `${name} · ${usd(cost)} · ${hours(min)} hands-on · ${elapsed} elapsed: ${text}`;

/** One protocol's farm at one scenario: each step with dollars, hands-on and elapsed time, then totals and the call. */
function costFarm(p, v, sc) {
  const chains = p.chains.length ? p.chains : ['Ethereum'], gasOf = (c) => GAS[c] ?? 0.3, direct = chains.filter((c) => PAYOUT_CHAINS.has(c)), weeks = Math.round(sc.months * 4.345);
  const chain = [...(direct.length ? direct : chains)].sort((a, b) => gasOf(a) - gasOf(b) || (a < b ? -1 : 1))[0], gas = gasOf(chain), bridged = !PAYOUT_CHAINS.has(chain);
  const [action, txs, actMin, actElapsed, drag, dragWhat] = ACTIONS[kindOf(p.category)], rate = riskPerYear({ ...p, months_no_token: v.peer.months });
  const money = { fund: round((chain === 'Ethereum' ? 3 : 1) + gas + (bridged ? 3.5 : 0), 2), position: round(gas * txs, 2), cadence: round(gas * sc.months, 2), risk: round(sc.deposit * rate * sc.months / 12, 2), hold: round(sc.deposit * drag * sc.months / 12, 2), exit: round(gas * 2, 2) };
  const weekly = rate > 0.008 ? 5 : 3, mins = { verify: 15, size: 5, fund: bridged ? 35 : 20, position: actMin, points: 10, cadence: weeks * weekly + sc.months * 6 + 20, risk: 5, exit: 15 };
  const fees = round(money.fund + money.position + money.cadence + money.exit, 2), handsOn = sum(Object.values(mins)) / 60;
  const ifLaunch = (sc.deposit / v.tvl4w) * v.launchValue * sc.share, drop = ifLaunch * v.odds, net = drop - fees - money.hold - money.risk, perHour = net / handsOn;
  const breakeven = (fees + money.hold + money.risk) / Math.max(ifLaunch, 1e-9), shrinking = (p.change_7d ?? 0) <= -20, bill = sc.deposit * sc.billRate * sc.months / 12;
  const call = net > 0 && perHour >= FARM_PER_HOUR && !shrinking ? 'FARM' : net > 0 ? 'MARGINAL' : 'SKIP', young = v.peer.months !== null && v.peer.months < 6;
  const floorShare = (p.change_7d ?? 0) <= -15 ? 0.75 : 0.6, floorTvl = Math.round(p.tvl_usd * floorShare), keep = usd(Math.max(2, gas * 10)), wd = usd(chain === 'Ethereum' ? 3 : 1);
  const steps = [
    step('Verify', 0, mins.verify, 'same day', `open defillama.com/protocol/${p.slug}, follow its link to ${p.name}'s site, check that no token, claim or TGE page is live. DefiLlama showing none is not proof.`),
    step('Size', 0, mins.size, 'same day', `a ${usd(sc.deposit)} deposit is ${((sc.deposit / v.tvl4w) * 1e6).toFixed(1)} ppm of its ${usd(v.tvl4w)} projected TVL. If ${usd(v.launchValue)} launches with ${Math.round(sc.share * 100)}% to depositors pro rata the slice is ${usd(ifLaunch)}; at ${(v.odds * 100).toFixed(1)}% odds in ${sc.months} months the expected drop is ${usd(drop)}.`),
    step('Fund', money.fund, mins.fund, bridged ? '~2 h' : '~1 h', bridged ? `withdraw USDC from an exchange to Base (${wd} fee), bridge to ${chain} (${usd(3.5)}; no exchange is assumed to pay out there) and send one ${usd(gas)} transaction; keep ${keep} for gas.`
      : `withdraw USDC from an exchange straight to ${chain}, ${chains.length > 1 ? 'its cheapest direct chain of ' + chains.length : 'its only chain'}: ${wd} withdrawal fee plus ${usd(gas)} for one transaction; keep ${keep} for gas.`),
    step('Position', money.position, mins.position, actElapsed, `on ${chain}, ${action.replace('{n}', p.name)} (${txs} transactions at ${usd(gas)} each).`),
    step('Points', 0, mins.points, 'same day', young ? 'under 6 months old, so expect a first points season: link the wallet now and note the season end.'
      : `tracked ${v.peer.months === null ? 'an unreported time' : v.peer.months.toFixed(0) + ' months'} with no token: look for a points page and link the wallet; with none, the drop rides time-weighted deposits.`),
    step('Weekly cadence', money.cadence, mins.cadence, `${weeks} weeks`, `each week ${weekly} minutes on the position and its TVL, each month 6 more to claim or compound (1 transaction, ${usd(gas)}); log every transaction hash, date and amount, so a claim can prove time-weighted deposits.`),
    step('Holding', money.hold, 0, `${weeks} weeks`, `assumed ${round(drag * 100, 1)}% a year of the deposit for ${dragWhat} (${usd(money.hold)} over ${sc.months} months); the snapshot has no figure for it.`),
    step('Risk cap', money.risk, mins.risk, '5 min', `expected loss to a hack, depeg or rug is ${round(rate * 100, 1)}% a year for its size, age and trend (${usd(money.risk)} over ${sc.months} months). Cap it at ${usd(sc.deposit)}, no leverage above 2x; a token that never comes is the other way to lose.`),
    step('Exit trigger', money.exit, mins.exit, 'any day', `withdraw the same day if its TVL prints below ${usd(floorTvl)} (${Math.round(floorShare * 100)}% of today's ${usd(p.tvl_usd)}), if one week prints below -25%, or if ${sc.months} months pass with no token; so does an announced drop under 2% of supply.`),
    `Verdict · ${call} ${net >= 0 ? '+' : '-'}${usd(Math.abs(net))} · ${hours(handsOn * 60)} hands-on · ${weeks} weeks elapsed: expected drop ${usd(drop)} minus fees ${usd(fees)} minus holding cost ${usd(money.hold)} minus expected loss ${usd(money.risk)} = ${usd(net)}, ${usd(perHour)} an hour${shrinking && net > 0 && perHour >= FARM_PER_HOUR ? ' (held at MARGINAL: TVL down 20% this week)' : ''}. It breaks even at ${(Math.min(breakeven, 9.99) * 100).toFixed(1)}% odds against the model's ${(v.odds * 100).toFixed(1)}%. The deposit otherwise earns a ${round(sc.billRate * 100, 0)}% T-bill (${usd(bill)}).`,
  ];
  return { chain, gas, bridged, fees, hold: money.hold, risk: money.risk, rate, ifLaunch, drop, handsOn, weeks, net, perHour, breakeven, call, floorTvl, bill, steps };
}

/** The whole board for one scenario: ranked rows with every figure behind them, the held-out evidence, the ledger. */
function build(snap, scenario, priced) {
  const sc = { ...SCENARIO, ...(scenario || {}) }, run = priced || price(snap), watch = new Set(snap.watchlist), trained = (f) => (run.useCarry ? f.tvl * carryFactor(f.growth) : f.tvl);
  const parts = (fit, f) => { const x = fit.d.row(f); return [{ key: "base", v: fit.b[0] }, ...fit.d.spans.map((s) => ({ key: s.key, v: sum(x.slice(s.from, s.to).map((c, i) => c * fit.b[s.from + i])) }))]; };
  const rows = run.rows.map((r, i) => {
    const p = r.p, f = costFarm(p, r, sc), at = (q) => Math.max(1, Math.round(r.launchValue * Math.exp(q) * r.odds)), lowV = at(run.missQ[0]), highV = at(run.missQ[1]);
    return { rank: i + 1, slug: p.slug, name: p.name, category: p.category || 'Other', chains: p.chains, tvl_usd: p.tvl_usd, change_7d: p.change_7d, months_no_token: r.peer.months,
      watchlist: watch.has(p.slug), parented: r.parent, twin: r.twin ? r.twin.key : null, tvl_carried_usd: Math.round(r.tvl4w), multiple: round(r.multiple, 4), launch_value_usd: Math.round(r.launchValue),
      launch_p25_usd: Math.round(r.launchValue * Math.exp(run.missQ[0])), launch_p75_usd: Math.round(r.launchValue * Math.exp(run.missQ[1])), launch_odds: round(r.odds, 4), hazard: round(r.hazard, 4), guard: r.guard,
      peers_with_token_now: round(r.now, 3), peers_with_token_later: round(r.later, 3), implied_value_usd: Math.max(1, Math.round(r.implied)),
      implied_p25_usd: lowV, implied_p75_usd: highV, rank_band: r.band,
      value_factors: parts(run.valueFit, r.g).map((e) => ({ key: e.key, factor: round(Math.exp(e.v), 4) })),
      odds_factors: parts(run.oddsFit, r.peer).map((e) => ({ key: e.key, factor: round(Math.exp(e.v), 4) })),
      farm: { chain: f.chain, drop_usd: round(f.drop, 2), fees_usd: f.fees, hold_usd: f.hold, risk_usd: f.risk, risk_rate: round(f.rate, 4), hands_on_hours: round(f.handsOn, 2), net_usd: round(f.net, 2), net_per_hour: round(f.perHour, 2), breakeven_odds: round(Math.min(f.breakeven, 9.99), 4), call: f.call },
      farm_steps: f.steps };
  });
  const calls = { FARM: 0, MARGINAL: 0, SKIP: 0 }; for (const r of rows) calls[r.farm.call]++;
  const flat = run.valueRun.table[0], vf = run.valueTest, of = run.oddsRun.final, oflat = run.oddsRun.table[0], B = run.buckets;
  const setAside = Object.entries(B.setAside).flatMap(([reason, ps]) => ps.map((p) => ({ name: p.name, slug: p.slug, reason, category: p.category || 'Other', tvl_usd: p.tvl_usd })))
    .sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1)));
  const table = (t, x) => t.table.map((e) => ({ key: e.key, label: e.label || null, kept: e.kept, cv: round(x(e.cv), 4), wf: round(x(e.wf), 4) }));
  return { as_of: run.asOf, scenario: sc, rows,
    value: { kept: run.valueRun.kept.map((t) => t.key), families: run.comps.length, table: table(run.valueRun, Math.exp),
      miss_cv: round(Math.exp(vf.cv), 3), flat_cv: round(Math.exp(flat.cv), 3), in_band: round(run.inBand, 3),
      carry: { used: run.useCarry, cv: round(Math.exp(run.carryRun.cv), 3), wf: round(Math.exp(run.carryRun.wf), 3), without_cv: round(Math.exp(run.valueRun.final.cv), 3), without_wf: round(Math.exp(run.valueRun.final.wf), 3) },
      peers: run.comps.map((f) => ({ key: f.key, name: f.name, category: f.category, tvl: f.tvl, mcap: f.mcap, months: f.months, fit: Math.round(trained(f) * Math.exp(dot(run.valueFit.d.row({ ...f, tvl: trained(f) }), run.valueFit.b))) })) },
    odds: { kept: run.oddsRun.kept.map((t) => t.key), table: table(run.oddsRun, (x) => x), brier_cv: round(of.cv, 4), base_cv: round(oflat.cv, 4), peers: run.pop.length },
    ledger: { ranked: B.ranked.length, watchlist: B.watchlist.length, watchlistTotal: snap.watchlist.length, parented: B.parented.length, traded: B.traded.length, tradedPriced: B.traded.filter((p) => p.mcap_usd > 0).length,
      setAside, excluded: setAside.length, total: snap.protocols.length, floor: snap.floor_usd },
    farm: { calls } };
}

const api = { build, price, usd, SCENARIO, FARM_PER_HOUR };
if (typeof module === 'object' && module.exports) module.exports = api; else root.Radar = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
