import { readFileSync } from 'node:fs'
import { spokenEnglish } from '../../shared/voiceEnglish'

// Kokoro's English dictionaries omit several words that occur routinely in
// team updates. Use the model's own phoneme alphabet and the speaker's accent.
// Ship these small lexicons separately, preserving the upstream files intact.
function teamVocabulary(british: boolean) {
  const r = british ? 'ː' : 'ɹ'
  const o = british ? 'Q' : 'O'
  return [
    'agents ˈ A ʤ ᵊ n t s',
    'subagents s ˌ ʌ b ˈ A ʤ ᵊ n t s',
    'teammates t ˈ i ' + (british ? 'ː ' : '') + 'm m ˌ A t s',
    'dependencies d ' + (british ? 'ɪ' : 'ə') + ' p ˈ ɛ n d ᵊ n s i z',
    'tokens t ˈ ' + o + ' k ᵊ n z',
    'jarvis ʤ ˈ ɑ ' + r + ' v ɪ s',
    "jarvis's ʤ ˈ ɑ " + r + ' v ɪ s ɪ z',
    'miz m ˈ ɪ z',
    'orglettera ˈ A',
    'ack ˈ ' + (british ? 'a' : 'æ') + ' k',
    'chen ʧ ˈ ɛ n',
    'kim k ˈ ɪ m',
    'patel p ə t ˈ ɛ l',
    'nguyen w ˈ ɪ n',
    'garcia ɡ ɑ ' + r + ' s ˈ i ə',
    'lopez l ˈ ' + o + ' p ɛ z',
    'lovelace l ˈ ʌ v l A s',
    'tolkien t ˈ ' + o + ' l k i n',
    "nasa's n ˈ " + (british ? 'a' : 'æ') + ' s ə z',
    'milliseconds m ˈ ɪ l ɪ s ˌ ɛ k ᵊ n d z',
    'kilobytes k ˈ ɪ l ' + o + ' b I t s',
    'terabytes t ˈ ɛ ɹ ə b I t s',
    "v's v ˈ i z",
    "r's ˈ ɑ " + r + ' z',
    "w's d ˈ ʌ b ᵊ l j u z",
    "z's z ˈ i z",
    'orgai ˌ ɔ ' + r + ' ɡ ˌ A ˈ I',
    'github ɡ ˈ ɪ t h ˌ ʌ b',
    'config k ˈ ' + (british ? 'ɒ' : 'ɑ') + ' n f ɪ ɡ',
    'frontend f ɹ ˈ ʌ n t ˌ ɛ n d',
    'backend b ˈ ' + (british ? 'a' : 'æ') + ' k ˌ ɛ n d',
    'json ʤ ˈ A s ᵊ n',
    'yaml j ˈ ' + (british ? 'a' : 'æ') + ' m ᵊ l',
    'readme ɹ ˈ i ' + (british ? 'ː ' : '') + 'd m i',
    "that's ð ˈ " + (british ? 'a' : 'æ') + ' t s',
    "what's w ˈ " + (british ? 'ɒ' : 'ʌ') + ' t s',
    "here's h ˈ ɪ " + (british ? 'ə' : 'ɹ') + ' z',
    "who's h ˈ u " + (british ? 'ː ' : '') + 'z',
    "where's w ˈ ɛ " + (british ? 'ə' : 'ɹ') + ' z',
    "how's h ˈ W z"
  ].join('\n') + '\n'
}

export const TEAM_VOCABULARY = {
  british: { filename: 'orgai-gb.txt', text: teamVocabulary(true) },
  american: { filename: 'orgai-us.txt', text: teamVocabulary(false) }
}

const pronunciations = new Map([
  ['config', 'configuration'],
  ['github', 'git hub'],
  ['golang', 'go language'],
  ["here's", 'here is'],
  ["how's", 'how is'],
  ['javascript', 'java script'],
  ['json', 'jason'],
  ['kubernetes', 'cube er net ease'],
  ['localhost', 'local host'],
  ['microsoft', 'micro soft'],
  ['openai', 'open a i'],
  ['orgai', 'org a i'],
  ['powershell', 'power shell'],
  ['redis', 'red is'],
  ['sqlite', 'sequel light'],
  ["that's", 'that is'],
  ['typescript', 'type script'],
  ["what's", 'what is'],
  ["where's", 'where is'],
  ["who's", 'who is'],
  ['wifi', 'why fie']
])

export function loadNaturalLexicon(files: readonly string[]): Set<string> {
  const words = new Set<string>()
  for (const file of files) {
    const keys = readFileSync(file, 'utf8').match(/^\S+/gm) ?? []
    for (const key of keys) words.add(key)
  }
  return words
}

function pronounce(word: string, lexicon: ReadonlySet<string>): string {
  const lower = word.toLowerCase()
  if (lexicon.has(lower)) return word
  const alias = pronunciations.get(lower)
  if (alias && alias.split(' ').every(part => lexicon.has(part))) return alias

  const plain = word.normalize('NFKD').replace(/\p{M}/gu, '')
  if (lexicon.has(plain.toLowerCase())) return plain
  // Preserve known parts of compound names and identifiers before spelling unknown parts.
  const parts = plain.split(/-|(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)
  if (parts.length > 1) return parts.map(part => pronounce(part, lexicon)).join(' ')
  const possessive = /^(.+)'s$/i.exec(plain)
  if (possessive) {
    const inflected = possessive[1] + 's'
    if (lexicon.has(inflected.toLowerCase())) return inflected
    return pronounce(possessive[1], lexicon)
  }
  // The input is English. Keep unrecognized words audible instead of letting Sherpa drop them.
  if (/^[a-z']+$/i.test(plain)) return Array.from(plain, char => char === "'" ? 'apostrophe' : char).join(' ')
  return word
}

export function prepareNaturalText(text: string, lexicon: ReadonlySet<string>): string {
  return spokenEnglish(text, lexicon.has('orglettera') ? 'orglettera' : 'A')
    .replace(/(?<!\p{L})'|'(?!\p{L})/gu, ' ')
    .replace(/[\[\](){}"“”`]+/g, ' ')
    .replace(/−/g, '-')
    .replace(/(?<=[\p{L}\p{N}])\.(?=\p{L})/gu, ' dot ')
    .replace(/_/g, ' underscore ')
    .replace(/\\/g, ' backslash ')
    .replace(/(?<=\d)(?:st|nd|rd|th)(?![\p{L}\p{N}])|\p{L}[\p{L}\p{M}]*(?:['-]\p{L}[\p{L}\p{M}]*)*/gu,
      (word, offset: number, source: string) => {
        const afterNumber = /\d/.test(source.charAt(offset - 1))
        // Preserve ordinals and leave numeric forms to the pinned English normalizer.
        if (afterNumber && /^(?:st|nd|rd|th)$/i.test(word)) return word.toLowerCase()
        const beforeNumber = /\d/.test(source.charAt(offset + word.length))
        return `${afterNumber ? ' ' : ''}${pronounce(word, lexicon)}${beforeNumber ? ' ' : ''}`
      })
    .trim()
}
