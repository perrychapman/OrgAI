import { joinsNext, speechSentences } from '@shared/voiceEnglish'

/** Only the lead's visible prose is eligible for automatic speech. Keep an
 * extractive outline for this reply so "next part" can read the rest locally.
 * Explicit Read full reply still uses the transcript's Read aloud path. */
const fence = /(\x60{3}|~{3})[\s\S]*?(?:\1|$)/g
const inline = /\x60([^\x60\n]+)\x60/g
const technical = /(?:[\\/]|https?:|[_=<>]|[a-f0-9]{10,}|^--|\w+\.(?:tsx?|mjs|jsx?|py|log|json|md|exe|css|html|sh)\b)/i
const path = /(?:\b[A-Za-z]:\\|(?:^|(?<=\s))\.{0,2}\/|\b(?:src|lib|out|docs|dist|tests?|node_modules)\/)[^\s,;!?]+/gi
const prohibition = /\b(?:do(?:es)?n['’]t|do not|must(?:n['’]t)?|never|avoid|unsafe|unless|only (?:when|if|after|before)|requires? (?:approval|permission|consent)|not (?:safe|ready|approved|allowed))\b/i
const failure = /\b(?:blocked|blocking|fails?|failed|failure|cannot|can['’]t|couldn['’]t|unable|still need|unverified|warning|caution|risks?|missing|unresolved|overdue|on hold|pending approval)\b/i
const qualification = /\b(?:but|however|except|not|won['’]t|haven['’]t|hasn['’]t|didn['’]t|isn['’]t|aren['’]t|wasn['’]t|weren['’]t|only if|only use|before you|depends on|subject to|provided that)\b/i
const priority = (text: string) => prohibition.test(text) ? 3 : failure.test(text) ? 2 : qualification.test(text) ? 1 : 0
const preface = /^(?:(?:sure|okay|ok|done|absolutely|of course)[.!,: ]*)?(?:here(?: are| is|['’]s) (?:the |your )?(?:results?|summary|details|changes|updates?|report|what (?:changed|i found)))?[.!:]*$/i
const bullet = /^(?:[-+*]|\d+[.)]|•)\s+/u
const ends = /[.!?…][”"']?$/

function spokenLine(line: string): string {
  return line
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s<>]+/gi, word => 'the link' + (word.endsWith('.') ? '.' : ''))
    .replace(inline, (_, code: string) => {
      if (code.includes('|') || /^(?:npm|npx|git|node|pnpm|yarn|python|cargo|dotnet)\s/.test(code)) return 'the command'
      return technical.test(code) || code.length > 60 ? 'the file' : code
    })
    .replace(path, word => 'the file' + (word.endsWith('.') ? '.' : ''))
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|MB|GB)\b/g, value => value.replace(/ms$/, ' milliseconds').replace(/MB$/, ' megabytes').replace(/GB$/, ' gigabytes'))
    .replace(/\s*\[\d+\]/g, '')
    .replace(bullet, '')
    .replace(/[*\x60]|~~/g, '')
    .replace(/^>\s+/u, '')
    .replace(/^(?:summary|update|result|status|short answer|answer)\s*:\s*/i, '')
    .replace(/^[✅❌⚠️✔\s]+/u, '')
    .replace(/\s+/g, ' ').trim()
}

const useful = (text: string) => /[\p{L}\p{N}]/u.test(text) && !/^(?:the file|the command|the link)[.:]?$/i.test(text)
const join = (parts: string[]) => parts.map((part, i) => i === parts.length - 1 || ends.test(part) || /[:,;]$/.test(part) ? part : part + '.').join(' ')

// Turn a result table into short statements. Do not read column delimiters,
// identifiers, paths or unrelated columns just because a cell says "failed".
function cellsOf(line: string): string[] {
  return line.replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())
}

// A row may contain unrelated credentials or customer data. Match headers
// before rewriting markdown, including the first column, and never guess
// cell alignment if the grid is malformed or contains escaped pipes.
const topicColumn = /^(?:area|service|check|item|task|step|test|component|option|vendor|supplier|choice|product|plan|feature|stage|platform)s?$/i
const resultColumn = /^(?:status|result|outcome|decision|blocker|risk|condition|limitation|warning)s?$/i
const comparisonColumn = /^(?:cost|price|total|budget|delivery|deadline|duration|date|due date|time|estimate|quantity)$/i

function spokenRow(subject: string, facts: string[], comparisons: string[]): string {
  if (!subject) return facts.join(', ')
  if (!facts.length) {
    if (!comparisons.length) return ''
    const last = comparisons.pop()
    return 'For ' + subject + ', ' + (comparisons.length ? comparisons.join(', ') + ' and ' : '') + last
  }
  const [first, ...rest] = facts
  const verb = /^(?:passed|failed|succeeded)\b/i.test(first)
  const state = /^(?:not (?:approved|ready|allowed|available)|blocked|ready|complete|pending|waiting|on hold|approved|unverified|overdue)\b/i.test(first)
  const plural = /\b(?:steps|tasks|tests|results|services|changes|checks|options|files|reports|builds|dates|requests|agents|bids|estimates)$/i.test(subject)
  const connector = verb ? ' ' : state ? plural ? ' are ' : ' is ' : ', '
  const predicate = verb || state ? first[0].toLowerCase() + first.slice(1) : first
  return [subject + connector + predicate, ...rest, ...comparisons].join(', ')
}

