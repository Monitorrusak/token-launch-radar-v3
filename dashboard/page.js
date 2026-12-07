/* Launch Radar page. It types no figure in: it runs Radar.build (model.js) on RADAR_SNAPSHOT, checks the result against
   RADAR_BOARD (board.json) in checkBoard, then draws every view from the recomputed board. Routes: #/ (filters ride in
   the query), #/traded, #/aside, #/p/<slug>. */
(function () {
'use strict';
const R = window.Radar, SNAP = window.RADAR_SNAPSHOT, FILE = window.RADAR_BOARD, usd = R.usd, D = R.SCENARIO, app = document.getElementById('app');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = (x, d = 1) => (x * 100).toFixed(d) + '%', n0 = (x) => x.toLocaleString('en-US'), mo = (m) => (m === null ? 'n/a' : m.toFixed(1));
const signed = (x) => (x < 0 ? '-' : '+') + usd(Math.abs(x)), change = (x) => (x === null ? 'n/a' : (x > 0 ? '+' : '') + x.toFixed(1) + '%');
const START = { q: '', cat: '', chain: '', tier: '', quick: '', call: '', sort: 'rank', dir: 1, dep: D.deposit, share: D.share };
let st = { ...START }, view = 'board', base, proof, built, scroll = 0;
const PRICED = R.price(SNAP);
/** The board at the scenario in the address; the default scenario is the one board.json holds. */
function boardFor() { const key = st.dep + '/' + st.share; if (st.dep === D.deposit && st.share === D.share) return base; if (!built || built.key !== key) built = { key, b: R.build(SNAP, { deposit: st.dep, share: st.share }, PRICED) }; return built.b; }

/** What the page can prove about its own board: equal to board.json, every watchlist slug present, every value stated, ranks in order. */
function checkBoard(fresh) {
  const rows = fresh.rows, same = rows.map((r, i) => JSON.stringify(r) === JSON.stringify(FILE.rows[i])), equal = same.filter(Boolean).length, L = fresh.ledger;
  const steps = rows.reduce((n, r, i) => n + (same[i] ? r.farm_steps.length : 0), 0);
  const watch = rows.filter((r) => r.watchlist).length, stated = rows.filter((r) => Number.isInteger(r.implied_value_usd) && r.implied_value_usd > 0).length;
  const ordered = rows.every((r, i) => r.rank === i + 1 && (i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd));
  const card = ['value', 'odds', 'ledger'].every((k) => JSON.stringify(fresh[k]) === JSON.stringify(FILE[k]));
  return { equal, steps, watch, stated, ordered, card, L, same: equal === rows.length && rows.length === FILE.rows.length && card,
    ledgerOk: L.ranked + L.traded + L.excluded === L.total && watch === L.watchlistTotal };
}

// the address carries the view: #/?tier=watch&sort=perh&dir=-1
const query = () => { const q = new URLSearchParams(); for (const k of Object.keys(START)) if (st[k] !== START[k]) q.set(k, st[k]); return q.toString(); };
function route() {
  const h = location.hash.replace(/^#\/?/, ''), [path, q] = h.split('?');
  if (path.startsWith('p/')) return detail(decodeURIComponent(path.slice(2)));
  if (q !== undefined) { const p = new URLSearchParams(q); st = { ...START }; for (const k of Object.keys(START)) if (p.has(k)) st[k] = typeof START[k] === 'number' ? Number(p.get(k)) : p.get(k); }
  view = ['traded', 'aside'].includes(path) ? path : 'board';
  draw();
}
function go(reset) { if (reset) scroll = 0; history.replaceState(null, '', '#/' + (view === 'board' ? '' : view) + (query() ? '?' + query() : '')); draw(); }

// the board
const TIERS = [['', 'All ranked', () => true], ['watch', 'Watchlist', (r) => r.watchlist], ['parent', 'Parent inferred', (r) => r.parented], ['floor', 'Below the floor', (r) => !r.watchlist && !r.parented]];
const COLS = [['rank', '#', (r) => r.rank, '', 'rank (P10–P90 band under it)'], ['name', 'Protocol', (r) => r.name.toLowerCase(), 'l', 'name'], ['tvl', 'TVL', (r) => r.tvl_usd, '', 'TVL'], ['c7', '7d', (r) => r.change_7d ?? -999, '', '7-day TVL change'],
  ['age', 'No token', (r) => r.months_no_token ?? 999, '', 'months with no token'], ['mult', '× Mult', (r) => r.multiple, '', 'multiple of TVL'], ['launch', '= Launch', (r) => r.launch_value_usd, '', 'value if launched'],
  ['odds', '× Odds', (r) => r.launch_odds, '', '12-month launch odds'], ['implied', '= Implied', (r) => r.implied_value_usd, '', 'implied value, with its P25–P75 range under it'], ['net', 'Call · net', (r) => r.farm.net_usd, '', 'net $'], ['perh', '$ / hour', (r) => r.farm.net_per_hour, '', 'net $ per hour']];
const QUICK = [['up', 'Rising 7d', (r) => r.change_7d >= 5], ['young', 'Under 6 mo', (r) => r.months_no_token !== null && r.months_no_token < 6], ['guard', 'Odds halved', (r) => r.guard < 1]];
const CALLS = [['', 'Any call'], ['FARM', 'FARM'], ['MARGINAL', 'MARGINAL'], ['SKIP', 'SKIP']];

/** The rows in view: filtered by search, tier, category and call, then sorted by the chosen column. */
function visible(b) {
  const q = st.q.trim().toLowerCase(), tier = TIERS.find((t) => t[0] === st.tier) || TIERS[0], col = COLS.find((c) => c[0] === st.sort) || COLS[0], quick = QUICK.find((x) => x[0] === st.quick);
  return b.rows.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) && tier[2](r) && (!st.cat || r.category === st.cat) && (!st.chain || r.chains.includes(st.chain)) && (!quick || quick[2](r)) && (!st.call || r.farm.call === st.call))
    .sort((a, c) => { const x = col[2](a), y = col[2](c); return (x < y ? -1 : x > y ? 1 : a.rank - c.rank) * st.dir; });
}

function proofStrip(b) {
  const k = proof, L = b.ledger, v = b.value, o = b.odds, vals = b.rows.map((r) => r.implied_value_usd), ok = (x) => (x ? 'OK' : 'FAIL');
  const seg = [['ranked', L.ranked, 'var(--gold)'], ['record a token', L.traded, 'var(--mid)'], ['set aside', L.excluded, 'var(--dim)']];
  return `<section class="proof">
  <button class="cell ok" data-tier="watch"><span>Watchlist covered</span><b>${k.watch}/${L.watchlistTotal} <small>${ok(k.watch === L.watchlistTotal)}</small></b><small>all ranked, plus ${L.ranked - k.watch} more</small></button>
  <div class="cell ok"><span>Every ranked row has a value</span><b>${k.stated}/${b.rows.length} <small>${ok(k.stated === b.rows.length && k.ordered)}</small></b><small>${usd(Math.max(...vals))} down to ${usd(Math.min(...vals))}, in order</small></div>
  <div class="cell ${k.same ? 'ok' : 'bad'}"><span>Page vs board.json</span><b>${ok(k.same)} <small>equal</small></b><small>${k.equal}/${b.rows.length} rows, ${n0(k.steps)} steps match the Node run</small></div>
  <div class="cell"><span>${L.total} protocols, each once ${ok(k.ledgerOk)}</span><div class="seg">${seg.map(([t, n, c]) => `<i style="flex:${n};background:${c}" title="${t} ${n}"></i>`).join('')}</div><small>${L.ranked} ranked · ${L.traded} trade · ${L.excluded} set aside</small></div>
  <div class="cell"><span>Held-out check</span><b>×${v.miss_cv.toFixed(1)} <small>miss vs ×${v.flat_cv.toFixed(1)} flat</small></b><small>odds Brier ${o.brier_cv.toFixed(3)} vs ${o.base_cv.toFixed(3)}</small><small>P25–P75 holds ${pct(v.in_band, 0)} of walk-forward misses (50% target)</small></div></section>`;
}

function formulaBar(b) {
  const r = b.rows[0], carry = r.tvl_carried_usd / r.tvl_usd;
  return `<p class="formula"><b>implied value</b> = <span>TVL</span> × <span>7-day carry</span> × <span>multiple</span> × <span>odds from months with no token</span>
  <em>e.g. ${esc(r.name)}: ${usd(r.tvl_usd)} × ${carry.toFixed(3)} × ${r.multiple.toFixed(3)} × ${pct(r.launch_odds)} = <strong>${usd(r.implied_value_usd)}</strong></em></p>`;
}

function railBoard(b, rows) {
  const best = [...rows].sort((a, c) => c.farm.net_per_hour - a.farm.net_per_hour).slice(0, 5), V = b.value, O = b.odds, kept = (t) => (t.key === 'flat' ? 'base' : t.kept ? 'kept' : 'no');
  const terms = (t, f, c) => t.table.map((e) => `<tr><td class="l">${e.key === 'flat' ? c : esc(e.label)}</td><td>${f(e.cv)}</td><td>${f(e.wf)}</td><td class="l ${e.kept && e.key !== 'flat' ? 'up' : 'dim'}">${kept(e)}</td></tr>`).join('');
  return `<aside class="rail">
  <section><h2>Best farms in view <span>by net $ per hour</span></h2>${best.map((r) => `<a class="best" href="#/p/${esc(r.slug)}"><span>${esc(r.name)}</span><span class="call ${r.farm.call}">${r.farm.call}</span><b>${signed(r.farm.net_per_hour)}/h</b></a>`).join('')}
  <p class="note">A big TVL is a small share per dollar, so the best $/h sits in small pools.</p></section>
  <section><h2>Held-out term tests <span>a term stays only if both fall</span></h2><table class="terms"><tr><th class="l">Launch value, ${V.families} traded tokens</th><th>LOO</th><th>Walk</th><th></th></tr>${terms(V, (x) => '×' + x.toFixed(2), 'Flat multiple')}
  <tr><th class="l">Launch odds, ${O.peers} peers (Brier)</th><th>Fold</th><th>Walk</th><th></th></tr>${terms(O, (x) => x.toFixed(3), 'Base rate')}</table>
  <p class="note">LOO: leave one token out. Walk: train on older listings, test on newer. Fold: 10-fold. Terms were picked on these folds, so they flatter the model a little. 7-day carry: miss ×${V.carry.cv.toFixed(2)} with it, ×${V.carry.without_cv.toFixed(2)} without, ${V.carry.used ? 'used' : 'not used'}.</p></section></aside>`;
}

function tr(r, maxV) {
  const w = Math.max(3, Math.round((Math.log(r.implied_value_usd / 3e5) / Math.log(maxV / 3e5)) * 36)), f = r.farm;
  const tags = (r.watchlist ? '<span class="tag w">WATCH</span>' : '') + (r.parented ? '<span class="tag p" title="inferred: above the floor, passing every rule, off the watchlist; odds halved">PARENT?</span>' : '') + (r.twin ? `<span class="tag t" title="a traded token shares its name: odds halved">≈${esc(r.twin)}</span>` : '');
  return `<tr data-slug="${esc(r.slug)}"><td class="n">${r.rank}<span class="sub">${r.rank_band[0]}–${r.rank_band[1]}</span></td><td class="l"><a href="#/p/${esc(r.slug)}">${esc(r.name)}</a>${tags}<span class="sub">${esc(r.category)} · ${esc(r.chains.slice(0, 2).join(', '))}${r.chains.length > 2 ? ' +' + (r.chains.length - 2) : ''}</span></td>
  <td class="n">${usd(r.tvl_usd)}</td><td class="n ${r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : ''}">${change(r.change_7d)}<span class="sub">×${(r.tvl_carried_usd / r.tvl_usd).toFixed(3)}</span></td><td class="n">${mo(r.months_no_token)} mo</td>
  <td class="n">${r.multiple.toFixed(3)}</td><td class="n">${usd(r.launch_value_usd)}</td><td class="n">${pct(r.launch_odds)}${r.guard < 1 ? `<span class="sub">${pct(r.hazard)} ×½</span>` : ''}</td><td class="n val"><i style="width:${w}px"></i><b>${usd(r.implied_value_usd)}</b><span class="sub">${usd(r.implied_p25_usd)}–${usd(r.implied_p75_usd).slice(1)}</span></td>
  <td><span class="call ${f.call}">${f.call} ${signed(f.net_usd).replace(/\.\d\d$/, '')}</span></td><td class="n ${f.net_per_hour > 0 ? 'up' : 'down'}">${signed(f.net_per_hour)}<span class="sub">${f.hands_on_hours.toFixed(1)} h</span></td></tr>`;
}

function draw() {
  const b = boardFor();
  document.getElementById('meta').innerHTML = `Snapshot <b>${esc(b.as_of)}</b> · ${SNAP.protocols.length} protocols · floor ${usd(SNAP.floor_usd)} · <b>${proof.watch}/${SNAP.watchlist.length}</b> watchlist`;
  view === 'board' ? drawBoard(b) : drawOther(b);
  app.removeAttribute('aria-busy');
}

const tabs = (b) => `<nav class="tabs">${[['board', query() ? '?' + query() : '', 'Pre-token, ranked', b.rows.length], ['traded', 'traded', 'Token already trades', b.value.families], ['aside', 'aside', 'Set aside', b.ledger.excluded]]
  .map(([v, h, t, n]) => `<a class="${view === v ? 'on' : ''}" href="#/${h}">${t} <b>${n}</b></a>`).join('')}</nav>`;

function drawBoard(b) {
  const rows = visible(b), col = COLS.find((c) => c[0] === st.sort) || COLS[0], maxV = b.rows[0].implied_value_usd, tier = TIERS.find((t) => t[0] === st.tier) || TIERS[0];
  const cats = [...new Set(b.rows.map((r) => r.category))].sort(), active = [st.q && `“${st.q}”`, st.tier && tier[1], st.cat, st.chain, st.quick && QUICK.find((x) => x[0] === st.quick)[1], st.call].filter(Boolean);
  const chains = new Map(); for (const r of b.rows) for (const c of r.chains) chains.set(c, (chains.get(c) || 0) + 1);
  const opts = (list, now, text) => list.map((x) => `<option value="${esc(x)}"${x === now ? ' selected' : ''}>${text(x)}</option>`).join('');
  app.innerHTML = proofStrip(b) + formulaBar(b) + `<div class="controls">${tabs(b)}<input type="search" id="q" placeholder="Search protocol or slug" value="${esc(st.q)}">
  <select id="cat"><option value="">All categories</option>${cats.map((c) => `<option${c === st.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
  <div class="chips">${TIERS.map((t) => `<button data-tier="${t[0]}" class="${st.tier === t[0] ? 'on' : ''}">${t[1]} <b>${b.rows.filter(t[2]).length}</b></button>`).join('')}</div>
</div>
  <div class="controls"><select id="chain"><option value="">All chains</option>${opts([...chains.keys()].sort((x, y) => chains.get(y) - chains.get(x) || (x < y ? -1 : 1)), st.chain, (c) => esc(c) + ' (' + chains.get(c) + ')')}</select><div class="chips">${QUICK.map((x) => `<button data-quick="${x[0]}" class="${st.quick === x[0] ? 'on' : ''}">${x[1]} <b>${b.rows.filter(x[2]).length}</b></button>`).join('')}</div>
  <div class="chips">${CALLS.map((c) => `<button data-call="${c[0]}" class="${st.call === c[0] ? 'on' : ''}">${c[1]} <b>${b.rows.filter((r) => !c[0] || r.farm.call === c[0]).length}</b></button>`).join('')}</div>
  <label>Deposit <select id="dep">${opts([1000, 5000, 10000, 25000, 50000], st.dep, (d) => usd(Number(d)))}</select></label><label>Drop share <select id="share">${opts([0.05, 0.1, 0.15], st.share, (x) => pct(Number(x), 0))}</select></label>
  <button id="csv">CSV</button>${active.length || st.dep !== D.deposit || st.share !== D.share ? '<button id="clear">Clear</button>' : ''}</div>
  <div class="caption"><span>Showing <b>${rows.length} of ${b.rows.length}</b> protocols${active.length ? ' · filter: <b>' + esc(active.join(' + ')) + '</b>' : ''}</span>
  <span>Sorted by <b>${esc(col[4])} ${st.dir > 0 ? '▲' : '▼'}</b> · rank is by implied value; click a header to re-sort ($ / hour finds the farms)</span></div>
  <div class="layout"><div class="tablewrap" id="wrap"><table><thead><tr>${COLS.map((c) => `<th data-sort="${c[0]}" title="${c[4]}" class="${c[3] || ''}${c[0] === st.sort ? ' sorted' : ''}">${c[1]}${c[0] === st.sort ? (st.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead>
  <tbody>${rows.map((r) => tr(r, maxV)).join('')}</tbody></table>${rows.length ? '' : '<p class="note pad">No protocol matches every filter.</p>'}</div>${railBoard(b, rows)}</div>
  <p class="fine"><b>Calls.</b> FARM: net above $0, $${R.FARM_PER_HOUR} an hour or more, TVL not down 20% in a week. MARGINAL: net above $0. SKIP: $0 or less. <b>Assumed, not in the snapshot:</b> the deposit and drop share chosen above (default ${usd(D.deposit)}, ${pct(D.share, 0)}), ${D.months} months, gas by chain, a hack or depeg loss of 0.3–1.2% a year by TVL, a holding cost of 0.2–0.5% a year by position type, a ${pct(D.billRate, 0)} T-bill; no taxes or KYC fees.
  <b>Odds</b> compare the share of peers with a token at this age and 12 months older: cross-sectional, so Brier scores the share, not a 12-month outcome. Rank bands are 100 seeded refits of both fits. The P25–P75 under an implied value is the held-out multiple miss only; the odds carry more doubt. PARENT? is inferred, not read; it and ≈TOKEN halve the odds. Implied values are this board's claim from the snapshot of ${esc(b.as_of)}, not a forecast or advice.</p>`;
  bind(); document.getElementById('wrap').scrollTop = scroll;
}

/** The two lists behind the board: the traded tokens that set the price curve, and the protocols the house rule leaves out, each with its reason. */
function drawOther(b) {
  const q = st.q.trim().toLowerCase(), has = (...s) => !q || s.some((x) => x.toLowerCase().includes(q)), L = b.ledger, traded = view === 'traded';
  const rows = traded ? b.value.peers.filter((f) => has(f.name, f.key)).sort((x, y) => y.mcap - x.mcap) : L.setAside.filter((p) => has(p.name, p.slug, p.reason));
  const cells = traded ? (f) => `<td class="l mono">${esc(f.key)}</td><td class="l">${esc(f.name)}</td><td class="l mute">${esc(f.category)}</td><td class="n">${usd(f.tvl)}</td><td class="n">${usd(f.mcap)}</td><td class="n">${(f.mcap / f.tvl).toFixed(3)}</td><td class="n">${usd(f.fit)}</td><td class="n">×${Math.exp(Math.abs(Math.log(f.mcap / f.fit))).toFixed(1)}</td>`
    : (p) => `<td class="l">${esc(p.name)} <span class="dim mono">${esc(p.slug)}</span></td><td class="l">${esc(p.reason)}</td><td class="l mute">${esc(p.category)}</td><td class="n">${usd(p.tvl_usd)}</td>`;
  const heads = traded ? ['Token', 'Protocol', 'Category', 'TVL', 'Market cap', 'Cap / TVL', 'Curve says', 'Off by'] : ['Protocol', 'Why it is not ranked', 'Category', 'TVL'];
  app.innerHTML = proofStrip(b) + `<div class="controls">${tabs(b)}<input type="search" id="q" placeholder="Search by name" value="${esc(st.q)}"></div>
  <div class="caption"><span>Showing <b>${rows.length} of ${traded ? b.value.families : L.excluded}</b> ${traded ? `token families · ${L.traded} protocols record a token; ${L.tradedPriced} have a market cap in the snapshot and group into these tokens; ${L.traded - L.tradedPriced} carry none and are not priced`
    : 'protocols · no token on DefiLlama, left off the board by the house rule'}</span></div>
  <div class="layout one"><div class="tablewrap"><table><thead><tr>${heads.map((h, i) => `<th class="${i < 3 ? 'l' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((x) => `<tr>${cells(x)}</tr>`).join('')}</tbody></table></div></div>
  <p class="fine">${traded ? `These tokens already trade, so they are off the board: they set the price curve (fitHuberRidge on market cap / TVL) and the share that record a token (fitRidgeLogit). “Off by” is in-sample; the held-out miss is ×${b.value.miss_cv.toFixed(2)}.`
    : 'Bridges, liquid staking and restaking, and exchange products are wrappers, not launches to farm; a versioned or wrapped name (V2, 1.1) usually continues something with a token or a parent. These are setAsideReason\'s guesses, listed so a reader can overrule them.'}</p>`;
  bind();
}

/** Download the rows in view, with their figures, as CSV. */
function save() {
  const rows = visible(boardFor()), keys = ['rank', 'slug', 'name', 'category', 'tvl_usd', 'change_7d', 'months_no_token', 'multiple', 'launch_value_usd', 'launch_odds', 'implied_value_usd', 'implied_p25_usd', 'implied_p75_usd'];
  const body = [[...keys, 'call', 'net_usd', 'net_per_hour'].join(','), ...rows.map((r) => [...keys.map((k) => JSON.stringify(r[k] ?? '')), r.farm.call, r.farm.net_usd, r.farm.net_per_hour].join(','))].join('\n'), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' })); a.download = 'radar-' + rows.length + '-rows.csv'; a.click(); URL.revokeObjectURL(a.href);
}

function bind() {
  const on = (id, ev, f) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, f); }, wrap = document.getElementById('wrap');
  on('q', 'input', (e) => { st.q = e.target.value; clearTimeout(bind.t); bind.t = setTimeout(() => { go(true); const q = document.getElementById('q'); q.focus(); q.setSelectionRange(q.value.length, q.value.length); }, 250); });
  on('cat', 'change', (e) => { st.cat = e.target.value; go(true); });
  on('chain', 'change', (e) => { st.chain = e.target.value; go(true); });
  on('dep', 'change', (e) => { st.dep = Number(e.target.value); go(); });
  on('share', 'change', (e) => { st.share = Number(e.target.value); go(); });
  on('csv', 'click', save);
  app.querySelectorAll('[data-quick]').forEach((el) => el.addEventListener('click', () => { st.quick = st.quick === el.dataset.quick ? '' : el.dataset.quick; go(true); }));
  on('clear', 'click', () => { st = { ...START }; go(true); });
  app.querySelectorAll('[data-tier]').forEach((el) => el.addEventListener('click', () => { st.tier = st.tier === el.dataset.tier ? '' : el.dataset.tier; if (view !== 'board') { view = 'board'; } go(true); }));
  app.querySelectorAll('[data-call]').forEach((el) => el.addEventListener('click', () => { st.call = el.dataset.call; go(true); }));
  app.querySelectorAll('th[data-sort]').forEach((th) => th.addEventListener('click', () => { const k = th.dataset.sort; st.dir = st.sort === k ? -st.dir : ['rank', 'name'].includes(k) ? 1 : -1; st.sort = k; go(true); }));
  if (wrap) { wrap.addEventListener('scroll', () => { scroll = wrap.scrollTop; }); app.querySelectorAll('tbody tr[data-slug]').forEach((t) => t.addEventListener('click', (e) => { if (e.target.tagName !== 'A') location.hash = '#/p/' + encodeURIComponent(t.dataset.slug); })); }
}

// one protocol
function detail(slug) {
  const b = boardFor(), r = b.rows.find((x) => x.slug === slug), V = b.value, O = b.odds;
  if (!r) { app.innerHTML = `<p class="note pad"><a href="#/${query() ? '?' + query() : ''}">← Board</a> · ${esc(slug)} is not a ranked protocol</p>`; return; }
  const p = SNAP.protocols.find((x) => x.slug === slug), f = r.farm, list = visible(b), at = list.findIndex((x) => x.slug === slug), prev = list[at - 1], next = list[at + 1];
  const carry = r.tvl_carried_usd / r.tvl_usd, near = V.peers.map((q) => ({ ...q, d: Math.abs(Math.log(q.tvl / p.tvl_usd)) + (q.category === r.category ? 0 : 0.7) })).sort((a, c) => a.d - c.d).slice(0, 5);
  const LAB = Object.fromEntries(V.table.map((t) => [t.key, t.label])), OLAB = Object.fromEntries(O.table.map((t) => [t.key, t.label])), guard = r.guard < 1;
  const parts = (list, names, what) => list.map((e) => (e.key === 'base' ? what : esc(names[e.key] || e.key)) + ' ×' + e.factor.toFixed(2)).join(' · ');
  const line = (label, val, note, amount) => `<tr><td class="l">${label}</td><td class="n">${val}</td><td class="l why">${note}</td><td class="bars">${amount ? `<i class="bar" style="width:${Math.max(2, Math.round((Math.log10(amount) - 4) * 16.5))}%"></i>` : ''}</td></tr>`;
  app.innerHTML = `<div class="crumbs"><a href="#/${query() ? '?' + query() : ''}">← Board${query() ? ' (filters kept)' : ''}</a><span>${prev ? `<a href="#/p/${esc(prev.slug)}">‹ #${prev.rank} ${esc(prev.name)}</a>` : ''}${next ? `<a href="#/p/${esc(next.slug)}">#${next.rank} ${esc(next.name)} ›</a>` : ''}</span></div>
  <section class="hero"><div><div class="eyebrow">#${r.rank} of ${b.rows.length} · ${esc(r.category)} · ${r.watchlist ? 'on the watchlist' : r.parented ? 'parent inferred, at or above the floor' : 'below the $50M floor'} · ${esc(p.chains.join(', '))}</div>
  <h1>${esc(r.name)} <span class="call ${f.call}">${f.call} ${signed(f.net_usd)}</span></h1><div class="mute">records no token on DefiLlama (slug <span class="mono">${esc(r.slug)}</span>), tracked since ${esc(p.listed_at || 'an unreported date')}</div></div>
  <div class="worth"><div class="eyebrow">Implied value</div><div class="big">${usd(r.implied_value_usd)}</div><div class="mono mute">${usd(r.launch_value_usd)} if launched × ${pct(r.launch_odds)} odds</div><div class="mono mute">P25–P75 ${usd(r.implied_p25_usd)}–${usd(r.implied_p75_usd).slice(1)} · rank ${r.rank_band[0]}–${r.rank_band[1]} in 100 refits</div></div></section>
  <div class="cols"><section class="card"><h2>How ${usd(r.implied_value_usd)} follows from the snapshot <span>bars: log scale, $10k to $10B</span></h2><table class="wf">
  ${line('TVL today', usd(p.tvl_usd), `DefiLlama, ${b.as_of}`, p.tvl_usd)}
  ${line('7-day carry ×' + carry.toFixed(3), usd(r.tvl_carried_usd), `${change(p.change_7d)} in 7 days, carried 4 weeks at half pace${V.carry.used ? '' : ' (not used: held-out test)'}`, r.tvl_carried_usd)}
  ${line('Multiple ×' + r.multiple.toFixed(3), '', parts(r.value_factors, LAB, 'base') + ' (market cap per dollar of TVL)')}
  ${line('If launched', usd(r.launch_value_usd), `${usd(r.tvl_carried_usd)} × ${r.multiple.toFixed(3)} · P25–P75 ${usd(r.launch_p25_usd)}–${usd(r.launch_p75_usd).slice(1)}`, r.launch_value_usd)}
  ${line('Peers with a token', pct(r.peers_with_token_now), `odds ratios at ${mo(r.months_no_token)} months: ` + parts(r.odds_factors, OLAB, 'base odds'))}
  ${line('Odds ×' + pct(r.launch_odds), '', `${pct(r.peers_with_token_later)} 12 months on: (${pct(r.peers_with_token_later)} − ${pct(r.peers_with_token_now)}) / (1 − ${pct(r.peers_with_token_now)}) = ${pct(r.hazard)}${guard ? ' × ' + r.guard + (r.twin ? ' (traded sibling ' + esc(r.twin) + ')' : ' (inferred parent)') : ''}`)}
  ${line('Implied value', usd(r.implied_value_usd), `${usd(r.launch_value_usd)} × ${pct(r.launch_odds)} · P25–P75 ${usd(r.implied_p25_usd)}–${usd(r.implied_p75_usd).slice(1)}, the held-out multiple miss only`, r.implied_value_usd)}</table></section>
  <section class="card"><h2>Nearest traded tokens <span>the multiple learned from these</span></h2><table class="wf"><tr><th class="l">Token</th><th>TVL</th><th>Cap</th><th>Curve</th></tr>
  ${near.map((q) => `<tr><td class="l">${esc(q.name)} <span class="dim">${esc(q.key)}</span></td><td class="n">${usd(q.tvl)}</td><td class="n">${usd(q.mcap)}</td><td class="n mute">${usd(q.fit)}</td></tr>`).join('')}</table>
  <p class="note">Nearest by TVL, same category first. Cap is market cap; Curve is what the fitted curve says.</p></section></div>
  <section class="card"><h2>Farm plan <span>${usd(b.scenario.deposit)} on ${esc(f.chain)}, ${pct(b.scenario.share, 0)} of the launch to depositors, ${b.scenario.months} months</span></h2>
  <div class="tiles">${[['expected drop', usd(f.drop_usd)], ['fees', usd(f.fees_usd)], ['holding cost', usd(f.hold_usd)], ['expected loss', usd(f.risk_usd)], ['hands-on', f.hands_on_hours.toFixed(1) + ' h'], ['net / hour', signed(f.net_per_hour)], ['break-even odds', pct(f.breakeven_odds)]].map(([a, c]) => `<div><b>${c}</b><span>${a}</span></div>`).join('')}</div>
  <ol class="steps">${r.farm_steps.map((s) => { const i = s.indexOf(': '), head = s.slice(0, i).split(' · '); return `<li><div><b>${esc(head[0])}</b> ${esc(s.slice(i + 2))}</div><div class="cost"><b>${esc(head[1])}</b>${head.slice(2).map(esc).join('<br>')}</div></li>`; }).join('')}</ol></section>`;
  window.scrollTo(0, 0);
}

// start: recompute, check against board.json, draw
base = R.build(SNAP, null, PRICED);
proof = checkBoard(base);
window.addEventListener('hashchange', route);
route();
})();
