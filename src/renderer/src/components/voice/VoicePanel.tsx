import { useId, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react'
import { Activity, AudioLines, Maximize2, Mic, MicOff, Minimize2, Pause, Play, RotateCcw, Settings2, SkipForward, Square, Volume2, VolumeX } from 'lucide-react'
import { useReducedMotion } from '../../lib/canvas'
import { useAppStore } from '../../store/useAppStore'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import { VoiceOrb } from './VoiceOrb'
import { VoiceSetup } from './VoiceSetup'
import { phaseLabel, voiceBrief, type VoiceCommand, type VoicePhase } from './voiceRun'
import type { VoiceMeters } from './voiceSignal'
import '../../styles/voice-canvas.css'

interface Props {
  box: RefObject<HTMLDivElement | null>
  runId: string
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

export function VoicePanel({ box, runId, active, busy, expanded, meters, stage, heard, phrase, speaker, pauseMs,
  volume, muted, still, onMotion, command, toggleCanvas, onPause, onStart, onSkip, onMute, onClose, onPreferences }: Props): ReactElement {
  const description = useId()
  const [preferences, setPreferences] = useState(false)
  const reduced = useReducedMotion()
  const caption = useRef<HTMLDivElement>(null)
  const waiting = stage === 'waiting' || stage === 'queued'
  const status = useAppStore(s => {
    const run = s.runs[runId]
    return waiting && run ? voiceBrief(run.summary.status, Object.values(run.agents), run.plan) : ''
  })
  const mic = active && stage !== 'starting'
  const phase = active ? stage : stage === 'paused' ? 'paused' : 'ready'
  const delay = pauseMs / 1000 + ' s'
  const canPlay = mic && !onSkip && (phase === 'listening' || phase === 'waiting')
  const instructions = 'After ' + delay + ' of silence, your words go to this run’s provider and may start paid work. The mic stays on for replies.'
  const detail = !active ? instructions
    : heard || phrase || status || (phase === 'listening' ? 'Ask a question, or say “Run status”, “Repeat reply” or “Stop listening”.'
      : phase === 'hearing' ? 'Speak naturally. A pause sends your message.' : '')
  useLayoutEffect(() => {
    const node = caption.current
    if (!node) return
    const next = requestAnimationFrame(() => { node.scrollTop = heard ? node.scrollHeight : 0 })
    return () => cancelAnimationFrame(next)
  }, [heard, detail])
  const toggle = toggleCanvas && <IconButton icon={expanded ? Minimize2 : Maximize2}
    label={expanded ? 'Return to the run view' : 'Show Jarvis voice canvas'}
    testId="voice-canvas-toggle" onClick={toggleCanvas} />
  const controls = (
    <div className="voice-options">
      {mic && <IconButton icon={MicOff} label="Pause microphone and playback" testId="voice-pause-mic" onClick={onPause} />}
      <span data-voice-primary="">
        <Button size={expanded ? 'md' : 'sm'} variant="primary" icon={active ? Square : Mic}
          testId={active ? 'voice-turn-stop' : 'voice-turn-start'} inert={busy}
          ariaDescribedBy={active ? undefined : description}
          onClick={active ? onClose : onStart}>
          {active ? 'Stop voice' : phase === 'paused' ? 'Resume listening' : 'Start conversation'}
        </Button>
      </span>
      {onSkip && <Button icon={SkipForward} size="sm" testId="voice-skip" onClick={onSkip}>Skip reply</Button>}
      {mic && <IconButton icon={muted || !volume ? VolumeX : Volume2} testId="voice-mute"
        label={!volume ? 'Voice volume is zero' : muted ? 'Turn on spoken replies' : 'Mute spoken replies'}
        inert={!volume} onClick={onMute} />}
      {!active && <Button size="sm" variant="ghost" onClick={onClose}>Cancel</Button>}
      {!expanded && toggle}
    </div>
  )
  const copy = (
    <div className="voice-turn-copy">
      <strong role="status" aria-atomic="true">
        {phaseLabel[phase]}
        {!expanded && mic && ' · Mic on'}
        {phase === 'speaking' && <span> · Talk to interrupt</span>}
        {(phase === 'listening' || phase === 'hearing') && <span> · Sends after {delay}</span>}
        {phase === 'queued' && <span> · Sends when this turn ends</span>}
        {phase === 'waiting' && <span> · Keep talking</span>}
      </strong>
      <div id={description} ref={caption} className="voice-caption">{detail}</div>
    </div>
  )
  return (
    <div ref={box} className={expanded ? 'voice-stage' : 'voice-turn'} data-phase={phase}
      role="region" aria-label="Voice conversation" data-testid="voice-turn"
      onKeyDown={event => { if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault() }}>
      {expanded ? (
        <div className="voice-player" data-testid="voice-canvas">
          <header className="voice-head">
            <AudioLines size={20} aria-hidden="true" />
            <strong>Jarvis</strong>
            <span className="voice-speaker">{speaker?.replace(/^Pocket · /, '').split(' · ')[0]}</span>
            <span className="voice-mic-state" data-live={mic || undefined}>
              <span aria-hidden="true" />{mic ? 'Mic on' : stage === 'starting' && active ? 'Connecting' : 'Mic off'}
            </span>
            {!active && <IconButton icon={Settings2} label="Voice preferences" testId="voice-canvas-settings" onClick={() => setPreferences(true)} />}
            {active && !reduced && <IconButton icon={still ? Play : Pause} label={still ? 'Resume canvas motion' : 'Pause canvas motion'}
              testId="voice-motion" onClick={onMotion} />}
            {toggle}
          </header>
          <div className="voice-art"><VoiceOrb meters={meters} phase={phase} still={still} /></div>
          <div className="voice-console">
            {copy}
            {controls}
            {mic && <div className="voice-shortcuts" role="group" aria-label="Local voice shortcuts">
              <Button variant="ghost" size="sm" icon={Activity} testId="voice-status" inert={!canPlay}
                title="Say “Run status” for a local update" onClick={() => command('status')}>Run status</Button>
              <Button variant="ghost" size="sm" icon={RotateCcw} testId="voice-repeat" inert={!canPlay}
                title="Say “Repeat reply” to hear the latest response" onClick={() => command('repeat')}>Repeat reply</Button>
            </div>}
            {!mic && <div className="voice-hint">Talk over a reply to interrupt. Press Esc to leave voice.</div>}
          </div>
          {preferences && <VoiceSetup open onClose={() => { setPreferences(false); onPreferences() }} />}
        </div>
      ) : <>{copy}{controls}</>}
    </div>
  )
}