function tablePoint(line: string, headers: string[]): string {
  const cells = cellsOf(line)
  if (!headers.length || cells.length !== headers.length || line.includes('\\|')) return ''
  let subject = ''
  const facts: string[] = []
  const comparisons: string[] = []
  for (let i = 0; i < cells.length; i++) {
    const label = headers[i].replace(/^\*\*(.+)\*\*$/, '$1')
    if (!topicColumn.test(label) && !resultColumn.test(label) && !comparisonColumn.test(label)) continue
    const text = spokenLine(cells[i])
    if (!useful(text) || technical.test(text) || /[\x60@=]|[\w-]{24,}/.test(cells[i]) ||
        /\b(?:password|passcode|secret|token|credential|api key|private key|bearer)\b/i.test(text) ||
        /^(?:[\w-]+\.[a-z]+|(?:npm|git|node|python|pnpm|yarn|curl|powershell)\s.*)$/i.test(text)) continue
    if (topicColumn.test(label)) {
      if (!subject && text.length <= 65) subject = text
    } else if (resultColumn.test(label)) {
      facts.push(text)
    } else if (text.length <= 70) {
      comparisons.push(label.toLowerCase() + ' is ' + text)
    }
  }
  return spokenRow(subject, facts, comparisons)
}

type Point = { text: string; weight: number; paragraph: number; list: boolean; takeaway: boolean }
export type ConversationOutline = { brief: string; parts: string[]; restriction?: string; next?: string }

