import type { AgentInstance, RunPlan, RunStatus, TranscriptEntry } from '@shared/types'
import { isWorkingAgent } from '../../lib/agentActivity'
import { spokenText } from './voiceText'

export type VoiceCommand = 'status' | 'repeat' | 'stop' | 'skip' | 'pause' | 'mute' | 'unmute'

const tokens = (text: string): string => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu)?.join(' ') ?? ''

/** Only exact phrases control the session. No shortcut operates on the run itself. */
export function voiceCommand(text: string): VoiceCommand | undefined {
  const command = tokens(text)
  if (command === 'jarvis status') return 'status'
  if (/^jarvis (?:repeat that|repeat|read that again)$/.test(command)) return 'repeat'
  switch (command.replace(/^jarvis /, '')) {
    case 'run status': return 'status'
    case 'repeat reply': return 'repeat'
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
 * local decodes disagree about content (especially a lost "don't"), review
 * the combined version in the draft. Only fixed lead-ins can be restored. */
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

/** Apply the opening block's constraint only once the whole utterance is known.
 * A later 12-second block cannot turn a recovered local command into a send. */
export function checkedCommand(words: string, review: StartReview): VoiceCommand | undefined {
  const action = voiceCommand(words)
  if (review === 'echo') throw new Error('Possible speaker echo. Check the draft before sending.')
  if (review === 'clipped' || (review === 'local' && !action)) {
    throw new Error('I may have missed the start of your interruption. Check the draft before sending.')
  }
  return action
}

export function lastReply(entries: readonly TranscriptEntry[], root: string): string {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]
    if (entry.agentId !== root || entry.source === 'harness' || entry.block.kind !== 'text') continue
    const text = spokenText(entry.block.text)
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

export type VoicePhase = 'ready' | 'paused' | 'starting' | 'listening' | 'hearing' | 'finishing' |
  'waiting' | 'queued' | 'preparing' | 'speaking' | 'stopping'

export const phaseLabel: Record<VoicePhase, string> = {
  ready: 'Ready to talk',
  paused: 'Microphone off',
  starting: 'Starting microphone…',
  listening: 'Listening',
  hearing: 'Listening',
  finishing: 'Finishing your words…',
  waiting: 'Waiting for reply',
  queued: 'Follow-up queued',
  preparing: 'Preparing speech…',
  speaking: 'Speaking',
  stopping: 'Stopping playback…'
}
