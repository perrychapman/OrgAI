import type { AgentInstance, RunPlan, RunStatus, TranscriptEntry } from '@shared/types'
import { VOICE_CUES } from '@shared/voiceCues'
import { isWorkingAgent } from '../../lib/agentActivity'
import { spokenText } from './voiceText'

export type Briefing = 'status' | 'recap' | 'blockers' | 'next' | 'team'
export type VoiceCommand = Briefing | 'repeat' | 'full' | 'more' | 'cancelFollowUp' | 'stop' | 'skip' | 'pause' | 'mute' | 'unmute' | 'quiet' | 'updates'

const tokens = (text: string): string => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ') ?? ''

// Use a whole, leading name. A mention, possessive or partial name must
// never enable hands-free sending. Allow only explicit spelling variants.
function addressedRequest(text: string, variants: string[]): string | undefined {
  const leading = text.replace(/^\s*(?:hey[\s,!.…–—-]+)?/iu, '')
  for (const variant of variants) {
    if (leading.slice(0, variant.length).toLowerCase() !== variant) continue
    const rest = leading.slice(variant.length)
    if (!rest || /^[\s,!.?:…–—-]/u.test(rest)) return rest.replace(/^[\s,!.?:…–—-]+/u, '').trim()
  }
}

// Recognition can repeat a name on either side of a short instruction.
// Normalize only for local classification. Keep the original request intact
// after the one mandatory address, including names that are part of the task.
function localPhrase(text: string, speaker: string) {
  const name = tokens(speaker)
  const variants = name === 'aiden' ? ['aiden', 'aidan'] : name === 'sohee' ? ['sohee', 'so hee'] : name ? [name] : []
  const addressed = addressedRequest(text, variants)
  let body = addressed ?? text
  while (body) {
    const next = addressedRequest(body, variants)
    if (next === undefined) break
    body = next
  }
  let command = tokens(body)
  while (command) {
    const end = variants.find(variant => command.endsWith(' ' + variant))
    if (!end) break
    command = command.slice(0, -end.length - 1)
  }
  return { addressed, command }
}