function pointsOf(source: string): Point[] {
  const points: Point[] = []
  let paragraph = ''
  let list = false
  let group = 0
  let section = ''
  // Undefined means prose. An empty list means a malformed table whose
  // rows still need to be withheld until the next block boundary.
  let headers: string[] | undefined
  const seen = new Set<string>()
  function flush() {
    if (!paragraph) return
    for (const text of speechSentences(paragraph)) {
      if (seen.has(text)) continue
      seen.add(text)
      const caution = /^(?:risks?|warnings?|blockers?|limitations?|caveats?|conditions?|caution|constraints?)$/i.test(section)
      const takeaway = /^(?:recommendation|bottom line|key takeaway|decision|conclusion|next steps?|what['’]s next)$/i.test(section)
      points.push({ text, paragraph: group, weight: Math.max(priority(text), caution ? 2 : 0), list, takeaway })
      if (takeaway) section = ''
    }
    group++
    paragraph = ''
    list = false
  }
  let heading = ''
  const lines = source.split(/\r?\n/)
  for (const [i, raw] of lines.entries()) {
    const line = raw.trim()
    if (line.includes('|') && /^[|\s:-]+$/.test(line)) continue
    if (headers !== undefined && line) {
      // A Markdown list, quote, ATX heading or thematic break can interrupt
      // a table without a blank line. A plain word like "summary" cannot.
      const block = /^(?:#{1,6}(?:\s|$)|>|(?:[-+*]|\d{1,9}[.)])(?:\s|$)|(?:-\s*){3,}$|(?:_\s*){3,}$|(?:\*\s*){3,}$)/.test(line)
      if (!block) {
        flush()
        paragraph = tablePoint(line, headers)
        list = true
        flush()
        continue
      }
      headers = undefined
    }
    if (!line || /^(?:---|===|!\[)/.test(line)) {
      flush()
      headers = undefined
      continue
    }
    if (/^#{1,6}\s/.test(line) || /^\**(?:files|tests|details|summary|changes|next steps?|verification|risks?|blockers?|recommendation|conditions?|caveats?):?\**:?$/i.test(line)) {
      flush()
      headers = undefined
      const title = spokenLine(line.replace(/^#+\s*/, '')).replace(/:$/, '')
      section = title
      if (!heading && !/^(?:summary|result|code|details|changes|tests?|output)$/i.test(title)) heading = title
      if (priority(title) && !/^(?:risks?|warnings?|blocked|failures?|caution):?$/i.test(title)) {
        paragraph = title
        flush()
      }
      continue
    }
    // An inline pipeline is still prose. Retain the surrounding warning
    // while keeping every actual or malformed grid behind the column filter.
    const grid = line.includes('|') && line.replace(inline, '').includes('|')
    if (grid && /^\s*\|?\s*:?-{2,}:?\s*\|/.test(lines[i + 1] ?? '')) {
      flush()
      headers = cellsOf(line)
      const separator = cellsOf(lines[i + 1].trim())
      if (line.includes('\\|') || headers.length !== separator.length || separator.some(cell => !/^:?-{2,}:?$/.test(cell))) headers = []
      continue
    }
    if (grid) {
      flush()
      continue
    }
    if (bullet.test(line)) {
      flush()
      list = true
    }
    if (/^(?:https?:\/\/|\$\s|[A-Za-z]:\\|(?:npm|npx|git|pnpm|yarn) |(?:\x60|~){3})/.test(line)) continue
    const prose = spokenLine(line)
    if (!useful(prose)) continue
    paragraph = paragraph ? paragraph + ' ' + prose : prose
  }
  flush()
  if (!points.length && useful(heading)) points.push({ text: heading, weight: priority(heading), paragraph: 0, list: false, takeaway: false })
  return points
}

/** Keep complete thoughts, even if one of them takes several synthesis
 * chunks. Prioritize explicit restrictions over incidental words like "but".
 * A crowded reply must still give the answer and the actual blocker. */
export function conversationOutline(markdown: string): ConversationOutline {
  if (!markdown.trim()) return { brief: '', parts: [] }
  const source = markdown.replace(fence, '\n\n')
  const points = pointsOf(source)
  if (!points.length) return {
    brief: source === markdown ? 'I’ve put the details in the conversation.' : 'I’ve put the code in the conversation.',
    parts: []
  }
  const introduced = points.length > 1 && preface.test(points[0].text)
  if (introduced) points.shift()
  const [first, second] = points
  const selected = new Set<Point>([first])
  if (second && !first.text.endsWith('?') &&
      (second.paragraph === first.paragraph || first.list || introduced || first.text.endsWith(':')) &&
      first.text.length + second.text.length < 255) {
    selected.add(second)
    const third = points[2]
    if (third && third.paragraph === first.paragraph &&
        first.text.length + second.text.length + third.text.length <= 255) selected.add(third)
  }
  const question = points.findLast(point => /\?[”"']?$/.test(point.text))
  const takeaway = points.findLast(point => point.takeaway || /^(?:next(?: step)?,? |i recommend |my recommendation |i suggest )/i.test(point.text))
  // Keep a late decision and the strongest qualifications. Preserve source
  // order within the overview and within each subsequent spoken passage.
  if (question) selected.add(question)
  if (takeaway) selected.add(takeaway)
  let cautionLength = 0
  let cautionCount = 0
  for (const weight of [3, 2, 1]) {
    for (const point of points) {
      if (selected.has(point) || point.weight !== weight) continue
      if (cautionCount && (cautionCount >= 3 || cautionLength + point.text.length > 450)) continue
      selected.add(point)
      cautionLength += point.text.length
      cautionCount++
    }
  }
  const remaining = points.filter(point => !selected.has(point))
  const overview = points.filter(point => selected.has(point)).map(point => point.text)
  const parts: string[] = []
  // Give the remaining qualifications first. Never cut a sentence before a
  // "not" or an "unless" just to hit the desired listening time.
  const important = remaining.filter(point => point.weight)
  if (important.length) {
    const offer = 'I can read the remaining conditions, too.'
    overview.splice(question === points.at(-1) ? overview.length - 1 : overview.length, 0, offer)
  }
  let passage: string[] = []
  let length = 0
  for (const { text } of [...important, ...remaining.filter(point => !point.weight)]) {
    if (passage.length && length + text.length > 390) {
      parts.push(join(passage))
      passage = []
      length = 0
    }
    passage.push(text)
    length += text.length + 1
  }
  if (passage.length) parts.push(join(passage))
  return {
    brief: join(overview), parts,
    restriction: (points.find(point => point.weight === 3) ?? points.find(point => point.weight === 2))?.text,
    next: (takeaway ?? question)?.text
  }
}

export function conversationText(markdown: string): string {
  return conversationOutline(markdown).brief
}

/** Accept only a complete, plain opening sentence of user-visible lead text.
 * A following sentence or paragraph proves that the boundary was not an
 * unfinished token. Markdown and technical material wait for the full block. */
export function streamOpening(text: string): string {
  const first = text.trimStart().slice(0, 450)
  const match = /^([^\n]+?[.!?][”"']?)(?:[ \t]+(?=[A-Z“"])|\r?\n\s*\r?\n)/.exec(first)
  if (!match) return ''
  const lead = match[1]
  if (joinsNext(lead, first.slice(lead.length))) return ''
  if (lead.length < 16 || lead.length > 172 || preface.test(lead) || !/^[\p{L}“"]/u.test(lead) ||
    /[{}|#*<>\x60\[\]]|(?:\b(?:mr|ms|dr|prof|mrs|etc|e\.g|i\.e)|\b[A-Z])\.$/i.test(lead) || technical.test(lead)) return ''
  // Both paths must produce an identical prefix for final deduplication.
  return spokenLine(lead) === lead ? lead : ''
}
