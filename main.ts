// Token launch radar for make.fun's token-radar-01 (Node 22, standard library only).
//
// What it does, in order:
//   1. reads the sealed snapshot (/input/snapshot.json, or --input <file|dir>);
//   2. runs the value model, dashboard/model.js (the page runs the very same file in the browser);
//   3. refuses its own board if the scorer would (lib/gate.ts);
//   4. writes board.json and data.js (the snapshot and the board, which the page re-checks itself against);
//   5. copies dashboard/ and screenshots/ (each screenshot must be a 1440x900 PNG) and, last, writes dossier.json
//      with make.fun's library, reporting how much of its 64 KiB text budget the dashboard source uses.
// No clock, no network, no unseeded randomness: two runs write the same bytes.
//
// Outside the grader, MAKEFUN_OUTPUT_DIR (or --output) stands in for /output:
//   mkdir out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardRefusal } from './lib/gate.ts';
import type { Row, SnapshotShape } from './lib/gate.ts';
import { buildDossier } from './vendor/makefun-board.ts';

interface Board {
  rows: Row[];
  ledger: { ranked: number; watchlist: number; watchlistTotal: number; traded: number; excluded: number };
  farm: { calls: Record<string, number> };
}

const here = fileURLToPath(new URL('.', import.meta.url));
const model = createRequire(import.meta.url)('./dashboard/model.js') as { build: (snapshot: unknown) => Board };

/** --name value or --name=value from the command line, else the fallback. */
function option(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const joined = process.argv.find((a) => a.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

function stop(message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(1);
}

/** Copies the regular files of `from` (never dot-files) into `to`, sorted by name; returns the names. */
function copyFlat(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names = readdirSync(from)
    .filter((name) => !name.startsWith('.') && statSync(join(from, name)).isFile())
    .sort();
  for (const name of names) copyFileSync(join(from, name), join(to, name));
  return names;
}

/** A PNG's width and height from its IHDR chunk, or null when the file is not a PNG. */
function pngSize(file: string): [number, number] | null {
  const head = readFileSync(file).subarray(0, 24);
  return head.length === 24 && head.toString('latin1', 1, 4) === 'PNG' ? [head.readUInt32BE(16), head.readUInt32BE(20)] : null;
}

const input = option('input', '/input');
const snapshotPath = input.endsWith('.json') ? input : join(input, 'snapshot.json');
if (!existsSync(snapshotPath)) stop(`no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory>`);
const out = option('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshotText = readFileSync(snapshotPath, 'utf8').trim();
const snapshot = JSON.parse(snapshotText) as SnapshotShape;
const board = model.build(snapshot);
const refusal = boardRefusal(board.rows, snapshot);
if (refusal !== null) stop(`the gate would refuse this board: ${refusal}`);

mkdirSync(out, { recursive: true });
const boardText = JSON.stringify(board);
writeFileSync(join(out, 'board.json'), `${boardText}\n`);
// The page recomputes the board from RADAR_SNAPSHOT and shows whether it equals RADAR_BOARD, which is board.json.
writeFileSync(join(out, 'data.js'), `window.RADAR_SNAPSHOT = ${snapshotText};\nwindow.RADAR_BOARD = ${boardText};\n`);

const pageFiles = copyFlat(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFlat(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length !== 3) stop(`screenshots/ holds ${shots.length} files: hand in exactly 3 (1-board, 2-detail, 3-filtered)`);
for (const name of shots) {
  const size = pngSize(join(out, 'screenshots', name));
  if (size === null || size[0] !== 1440 || size[1] !== 900) stop(`screenshots/${name} is ${size === null ? 'not a PNG' : `${size[0]}x${size[1]}`}: every screenshot must be 1440x900 (node tools/shoot.mjs)`);
}

// Written last: the scorer rebuilds the dossier from this /output and compares the bytes.
const dossier = buildDossier(out, { text_max_bytes: 65_536 });
writeFileSync(join(out, 'dossier.json'), dossier);
const dossierBytes = Buffer.byteLength((JSON.parse(Buffer.from(dossier).toString('utf8')) as { text: string }).text);

const { ledger, farm } = board;
const calls = Object.entries(farm.calls).map(([call, n]) => `${n} ${call}`).join(', ');
process.stdout.write(
  `token radar: ${ledger.ranked} pre-token protocols ranked, watchlist ${ledger.watchlist}/${ledger.watchlistTotal}, ` +
    `${ledger.traded} traded tokens used as comparables, ${ledger.excluded} set aside by the house rule; farm calls: ${calls}\n` +
    `token radar: wrote board.json, data.js, dashboard/ (${pageFiles.length} files), screenshots/ (${shots.length}) and dossier.json ` +
    `(text ${dossierBytes} of 65536 bytes)\n`,
);
