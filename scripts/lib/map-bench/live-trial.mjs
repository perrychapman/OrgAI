import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { budgets, lexical } from './benchmark.mjs'
import { mapFixture } from './cases.mjs'

export const mapProjectId = 'project-map-smoke'
export const mapTools = new Set(['set_plan', 'update_plan', 'orgai_update_plan', 'complete_plan', 'project_map'])
export const mapRoleTools = ['Read', 'Glob', 'Grep']
export const mapMaxCalls = 8
// Eight navigations, up to four planning calls, then the final response.
// Keep the stricter tool count guard separate from the SDK turn count.
export const mapClaudeMaxTurns = mapMaxCalls + 6
export const mapMaxBudget = 0.65
export const mapLiveModels = { claude: 'claude-haiku-5-5', codex: 'gpt-6-luna' }

const mapModes = new Set(['find', 'impact', 'outline'])
const maxAnswerChars = 512
const maxResponseChars = 8192

export function validateMapOptions(values, check) {
  const dry = values.has('--map-dry-run')
  const arm = values.get(dry ? '--map-dry-run' : '--map-trial')
  const rawRevision = values.get('--revision') ?? '1'
  check(arm === 'lexical' || arm === 'mapped', 'invalid-map-arm')
  check(rawRevision === '1' || rawRevision === '2', 'invalid-map-revision')
  check(!['--objective', '--tier-trial', '--lead-effort'].some(flag => values.has(flag)) &&
    !(dry && values.has('--map-trial')), 'choose-one-live-test')
  check(!dry || [...values.keys()].every(flag => ['--map-dry-run', '--engagement', '--revision','--explicit-values'].includes(flag)), 'invalid-map-dry-run-arguments')
  return { arm, revision: Number(rawRevision), dry, ...(values.has('--explicit-values') ? {explicit:true} : {}) }
}

function cleanAnswer(value) {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/^[`"']+|[`"']+$/g, '').trim().replace(/\.$/, '')
}

function answerMatches(c, value) {
  if (typeof value === 'number') return /^\d+$/.test(c.answer) && value === Number(c.answer)
  if (typeof value !== 'string' || value.length > maxAnswerChars) return false
  const answer = cleanAnswer(value)
  const expected = cleanAnswer(c.answer)
  if (/^\d+$/.test(expected)) return /^\+?\d+(?:\.0+)?$/.test(answer) && Number(answer) === Number(expected)
  if (/^\d{4}-\d{2}-\d{2}$/.test(expected)) {
    const date = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(answer)
    return !!date && [date[1], date[2].padStart(2, '0'), date[3].padStart(2, '0')].join('-') === expected
  }
  if (expected.includes(',')) {
    const parts = text => text.split(/,\s*(?:and\s+)?|;\s*|\s+and\s+/).map(part => cleanAnswer(part).replace(/^the /, ''))
    const actual = parts(answer)
    const gold = parts(expected)
    // The two names for the evidence gap and the exception have distinct positions.
    if (c.id !== 'eng-critical-impact') {
      actual.sort()
      gold.sort()
    }
    return actual.length === gold.length && actual.every((part, i) => part === gold[i])
  }
  if (expected.includes('/')) return answer.replaceAll('\\', '/').replace(/^\.\//, '') === expected
  return answer.replace(/^the /, '') === expected
}

function parseObject(text) {
  try {
    const value = JSON.parse(text)
    return { json: value && typeof value === 'object' && !Array.isArray(value) ? 'plain' : 'non-object', value }
  } catch {
    return { json: 'invalid' }
  }
}

// Called only on valid JSON objects. At depth one, a string immediately before a colon is a property key.
function duplicateKeys(text) {
  const keys = new Set()
  let duplicates = 0
  let depth = 0
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') depth--
    else if (ch === '"') {
      const start = i++
      while (text[i] !== '"' && i < text.length) i += text[i] === '\\' ? 2 : 1
      if (depth !== 1) continue
      let next = i + 1
      while (/\s/.test(text[next] ?? '')) next++
      if (text[next] !== ':') continue
      const key = JSON.parse(text.slice(start, i + 1))
      if (keys.has(key)) duplicates++
      keys.add(key)
    }
  }
  return duplicates
}

/** Extract only complete top-level objects. Objects inside arrays or other objects are never candidates. */
function numberedObjects(text, keys) {
  let count = 0
  let candidate
  let start = -1
  let string = false
  const stack = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (string) {
      if (ch === '\\') i++
      else if (ch === '"') string = false
      continue
    }
    if (ch === '"' && stack.length) string = true
    if (ch === '{' || ch === '[') {
      if (!stack.length) start = i
      stack.push(ch === '{' ? '}' : ']')
      continue
    }
    if ((ch !== '}' && ch !== ']') || !stack.length) continue
    if (stack.pop() !== ch) {
      stack.length = 0
      continue
    }
    if (stack.length || ch !== '}') continue
    const object = text.slice(start, i + 1)
    const parsed = parseObject(object)
    if (parsed.json !== 'plain' || !keys.some(key => Object.hasOwn(parsed.value, key))) continue
    count++
    if (count === 1) candidate = { text: object, duplicateKeys: duplicateKeys(object) }
  }
  return { count, candidate: count === 1 ? candidate : undefined }
}

