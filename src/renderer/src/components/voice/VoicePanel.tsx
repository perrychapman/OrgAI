import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react'
import { Activity, AudioLines, Maximize2, Mic, MicOff, Minimize2, Pause, Play, RotateCcw, Settings2, SkipForward, Square, Volume2, VolumeX } from 'lucide-react'
import { useReducedMotion } from '../../lib/canvas'
import { activeRun, pendingDecisionCount, useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { Switch } from '../ui/Switch'
import { STUDIO_LINES } from '@shared/voiceCues'
import { studioVoice } from '@shared/studioVoices'
import { useStudio } from './useStudio'
import { speakerStyle, voiceAddress, voiceName } from './voiceIdentity'
import { VoiceNetwork } from './VoiceNetwork'
import { VoiceSetup } from './VoiceSetup'
import { lastReply, phaseLabel, voiceBrief, type VoiceCommand, type VoicePhase } from './voiceRun'
import { conversationText } from './conversationText'
import { VoiceNarrator } from './voiceNarrator'
import { decisionCue } from './voiceAttention'
import { readVoice, voicePreferences } from './voicePlayback'
import { discardVoice, useVoiceActivity, useVoiceOwner, useVoiceState } from './voiceSession'
import type { VoiceMeters } from './voiceSignal'
import '../../styles/voice-canvas.css'

interface Props {
  box: RefObject<HTMLDivElement | null>
  runId: string
  lead?: string
  typed?: {
    enabled: boolean
    setEnabled: (enabled: boolean) => void
    spoken: Set<string>
    progress: { user: string; narrator: VoiceNarrator }
  }
  hasDraft: boolean
  opening: boolean
  clarifying: boolean
  updating: boolean
  active: boolean
  busy: boolean
  expanded: boolean
  meters: VoiceMeters
  stage: VoicePhase
  heard: string
  phrase: string
  speaker?: string
  pauseMs: number
  volume: number
  muted: boolean
  still: boolean
  onMotion: () => void
  command: (action: VoiceCommand) => void
  toggleCanvas?: () => void
  onPause: () => void
  onStart: () => void
  onSkip?: () => void
  onMute: () => void
  onClose: () => void
  onPreferences: () => void
}

export function VoicePanel({ box, runId, lead, typed, hasDraft, opening, clarifying, updating, active, busy, expanded, meters, stage, heard, phrase, speaker, pauseMs,
  volume, muted, still, onMotion, command, toggleCanvas, onPause, onStart, onSkip, onMute, onClose, onPreferences }: Props): ReactElement {
  const description = useId()
  const [preferences, setPreferences] = useState(false)
  const reduced = useReducedMotion()
  const player = useMemo(() => ({}), [])
  const reading = useVoiceActivity(player) === 'own'
  useVoiceOwner(player, reading, box)
  const voice = useVoiceState()
  const prefs = voicePreferences(voice?.speakers ?? [])
  const studio = useStudio(prefs.speaker, !preferences && !prefs.unavailable)
  const [readError, setReadError] = useState('')
  const [tested, setTested] = useState(false)
  const [preview, setPreview] = useState('')
  const root = useAppStore(s => {
    const agents = s.runs[runId]?.agents
    return agents?.root ?? (agents && Object.values(agents).find(agent => agent.parentId === null))
  })
  const current = useAppStore(s => s.runs[runId]?.transcript)
  const decision = useAppStore(s => s.runs[runId] ? decisionCue(s.runs[runId]) : '')
  const lastDecision = useRef('')
  const decisionSpoken = useRef(false)
  const latest = useMemo(() => current ? lastReply(current, root?.id ?? 'root') : '', [current, root?.id])
  const [readingUpdate, setReadingUpdate] = useState(false)
  const audition = (text: string, update = false, current?: () => boolean, fixedPrompt = false) => {
    setReadError('')
    setPreview('')
    setReadingUpdate(update)
    return readVoice(player, text, prefs, setReadError, { meters, phrase: setPreview, current, fixedPrompt })
  }
  // Only an explicitly typed "Start with Voice Assistant" opts in. This path never
  // acquires a microphone or forwards content. Ignore existing sessions and
  // text from any agent other than the lead, including hidden harness prompts.
  const typedReplies = useMemo(() => {
    if (!typed || !current?.length) return
    const leadId = root?.id ?? 'root'
    const user = current.findLastIndex(e => e.agentId === leadId && e.source !== 'harness' && e.block.kind === 'user')
    if (user < 0) return
    return {
      user: current[user].id, leadId,
      replies: current.slice(user + 1).flatMap(e =>
        e.agentId === leadId && e.source !== 'harness' && e.block.kind === 'text'
          ? [{ id: e.id, text: conversationText(e.block.text) }] : [])
    }
  }, [current, root?.id, !!typed])
  useLayoutEffect(() => {
    if (lastDecision.current !== decision) {
      lastDecision.current = decision
      decisionSpoken.current = false
      if (reading) discardVoice(player)
    }
    if (!typed || !runId || !typedReplies) return
    // The run can already have a reply while React is moving the panel out
    // of the vanished draft surface. Leave that reply for the mounted panel.
    if (!box.current?.isConnected || !box.current.getClientRects().length) return
    const visible = () => document.hasFocus() && !document.hidden &&
      !document.querySelector('dialog[open], [aria-modal="true"]')
    const { user, leadId, replies } = typedReplies
    if (typed.progress.user !== user) {
      typed.progress.user = user
      typed.progress.narrator = new VoiceNarrator(Date.now())
    }
    if (!typed.enabled || !volume || !visible() || active || preferences || readError) {
      for (const entry of replies) typed.spoken.add(entry.id)
      return
    }
    if (reading || busy || hasDraft || opening) return
    if (decision) {
      if (!decisionSpoken.current && prefs.progress !== false) {
        decisionSpoken.current = true
        void audition(decision, true, () => visible() && lastDecision.current === decision, true)
      }
      return
    }
    const narrator = typed.progress.narrator
    const tick = () => {
      const run = activeRun(useAppStore.getState())
      if (!visible() || !box.current?.getClientRects().length || !run || run.summary.id !== runId ||
          run.transcript !== current || run.summary.hold || pendingDecisionCount(run)) return false
      if (studioVoice(prefs.speaker) && !prefs.unavailable && (studio === 'warming' || studio === 'off')) {
        const prompt = prefs.progress !== false && narrator.preparing(Date.now(), run, leadId, replies)
        if (!prompt) return true
        void audition(prompt, true, () => visible() && activeRun(useAppStore.getState()) === run, true)
          .finally(() => narrator.finished(Date.now()))
        return false
      }
      const next = narrator.next(Date.now(), run, leadId, replies, typed.spoken, prefs.progress !== false)
      if (next) {
        const valid = narrator.guard(next, run, leadId, () => visible() ? useAppStore.getState().runs[runId] : undefined)
        void audition(next.text, next.kind === 'progress', valid)
          .finally(() => narrator.finished(Date.now()))
        return false
      }
      return run.summary.status === 'running'
    }
    if (!tick()) return
    const timer = setInterval(() => { if (!tick()) clearInterval(timer) }, 200)
    return () => clearInterval(timer)
  })
  useLayoutEffect(() => {
    const stop = () => discardVoice(player)
    window.addEventListener('blur', stop)
    return () => window.removeEventListener('blur', stop)
  }, [player])
  const caption = useRef<HTMLDivElement>(null)
  const waiting = stage === 'waiting' || stage === 'queued'
  const status = useAppStore(s => {
    const run = s.runs[runId]
    return waiting && run ? voiceBrief(run.summary.status, Object.values(run.agents), run.plan) : ''
  })
  const mic = active && stage !== 'starting'
  const phase: VoicePhase = reading ? preview ? 'speaking' : 'preparing' : active ? stage : stage === 'paused' ? 'paused' : decision ? 'decision' : 'ready'
  const delay = prefs.adaptive ? '0.7–1.8 s' : pauseMs / 1000 + ' s'
  const canPlay = mic && !onSkip && (phase === 'listening' || phase === 'waiting' || phase === 'decision')
  const name = voiceAddress(speaker, prefs)
  const startHint = prefs.requireAddress ? 'Say “' + name + '” before each request. ' : ''
  const instructions = !runId ? 'After ' + delay + ' of silence, your first request starts a run with the settings below. It can cost money. The mic stays on for replies.'
    : 'After ' + delay + ' of silence, your words go to this run’s provider and may start paid work. The mic stays on for replies.'
  const detail = reading ? preview || 'Preparing audio…'
    : decision && (active || typed) ? phrase || (active
      ? 'Answer the card to continue. Your mic stays on for voice controls.'
      : 'Answer the card in OrgAI. Spoken updates will resume automatically.')
    : !active ? readError || (prefs.unavailable ? 'Your saved voice is unavailable. Choose a voice before starting a conversation.'
      : opening ? 'Your run is starting. Voice will be available shortly.'
      : hasDraft ? runId ? 'Send or clear your draft before talking.' : 'Start with your draft below, or clear it to speak first. Your microphone stays off when you type.'
        : !volume ? 'Your voice volume is zero. Open Voice preferences to turn it up.' : startHint + instructions)
    : phase === 'settling' ? 'Pause for a moment. I’ll listen for your next request automatically.'
    : heard || phrase || status || (phase === 'preparing' && studio === 'warming' ? 'Warming up the Studio voice…'
      : phase === 'clarifying' && prefs.requireAddress ? 'Start with “' + name + '”, then repeat your whole request.'
      : phase === 'listening' && prefs.requireAddress ? 'Try “' + name + ', what’s the status?” or “' + name + ', repeat that”.'
      : phase === 'clarifying' ? 'Repeat your request, or say “Never mind” to drop it.'
      : phase === 'listening' ? 'Ask a question, or say “Run status”, “Repeat reply” or “Stop listening”.'
      : phase === 'hearing' ? 'Speak naturally. A pause sends your message.' : '')
  useLayoutEffect(() => {
    const node = caption.current
    if (!node) return
    const next = requestAnimationFrame(() => { node.scrollTop = heard ? node.scrollHeight : 0 })
    return () => cancelAnimationFrame(next)
  }, [heard, detail])
  const toggle = toggleCanvas && <IconButton icon={expanded ? Minimize2 : Maximize2}
    label={expanded ? 'Return to the run view' : 'Show Voice Assistant'}
    testId="voice-canvas-toggle" onClick={toggleCanvas} />
  const controls = (
    <div className="voice-options">
      {mic && <IconButton icon={MicOff} label="Pause microphone and playback" testId="voice-pause-mic" onClick={onPause} />}
      <span data-voice-primary="">
        <Button size={expanded ? 'md' : 'sm'} variant="primary" icon={active || reading ? Square : Mic}
          testId={reading ? 'voice-stop-sample' : active ? 'voice-turn-stop' : 'voice-turn-start'}
          inert={!reading && (busy || (!active && (hasDraft || opening || !volume)))}
          ariaDescribedBy={active ? undefined : description}
          onClick={reading ? () => { if (runId) typed?.setEnabled(false); discardVoice(player) } : active ? onClose : prefs.unavailable ? () => setPreferences(true) : () => { setReadError(''); onStart() }}>
          {reading ? 'Stop playback' : active ? 'Stop voice' : prefs.unavailable ? 'Choose a voice' : phase === 'paused' ? 'Resume listening' : runId ? 'Start conversation' : 'Talk to start'}
        </Button>
      </span>
      {onSkip && <Button icon={SkipForward} size="sm" testId="voice-skip" onClick={onSkip}>Skip reply</Button>}
      {mic && <IconButton icon={muted || !volume ? VolumeX : Volume2} testId="voice-mute"
        label={!volume ? 'Voice volume is zero' : muted ? 'Turn on spoken replies' : 'Mute spoken replies'}
        inert={!volume} onClick={onMute} />}
      {!active && !reading && !!runId && <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>}
      {!expanded && toggle}
    </div>
  )
  const copy = (
    <div className="voice-turn-copy">
      <strong role="status" aria-atomic="true">
        {phase === 'ready' && !runId ? hasDraft ? 'Ready to start' : 'What should we work on?'
          : clarifying && (phase === 'speaking' || phase === 'preparing') ? 'Asking for clarification'
            : (updating || reading && readingUpdate) && (phase === 'speaking' || phase === 'preparing') ? 'Run update' : phaseLabel[phase]}
        {!expanded && mic && ' · Mic on'}
        {phase === 'speaking' && active && !decision && <span>{prefs.interruptible === false ? ' · Tap Skip to interrupt' : ' · Talk to interrupt'}</span>}
        {mic && (muted || !volume) && <span> · Replies muted</span>}
        {clarifying && phase === 'clarifying' && <span> · Nothing sent</span>}
        {decision && mic && phase !== 'decision' && <span> · Voice controls only</span>}
        {!decision && (phase === 'listening' || phase === 'hearing') && <span>{prefs.requireAddress ? ' · Say “' + name + '” first' : ' · Sends after ' + delay}</span>}
        {phase === 'queued' && <span> · Sends when this turn ends</span>}
        {phase === 'waiting' && <span> · Keep talking</span>}
      </strong>
      <div id={description} ref={caption} className="voice-caption">{detail}</div>
    </div>
  )
  return (
    <div ref={box} className={expanded ? 'voice-stage' : 'voice-turn'} data-phase={phase} data-clarifying={clarifying || undefined}
      role="region" aria-label="Voice Assistant" data-testid="voice-turn"
      onKeyDown={event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault() }}>
      {expanded ? (
        <div className="voice-player" data-testid="voice-canvas" style={speakerStyle(speaker)}>
          <header className="voice-head">
            <AudioLines size={20} aria-hidden="true" />
            <strong className="voice-title">Voice Assistant</strong>
            <span className="voice-speaker">{speaker && voiceName(speaker)}{studio === 'warming' ? ' · Warming up' : studio === 'unavailable' ? ' · Unavailable' : ''}</span>
            <span className="voice-mic-state" data-live={mic || undefined}>
              <span aria-hidden="true" />{mic ? 'Mic on' : stage === 'starting' && active ? 'Connecting' : 'Mic off'}
            </span>
            {!active && <IconButton icon={Settings2} label="Voice preferences" testId="voice-canvas-settings" onClick={() => setPreferences(true)} />}
            {active && !reduced && <IconButton icon={still ? Play : Pause} label={still ? 'Resume canvas motion' : 'Pause canvas motion'}
              testId="voice-motion" onClick={onMotion} />}
            {toggle}
          </header>
          <VoiceNetwork speaker={speaker} runId={runId} lead={lead ?? 'Orchestrator'} meters={meters} phase={phase} still={still} />
          <div className="voice-console">
            {copy}
            {controls}
            {mic && !!runId && <div className="voice-shortcuts" role="group" aria-label="Local voice shortcuts">
              <Button variant="ghost" size="sm" icon={Activity} testId="voice-status" inert={!canPlay}
                title="Say “Run status” for a local update" onClick={() => command('status')}>Run status</Button>
              <Button variant="ghost" size="sm" icon={RotateCcw} testId="voice-repeat" inert={!canPlay}
                title="Say “Repeat reply” to hear the latest response" onClick={() => command('repeat')}>Repeat reply</Button>
            </div>}
            {!active && !reading && <div className="voice-shortcuts" role="group" aria-label="Playback without microphone">
              {typed && !!volume && (hasDraft || !!runId) && <label className="voice-read-typed">
                <Switch label="Read replies aloud" testId="voice-read-typed" checked={typed.enabled} onChange={typed.setEnabled} />
                Read replies aloud
              </label>}
              <Button variant="ghost" size="sm" icon={Volume2} testId="voice-test-speaker" inert={busy || !volume || !!prefs.unavailable}
                onClick={() => { setTested(true); audition(runId ? STUDIO_LINES.returning : STUDIO_LINES.welcome, false, undefined, true) }}>Test speaker</Button>
              {!!latest && <Button variant="ghost" size="sm" icon={RotateCcw} testId="voice-hear-last" inert={busy || !volume}
                onClick={() => audition(latest)}>Hear last reply</Button>}
            </div>}
            {!active && !reading && tested && !readError && <Button size="sm" variant="link" testId="voice-output-help"
              onClick={() => setPreferences(true)}>No sound? Check audio output</Button>}
            {mic && !runId && <div className="voice-hint">Your first request goes to {lead ?? 'the orchestrator'}. Esc stops voice.</div>}
          </div>
        </div>
      ) : <>{copy}{controls}</>}
      {preferences && <VoiceSetup open onClose={() => { setPreferences(false); setReadError(''); setTested(false); onPreferences() }} />}
    </div>
  )
}
