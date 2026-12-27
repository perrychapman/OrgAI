import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runBenchmark } from './lib/map-bench/benchmark.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
let output, tokenizerPath;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--output') output = args[++i];
  else if (args[i] === '--tokenizer-path') tokenizerPath = args[++i];
  else throw new Error(`Unknown argument: ${args[i]}`);
}
if (!output) throw new Error('Usage: node scripts/bench-project-map.mjs --output <directory> [--tokenizer-path <absolute js-tiktoken path>]');
if (tokenizerPath && !isAbsolute(tokenizerPath)) throw new Error('--tokenizer-path must be absolute');
const require = createRequire(import.meta.url);
let count;
if (tokenizerPath) {
  const tokenizer = require(tokenizerPath);
  const encoding = tokenizer.getEncoding('o200k_base');
  count = text => encoding.encode(text).length;
}
const load = require('jiti').createJiti(import.meta.url, { fsCache: false, alias: { '@shared': join(root, 'src/shared') } });
const { ProjectIndex } = load(join(root, 'src/main/projectMap/index.ts'));
const report = await runBenchmark(ProjectIndex, count);
const groups = {};
for (const row of report.rows) {
  const key = `${row.kind}/r${row.revision}/${row.level}/${row.method}`;
  const group = groups[key] ??= { cases: 0, evidenceFound: 0, evidenceTotal: 0, allEvidence: 0, answerLiteral: 0, totalBytes: 0, elapsedMs: 0, fallbacks: 0 };
  group.cases++; group.evidenceFound += row.coverage.evidenceFound; group.evidenceTotal += row.coverage.evidenceTotal;
  group.allEvidence += Number(row.coverage.allEvidence); group.answerLiteral += Number(row.coverage.answerLiteral);
  group.totalBytes += row.traffic.totalBytes; group.elapsedMs += row.elapsedMs; group.fallbacks += Number(Boolean(row.fallback));
  if (row.traffic.totalTokens !== undefined) group.totalTokens = (group.totalTokens ?? 0) + row.traffic.totalTokens;
}
report.groups = groups;
const directory = resolve(output);
await mkdir(directory, { recursive: true });
await writeFile(join(directory, 'project-map-benchmark.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ output: join(directory, 'project-map-benchmark.json'), groups, rebuildMismatches: report.incrementalVsRebuild.filter(x => !x.sameText).length }, null, 2));