/** Only exact phrases control the session. No shortcut operates on the run itself. */
export function voiceCommand(text: string, speaker = 'Assistant'): VoiceCommand | undefined {
  return localCommand(localPhrase(text.replace(/^\s*["“]/, ''), speaker))
}

function localCommand({ addressed, command }: ReturnType<typeof localPhrase>): VoiceCommand | undefined {
  // Only standalone questions are local. "What's next for the launch?" and
  // "Continue" are still requests for the lead, with the original wording.
  const request = command.replace(/^please /, '').replace(/ please$/, '')
  if (/^(?:(?:can|could|would) you )?(?:catch me up|give me a recap|recap (?:the|this) (?:run|session))$|^(?:what did i miss|where did we leave off)$/.test(request)) return 'recap'
  if (/^(?:(?:(?:could|can|would) you )?give me an update|how far along are (?:you|we)|status update)$/.test(request)) return 'status'
  if (/^(?:what(?: s| is) (?:blocked|blocking (?:us|you)|holding (?:us|you) up)|(?:are there )?any blockers|(?:is )?anything blocked|are (?:we|you) (?:stuck|blocked))$/.test(request)) return 'blockers'
  if (/^(?:what(?: s| is) (?:next|left|the next step|left to do)|what comes next|what remains)$/.test(request)) return 'next'
  if (/^who(?: s| is) (?:still )?working(?: on (?:it|this|what))?$/.test(request)) return 'team'
  if (/^(?:(?:can|could|would) you )?(?:keep reading|read more|read (?:me )?(?:the )?next (?:part|section)|next part|read (?:the )?(?:remaining|rest of the) conditions)$/.test(request)) return 'more'
  if (/^(?:cancel|clear|discard) (?:the |my )?(?:queued )?(?:follow ?up|queued message)$/.test(request)) return 'cancelFollowUp'
  if ((addressed !== undefined && command === 'status') || /^(?:how(?: s| is) it going|what(?: s| is) the status|any updates|where are we|what are you working on|are you still there)$/.test(command)) return 'status'
  if ((addressed !== undefined && /^(?:repeat that|repeat|read that again)$/.test(command)) || /^(?:can|could) you (?:repeat|say) that(?: again)?$/.test(command)) return 'repeat'
  switch (command) {
    case 'run status': return 'status'
    case 'repeat reply': return 'repeat'
    case 'read full reply':
    case 'read the whole reply':
    case 'read the full answer':
    case 'read the full reply': return 'full'
    case 'quiet updates':
    case 'pause updates': return 'quiet'
    case 'resume updates': return 'updates'
    case 'stop voice':
    case 'stop listening': return 'stop'
    case 'skip reply':
    case 'stop speaking': return 'skip'
    case 'pause microphone': return 'pause'
    case 'mute replies': return 'mute'
    case 'unmute replies': return 'unmute'
  }
}

/** Never let material heard over the speakers add a new instruction. If two
 * local decodes disagree about content (especially a lost "don't"), ask for
 * a fresh utterance. Only fixed lead-ins can be restored. */
export function compareInterruption(clean: string, complete: string, speaker = 'Assistant'): { text: string; review: boolean; localOnly?: boolean } {
  const tail = tokens(clean)
  const full = tokens(complete)
  if (tail === full) return { text: clean, review: false }
  if (tail && full.endsWith(' ' + tail)) {
    const prefix = full.slice(0, -tail.length - 1)
    if (voiceCommand(complete, speaker)) return { text: complete, review: false, localOnly: true }
    if (!voiceCommand(clean, speaker) && /^(wait|hey|please|actually|okay|well|sorry)$/.test(prefix)) {
      const intro = prefix[0].toUpperCase() + prefix.slice(1)
      return { text: intro + ' ' + clean.replace(/^(A|An|The)\b/, s => s.toLowerCase()), review: false }
    }
  }
  return { text: complete || clean, review: true }
}

export type StartReview = 'echo' | 'clipped' | 'local' | undefined

export type VoiceTurn =
  | { kind: 'command'; action: VoiceCommand }
  | { kind: 'clarify'; prompt: string }
  | { kind: 'dismiss' }
  | { kind: 'ignore' }
  | { kind: 'message'; text: string }

// Require a new request. Handle conversational fillers and combinations
// such as "yes, that's right, go ahead" without swallowing a real instruction
// such as "yes, check the test logs".
function responseOnly(text: string): boolean {
  const rest = text.replace(/^(?:(?:yes|yep|yeah|yup|no|nope|okay|ok|sure|right|correct|exactly|please|absolutely|that s right|that is right)(?: |$))+/u, '')
  return !rest || /^(?:go ahead(?: with (?:it|that))?|(?:do|send|approve|confirm|repeat|try|run|use|say) (?:it|that)(?: again)?|proceed(?: with (?:it|that))?|as i said|what i said|the same(?: thing)?|that one|that|it|what|huh|uh huh|repeat|again|that s correct|that is correct)$/.test(rest)
}

/** Interpret the complete utterance once. An uncertain first block taints all
 * later blocks. Never keep a candidate that a subsequent "yes" could send. */
export function voiceTurn(words: string, review: StartReview, clarifying: boolean, interrupted: boolean, requireAddress = false, speaker = 'Assistant', queued = false): VoiceTurn {
  // This is a local transcript filter within an explicitly started session.
  // No command opens the microphone. Stop/pause remain available at all times.
  const interpreted = localPhrase(requireAddress ? words : words.replace(/^\s*["“]/, ''), speaker)
  const { addressed, command } = interpreted
  const action = localCommand(interpreted)
  if (requireAddress && addressed === undefined) {
    return review !== 'echo' && (action === 'pause' || action === 'stop') ? { kind: 'command', action } : { kind: 'ignore' }
  }
  const heard = tokens(words)
  if (review === 'echo') {
    // A microphone picking up the clarification itself must not create a loop.
    return clarifying ? { kind: 'ignore' } : { kind: 'clarify', prompt: VOICE_CUES.echo }
  }
  if (action === 'pause' || action === 'stop') return { kind: 'command', action }
  const reply = command.replace(/^please /, '').replace(/ (?:please|thanks|thank you)$/, '')
  if (clarifying && /^(?:no )?(?:never ?mind|cancel that|cancel|forget (?:it|that)|scratch that|ignore that)$/.test(reply)) {
    return { kind: 'dismiss' }
  }
  const empty = !heard || /^\s*(?:\[.*\]|\(.*\))\s*$/s.test(words)
  if (clarifying && empty) return { kind: 'ignore' }
  if (review === 'clipped' || (review === 'local' && !action) || (empty && interrupted)) {
    return { kind: 'clarify', prompt: clarifying ? VOICE_CUES.repeat : VOICE_CUES.clipped }
  }
  if (empty) return { kind: 'ignore' }
  if (action) return { kind: 'command', action }
  if (queued && !clarifying && /^(?:no )?(?:never ?mind|cancel that|scratch that)$/.test(reply)) {
    return { kind: 'command', action: 'cancelFollowUp' }
  }
  if ((addressed !== undefined && !command) || heard === 'hi ' + tokens(speaker) || heard === 'hello ' + tokens(speaker) ||
      (interrupted && /^(?:wait|one moment|hold on|hang on|just a second)$/.test(command))) {
    return { kind: 'clarify', prompt: 'Sure. I’m listening.' }
  }
  if (interrupted && command === 'stop') return { kind: 'command', action: 'skip' }
  if (clarifying && responseOnly(reply)) {
    return { kind: 'clarify', prompt: 'What would you like me to do? Please say the full request.' }
  }
  if (requireAddress && addressed !== undefined) {
    return tokens(addressed) ? { kind: 'message', text: addressed } : { kind: 'ignore' }
  }
  return { kind: 'message', text: words }
}

export function lastReply(entries: readonly TranscriptEntry[], root: string, format = spokenText): string {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    if (entry.agentId !== root || entry.source === 'harness' || entry.block.kind !== 'text') continue
    const text = format(entry.block.text)
    if (text) return text
  }
  return ''
}

/** Local status speaks counts and plan titles only. Tool inputs and thinking never enter playback. */
export function voiceBrief(status: RunStatus, agents: readonly (Pick<AgentInstance, 'state'> & { parentId?: string | null })[], plan?: Pick<RunPlan, 'steps'>): string {
  const working = agents.filter(agent => isWorkingAgent(agent.state)).length
  const reports = agents.filter(agent => agent.parentId && isWorkingAgent(agent.state)).length
  const lead = status === 'idle' ? 'Ready for your next message.'
    : reports > 0 ? 'I’m working with ' + reports + (reports === 1 ? ' subagent.' : ' subagents.')
    : working > 1 ? working + ' agents are working.' : 'The run is in progress.'
  const steps = plan?.steps
  if (!steps?.length) return lead
  const done = steps.filter(step => step.status === 'done').length
  const blocked = steps.filter(step => step.status === 'blocked').length
  const current = steps.find(step => step.status === 'in_progress')
  const title = current && spokenText(current.title).replace(/\s+/g, ' ').slice(0, 120)
  return [lead, done + ' of ' + steps.length + ' steps complete.', blocked ? blocked + ' blocked.' : '',
    title ? 'In progress, ' + title : ''].filter(Boolean).join(' ')
}

export type VoicePhase = 'ready' | 'paused' | 'starting' | 'listening' | 'clarifying' | 'hearing' | 'finishing' |
  'waiting' | 'decision' | 'settling' | 'queued' | 'preparing' | 'speaking' | 'stopping'

export const phaseLabel: Record<VoicePhase, string> = {
  ready: 'Ready to talk',
  paused: 'Microphone off',
  starting: 'Starting microphone…',
  listening: 'Listening',
  clarifying: 'Listening again',
  hearing: 'Listening',
  finishing: 'Finishing your words…',
  waiting: 'Waiting for reply',
  decision: 'Waiting for you',
  settling: 'Waiting for a pause',
  queued: 'Follow-up queued',
  preparing: 'Preparing speech…',
  speaking: 'Speaking',
  stopping: 'Stopping playback…'
}
