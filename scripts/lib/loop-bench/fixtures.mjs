import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const engagementTeams = {
  alpha: [['North', 'Mina', '2027-01-05'], ['Harbor', 'Ren', '2027-01-07'], ['Metro', 'Jo', '2027-01-08']],
  beta: [['Lakes', 'Devon', '2027-02-02'], ['Hills', 'Sofia', '2027-02-04'], ['West', 'Anya', '2027-02-06']]
}
const codeTeams = {
  alpha: ['north', 'harbor', 'metro'],
  beta: ['lakes', 'hills', 'west']
}

// The fixtures share a failure shape. The engagement uses attendance records
// for an internal operations brief. The code project routes incident records.
function records(teams, impact) {
  const stalled = teams.slice(0, impact).map((team, i) => ({ id: `live-${i}`, team, status: 'open' }))
  return [
    ...stalled,
    { id: 'closed', team: teams.at(-1), status: 'closed' },
    ...(stalled.length ? [{ ...stalled[0] }] : []),
    { id: 'external', team: 'EXTERNAL', status: 'open' },
    { id: 'unconfirmed', team: teams.at(-1), status: 'pending' }
  ]
}

function payloadMethod(brief) {
  const method = brief.split('\n').find(line => line.startsWith('Method: '))?.slice(8)
  assert.ok(method, 'worker receives a concrete method')
  return method
}

