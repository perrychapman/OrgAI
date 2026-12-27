import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mapFixture } from './cases.mjs';

for (const kind of ['code', 'engagement']) {
  test(`${kind} fixtures have grounded cases and meaningful revisions`, () => {
    const versions = [mapFixture(kind, 1), mapFixture(kind, 2)];
    for (const { files, cases } of versions) {
      assert.equal(cases.length, 8);
      assert.equal(new Set(cases.map(c => c.id)).size, 8);
      for (const level of ['simple', 'standard', 'complex', 'critical']) {
        assert.equal(cases.filter(c => c.level === level).length, 2);
      }
      for (const c of cases) {
        assert.ok(c.answer && c.evidence.length);
        for (const term of c.terms) assert.ok(c.question.toLowerCase().includes(term.toLowerCase()), `${c.id}: ${term}`);
        for (const { file, contains } of c.evidence) {
          assert.ok(files[file]?.includes(contains), `${c.id}: ${file}: ${contains}`);
          assert.equal(files[file].split(contains).length, 2, `${c.id}: anchor is ambiguous`);
        }
      }
    }
    const [before, after] = versions;
    assert.deepEqual(before.cases.map(c => c.id), after.cases.map(c => c.id));
    assert.ok(before.cases.filter((c, i) => c.answer !== after.cases[i].answer).length >= 3);
    assert.ok(before.cases.some((c, i) => c.answer === after.cases[i].answer));
  });
}

test('code fixtures execute their review and delivery branches', async () => {
  for (const revision of [1, 2]) {
    const { files } = mapFixture('code', revision);
    const root = await mkdtemp(join(tmpdir(), 'map-bench-'));
    try {
      for (const [path, contents] of Object.entries(files)) {
        const target = join(root, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, contents);
      }
      const { submit, send } = await import(pathToFileURL(join(root, 'src/index.mjs')).href);
      assert.deepEqual(submit({ id: 'a', blocked: false, attempts: 0 }), {
        queue: revision === 1 ? 'review' : 'triage',
        owner: revision === 1 ? 'Mira' : 'Tess', receipt: 'rcpt-a',
      });
      assert.deepEqual(submit({ id: 'a', blocked: true, attempts: 0 }), { queue: 'closed', owner: null });
      assert.deepEqual(send({ id: 'b', attempts: 2 }, () => true), { delivered: false, channel: 'dead-letter' });
      await import(pathToFileURL(join(root, 'test/review.test.mjs')).href);
      await import(pathToFileURL(join(root, 'test/delivery.test.mjs')).href);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
});

test('invalid fixtures are refused', () => {
  assert.throws(() => mapFixture('other'));
  assert.throws(() => mapFixture('code', 3));
});
