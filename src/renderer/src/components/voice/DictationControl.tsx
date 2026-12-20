import { useRef, useState, useLayoutEffect, type ReactElement } from 'react'
import { voicePreferences } from './voicePlayback'
import { AudioLines, Mic, Settings2, Square, X } from 'lucide-react'
import { cleanIpcError } from '../../lib/ipcError'
import { useFrameAnnounce } from '../layout/frameAnnounce'
import { IconButton } from '../ui/IconButton'
import { captureVoice } from './voiceAudio'
import { cancelVoice, claimVoice, discardVoice, finishVoice, useVoiceActivity, useVoiceOwner, useVoiceState, useVoiceSetup } from './voiceSession'
import { VoiceSetup } from './VoiceSetup'

type Stage = 'starting' | 'recording' | 'transcribing'
const STAGE_LABEL: Record<Stage, string> = {
  starting: 'Requesting microphone access',
  recording: 'Recording. Stop to add the words to your draft.',
  transcribing: 'Transcribing recording'
}

export function DictationControl({ owner, disabled, onResult, onError, onPreview, compact, fieldLabel }: {
  fieldLabel?: string
  compact?: boolean
  onPreview: (text: string | null) => void
  owner: object
  disabled: boolean
  onResult: (text: string, focus: boolean) => void
  onError: (message: string) => void
}): ReactElement | null {
  const state = useVoiceState()
  const { action } = useVoiceSetup()
  const activity = useVoiceActivity(owner)
  const active = activity === 'own'
  const [stage, setStage] = useState<Stage>('starting')
  const [setup, setSetup] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useLayoutEffect(() => () => clearTimeout(noticeTimer.current), [])
  const controls = useRef<HTMLDivElement>(null)
  const stop = useRef<(() => void) | null>(null)
  const announce = useFrameAnnounce()
  useVoiceOwner(owner, active, controls)
  const live = voicePreferences(state?.speakers ?? []).continuous !== false
  useLayoutEffect(() => {
    if (!active) onPreview(null)
    return () => onPreview(null)
  }, [active, onPreview])

  const say = (message: string): void => {
    if (announce) announce(message)
    else {
      clearTimeout(noticeTimer.current)
      setNotice('')
      noticeTimer.current = setTimeout(() => setNotice(message), 80)
    }
  }

  const start = async (): Promise<void> => {
    const current = claimVoice(owner, 'dictation', live)
    if (!current) return
    const { signal } = current.controller
    stop.current = null
    setStage('starting')
    say(STAGE_LABEL.starting)
    try {
      let added = false
      const result = await captureVoice(signal, complete => {
        stop.current = complete
        setStage('recording')
        if (live) onPreview('')
        say(live ? 'Listening. Pause to add words. Stop to turn off the microphone.' : STAGE_LABEL.recording)
      }, () => {
        stop.current = null
        onPreview(null)
        setStage('transcribing')
        say(STAGE_LABEL.transcribing)
      }, live ? onPreview : undefined, live ? phrase => {
        if (!phrase || signal.aborted) return
        added = true
        onResult(phrase, false)
        if (signal.aborted) return
        say('Phrase added to the draft.')
      } : undefined)
      signal.throwIfAborted()
      if (result) {
        onResult(result, !!controls.current?.contains(document.activeElement))
        if (signal.aborted) return
        say('Dictation added to your draft.')
      } else if (added) {
        say('Microphone off. Dictation added to your draft.')
      } else {
        const message = 'No speech was detected. Try recording again.'
        onError(message)
        say(message)
        await cancelVoice(owner)
      }
    } catch (err) {
      if (!signal.aborted) {
        const message = cleanIpcError(err, 'Could not transcribe the recording.')
        onError(message)
        say(message)
        await cancelVoice(owner).catch(() => {})
      }
    } finally {
      finishVoice(current)
    }
  }

  const cancel = (): void => {
    stop.current = null
    say(live ? 'Microphone off. Pending speech discarded. Added words are unchanged.' : 'Dictation cancelled.')
    discardVoice(owner)
    if (compact) controls.current?.querySelector('button')?.focus()
  }

  if (!state) return null
  const ready = state.phase === 'ready'
  const recording = active && stage === 'recording'
  return (
    <div className="voice-mic-controls" ref={controls} data-active={active || undefined} onKeyDown={event => {
      if (event.repeat && event.key === 'Enter' && event.target instanceof HTMLElement && !event.target.closest('dialog')) {
        event.preventDefault()
      }
      if (event.key !== 'Escape' || !active || setup) return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }}>
      <IconButton
        icon={recording ? Square : active ? AudioLines : Mic}
        label={recording ? 'Stop recording' : active ? STAGE_LABEL[stage] : ready ? (fieldLabel ? 'Dictate ' + fieldLabel : 'Dictate message') : state.bundled ? 'Voice unavailable' : 'Set up voice dictation'}
        size="sm"
        inert={(active && !recording) || (ready && !active && (disabled || activity === 'busy'))}
        testId="voice-dictate"
        onClick={() => {
          if (recording) stop.current?.()
          else if (ready) void start()
          else setSetup(true)
        }}
      />
      {((ready && !compact) || active) && (
        <IconButton icon={active ? X : Settings2} label={active ? (live ? 'Cancel pending speech and stop listening' : 'Cancel dictation') : state.bundled ? 'Voice preferences' : 'Voice setup'} size="sm"
          testId={active ? 'voice-dictation-cancel' : 'voice-setup'} onClick={active ? cancel : () => setSetup(true)} />
      )}
      {!announce && notice !== null && <span className="sr-only" role="status">{notice}</span>}
      {setup && <VoiceSetup open={setup} onClose={() => {
        setSetup(false)
        if (!ready || action === 'remove') requestAnimationFrame(() => controls.current?.querySelector('button')?.focus())
      }} />}
    </div>
  )
}
