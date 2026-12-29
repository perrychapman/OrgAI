import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react'
import { Activity, AudioLines, BookOpen, ListChecks, Maximize2, Mic, MicOff, Minimize2, Pause, Play, RotateCcw, Settings2, SkipForward, Square, Volume2, VolumeX, X } from 'lucide-react'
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
import { phaseLabel, voiceBrief, type VoiceCommand, type VoicePhase } from './voiceRun'
import { latestLead, replyOutline, type ReplyReader } from './voiceText'
import { blockedSteps, currentSteps, prepareReading, runProgress } from './voiceBriefing'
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
  reader: ReplyReader
  typed: {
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

export function VoicePanel({ box, runId, lead, reader, typed, hasDraft, opening, clarifying, updating, active, busy, expanded, meters, stage, heard, phrase, speaker, pauseMs,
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
  const [preparingText, setPreparingText] = useState('')
  const root = useAppStore(s => {
    const agents = s.runs[runId]?.agents
    return agents?.root ?? (agents && Object.values(agents).find(agent => agent.parentId === null))
  })
  const current = useAppStore(s => s.runs[runId]?.transcript)
  const decision = useAppStore(s => s.runs[runId] ? decisionCue(s.runs[runId]) : '')
  const lastDecision = useRef('')
  const decisionSpoken = useRef(false)
  const latest = useMemo(() => current && latestLead(current, root?.id ?? 'root'), [current, root?.id])
  const progress = useAppStore(s => s.runs[runId] ? runProgress(s.runs[runId]) : '')
  const [readingUpdate, setReadingUpdate] = useState(false)
  const returnTo = useRef('')
  const primary = () => box.current?.querySelector<HTMLButtonElement>('[data-voice-primary] button')
  const focusPlayback = () => {
    const focused = document.activeElement
    if (!(focused instanceof HTMLElement) || !box.current?.contains(focused)) return
    if (focused.closest('.voice-shortcuts') || focused.dataset.testid === 'voice-cancel-follow-up') {
      returnTo.current = focused.dataset.testid ?? ''
      primary()?.focus({ preventScroll: true })
    }
  }
  useLayoutEffect(() => {
    if (reading || onSkip || busy || !returnTo.current) return
    // Do not steal focus back from someone who has moved on during playback.
    if (document.activeElement === primary()) {
      const buttons = box.current?.querySelectorAll<HTMLButtonElement>('.voice-shortcuts button')
      Array.from(buttons ?? []).find(b => b.dataset.testid === returnTo.current)?.focus({ preventScroll: true })
    }
    returnTo.current = ''
  }, [reading, onSkip, busy, stage])
  const audition = (text: string, update = false, current?: () => boolean, fixedPrompt = false, delivered?: () => void) => {
    focusPlayback()
    setReadError('')
    setPreview('')
    setPreparingText(text)
    setReadingUpdate(update)
    return readVoice(player, text, prefs, setReadError, {
      meters, phrase: value => { delivered?.(); setPreview(value) }, current, fixedPrompt
    })
  }
  // Following an existing session is an explicit, foreground-only opt-in.
  // Start at the current position and never read a backlog on re-entry.
  const follow = (enabled: boolean) => {
    if (enabled && runId) {
      const run = activeRun(useAppStore.getState())
      if (!run || run.summary.id !== runId) return
      for (const entry of run.transcript) if (entry.block.kind === 'text') typed.spoken.add(entry.id)
      const leadId = root?.id ?? 'root'
      const user = run.transcript.findLast(e => e.agentId === leadId && e.source !== 'harness' && e.block.kind === 'user')
      typed.progress.user = user?.id ?? ''
      typed.progress.narrator = new VoiceNarrator(Date.now())
      if (run.summary.status === 'running') typed.progress.narrator.join(run.partial[leadId])
      setReadError('')
    }
    typed.setEnabled(enabled)
  }
  const listen = (action: 'recap' | 'full' | 'more') => {
    const run = activeRun(useAppStore.getState())
    if (!run || run.summary.id !== runId || run.summary.hold || pendingDecisionCount(run)) return
    const item = prepareReading(action, run, root?.id ?? 'root', reader)
    const valid = () => {
      const now = activeRun(useAppStore.getState())
      return document.hasFocus() && !document.hidden && !document.querySelector('dialog[open], [aria-modal="true"]') &&
        now?.summary.id === runId && !now.summary.hold && !pendingDecisionCount(now) && item.current(now)
    }
    void audition(item.text, item.update, valid, false, item.delivered)
  }
  // Automatic playback never acquires a microphone or forwards content.
  const typedReplies = useMemo(() => {
    if (!typed.enabled || !current?.length) return
    const leadId = root?.id ?? 'root'
    const user = current.findLastIndex(e => e.agentId === leadId && e.source !== 'harness' && e.block.kind === 'user')
    if (user < 0) return
    return {
      user: current[user].id, leadId,
      replies: current.slice(user + 1).flatMap(e =>
        e.agentId === leadId && e.source !== 'harness' && e.block.kind === 'text'
          ? [{ id: e.id, text: replyOutline(e).brief }] : [])
    }
  }, [current, root?.id, typed.enabled])
  useLayoutEffect(() => {
    if (lastDecision.current !== decision) {
      lastDecision.current = decision
      decisionSpoken.current = false
      if (reading) discardVoice(player)
    }
    if (!runId || !typedReplies) return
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
    if (!volume || !visible() || active || preferences || readError) {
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
    if (!waiting || !run) return ''
    return expanded ? blockedSteps(run.plan) || currentSteps(run.plan) || 'Ask for an update or add a follow-up.'
      : voiceBrief(run.summary.status, Object.values(run.agents), run.plan)
  })
  const mic = active && stage !== 'starting'
  const phase: VoicePhase = reading ? preview ? 'speaking' : 'preparing' : active ? stage : stage === 'paused' ? 'paused' : decision ? 'decision' : 'ready'
  const delay = prefs.adaptive ? '0.7–1.8 s' : pauseMs / 1000 + ' s'
  const canPlay = mic && !onSkip && !decision && (phase === 'listening' || phase === 'waiting' || phase === 'queued')
  const canListen = !busy && !!volume && !prefs.unavailable && !decision
  const remaining = reader.remaining(latest)
  const name = voiceAddress(speaker, prefs)
  const waitingAnswer = !active && !reading && !decision && !hasDraft && !readError && !prefs.unavailable &&
    typed.enabled && !!volume && studio === 'warming' && latest && !latest.previousTurn && !typed.spoken.has(latest.id)
    ? latest.brief : ''
  const startHint = prefs.requireAddress ? 'Say “' + name + '” before each request. ' : ''
  const instructions = !runId ? 'After ' + delay + ' of silence, your first request starts a run with the settings below. It can cost money. The mic stays on for replies.'
    : 'Starting turns on the mic. After ' + delay + ' of silence, speech goes to the provider and may cost money.'
  const detail = reading ? preview || preparingText || 'Preparing audio…'
    : decision ? phrase || (active
      ? 'Answer the card to continue. Your mic stays on for voice controls.'
      : 'Answer the card in OrgAI to continue.')
    : !active ? readError || (prefs.unavailable ? 'Your saved voice is unavailable. Choose a voice before starting a conversation.'
      : opening ? 'Your run is starting. Voice will be available shortly.'
      : hasDraft ? runId ? 'Send or clear your draft before talking.' : 'Start with your draft below, or clear it to speak first. Your microphone stays off when you type.'
        : !volume ? 'Your voice volume is zero. Open Voice preferences to turn it up.' : startHint + instructions)
    : phase === 'settling' ? 'Pause for a moment. I’ll listen for your next request automatically.'
    : (phase === 'queued' ? heard : phrase) || heard || status || (phase === 'preparing' && studio === 'warming' ? 'Warming up the Studio voice…'
      : phase === 'clarifying' && prefs.requireAddress ? 'Start with “' + name + '”, then repeat your whole request.'
      : phase === 'listening' && prefs.requireAddress ? 'Try “' + name + ', catch me up” or “' + name + (remaining ? ', read the next part”.' : ', what’s next?”')
      : phase === 'clarifying' ? 'Repeat your request, or say “Never mind” to drop it.'
      : phase === 'listening' && remaining ? 'Say “Read the next part” for more detail, or ask a follow-up.'
      : phase === 'listening' ? 'Ask a question, or say “Catch me up”, “What’s next?” or “Stop listening”.'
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
          onClick={reading ? () => { if (runId) typed.setEnabled(false); discardVoice(player) } : active ? onClose : prefs.unavailable ? () => setPreferences(true) : () => { setReadError(''); onStart() }}>
          {reading ? 'Stop playback' : active ? 'Stop voice' : prefs.unavailable ? 'Choose a voice' : phase === 'paused' ? 'Resume listening' : runId ? 'Start conversation' : 'Talk to start'}
        </Button>
      </span>
      {onSkip && <Button icon={SkipForward} size="sm" testId="voice-skip" onClick={onSkip}>Skip reply</Button>}
      {mic && phase === 'queued' && <Button icon={X} size="sm" testId="voice-cancel-follow-up"
        onClick={() => { focusPlayback(); command('cancelFollowUp') }}>Cancel follow-up</Button>}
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
          : waitingAnswer || (phase === 'preparing' && studio === 'warming') ? 'Preparing speech…'
          : phase === 'ready' && typed.enabled ? 'Reading new replies aloud'
          : clarifying && (phase === 'speaking' || phase === 'preparing') ? 'Asking for clarification'
            : (updating || reading && readingUpdate) && (phase === 'speaking' || phase === 'preparing') ? 'Run update' : phaseLabel[phase]}
        {!expanded && mic && ' · Mic on'}
        {phase === 'speaking' && active && !decision && <span>{prefs.interruptible === false ? ' · Tap Skip to interrupt' : ' · Talk to interrupt'}</span>}
        {mic && (muted || !volume) && <span> · Replies muted</span>}
        {clarifying && phase === 'clarifying' && <span> · Nothing sent</span>}
        {decision && mic && phase !== 'decision' && <span> · Voice controls only</span>}
        {!decision && (phase === 'listening' || phase === 'hearing') && <span>{prefs.requireAddress ? ' · Say “' + name + '” first' : ' · Sends after ' + delay}</span>}
        {phase === 'queued' && <span> · Sends after this turn</span>}
        {phase === 'waiting' && <span> · Follow-ups wait for this turn</span>}
      </strong>
      {waitingAnswer && <div className="voice-waiting-answer" data-testid="voice-waiting-answer">{waitingAnswer}</div>}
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
            {!!progress && !decision && <div className="voice-run-progress" data-testid="voice-progress">{progress}</div>}
            {copy}
            {controls}
            {mic && !!runId && !decision && <div className="voice-shortcuts" role="group" aria-label="Local voice shortcuts">
              <Button variant="ghost" size="sm" icon={ListChecks} testId="voice-recap" inert={!canPlay}
                title="Hear progress and the latest answer without sending a message" onClick={() => command('recap')}>Catch me up</Button>
              <Button variant="ghost" size="sm" icon={Activity} testId="voice-status" inert={!canPlay}
                title="Say “Run status” for a local update" onClick={() => command('status')}>Run status</Button>
              <Button variant="ghost" size="sm" icon={RotateCcw} testId="voice-repeat" inert={!canPlay || !latest}
                title="Say “Repeat reply” to hear the latest response" onClick={() => command('repeat')}>Repeat reply</Button>
              {remaining > 0 && <Button variant="ghost" size="sm" icon={BookOpen} testId="voice-more" inert={!canPlay}
                title="Say “Read the next part” for the rest in short sections" onClick={() => { focusPlayback(); command('more') }}>Read next part</Button>}
            </div>}
            {!active && !reading && <div className="voice-shortcuts" role="group" aria-label="Playback without microphone">
              {!!volume && (hasDraft || !!runId) && <label className="voice-read-typed">
                <Switch label="Read replies aloud" testId="voice-read-typed" checked={typed.enabled} onChange={follow} />
                Read replies aloud
              </label>}
              {!runId && <Button variant="ghost" size="sm" icon={Volume2} testId="voice-test-speaker" inert={!canListen}
                onClick={() => { setTested(true); audition(STUDIO_LINES.welcome, false, undefined, true) }}>Test speaker</Button>}
              {!!runId && <Button variant="ghost" size="sm" icon={ListChecks} testId="voice-recap" inert={!canListen}
                onClick={() => listen('recap')}>Catch me up</Button>}
              {!!latest && <Button variant="ghost" size="sm" icon={RotateCcw} testId="voice-hear-last" inert={!canListen}
                onClick={() => listen('full')}>Hear last reply</Button>}
              {remaining > 0 && <Button variant="ghost" size="sm" icon={BookOpen} testId="voice-more" inert={!canListen}
                onClick={() => listen('more')}>Read next part</Button>}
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
