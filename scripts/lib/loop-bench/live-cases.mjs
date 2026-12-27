// Each case is self-contained; verifiers accept only the requested JSON value.
function jsonEquals(expected) {
  return text => {
    if (typeof text !== 'string' || text.length > 2048) return false
    try {
      const actual = JSON.parse(text.trim())
      if (actual === null || typeof actual !== 'object' || Array.isArray(actual)) return false
      const keys = Object.keys(expected)
      return Object.keys(actual).length === keys.length && keys.every(key =>
        Object.hasOwn(actual, key) && actual[key] === expected[key])
    } catch {
      return false
    }
  }
}

const cases = {
  engagement: [
    {
      level: 'simple', name: 'Account owner',
      objective: 'From the account register below, identify the owner of the active Cedar engagement. Return only JSON with one string field "owner".',
      handoff: 'Register: Cedar, active, owner Mina; Birch, active, owner Omar; Cedar, closed, owner Priya.',
      method: 'Use the account and status together to select the register entry.',
      check: 'Return the owner of the matching active engagement.',
      verify: jsonEquals({ owner: 'Mina' })
    },
    {
      level: 'standard', name: 'Escalation queue',
      objective: 'Escalate open issues aged at least 3 days with severity at least 2 and an assigned owner. Exclude issues under an active waiver. Rank eligible issues by severity descending, age descending, then ID ascending. Return only JSON: "issue" (first ID), "eligible" (count), "age" (first issue age).',
      handoff: 'Rows are ID, status, severity, age in days, owner, waiver active: A open 3 8 Lee yes; B open 2 7 Dee no; C open 3 2 Lee no; D open 3 6 Dee no; E open 3 6 Lee no; F open 3 9 none no; G closed 4 12 Dee no; H open 2 3 Lee no.',
      method: 'Filter using every condition, then rank the survivors and report the first and the total.',
      check: 'Return the selected issue, eligible count, and selected age.',
      verify: jsonEquals({ issue: 'D', eligible: 4, age: 6 })
    },
    {
      level: 'complex', name: 'Client invoice reconciliation',
      objective: 'For tenant A at the 17:00 cutoff, select each line\'s highest revision posted by cutoff. A latest void removes that line. Round each selected quantity times rate to whole cents, half up, before summing. Subtract the 99-cent credit once. Review is required if net is at least 900 cents. Return only JSON: numeric "lines", "gross", "net" and boolean "review".',
      handoff: 'Rows: tenant, line, revision, posting time, status, quantity, rate in cents. A p 1 15:00 live 3 125.5; A p 2 16:00 live 5 125.5; A q 1 15:00 live 3 82.5; A q 2 17:30 live 20 82.5; A r 1 15:00 live 9 40; A r 2 16:30 void 0 0; B p 3 16:45 live 100 50; A s 1 16:00 live 2 60.25.',
      method: 'Apply tenant, cutoff and revision rules before line rounding, credit and review threshold.',
      check: 'Report the selected line count, gross cents, net cents and review decision.',
      verify: jsonEquals({ lines: 3, gross: 997, net: 898, review: false })
    }
  ],
  code: [
    {
      level: 'simple', name: 'Configuration lookup',
      objective: 'Given this JavaScript configuration, what is the timeout for the worker named "sync"? Return only JSON with numeric field "timeout".',
      handoff: 'const workers = [{name: "import", timeout: 20}, {name: "sync", timeout: 45}, {name: "export", timeout: 30}];',
      method: 'Locate the requested worker and read its timeout.',
      check: 'Return the timeout as a number.',
      verify: jsonEquals({ timeout: 45 })
    },
    {
      level: 'standard', name: 'Tenant quota accounting',
      objective: 'Trace the quota loop on the jobs in arrival order. Return only JSON with numeric fields "accepted", "rejected", and "total". Do not execute code.',
      handoff: 'Limits: A=10, B=6. Used starts at 0 per tenant. For each (tenant, units), reject it if used[tenant]+units exceeds that tenant\'s limit; otherwise accept it and add units to that tenant\'s used. A rejection uses no quota. Jobs: (A,7), (B,4), (A,5), (B,3), (A,2), (B,2), (A,1). Total is the sum of accepted units.',
      method: 'Track separate tenant usage and consume quota only on acceptance.',
      check: 'Report the accepted and rejected counts and accepted units.',
      verify: jsonEquals({ accepted: 5, rejected: 2, total: 16 })
    },
    {
      level: 'complex', name: 'Tenant event reducer',
      objective: 'Trace the event reducer in order. Return only JSON with numeric fields "x", "y", "accepted", and "rejected". Do not execute code.',
      handoff: 'Tenants X and Y each start count=0, rev=0, and an empty seen-ID set. For each (ID, tenant, expected revision, delta): if that tenant has seen the ID, reject; otherwise record the ID, then reject if expected revision differs from that tenant\'s rev. On acceptance add delta to that tenant\'s count and increment its rev. Events: (a,X,0,5), (a,Y,0,4), (b,X,0,7), (c,X,1,-2), (b,X,2,8), (d,Y,1,3), (e,X,2,6), (f,Y,0,20), (g,Y,2,-5), (d,X,3,4), (h,X,4,-3), (c,Y,3,2).',
      method: 'Track each tenant’s revision and seen IDs, including IDs recorded for revision-rejected events.',
      check: 'Report both final counts and the acceptance and rejection totals.',
      verify: jsonEquals({ x: 10, y: 4, accepted: 9, rejected: 3 })
    }
  ]
}

export function liveCases(kind) {
  if (!Object.hasOwn(cases, kind)) throw new Error(`Unknown benchmark kind: ${kind}`)
  return cases[kind].map(item => ({ ...item }))
}
