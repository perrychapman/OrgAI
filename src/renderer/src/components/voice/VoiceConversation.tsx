import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { activeRun, pendingDecisionCount, useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { Button } from '../ui/Button'
import { captureVoice } from './voiceAudio'
import { speakTurn, voicePreferences } from './voicePlayback'
import { claimVoice, discardVoice, useVoiceActivity, useVoiceOwner, useVoiceState } from './voiceSession'
import { restoreDraft, turnReply } from './voiceText'

interface Props {
  runId: string
  draftKey: string
  close: () => void
  error: (text: string) => void
}

function currentRun(runId: string, draftKey: string) {
  const state = useAppStore.getState()
  const run = activeRun(state)
  const draft = state.composerDrafts[draftKey]
  if (!run || run.summary.id !== runId || pendingDecisionCount(run) || run.summary.hold ||
    draft?.text || draft?.images.length || document.hidden || !document.hasFocus() ||
    document.querySelector('dialog[open], [aria-modal="true"]')) return
  return run
}

export function VoiceConversation({ runId, draftKey, close, error }: Props): ReactElement {
  const description = useId()
  const owner = useMemo(() => ({}), [])
  const box = useRef<HTMLDivElement>(null)
  const activity = useVoiceActivity(owner)
  const active = activity === 'own'
  const state = useVoiceState()
  const prefs = voicePreferences(state?.speakers ?? [])
  const [stage, setStage] = useState('Starting microphone…')
  const [heard, setHeard] = useState('')
  const [skip, setSkip] = useState<AbortController>()
  useVoiceOwner(owner, active, box)
  useLayoutEffect(() => {
    box.current?.querySelector('button')?.focus()
    const stop = () => discardVoice(owner)
    window.addEventListener('blur', stop)
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open], [aria-modal="true"]')) {
        event.preventDefault()
        event.stopPropagation()
        stop()
        close()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => {
      if (box.current?.contains(document.activeElement)) {
        const field = box.current.closest('.composer')?.querySelector('textarea')
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) field?.focus({ preventScroll: true })
        })
      }
      window.removeEventListener('blur', stop)
      window.removeEventListener('keydown', key, true)
    }
  }, [owner, close])

  async function start() {
    const run = currentRun(runId, draftKey)
    if (run?.summary.status !== 'idle') return error('Wait for an idle conversation and clear the draft first.')
    const job = claimVoice(owner, 'dictation', true)
    if (!job) return
    const { signal } = job.controller
    const root = Object.values(run.agents).find(agent => agent.parentId === null)?.id ?? 'root'
    let words = ''
    let baseline = run.transcript.at(-1)?.id
    let listening = true
    const guard = () => {
      signal.throwIfAborted()
      const now = currentRun(runId, draftKey)
      if (!now || !box.current?.getClientRects().length ||
        (listening && (now.summary.status !== 'idle' || now.transcript.at(-1)?.id !== baseline))) {
        throw new Error('Conversation changed. Start voice again when ready.')
      }
      return now
    }
    const monitor = setInterval(() => {
      try { guard() } catch { discardVoice(owner) }
    }, 200)
    try {
      await captureVoice(signal, () => {
        words = ''
        setHeard('')
        setStage('Listening')
        listening = true
        guard()
      }, () => setStage('Finishing your words…'),
      text => setHeard([words, text].join(' ').trim()),
      text => {
        words = [words, text].join(' ').trim()
        setHeard(words)
      }, {
        pauseMs: prefs.pauseMs ?? 1200,
        async respond() {
          const now = guard()
          if (!words || /^\s*(?:\[.*\]|\(.*\)|[.\s…]+)$/s.test(words)) return
          listening = false
          const before = new Set(now.transcript.map(entry => entry.id))
          setStage('Waiting for reply')
          try {
            if (!baseline) throw new Error('Wait for the first reply.')
            await window.orgai.runs.send({ runId, text: words, voiceAfter: baseline })
          } catch (err) {
            const store = useAppStore.getState()
            store.setComposerDraft(draftKey, restoreDraft({ text: words, images: [] }, store.composerDrafts[draftKey]))
            throw err
          }
          const deadline = Date.now() + 180000
          while (Date.now() < deadline) {
            const latest = guard()
            const reply = turnReply(latest.transcript, before, root, words)
            if (latest.summary.status === 'idle' && reply) {
              baseline = latest.transcript.at(-1)?.id
              setStage('Speaking')
              setHeard('')
              const interrupt = new AbortController()
              let release: Promise<void> | undefined
              interrupt.signal.addEventListener('abort', () => {
                release = window.orgai.voice.cancel().catch(() => {})
              }, { once: true })
              setSkip(interrupt)
              try {
                await speakTurn(reply, prefs, AbortSignal.any([signal, interrupt.signal]))
              } catch (err) {
                if (!interrupt.signal.aborted) throw err
              } finally {
                await release
                if (box.current?.querySelector('[data-testid="voice-skip"]') === document.activeElement) {
                  box.current?.querySelector('button')?.focus()
                }
                setSkip(undefined)
              }
              return
            }
            await new Promise(resolve => setTimeout(resolve, 100))
          }
          throw new Error('Still waiting for a reply. Voice stopped. Follow progress in the transcript.')
        }
      })
    } catch (err) {
      if (!signal.aborted) error(cleanIpcError(err, 'Conversation stopped. Check your microphone or voice setup.'))
    } finally {
      clearInterval(monitor)
      discardVoice(owner)
      if (box.current) close()
    }
  }

  return (
    <div ref={box} className="voice-turn" data-testid="voice-turn"
      onKeyDown={e => { if (e.repeat && e.key === 'Enter') e.preventDefault() }}>
      <div className="voice-turn-copy">
        <strong role="status">{active ? stage : 'Voice conversation'}
          {active && stage === 'Listening' && ' · Sends after ' + (prefs.pauseMs ?? 1200) / 1000 + ' s of silence'}
          {active && stage !== 'Listening' && stage !== 'Starting microphone…' && ' · Mic muted'}
        </strong>
        <div id={description}>{active ? heard || (stage === 'Listening' ? 'Speak now' : '')
          : 'Pausing sends your words to the current provider and may cost money. Replies play aloud. Esc stops voice.'}</div>
      </div>
      <div className="voice-options">
        <Button size="sm" variant="primary" testId={active ? 'voice-turn-stop' : 'voice-turn-start'} inert={activity === 'busy'}
          ariaDescribedBy={active ? undefined : description}
          onClick={() => active ? discardVoice(owner) : void start()}>{active ? 'Stop voice' : 'Start conversation'}</Button>
        {skip && <Button size="sm" testId="voice-skip" onClick={() => {
          box.current?.querySelector('button')?.focus()
          skip.abort()
          setStage('Stopping playback…')
        }}>Skip reply</Button>}
        {!active && <Button size="sm" onClick={close}>Cancel</Button>}
      </div>
    </div>
  )
}
