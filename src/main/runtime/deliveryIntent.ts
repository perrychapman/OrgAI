import { createHash } from 'node:crypto'

/** A promised update can arrive after the lead has sent a provisional
 * answer. A cue is advisory only. It never supplies facts or grants access. */
export function expectsUserUpdate(text: string): boolean {
  const body = text.slice(0, 16_000)
  const wait = /\b(?:wait|hold off)\b[^.!?\n]{0,45}\b(?:for|until)\s+(?:my|our)\s+(?:(?:next|final|updated)\s+)?(?:message|reply|decision|response|confirmation|update|approval)\b/i
  const send = /\b(?:i|we)(?:['’]ll|\s+(?:will|shall))?\s+(?:send|supply|share|provide|give|confirm|post|specify)\b[^.!?\n]{0,88}\b(?:in (?:a |the |my |our )?(?:follow[- ]?up|next message|next turn|later message)|after (?:your|the) (?:first|initial|next) (?:turn|reply|answer|response)|next(?=[.,:;\s]*(?:controls?|determines?|sets?|supersedes?|[.!?\n]|$)))/i
  if (/\b(?:do not|don't|no need to)\s+wait\b/i.test(body)) return false
  if (wait.test(body)) return true
  const match = send.exec(body)
  if (!match) return false
  // A message the user plans to send elsewhere isn't a handoff to the lead.
  const context = body.slice(match.index,match.index + match[0].length + 24).split(/[.!?\n]/,1)[0]
  return !/\b(?:email|e-mail|meeting|newsletter|webinar|mailing|invitation|call|text message|post)\b|\bto\s+(?!you\b)/i.test(context)
}

/** A new request or explicit cancellation wins over any earlier plan. */
export function replacesTask(text: string): boolean {
  return /\b(?:(?:new|unrelated|separate|different) (?:task|topic|request|question|project)|start (?:again|over|from scratch)|change (?:the )?subject|(?:cancel|forget|drop|ignore) (?:that|this|(?:the |my )?(?:earlier|previous|old|last) (?:task|request|instructions?|plan)))\b/i.test(text.slice(0, 1024))
}

export function isFollowupDecision(text: string): boolean {
  const value = text.slice(0, 2048).trim()
  if (!value || replacesTask(value) || /^(?:stop|cancel|pause|no thanks|hold off|don['’]t proceed|do not proceed)\b/i.test(value)) return false
  if (/^(?:yes|ok(?:ay)?|confirmed|approved|go ahead|proceed)(?:[,.! ]+(?:as planned|as proposed|please|that's right))?[.! ]*$/i.test(value)) return true
  if (/^(?:the |our |my )?(?:decision|update|correction|revision|choice|confirmation|sign[- ]?off)(?:\s+(?:is|now|confirms?|specifies)|\s*[:—-])/i.test(value)) return true
  if (/^(?:please )?(?:use|take|choose|keep|apply)\b[^.!?\n]{0,80}\b(?:instead|as proposed|as discussed|as agreed|as before|the earlier|the revised|the (?:first|second|third) (?:one|option))\b/i.test(value)) return true
  return /^(?:i|we)(?:['’]ve| have)?\s+(?:now\s+)?(?:confirm(?:ed)?|approve[ds]?|decided|chose|selected|settled on)\b/i.test(value) ||
    /^(?:the|our|my)\s+[^.!?\n]{1,65}\b(?:confirms|confirmed|approved|specifies|has changed|is final|is unchanged|still applies)\b/i.test(value)
}

/** Bounded, advisory shape for explicitly requested structured answers.
 * Only field fingerprints and primitive types survive a change of turn.
 * A document, previous worker or provider reply can never set this shape. */
type ValueType = 'string' | 'integer' | 'number' | 'boolean' | 'object' | 'array' | 'unknown'
export interface DeliveryIntent {
  objectOnly?: boolean
  combineSections?: boolean
  count?: number
  types: Map<string, ValueType>
  namedSections: boolean
  separateSections: boolean
}

const keyOf = (key: string) => createHash('sha256').update(key).digest('hex')
const identifier = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/
const numbers = ['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve']

function typeName(type: string): ValueType {
  if (type === '[' || type === 'list' || type === 'array') return 'array'
  if (type === '{' || type === 'object') return 'object'
  if (type === 'string' || type === 'integer' || type === 'number' || type === 'boolean') return type
  return 'unknown'
}

function requestedCount(text: string) {
  const mention = /\b(?:all|exactly|return|include|provide|contain)\s+(\d{1,2}|[a-z]{3,6})\s+(?:top[- ]level\s+)?(?:fields|keys)\b/i.exec(text)
  if (!mention) return
  const n = Number(mention[1]) || numbers.indexOf(mention[1].toLowerCase())
  return n >= 2 && n <= 32 ? n : undefined
}

/** Recognize a small declared format, never extract example answers. When
 * the format changes, forget the previous requirement. */
export function deliveryIntent(request: string, prior?: DeliveryIntent): DeliveryIntent | undefined {
  const text = request.slice(0, 16_000)
  // This advisory comparison assumes one answer object. A split or
  // explicitly negated request overrides that assumption, even on a later
  // turn that does not repeat the original format or fields.
  const split = /\b(?:not|don['’]t|never|avoid|without|no need to)\s+(?:merge|merging|combine|combining|consolidate|consolidating)\s+(?:(?:the|these|those|both|all|separate|individual|reviewer|json)\s+){0,4}(?:them|sections?|keys?|fields?|reports?|responses?|objects?|outputs?|results?|answers?)\b|\b(?:not|never|avoid)\s+(?:a\s+)?(?:single|one)\s+(?:json\s+)?object\b/i
  const apart = /\b(?:keep|leave|show|give|return|provide|report|deliver|present|write|output|use|send)\b[^.!?\n]{0,70}\b(?:(?:separate|individual|distinct)\s+(?:json\s+)?(?:objects|answers|reports|files)|(?:sections|reports|responses|objects|outputs|results|answers)\s+(?:separate|apart|separately|distinct)|(?:one|single)\s+(?:json\s+)?object\s+(?:per|for each))\b/i
  if (split.test(text) || apart.test(text)) return
  // Source records can themselves be JSON. Only an output instruction or
  // explicit key declaration establishes a delivery requirement.
  if (/\b(?:no (?:more )?json|(?:avoid|skip|omit|do not (?:use|return|include)) (?:the )?json|(?:prose|text|table|markdown|csv) (?:only|instead))\b/i.test(text) ||
      /\b(?:answer|output|respond|reply|deliver|give|write|return|provide)\b[^.!?\n]{0,45}\b(?:as|in|using|with) (?:a |an )?(?:markdown(?: table)?|plain text|csv|prose|table|paragraph|bullet list)\b/i.test(text)) return
  if (!/\bjson\b/i.test(text))
    return /\b(?:change|replace) (?:the )?(?:output |response )?format\b/i.test(text) ? undefined : prior
  const directive = /\b(?:return|output|reply|respond|deliver|send|provide|give|format|produce)\b(?:\s+(?:me|the|answer|final|result|results|your|their|its|data|a|an|as|in|only|one|single|valid|strict|exact|exactly|raw|bare|named|structured|each|using|with)){0,9}\s+json\b/i
  const declared = /\b(?:required|exact|following|these|output|return|include|use)\s+(?:top[- ]level\s+)?json\s+(?:keys|fields)\b/i
  const worker = /\b(?:reviewers?|specialists?|workers?|checks?)\b[^.\n]{0,125}\b(?:keyed by|under (?:the|its)|named (?:field|key|section))\b/i
  const namedSections = worker.test(text)
  const count = requestedCount(text)
  if (!directive.test(text) && !declared.test(text) && !namedSections &&
      !(count && /\b(?:in|as|using) (?:a |an |one |a single |your |the )?json\b/i.test(text))) return prior
  // "Raw" or "bare" can describe one part of a mixed deliverable.
  // Only promote an explicit, unambiguous exclusivity instruction.
  const objectOnly = /\b(?:return|output|respond|deliver|reply|send|give|provide|produce)\s+only\s+(?:(?:a|the|one|valid|single|strict|raw|bare)\s+){0,4}json\s+object\b|\bjson object only\b/i.test(text) &&
    !/\b(?:also|then|and|plus|with|followed by)\s+(?:(?:a|an|the|short|brief|separate)\s+){0,3}(?:explain|explanation|describe|description|include|provide|summari[zs]e|summary|commentary|prose|write|table|paragraph|notes?)\b|\b(?:do not|don['’]t|never) (?:return|give|send|provide|output|produce)\b/i.test(text)
  const types = new Map<string,ValueType>()
  // Limit extraction to a declaration. A sample object in source data
  // can have unrelated names, so arbitrary JSON in the brief is ignored.
  const marker = /\b(?:required|exact|following|these|output|return|include|use)\s+(?:top[- ]level\s+)?(?:json\s+)?(?:keys|fields)\b/i.exec(text)
  if (marker) {
    const declaration = text.slice(marker.index + marker[0].length, marker.index + marker[0].length + 1800)
    const specs = /(?:^|[.;\n])\s*["'`]?([A-Za-z][A-Za-z0-9_-]{0,47})["'`]?\s*(?:is\b|:)\s*(?:(?:an?|ordered)\s+){0,2}(integer\b|number\b|string\b|boolean\b|object\b|list\b|array\b|\{|\[)/gi
    for (const [,key,kind] of declaration.replace(/^\s*(?:are\b\s*|=\s*|:\s*)/i,'').matchAll(specs)) {
      types.set(keyOf(key),typeName(kind.toLowerCase()))
      if (types.size > 32) break
    }
    if (!types.size) {
      const list = /^\s*(?:are\b\s*|=\s*|:\s*)([^.;\r\n]{1,500})/i.exec(declaration)?.[1]
      const keys = list?.split(/,|\band\b/i).map(k=>k.trim().replace(/^["'`]|["'`]$/g,'')).filter(Boolean)
      if (keys?.length && keys.every(k=>identifier.test(k))) {
        for (const key of keys) types.set(keyOf(key),'unknown')
      }
    }
  }
  if (types.size < 2 || types.size > 32 || (count && types.size !== count)) types.clear()
  if (!count && !types.size && !namedSections && !/\bjson (?:only|object|response|answer|output)\b/i.test(text)) return prior
  const separateSections = namedSections &&
    /\b(?:one (?:reviewer |specialist |check )?per (?:section|result|part|field)|(?:distinct|different|separate) (?:sections|results|parts|fields))\b/i.test(text)
  // A format for each worker and a format for the complete answer can
  // differ. Only combine on an explicit request for a single deliverable.
  const combineSections = namedSections && !objectOnly &&
    /\b(?:final|combined|all|together|consolidate|merge)\b[^.!?\n]{0,108}\b(?:one|single)\s+(?:json\s+)?object\b(?!\s+(?:per|each|for each)\b)/i.test(text)
  return { count:count ?? (types.size || undefined), types, namedSections, separateSections,
    ...(objectOnly ? {objectOnly:true} : {}), ...(combineSections ? {combineSections:true} : {}) }
}

function matches(value: unknown, type: ValueType) {
  if (type === 'unknown') return true
  if (type === 'integer') return Number.isInteger(value)
  if (type === 'array') return Array.isArray(value)
  if (type === 'object') return !!value && typeof value === 'object' && !Array.isArray(value)
  return typeof value === type
}

/** Opaque, type-compatible evidence keys. Never pass field names to the
 * caller, a prompt, or the transcript. */
export function matchingFields(intent: DeliveryIntent, value: Record<string, unknown>): string[] {
  return Object.keys(value).flatMap(key => {
    const token = keyOf(key)
    const type = intent.types.get(token)
    return type && matches(value[key],type) ? [token] : []
  })
}

/** A partial check can establish a subset. A final answer must account for
 * every declared field, but extra notes and unrequested fields do not grant
 * permission or make a correct value incorrect. */
export function checkFields(intent: DeliveryIntent, value: Record<string, unknown>, partial: boolean) {
  const keys = Object.keys(value)
  const declared = keys.filter(k=>intent.types.has(keyOf(k)))
  if (partial && intent.types.size && !declared.length) return 'unrecognized'
  if (!partial && (declared.length < intent.types.size || keys.length < (intent.count ?? 0))) return 'missing'
  if (declared.some(k=>!matches(value[k],intent.types.get(keyOf(k))!))) return 'type'
  return undefined
}

export function deliveryNote(intent: DeliveryIntent) {
  if (intent.combineSections) {
    const fields = intent.count ? 'all ' + intent.count + ' requested fields' : 'the checked sections'
    return 'Merge ' + fields + ' into one final JSON object. Preserve exact names and types. Omit separate reviewer objects unless requested.'
  }
  return (intent.objectOnly ? 'Return just the requested JSON object without commentary or code fences. ' : '') +
    (intent.count ? 'Include all ' + intent.count + ' requested fields in one JSON object. ' :
      intent.objectOnly ? '' : 'Follow the requested JSON format. ') +
    'Copy exact names, identifiers and casing from the controlling input. Keep units and descriptions out of short labels unless requested.'
}