function inspectAnswer(text, cases) {
  const shape = typeof text === 'string' ? text : ''
  const bounded = shape.slice(0, maxResponseChars)
  const keys = cases.map((_, i) => String(i + 1))
  const keyHints = new Set([...bounded.matchAll(/[,{]\s*"(\d+)"\s*:/g)].map(m => m[1]).filter(key => keys.includes(key)))
  const oversized = shape.length > maxResponseChars
  const embedded = oversized ? { count: 0 } : numberedObjects(bounded, keys)
  let json = 'missing'
  let answers = {}
  let duplicateKeyCount = 0
  if (oversized) json = 'oversize'
  else if (bounded.trim()) {
    const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(bounded.trim())
    const parsed = parseObject(fence?.[1] ?? bounded)
    json = fence && parsed.json === 'plain' ? 'fenced' : parsed.json
    if (parsed.json === 'plain') {
      answers = parsed.value
      duplicateKeyCount = duplicateKeys(fence?.[1] ?? bounded)
    }
  }
  const present = keys.filter(key => Object.hasOwn(answers, key))
  const format = {
    json, chars: shape.length, hasObjectMarkers: /[{}]/.test(bounded), hasFence: bounded.includes('```'),
    numberedKeyHints: keyHints.size, parsedNumberedObjects: embedded.count, duplicateKeys: duplicateKeyCount,
    missingKeys: cases.length - present.length, extraKeys: Object.keys(answers).length - present.length,
    nonStringValues: present.filter(key => typeof answers[key] !== 'string').length,
    oversizeValues: present.filter(key => typeof answers[key] === 'string' && answers[key].length > maxAnswerChars).length,
    emptyStrings: present.filter(key => typeof answers[key] === 'string' && !answers[key].trim()).length
  }
  const strict = json === 'plain' && !duplicateKeyCount
  const formatValid = strict && !format.missingKeys && !format.extraKeys && !format.nonStringValues && !format.oversizeValues
  return { answers: strict ? answers : {}, format, formatValid, candidate: embedded.candidate }
}

function gradeAnswers(answers, cases) {
  const byLevel = Object.fromEntries(Object.keys(budgets).map(level => [level, { correct: 0, total: 0 }]))
  const grades = cases.map((c, i) => {
    const question = i + 1
    const answer = Object.hasOwn(answers, question) ? answers[question] : undefined
    const matched = answerMatches(c, answer)
    const level = byLevel[c.level]
    level.total++
    if (matched) level.correct++
    // Diagnostics do not change the grade. A partial answer or a statement
    // that includes the right words could still be substantively incorrect.
    const length = typeof answer === 'string' ? answer.length : 0
    const parts = c.answer.split(',').map(s => cleanAnswer(s))
    const containsAll = length > 0 && parts.every(s => cleanAnswer(answer).includes(s))
    return { question, level: c.level, matched, ...(!matched ? { length, containsAll } : {}) }
  })
  return { correct: grades.filter(g => g.matched).length, total: grades.length, byLevel, grades }
}

export function scoreMapAnswer(text, cases) {
  const { answers, formatValid, format } = inspectAnswer(text, cases)
  return { ...gradeAnswers(answers, cases), formatValid, format }
}

function finalTranscriptAnswer(transcript, prompt) {
  let current = false
  let chunks = []
  for (const entry of transcript) {
    if (entry.agentId !== 'root') continue
    const { kind } = entry.block
    if (kind === 'user') current = entry.source !== 'harness' && entry.block.text === prompt
    if (kind === 'user' || kind === 'tool_use' || kind === 'tool_result') chunks = []
    else if (current && entry.source !== 'harness' && kind === 'text') chunks.push(entry.block.text)
  }
  return { text: chunks.join(''), textChunks: chunks.length, matchedPrompt: current }
}

function semanticGrade(root, transcript, cases) {
  // Consider the root response first. An ambiguous or oversized response cannot be disambiguated by trusting a fragment.
  const fromRoot = root.format.parsedNumberedObjects > 0 || root.format.json === 'oversize'
  const source = fromRoot ? 'root-result' : 'transcript'
  const { candidate, format } = fromRoot ? root : transcript
  if (format.json === 'oversize') return { status: 'oversize', source }
  if (format.parsedNumberedObjects > 1) return { status: 'ambiguous', source }
  if (!candidate) return { status: 'no-numbered-object' }
  if (candidate.duplicateKeys) return { status: 'duplicate-keys', source }
  return { status: 'scored', source, ...gradeAnswers(JSON.parse(candidate.text), cases) }
}

/** The SDK result's modelUsage is cumulative for the fresh query, unlike assistant message snapshots. */
export function readClaudeResultUsage(message, modelMatches) {
  if (message?.type !== 'result' || !message.modelUsage || typeof message.modelUsage !== 'object') return
  const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const [model, entry] of Object.entries(message.modelUsage)) {
    const mix = { input: entry?.inputTokens, output: entry?.outputTokens,
      cacheRead: entry?.cacheReadInputTokens, cacheWrite: entry?.cacheCreationInputTokens }
    if (Object.values(mix).some(value => !Number.isSafeInteger(value) || value < 0)) return
    if (Object.values(mix).some(value => value > 0) && !modelMatches(model)) return { unexpectedModel: true }
    for (const key of Object.keys(tokens)) tokens[key] += mix[key]
  }
  if (tokens.output === 0) return
  return { tokens, ...(Number.isSafeInteger(message.num_turns) && message.num_turns >= 0 ? { sdkTurns: message.num_turns } : {}) }
}

