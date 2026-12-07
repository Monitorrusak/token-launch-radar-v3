// The scorer's board rules, applied here first: a board the gate would refuse never reaches /output.
// Rules are the bounty's own: 100 to 4,000 rows; each a snapshot slug, once, with a name, a whole positive
// implied value and 3 to 12 farm steps of 20 to 600 characters; ranks exactly 1..N; values never rising
// with rank and not all equal; every watchlist slug present.

export interface Row {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
}

export interface SnapshotShape {
  protocols: { slug: string }[];
  watchlist: string[];
}

const MAX_VALUE = 100_000_000_000_000;

/** What is wrong with one row, or null. */
function rowFault(row: Row, known: Set<string>): string | null {
  if (!known.has(row.slug)) return `${row.slug} is not a snapshot protocol`;
  if (row.slug.length > 128 || /\s/.test(row.slug)) return `slug ${JSON.stringify(row.slug)} is malformed`;
  if (typeof row.name !== 'string' || row.name.trim() === '') return `${row.slug}: the name is empty`;
  if (!Number.isInteger(row.rank) || row.rank < 1) return `${row.slug}: rank ${row.rank} is not a positive whole number`;
  const v = row.implied_value_usd;
  if (!Number.isSafeInteger(v) || v < 1 || v > MAX_VALUE) return `${row.slug}: implied value ${v} is not a positive whole dollar amount`;
  if (!Array.isArray(row.farm_steps) || row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug}: farm_steps must hold 3 to 12 steps`;
  for (const step of row.farm_steps) {
    const n = typeof step === 'string' ? step.trim().length : 0;
    if (n < 20 || n > 600) return `${row.slug}: a farm step of ${n} characters (the gate takes 20 to 600)`;
  }
  return null;
}

/** The first rule the board breaks, or null when the gate would pass it. */
export function boardRefusal(rows: Row[], snap: SnapshotShape): string | null {
  if (rows.length < 100 || rows.length > 4000) return `${rows.length} rows (the gate takes 100 to 4,000)`;
  const known = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of rows) {
    const fault = rowFault(row, known);
    if (fault !== null) return fault;
    if (seen.has(row.slug)) return `${row.slug} appears twice`;
    seen.add(row.slug);
  }
  const byRank = [...rows].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) {
    if (byRank[i]!.rank !== i + 1) return `ranks must run 1..${rows.length} once each; position ${i + 1} holds ${byRank[i]!.rank}`;
    if (i > 0 && byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${i + 1} is worth more than rank ${i}`;
  }
  if (new Set(rows.map((r) => r.implied_value_usd)).size === 1) return 'every implied value is the same, which ranks nothing';
  const missing = snap.watchlist.filter((slug) => !seen.has(slug));
  return missing.length === 0 ? null : `${missing.length} watchlist protocols are missing, first ${missing.slice(0, 3).join(', ')}`;
}
