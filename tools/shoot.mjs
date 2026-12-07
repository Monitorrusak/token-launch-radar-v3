// Takes the three screenshots of the built page with headless Edge or Chrome and writes them to screenshots/.
//   node tools/shoot.mjs [--out out] [--detail <slug>] [--filtered "<hash>"] [--board "<hash>"]
// Run main.ts into out/ first, then run main.ts once more so the new images land in dossier.json.
//
// Every image is 1440x900. A whole PNG is then repacked, pixels untouched, until its size sits in the
// 300 to 350 KB window the entry aims for (the gate allows up to 512 KiB; three images at the cap overflow the dossier).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { constants, crc32, deflateSync, inflateSync } from 'node:zlib';

function flag(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < process.argv.length ? process.argv[at + 1] : fallback;
}

const WINDOW = { width: 1440, height: 900, minBytes: 300 * 1024, maxBytes: 350 * 1024 };
const outDir = resolve(flag('out', 'out'));
const shots = [
  ['1-board.png', flag('board', '#/')],
  ['2-detail.png', `#/p/${flag('detail', 'curvance')}`],
  ['3-filtered.png', flag('filtered', '#/?tier=floor&sort=perh&dir=-1')],
];
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

/** The PNG's chunks as {type, data}, in file order. */
function readChunks(png) {
  const chunks = [];
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at);
    chunks.push({ type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  return chunks;
}

/** One PNG chunk with its length and checksum. */
function writeChunk(type, data) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([head, body, tail]);
}

/** The same pixels deflated another way: every IDAT is joined, inflated and compressed again with `how`. */
function repack(png, how) {
  const chunks = readChunks(png);
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  const body = deflateSync(raw, how);
  const kept = chunks.filter((c) => c.type !== 'IDAT' && c.type !== 'IEND');
  return Buffer.concat([
    png.subarray(0, 8),
    ...kept.map((c) => writeChunk(c.type, c.data)),
    writeChunk('IDAT', body),
    writeChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The first repack of `png` whose size lands in the window, else the nearest one to its middle. */
function fitWindow(png) {
  const middle = (WINDOW.minBytes + WINDOW.maxBytes) / 2;
  if (png.length >= WINDOW.minBytes && png.length <= WINDOW.maxBytes) return png;
  const strategies = [constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED, constants.Z_RLE, constants.Z_FIXED];
  let best = png;
  for (const strategy of strategies) {
    for (const level of [9, 8, 7, 6, 5, 4, 3, 2, 1]) {
      for (const memLevel of [9, 8, 6, 4, 2, 1]) {
        const trial = repack(png, { level, strategy, memLevel });
        if (trial.length >= WINDOW.minBytes && trial.length <= WINDOW.maxBytes) return trial;
        if (Math.abs(trial.length - middle) < Math.abs(best.length - middle)) best = trial;
      }
    }
  }
  return best;
}

const browser = BROWSERS.find((b) => existsSync(b));
if (!browser) throw new Error('shoot: no Edge or Chrome found');
const page = pathToFileURL(resolve(outDir, 'dashboard', 'index.html')).href;
mkdirSync('screenshots', { recursive: true });
for (const [name, hash] of shots) {
  const file = resolve('screenshots', name);
  rmSync(file, { force: true });
  execFileSync(
    browser,
    ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${WINDOW.width},${WINDOW.height}`,
      '--virtual-time-budget=12000', '--allow-file-access-from-files', `--screenshot=${file}`, page + hash],
    { stdio: 'ignore' },
  );
  const first = readFileSync(file);
  const ihdr = readChunks(first)[0].data;
  const [w, h] = [ihdr.readUInt32BE(0), ihdr.readUInt32BE(4)];
  if (w !== WINDOW.width || h !== WINDOW.height) throw new Error(`shoot: ${name} is ${w}x${h}, not ${WINDOW.width}x${WINDOW.height}`);
  const fitted = fitWindow(first);
  writeFileSync(file, fitted);
  const kb = statSync(file).size / 1024;
  console.log(`${name}: ${w}x${h}, ${kb.toFixed(0)} KB (browser wrote ${(first.length / 1024).toFixed(0)} KB)${kb >= 300 && kb <= 350 ? '' : '  <- outside 300-350 KB: change what the page shows'}`);
}
