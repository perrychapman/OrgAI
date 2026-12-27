import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { lexical, runBenchmark, sources } from './benchmark.mjs';

test('source revisions are stable and reflect edits and removals', async () => {
  const one = sources({ a: 'one', b: 'two' }, 'code');
  const two = sources({ a: 'changed' }, 'code');
  assert.equal((await one.read('a')).revision, await one.stamp('a'));
  assert.notEqual(await one.stamp('a'), await two.stamp('a'));
  assert.equal(await two.read('b'), undefined);
  assert.deepEqual((await one.list()).files, ['a', 'b']);
});

test('lexical ranking uses question and source text only', () => {
  const lines = lexical({ 'a.md': 'red fox\nquiet trail', 'b.md': 'blue whale' }, 'where is the fox?', 1000);
  assert.equal(lines[0].file, 'a.md');
  assert.ok(lines.some(x => x.text === 'quiet trail'));
  assert.ok(!lines.some(x => x.file === 'b.md'));
});

test('benchmark reports misses and operational fallback without hidden gold in requests', async () => {
  class EmptyIndex {
    async query(open, request) {
      assert.deepEqual(Object.keys(request).sort(), ['budget', 'query']);
      assert.ok((await (await open()).list()).files.length);
      return { text: JSON.stringify({ results: [] }), anchors: [], indexed: 0, parsed: 0, partial: false };
    }
  }
  const result = await runBenchmark(EmptyIndex, text => text.length);
  assert.equal(result.rows.length, 2 * 2 * 8 * 5);
  const map = result.rows.find(row => row.method === 'map-cold-or-incremental');
  assert.equal(map.coverage.evidenceFound, 0);
  assert.equal(map.coverage.answerLiteral, false);
  const hybrid = result.rows.find(row => row.method === 'hybrid-always-lexical-fallback');
  assert.equal(hybrid.fallback, true);
  assert.ok(hybrid.traffic.totalTokens > map.traffic.totalTokens);
  assert.ok(result.rows.filter(row => row.method === 'read-all-files').every(row => row.coverage.allEvidence));
  assert.equal(result.incrementalVsRebuild.length, 16);
});
