/** English speech only. Never normalize a stored transcript, an ASR result
 * that will be submitted, a provider request or an executable command. */
const titles = new Map([
  ['mr', 'mister'], ['mrs', 'missus'], ['ms', 'miz'], ['dr', 'doctor'], ['prof', 'professor'],
  ['sr', 'senior'], ['jr', 'junior'], ['capt', 'captain'], ['lt', 'lieutenant'], ['gen', 'general'],
  ['fig', 'figure'], ['approx', 'approximately'], ['dept', 'department'], ['vs', 'versus']
])

// Spell ambiguous words explicitly (US/us, IT/it, ID/id). Preserve familiar
// spoken acronyms such as NASA, JSON, RAM and NATO in the model dictionary.
const initials = new Set((
  'AI API AWS BBC CEO CFO CIA CIO CLI COO CPU CRM CTO CSS CSV DBA DB DNS DVD ETA EU FAQ FBI FTP ' +
  'GDP GPU GPT GUI HTML HTTP HTTPS ID IDE IP IT ITU JS LLM MCP ML MVP NDA OS PDF PM PR QA QR SDK SEO SSH SSL SVG ' +
  'TCP TLS TS TV UAE UI UK UN URL US USA USB UTC UX VP VPN XML CDN CI CD IAM HR HQ MD'
).split(' '))

