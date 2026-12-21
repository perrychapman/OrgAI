import { joinsNext, speechSentences } from '@shared/voiceEnglish'

/** The transcript remains the source for exact commands, tables, links and code.
 * Automatic speech gets a short, standalone answer. Explicit Read aloud keeps
 * the full text path. No summarization provider or additional run is needed. */
const fence = /(`{3}|~{3})[\s\S]*?(?:\1|$)/g
const inline = /`([^`\n]+)`/g
const technical = /(?:[\\/]|https?:|[_=<>]|[a-f0-9]{10,}|^--|\w+\.(?:tsx?|mjs|jsx?|py|log|json|md|exe|css|html|sh)\b)/i
const path = /(?:\b[A-Za-z]:\\|(?:^|(?<=\s))\.{0,2}\/|\b(?:src|lib|out|docs|dist|tests?|node_modules)\/)[^\s,;!?]+/gi
const caution = /\b(?:but|however|except|blocked|blocking|fails?|failed|failure|unsafe|can['’]t|cannot|couldn['’]t|unable|still need|haven['’]t|not|didn['’]t|don['’]t|doesn['’]t|won['’]t|must|never|avoid|only (?:when|if|after)|unless|warning|caution|requires? (?:approval|permission))\b/i
const importantDetails = 'There are important conditions in the written response. Please check them before acting.'
const preface = /^(?:(?:sure|okay|ok|done|absolutely|of course)[.!,: ]*)?(?:here(?: are| is|['’]s) (?:the |your )?(?:results?|summary|details|changes|updates?|report|what (?:changed|i found)))?[.!:]*$/i

function spokenLine(line: string): string {
  return line
    .replace(/!?\[([^\]\n]*)\]\([^\n)]*\)/g, '$1')
    .replace(/https?:\/\/[^\s<>]+/gi, 'the link')
    .replace(inline, (_, code: string) => {
      if (/^(?:npm|npx|git|node|pnpm|yarn|python|cargo|dotnet)\s/.test(code)) return 'the command'
      return technical.test(code) || code.length > 60 ? 'the file' : code
    })
    .replace(path, word => 'the file' + (word.endsWith('.') ? '.' : ''))
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|MB|GB)\b/g, value => value.replace(/ms$/, ' milliseconds').replace(/MB$/, ' megabytes').replace(/GB$/, ' gigabytes'))
    .replace(/\s*\[\d+\]/g, '')
    .replace(/[*\x60]|~~/g, '')
    .replace(/^\s*(?:[-+•]|\d+[.)]|>)\s+/u, '')
    .replace(/^(?:summary|update|result|status|short answer|answer)\s*:\s*/i, '')
    .replace(/^[✅❌⚠️✔\s]+/u, '')
    .replace(/\s+/g, ' ').trim()
}

export function conversationText(markdown: string): string {
  if (!markdown.trim()) return ''
  const normalized = markdown.replace(fence, '\n\n')
  const paragraphs: string[] = []
  let paragraph = ''
  const flush = () => {
    if (paragraph) paragraphs.push(paragraph)
    paragraph = ''
  }
  let heading = ''
  for (const raw of normalized.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('|') && caution.test(line)) return importantDetails
    if (line.startsWith('#') && caution.test(line)) {
      flush()
      paragraphs.push(spokenLine(line.replace(/^#+\s*/, '')))
      continue
    }
    if (!line || /^(?:#{1,6}\s+|\||---|===|!\[)/.test(line) || /^\**(?:files|tests|details|summary|changes|next steps|verification):?\**$/i.test(line)) {
      if (line.startsWith('#') && !heading) heading = spokenLine(line.replace(/^#+\s*/, ''))
      flush()
      continue
    }
    if (/^(?:[-+*]|\d+[.)]|•)\s+/u.test(line)) flush()
    if (/^(?:https?:\/\/|\$\s|[A-Za-z]:\\|(?:npm|npx|git|pnpm|yarn) |(?:\x60|~){3})/.test(line)) continue
    const prose = spokenLine(line)
    if (!prose || !/[\p{L}\p{N}]/u.test(prose) || /^(?:the file|the command|the link)[.:]?$/i.test(prose)) continue
    paragraph = paragraph ? paragraph + ' ' + prose : prose
  }
  flush()
  if (!paragraphs.length) {
    if (heading && !/^(?:summary|result|code|details|changes|tests?|output)$/i.test(heading)) return heading
    return normalized === markdown ? 'I’ve put the details in the conversation.' : 'I’ve put the code in the conversation.'
  }
  const introduced = preface.test(paragraphs[0]) && paragraphs.length > 1
  if (introduced) paragraphs.shift()
  // A list or a generic preface often has no standalone summary. Pick up the
  // useful points instead of speaking only "Done" or "Here are the results".
  let lead = paragraphs[0]
  if ((introduced || /^\s*(?:[-+*]|\d+[.)]|•)\s+/u.test(normalized)) && paragraphs.length > 1 &&
      lead.length + paragraphs[1].length < 200 && !lead.endsWith('?')) {
    lead += (/[.!?]$/.test(lead) ? ' ' : '. ') + paragraphs[1]
    paragraphs.splice(0, 2, lead)
  }
  const opening = speechSentences(lead)
  // Keep complete thoughts, including any short preface. Never truncate a
  // sentence in the middle, where a qualification or a negation could be lost.
  const parts = lead.length <= 255 && opening.length <= 3 ? [lead] : opening.slice(0, opening[0].length < 22 ? 3 : 2)
  const rest = [...opening.slice(parts[0] === lead ? opening.length : parts.length), ...paragraphs.slice(1)]
  const details = rest.flatMap(speechSentences)
  const warnings = details.filter(text => caution.test(text))
  // If a short rendition would discard qualifications, do not present the
  // reassuring part alone. Keep the precise text available via Read full reply.
  if (warnings.length > 3 || warnings.join(' ').length > 450) return importantDetails
  if (parts.join(' ').length > 520) return caution.test(lead) ? importantDetails : 'I’ve put the full explanation in the conversation.'
  const question = details.findLast(text => text.length <= 180 && /\?[”"']?$/.test(text))
  for (const extra of [...warnings, question]) {
    if (extra && !parts.includes(extra)) parts.push(extra)
  }
  return parts.map((part, i) => i === parts.length - 1 || /[.!?…][”"']?$/.test(part) ? part : part + '.').join(' ')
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