function noteId(file) {
  return `note_${file.slice(0, -3)}`
}

function fixtureFor(kind, revision) {
  const { files, cases } = mapFixture(kind, revision)
  const charter = kind === 'engagement' ? files['engagement.md'] : undefined
  const notes = new Map()
  const sources = Object.create(null)
  for (const [file, text] of Object.entries(files)) {
    if (kind === 'code' || file === 'engagement.md') {
      sources[file] = text
      continue
    }
    const id = noteId(file)
    const title = file
    const summary = { id, title, excerpt: title, chars: text.length, createdAt: 1, updatedAt: revision, source: 'user' }
    notes.set(id, { summary, content: { ...summary, text } })
    sources[`note:${id}`] = text
  }
  return {
    sources, cases, charter,
    engagementNotes: kind === 'engagement' ? {
      list: projectId => projectId === mapProjectId ? [...notes.values()].map(note => ({ ...note.summary })) : [],
      read: (projectId, id) => projectId === mapProjectId && notes.has(id) ? { ...notes.get(id).content } : null
    } : undefined
  }
}

function lexicalLookup(files, { query, file, budget }) {
  const candidates = file ? { [file]: files[file] } : files
  const results = []
  const byFile = new Map()
  const envelope = () => JSON.stringify({ results })
  const hits = lexical(candidates, query, budget)
  if (file && !hits.length) hits.push(...files[file].split('\n').map((text, i) => ({ file, line: i + 1, text })))
  for (const { file: id, line, text } of hits) {
    let row = byFile.get(id)
    if (!row) row = { file: id, lines: [] }
    row.lines.push(`${line}: ${text}`)
    if (!byFile.has(id)) results.push(row)
    if (envelope().length > budget) {
      row.lines.pop()
      if (!row.lines.length) results.pop()
    } else byFile.set(id, row)
  }
  return envelope()
}