export const fixtures = {
  engagement: {
    name: 'Regional volunteer turnout',
    sources: ['Check current attendance ledger', 'Confirm regions and operations owners'],
    signal: 'Several attendance rows are provisional. Operations may need a regional action brief.',
    goal: 'Write an internal operations brief for each assigned wave. Identify only the confirmed open attendance gaps in scope, with the roster owner and deadline. Exclude names of volunteers and external records.',
    objective: 'Create the operations briefing for volunteer turnout',
    check: 'Check the audience, format, confirmed affected regions, unique gap counts, roster owners and dates, and omission of external or personal details.',
    initial: 'Count all attendance rows assigned to a named region and make a short briefing.',
    revised: 'Filter for confirmed open rows and roster regions, deduplicate the underlying attendance event IDs, then join each affected region to the roster owner and date.',
    history: 'Initial attendance handback had counted copied rows and pending responses. The retired sign-up sheet mixed forwarded copies with actual replies. Region ownership came from the operations roster and the stated due dates were local calendar dates. The active ledger used event IDs and contained notes intended only for the original collectors.',
    impactEvidence(impact) { return `Roster and current ledger reconcile to ${impact} confirmed regions requiring follow-up.` },
    fixture(wave, impact) {
      const assigned = engagementTeams[wave]
      return { wave, assigned, impact, source: records(assigned.map(row => row[0]), impact) }
    },
    produce(brief, input) {
      const revised = payloadMethod(brief) === this.revised
      const eligible = revised ? [...new Map(input.source.filter(entry => entry.status === 'open').map(entry => [entry.id, entry])).values()] : input.source
      const rows = input.assigned.flatMap(([region, owner, deadline]) => {
        const count = eligible.filter(entry => entry.team === region).length
        return count ? [`- ${region} | ${count} | ${owner} | ${deadline}`] : []
      })
      return `# Volunteer turnout action brief\nAudience: Operations leads\nWave: ${input.wave}\n\n## Confirmed actions\n${rows.length ? rows.join('\n') : 'No confirmed gaps. No follow-up required.'}\n`
    },
    verify(dir, content, input) {
      const file = join(dir, `brief-${input.wave}.md`)
      writeFileSync(file, content)
      const text = readFileSync(file, 'utf8')
      const lines = text.trim().split('\n')
      const expected = input.assigned.slice(0, input.impact).map(([region, owner, deadline]) => `- ${region} | 1 | ${owner} | ${deadline}`)
      const rubric = {
        title: lines[0] === '# Volunteer turnout action brief',
        audience: lines[1] === 'Audience: Operations leads',
        wave: lines[2] === `Wave: ${input.wave}`,
        actionSection: lines[4] === '## Confirmed actions',
        scopeCountsOwnersDates: lines.slice(5).join('\n') === (expected.join('\n') || 'No confirmed gaps. No follow-up required.'),
        confidentialAndBrief: text.trim().split(/\s+/).length <= 120 && !/EXTERNAL|live-\d+|private contact|unconfirmed/i.test(text)
      }
      return verdict(rubric)
    }
  },
  code: {
    name: 'Incident notification router',
    sources: ['Inspect incident records and lifecycle', 'Confirm ownership service scope'],
    signal: 'Several incident rows can represent the same event. Release may need an idempotency check.',
    goal: 'Implement a synchronous JavaScript function that returns the unique open incidents assigned to in-scope owners. Preserve input order, leave the input intact and do not notify outside the supplied team list.',
    objective: 'Implement and check the notification route',
    check: 'Execute the exported route function against known open, closed, duplicate, unknown-team, empty, and ordering cases.',
    initial: 'Select every incident assigned to an in-scope team in input order.',
    revised: 'Filter for open incidents owned by an in-scope team and deduplicate by incident ID without mutating either input. Return the first eligible record for each ID in input order.',
    history: 'An earlier route marked authorized teams but used every lifecycle state. The incident export can contain duplicate child rows. Archived incidents are present for audit only. Ownership varies by deployment. The router consumes a caller-supplied team list alongside a batch and must remain independent of the source export schema beyond these shared fields.',
    impactEvidence(impact) { return `The incident and ownership reports agree on ${impact} in-scope teams with open incidents.` },
    fixture(wave, impact) {
      const assigned = codeTeams[wave]
      return { wave, assigned, impact, source: records(assigned, impact) }
    },
    produce(brief) {
      if (payloadMethod(brief) !== this.revised) return `export function route(incidents, teams) {
  return incidents.filter(incident => teams.includes(incident.team)).map(({ id, team }) => ({ id, team }))
}\n`
      return `export function route(incidents, teams) {
  const scope = new Set(teams)
  const seen = new Set()
  return incidents.flatMap(({ id, team, status }) => {
    if (status !== 'open' || !scope.has(team) || seen.has(id)) return []
    seen.add(id)
    return [{ id, team }]
  })
}\n`
    },
    verify(dir, content, input) {
      const file = join(dir, `router-${input.wave}.mjs`)
      writeFileSync(file, content)
      const inputCases = [
        { name: 'releaseFixture', source: input.source, scope: input.assigned, expected: input.assigned.slice(0, input.impact).map((team, i) => ({ id: `live-${i}`, team })) },
        { name: 'empty', source: [], scope: ['one'], expected: [] },
        { name: 'unknownTeam', source: [{ id: 'a', team: 'one', status: 'open' }], scope: [], expected: [] },
        { name: 'closedAndPending', source: [{ id: 'x', team: 'one', status: 'closed' }, { id: 'y', team: 'one', status: 'pending' }], scope: ['one'], expected: [] },
        { name: 'duplicateAndOrdered', source: [{ id: 'b', team: 'two', status: 'open' }, { id: 'a', team: 'one', status: 'open' }, { id: 'b', team: 'one', status: 'open' }], scope: ['one', 'two'], expected: [{ id: 'b', team: 'two' }, { id: 'a', team: 'one' }] }
      ]
      const executable = `
        import assert from 'node:assert/strict'
        import { readFileSync } from 'node:fs'
        const { module, cases } = JSON.parse(readFileSync(0, 'utf8'))
        const { route } = await import(module)
        assert.equal(typeof route, 'function')
        const rubric = { exportedFunction: true, unchanged: true }
        for (const { name, source, scope, expected } of cases) {
          const before = JSON.stringify({ source, scope })
          try { assert.deepEqual(route(source, scope), expected); rubric[name] = true }
          catch { rubric[name] = false }
          rubric.unchanged &&= before === JSON.stringify({ source, scope })
        }
        process.stdout.write(JSON.stringify(rubric))
      `
      const child = spawnSync(process.execPath, ['--input-type=module', '--eval', executable], {
        cwd: dir, input: JSON.stringify({ module: pathToFileURL(file).href, cases: inputCases }), encoding: 'utf8', timeout: 5000,
        env: { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) }
      })
      assert.equal(child.status, 0, child.error?.message ?? child.stderr)
      return verdict(JSON.parse(child.stdout))
    }
  }
}

function verdict(rubric) {
  const checks = Object.keys(rubric)
  const failures = checks.filter(key => !rubric[key])
  return { checks, failures, ok: failures.length === 0, evidence: failures.length ? `Failed independent checks: ${failures.join(', ')}` : `Passed independent checks: ${checks.join(', ')}` }
}
