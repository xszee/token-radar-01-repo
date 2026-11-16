import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import './dashboard/app.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const inputFlag = process.argv.indexOf('--input');
const input = inputFlag >= 0 ? process.argv[inputFlag + 1]
  : path.join(process.env.MAKEFUN_INPUT_DIR || '/input', 'snapshot.json');
const output = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const snapshot = JSON.parse(fs.readFileSync(input, 'utf8'));
const radar = (globalThis as any).RadarEngine.buildRadar(snapshot);
const rows = radar.rows;
const seen = new Set(rows.map((row: any) => row.slug));
if (rows.length < 100 || rows.length > 4000) throw new Error('Board row limit');
if (snapshot.watchlist.some((slug: string) => !seen.has(slug))) throw new Error('Missing watchlist row');
for (const [index, row] of rows.entries()) {
  if (row.rank !== index + 1 || !Number.isInteger(row.implied_value_usd)) throw new Error('Invalid rank/value');
  if (index && rows[index - 1].implied_value_usd < row.implied_value_usd) throw new Error('Value order');
  if (row.farm_steps.length !== 7 || row.farm_steps.some((step: string) => step.length < 20 || step.length > 600)) {
    throw new Error(`Invalid plan: ${row.slug}`);
  }
}
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'board.json'), JSON.stringify({ rows }, null, 2) + '\n');
// The browser runs the same model over the exact sealed input, not a second ranking.
fs.writeFileSync(path.join(output, 'data.js'), 'globalThis.RADAR_SNAPSHOT = ' + JSON.stringify(snapshot) + ';\n');
for (const folder of ['dashboard', 'screenshots']) {
  fs.cpSync(path.join(root, folder), path.join(output, folder), { recursive: true });
}
fs.writeFileSync(path.join(output, 'dossier.json'), buildDossier(output, { text_max_bytes: 65536 }));
console.log(JSON.stringify({ rows: rows.length, coverage: radar.coverage, top: rows[0].slug }));