export function createLiveMapTrial(options, telemetry, check, fail) {
  const { arm, revision, dry } = options.map
  const { sources, cases:original, charter, engagementNotes } = fixtureFor(options.kind, revision)
  // Additional experiment only. A public entry point may mean a module
  // path, an indirect batch caller, or the directly affected function.
  // Keep all historical grades, source data and answer keys unchanged.
  const cases = options.map.explicit ? original.map(c=>{
    if (c.id==='code-critical-impact') return {...c,question:'Which exported function directly calls the review route affected by a change to canReview? Give only the function identifier.'}
    if (c.id==='eng-critical-impact') return {...c,question:c.question+' Give only the two full names, in that order, separated by a comma.'}
    return c
  }) : original
  if (options.map.explicit) telemetry.wording = 'explicit-values'
  check(cases.length === mapMaxCalls && cases.every(c => budgets[c.level]), 'invalid-map-fixture')
  const navigation = []
  const lookedUp = new Set()
  let queue = Promise.resolve()
  Object.assign(telemetry, { arm, kind: options.kind, revision, mapCalls: 0, navigation })

  // The same text, schema, per-question ceiling and allowed modes go to both arms.
  const prompt = [
    'Answer these eight questions about the synthetic project. For this exercise, use only the source lines returned by project_map as evidence.',
    'Make exactly one project_map call for each question. Start its query with the question number and a colon, followed by the question or your search terms.',
    'Choose find, impact or outline as appropriate. Set file only if you know its exact source ID. Leave the budget and fresh fields unset.',
    'Return only one bare JSON object with keys "1" through "8" and short string values. No preamble, commentary or fences. Use commas for multiple parts, in the requested order where specified. Use YYYY-MM-DD for dates. If unsure, use an empty string.',
    ...cases.map((c, i) => `${i + 1}. ${c.question}`)
  ].join('\n')

  return {
    dry, prompt, engagementNotes,
    writeFixture(cwd, charterFile) {
      if (charter !== undefined) {
        mkdirSync(dirname(charterFile), { recursive: true })
        writeFileSync(charterFile, charter)
        return
      }
      for (const [file, body] of Object.entries(sources)) {
        const path = join(cwd, file)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, body)
      }
    },
    bind(ctx) {
      check(typeof ctx.projectMap?.lookup === 'function', 'map-port-unavailable')
      const production = ctx.projectMap.lookup.bind(ctx.projectMap)
      ctx.engagementDocument = () => undefined
      ctx.projectMap = { ...ctx.projectMap, async lookup(request) {
        if (++telemetry.mapCalls > mapMaxCalls) {
          fail('map-call-limit')
          return '{"error":"Map call limit reached."}'
        }
        const numbered = typeof request?.query === 'string' && /^([1-8]):\s*(.{1,470})$/u.exec(request.query.trim())
        const question = numbered ? Number(numbered[1]) : null
        const { mode = 'find', file } = request ?? {}
        const stat = { question, mode: request?.mode === undefined ? 'default' : mapModes.has(mode) ? mode : 'invalid',
          scopedToFile: typeof file === 'string' }
        navigation.push(stat)
        if (!numbered || !mapModes.has(mode) || request?.fresh === true ||
            (file !== undefined && (typeof file !== 'string' || !Object.hasOwn(sources, file))) || lookedUp.has(question)) {
          stat.status = 'refused'
          return '{"error":"Use one numbered lookup per question with a known source ID when specifying a file."}'
        }
        lookedUp.add(question)
        const c = cases[question - 1]
        const limit = budgets[c.level]
        const input = { query: numbered[2].trim(), mode, ...(file ? { file } : {}), budget: limit }
        stat.rephrased = input.query !== c.question
        const start = performance.now()
        // Providers may dispatch all eight tools in parallel. Keep the same queue in
        // both arms and let the production service revalidate each map call in turn.
        const work = queue.then(async () => {
          try {
            const text = arm === 'mapped' ? await production(input) : lexicalLookup(sources, input)
            if (typeof text !== 'string' || text.length > limit) throw new Error('Invalid map payload')
            const parsed = JSON.parse(text)
            if (!Array.isArray(parsed.results) || parsed.results.some(result => !Object.hasOwn(sources, result?.file) ||
              result.links?.some(link => !Object.hasOwn(sources, link[1])))) throw new Error('Invalid fixture results')
            Object.assign(stat, {
              status: 'ok', budgetChars: limit, resultChars: text.length, sources: parsed.results.length,
              // Only grade after retrieval. Never send gold evidence or diagnostics to the model.
              evidenceTotal: c.evidence.length,
              evidenceFound: c.evidence.filter(anchor => parsed.results.some(row =>
                row.file === (options.kind === 'engagement' && anchor.file !== 'engagement.md' ? 'note:' + noteId(anchor.file) : anchor.file) &&
                row.lines?.some(line => line.includes(anchor.contains)))).length,
              lines: parsed.results.reduce((sum, result) => sum + (result.lines?.length ?? 0), 0),
              links: parsed.results.reduce((sum, result) => sum + (result.links?.length ?? 0), 0)
            })
            return text
          } catch {
            stat.status = 'error'
            fail('map-lookup-failed')
            return '{"error":"Fixture lookup failed."}'
          } finally {
            stat.elapsedMs = Number((performance.now() - start).toFixed(2))
          }
        })
        queue = work.then(() => {}, () => {})
        return work
      } }
    },
    dryWork() {
      return cases.map((c, i) => ({ type: 'harness', name: 'project_map', retryOnRevise: false,
        args: { query: `${i + 1}: ${c.question}`, mode: c.id.endsWith('-impact') ? 'impact' : 'find' } }))
    },
    validateDry() {
      check(telemetry.mapCalls === cases.length && navigation.every(call => call.status === 'ok' && call.sources > 0), 'map-dry-lookup-missing')
    },
    grade(transcript, rootResult) {
      const root = inspectAnswer(rootResult, cases)
      const strict = { ...gradeAnswers(root.answers, cases), formatValid: root.formatValid, format: root.format,
        answerSource: root.format.json === 'missing' ? 'missing-root-result' : 'root-result' }
      if (root.formatValid) return strict
      const { text, ...transcriptShape } = finalTranscriptAnswer(transcript, prompt)
      const finalText = inspectAnswer(text, cases)
      return {
        ...strict, semantic: semanticGrade(root, finalText, cases),
        finalTranscript: { ...gradeAnswers(finalText.answers, cases), formatValid: finalText.formatValid,
          format: finalText.format, ...transcriptShape }
      }
    }
  }
}