const newSentence = /^(?:I|I['’]m|We|They|It|Is|Are|Our|My|The|There|Here|Now|That|This|Then|Please|Can|Could|Should|Would|What|How|Why|When|Where|You|Do|Did|Yes|No|Next|But|However|Also|So|He|She)\b/
const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' })

export function joinsNext(left: string, right: string): boolean {
  if (!right.trim()) return false
  const last = left.trimEnd()
  if (/\d\s?ms\.$/.test(last)) return false
  if (/\b(?:Dr|Mr|Mrs|Ms|Prof|Capt|Gen|Lt|St|Fig|No|approx|vs|e\.g|i\.e)\.$/i.test(last)) return true
  return /(?:\b[A-Z]\.|\b[ap]\.m\.)$/i.test(last) && !newSentence.test(right.trimStart())
}

/** Intl.Segmenter alone splits names such as "Dr. J. R. Li" in English. */
export function speechSentences(text: string): string[] {
  const result: string[] = []
  let sentence = ''
  for (const { segment } of segmenter.segment(text)) {
    if (sentence && !joinsNext(sentence, segment)) {
      result.push(sentence.trim())
      sentence = ''
    }
    sentence += segment
  }
  if (sentence.trim()) result.push(sentence.trim())
  return result
}

function trailingStop(next: string): string {
  const following = next.trimStart()
  return !following || newSentence.test(following) || /^["”')\]]/.test(following) ? '.' : ''
}

function spell(name: string, letterA: string, plural = false): string {
  const letters = name.split('')
  if (plural) {
    const last = letters.length - 1
    letters[last] = letters[last] === 'I' ? 'eyes' : letters[last] + "'s"
  }
  return letters.map(letter => letter === 'A' ? letterA : letter).join(' ')
}

function versionNumbers(digits: string): string {
  return digits.split('.').map(n => /^0\d/.test(n) ? n.split('').join(' ') : n).join(' point ')
}

const units: Record<string, string> = {
  ms: 'millisecond', s: 'second', sec: 'second', min: 'minute', hr: 'hour',
  KB: 'kilobyte', MB: 'megabyte', GB: 'gigabyte', TB: 'terabyte'
}

export function spokenEnglish(input: string, letterA = 'A'): string {
  return input.normalize('NFKC')
    .replace(/[‘’]/g, "'")
    // "420 ms." ends a sentence. "Ms. Chen" begins a name.
    .replace(/\b(\d+(?:\.\d+)?)\s?(ms|s|sec|min|hr|KB|MB|GB|TB)\b/g,
      (_, n: string, unit: string) => n + ' ' + units[unit] + (Number(n) === 1 ? '' : 's'))
    .replace(/\be\.\s?g\.,?/gi, 'for example,')
    .replace(/\bi\.\s?e\.,?/gi, 'that is,')
    .replace(/\b(?:mr|mrs|ms|dr|prof|sr|jr|capt|lt|gen|fig|approx|dept|vs)\.(?=\s|$|,)/gi,
      (word, offset: number, raw: string) => (titles.get(word.slice(0, -1).toLowerCase()) ?? word) + (offset + word.length === raw.length ? '.' : ''))
    .replace(/\bNo\.\s*(?=\d)/gi, 'number ')
    .replace(/\bSt\.(?=\s+[A-Z][a-z])/g, 'Saint')
    .replace(/\bPh\.?D\.?(?![a-zA-Z])/g, (word, offset: number, raw: string) =>
      'P H D' + (word.endsWith('.') ? trailingStop(raw.slice(offset + word.length)) : ''))
    .replace(/\b([ap])\.\s?m\./g, (word, letter: string, offset: number, raw: string) =>
      spell(letter.toUpperCase() + 'M', letterA) + trailingStop(raw.slice(offset + word.length)))
    .replace(/\b(?:[A-Z]\.[ \t]*)+[A-Z]\.?(?![a-zA-Z])/g, (word, offset: number, raw: string) => {
      const key = word.replace(/[. \t]/g, '')
      const value = /^(?:NASA|NATO|UNESCO)$/.test(key) ? key : spell(key, letterA)
      return value + (word.endsWith('.') ? trailingStop(raw.slice(offset + word.length)) : '')
    })
    .replace(/\b([A-Z])\.(?=\s+[A-Z][a-z])/g, (word, letter: string, offset: number, raw: string) =>
      spell(letter, letterA) + trailingStop(raw.slice(offset + word.length)))
    .replace(/\b([AaPp][Mm])\b/g, (word, _letters: string, offset: number, raw: string) =>
      /\d\s*$/.test(raw.slice(0, offset)) ? spell(word.toUpperCase(), letterA) : word)
    .replace(/\bCI\s*\/\s*CD\b/g, 'C I C D')
    .replace(/\bUI\s*\/\s*UX\b/g, 'U I and U X')
    .replace(/\bC\+\+/g, 'C plus plus').replace(/\bC#/g, 'C sharp')
    .replace(/\bNode\.js\b/gi, 'node J S').replace(/(?<!\w)\.NET\b/g, 'dot net')
    .replace(/\bOpenAI\b/gi, 'open ' + letterA + ' I').replace(/\bChatGPT\b/gi, 'chat G P T')
    .replace(/\b(?:version\s+v?|v)(\d+(?:\.\d+){0,4})(?!\w)/gi,
      (_, digits: string) => 'version ' + versionNumbers(digits))
    .replace(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/g, ip => ip.split('.').join(' dot '))
    .replace(/\b\d+(?:\.\d+){2,}\b/g, versionNumbers)
    .replace(/\b(\d+)\s*\/\s*(\d+)(?=\s+(?:agents?|steps?|tests?|checks?|tasks?|files?|passed|completed)\b)/gi, '$1 out of $2')
    .replace(/(?<=\d)\s*[–—]\s*(?=\d)/g, ' to ')
    .replace(/(\d)\s*°([CF])\b/g, (_, n: string, unit: string) => n + ' degrees ' + (unit === 'C' ? 'Celsius' : 'Fahrenheit'))
    .replace(/\b([A-Z]{2,8})('?s)?(?=\d|\b)/g, (word, key: string, suffix: string) => initials.has(key) ? spell(key, letterA, !!suffix) : word)
    .replace(/#(?=\d)/g, 'number ')
    .replace(/(?:->|=>|→|⇒)/g, ' to ')
    .replace(/<=|≤/g, ' less than or equal to ').replace(/>=|≥/g, ' greater than or equal to ')
    .replace(/</g, ' less than ').replace(/>/g, ' greater than ')
    .replace(/!=|≠/g, ' not equal to ').replace(/\|\|/g, ' or ').replace(/\|/g, ' pipe ')
    .replace(/&/g, ' and ').replace(/@/g, ' at ')
    .replace(/(?<=\d)\s*×\s*(?=\d)/g, ' by ')
    .replace(/(?<=\d)×/g, ' times')
    .replace(/\s*(?:\.{3,}|–|—)\s*/g, ', ')
    .replace(/[!?]{2,}/g, marks => marks.includes('?') ? '?' : '!')
    .replace(/[,;:]+(?=\s*[,;:.!?])/g, '')
    .replace(/\s+([.,?!;:])/g, '$1')
    .replace(/[ \t]+/g, ' ').trim()
}
