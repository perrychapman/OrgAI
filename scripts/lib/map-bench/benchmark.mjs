import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { mapFixture } from './cases.mjs';

export const budgets = { simple: 1800, standard: 3000, complex: 4500, critical: 6000 };
const hash = text => createHash('sha256').update(text).digest('hex');
export function sources(files, kind) {
  const stamps = new Map(Object.entries(files).map(([id, text]) => [id, hash(text)]));
  return { list: async () => ({ files: Object.keys(files).sort(), partial: false, stamps }),
    stamp: async id => stamps.get(id),
    read: async id => id in files ? { text: files[id], revision: stamps.get(id) } : undefined,
    info: id => id in files ? { title: id, kind: kind === 'code' ? 'code' : id === 'engagement.md' ? 'brief' : 'note', by: 'user' } : undefined };
}
const stop = new Set('what which who when where how does did is the a an for of to in by on and or with through from that this as an if be before after'.split(' '));
function words(text) { return [...new Set((text.toLowerCase().match(/[a-z0-9_]+/g) ?? []).filter(x => x.length > 2 && !stop.has(x)))]; }
// Rank only the question and source text, never benchmark answer or evidence.
export function lexical(files, query, budget) {
  const terms = words(query), candidates = [];
  for (const [file, body] of Object.entries(files)) {
    const lines = body.split('\n');
    const path = file.toLowerCase();
    const nameHits = terms.filter(term => path.includes(term)).length;
    const other = terms.filter(term => !path.includes(term));
    for (let i = 0; i < lines.length; i++) {
      const text = lines[i].toLowerCase();
      const score = nameHits + other.filter(term => text.includes(term)).length;
      if (score) candidates.push({ file, i, score, lines });
    }
  }
  candidates.sort((a,b) => b.score - a.score || a.file.localeCompare(b.file) || a.i - b.i);
  const selected = new Map();
  // Charge JSON array brackets and commas exactly once. Re-serializing
  // the entire prefix on every rejected hit slows down large baselines.
  let used = 2;
  for (const hit of candidates) {
    if (budget-used < 29) break; // even an empty {"file":"","line":1,"text":""} needs 30
    for (let n = Math.max(0, hit.i - 1); n <= Math.min(hit.lines.length - 1, hit.i + 1); n++) {
      const key = `${hit.file}:${n}`;
      if (selected.has(key)) continue;
      const value = { file: hit.file, line: n + 1, text: hit.lines[n] };
      const cost = JSON.stringify(value).length + (selected.size ? 1 : 0);
      if (cost > budget-used) continue;
      selected.set(key,value);
      used += cost;
    }
  }
  return [...selected.values()];
}
function mapLines(answer) {
  const parsed = JSON.parse(answer.text);
  return (parsed.results ?? []).flatMap(result => (result.lines ?? []).map(line => ({ file: result.file, text: String(line) })));
}
function coverage(c, lines) {
  const found = c.evidence.map(e => lines.some(line => line.file === e.file && line.text.includes(e.contains)));
  const content = lines.map(line => line.text).join('\n').toLowerCase();
  // Literal coverage is a proxy only; no model is called and it is not correctness.
  const answerLiteral = c.answer.toLowerCase().split(', ').every(part => content.includes(part));
  return { found, evidenceFound: found.filter(Boolean).length, evidenceTotal: found.length, allEvidence: found.every(Boolean), answerLiteral };
}
function traffic(request, result, count) {
  const input = JSON.stringify(request), output = JSON.stringify(result);
  return { requestBytes: Buffer.byteLength(input), resultBytes: Buffer.byteLength(output), totalBytes: Buffer.byteLength(input) + Buffer.byteLength(output), ...(count ? { requestTokens: count(input), resultTokens: count(output), totalTokens: count(input) + count(output) } : {}) };
}
function record(c, method, request, result, lines, elapsedMs, count) {
  return { caseId: c.id, level: c.level, method, elapsedMs, traffic: traffic(request, result, count), coverage: coverage(c, lines) };
}
export async function runBenchmark(ProjectIndex, count) {
  const rows = [], checks = [];
  for (const kind of ['code','engagement']) {
    const index = new ProjectIndex();
    for (const revision of [1,2]) {
      const fixture = mapFixture(kind, revision), open = async () => sources(fixture.files, kind);
      const clean = revision === 2 ? new ProjectIndex() : null;
      for (const c of fixture.cases) {
        const request = { query: c.question, budget: budgets[c.level] };
        const start = performance.now();
        const answer = await index.query(open, request);
        const elapsed = performance.now() - start;
        const lines = mapLines(answer);
        // The tool returns only text. Internal hashes, cache statistics and
        // citation records never cross the model boundary.
        const mapRow = record(c, 'map-cold-or-incremental', request, JSON.parse(answer.text), lines, elapsed, count);
        rows.push({ kind, revision, ...mapRow });
        const warmStart = performance.now();
        const warm = await index.query(open, request);
        rows.push({ kind, revision, ...record(c, 'map-warm', request, JSON.parse(warm.text), mapLines(warm), performance.now() - warmStart, count) });
        if (clean) {
          const rebuilt = await clean.query(open, request);
          checks.push({ kind, caseId: c.id, sameText: answer.text === rebuilt.text, incrementalCoverage: coverage(c, lines), rebuiltCoverage: coverage(c, mapLines(rebuilt)), incremental: { indexed: answer.indexed, parsed: answer.parsed, invalidated: answer.invalidated }, rebuilt: { indexed: rebuilt.indexed, parsed: rebuilt.parsed } });
        }
        const lexStart = performance.now();
        const hits = lexical(fixture.files, c.question, request.budget);
        const lexElapsed = performance.now() - lexStart;
        rows.push({ kind, revision, ...record(c, 'lexical-window', request, hits, hits, lexElapsed, count) });
        const fullStart = performance.now();
        const full = Object.entries(fixture.files).map(([file,text]) => ({ file, text }));
        rows.push({ kind, revision, ...record(c, 'read-all-files', { query: c.question, operation: 'read all files' }, full, full, performance.now() - fullStart, count) });
        // Missing evidence cannot be detected without gold; always fall back and
        // charge both calls, so a silent miss is included without an oracle.
        const hybridLines = [...lines, ...hits];
        const hybridRequest = [request, { query: c.question, operation: 'lexical-window', budget: request.budget }];
        const hybridResult = [JSON.parse(answer.text), hits];
        rows.push({ kind, revision, fallback: true, ...record(c, 'hybrid-always-lexical-fallback', hybridRequest, hybridResult, hybridLines, elapsed + lexElapsed, count) });
      }
    }
  }
  return { description: 'Offline retrieval only; literal answer coverage is not model correctness. Traffic counts serialized request and result; source indexing I/O and fixed tool schemas are excluded. No savings claims across unequal evidence coverage.', budgets, rows, incrementalVsRebuild: checks };
}
