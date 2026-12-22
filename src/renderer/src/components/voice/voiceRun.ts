import type { AgentInstance, RunPlan, RunStatus, TranscriptEntry } from '@shared/types'
import { VOICE_CUES } from '@shared/voiceCues'
import { isWorkingAgent } from '../../lib/agentActivity'
import { spokenText } from './voiceText'

export type VoiceCommand = 'status' | 'repeat' | 'full' | 'stop' | 'skip' | 'pause' | 'mute' | 'unmute' | 'quiet' | 'updates'

const tokens = (text: string): string => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ') ?? ''

/** Only exact phrases control the session. No shortcut operates on the run itself. */
export function voiceCommand(text: string): VoiceCommand | undefined {
  const command = tokens(text)
  if (command === 'jarvis status' || /^(?:jarvis )?(?:how(?: s| is) it going|what(?: s| is) the status|any updates|where are we|what are you working on|who(?: s| is) working on (?:it|this)|are you still there)$/.test(command)) return 'status'
  if (/^jarvis (?:repeat that|repeat|read that again)$/.test(command) || /^(?:can|could) you (?:repeat|say) that(?: again)?$/.test(command)) return 'repeat'
  switch (command.replace(/^jarvis /, '')) {
    case 'run status': return 'status'
    case 'repeat reply': return 'repeat'
    case 'read full reply':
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
export function compareInterruption(clean: string, complete: string): { text: string; review: boolean; localOnly?: boolean } {
  const tail = tokens(clean)
  const full = tokens(complete)
  if (tail === full) return { text: clean, review: false }
  if (tail && full.endsWith(' ' + tail)) {
    const prefix = full.slice(0, -tail.length - 1)
    if (voiceCommand(complete)) return { text: complete, review: false, localOnly: true }
    if (!voiceCommand(clean) && /^(wait|hey|please|actually|okay|well|sorry)$/.test(prefix)) {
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
export function voiceTurn(words: string, review: StartReview, clarifying: boolean, interrupted: boolean, requireAddress = false): VoiceTurn {
  // This is a local transcript filter within an explicitly started session.
  // No command opens the microphone. Stop/pause remain available at all times.
  if (requireAddress) {
    const address = /^\s*(?:hey[\s,!.…-]+)?jarvis(?=[\s,!.?:…-]|$)[\s,!.?:…-]*/iu.exec(words)
    if (!address) {
      const stop = voiceCommand(words)
      return review !== 'echo' && (stop === 'pause' || stop === 'stop') ? { kind: 'command', action: stop } : { kind: 'ignore' }
    }
    const request = words.slice(address[0].length).trim()
    const turn = voiceTurn('Jarvis ' + request, review, clarifying, interrupted)
    if (turn.kind === 'message') {
      // Address removal must not turn a local command into a run instruction.
      const action = voiceCommand(request)
      if (action) return { kind: 'command', action }
      return request && tokens(request) ? { kind: 'message', text: request } : { kind: 'ignore' }
    }
    return turn
  }
  const heard = tokens(words)
  const action = voiceCommand(words)
  if (review === 'echo') {
    // A microphone picking up the clarification itself must not create a loop.
    return clarifying ? { kind: 'ignore' } : { kind: 'clarify', prompt: VOICE_CUES.echo }
  }
  if (action === 'pause' || action === 'stop') return { kind: 'command', action }
  const reply = heard.replace(/^(?:jarvis )?(?:please )?/, '').replace(/ (?:please|thanks|thank you|jarvis)$/, '')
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
  if (/^(?:(?:hi|hey|hello) )?jarvis$/.test(heard) ||
      (interrupted && /^(?:wait|one moment|hold on|hang on|just a second)$/.test(heard))) {
    return { kind: 'clarify', prompt: 'Sure. I’m listening.' }
  }
  if (interrupted && /^(?:jarvis )?stop$/.test(heard)) return { kind: 'command', action: 'skip' }
  if (clarifying && responseOnly(reply)) {
    return { kind: 'clarify', prompt: 'What would you like me to do? Please say the full request.' }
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
