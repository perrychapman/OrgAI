import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { activeRun, pendingDecisionCount, useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { Button } from '../ui/Button'
import { captureVoice } from './voiceAudio'
import { speakTurn, voicePreferences } from './voicePlayback'
import { playbackGate } from './playbackGate'
import { claimVoice, discardVoice, useVoiceActivity, useVoiceOwner, useVoiceState } from './voiceSession'
import { echoOfReply, restoreDraft, turnReply } from './voiceText'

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
    if (!run || !['idle', 'running'].includes(run.summary.status)) return error('Wait for the conversation to open and clear your draft.')
    const job = claimVoice(owner, 'dictation', true)
    if (!job) return
    const { signal } = job.controller
    const root = Object.values(run.agents).find(agent => agent.parentId === null)?.id ?? 'root'
    let words = ''
    let baseline = run.transcript.at(-1)?.id
    let pending: { before: Set<string>; asked: string } | undefined
    let speaking: AbortController | undefined
    let release = Promise.resolve()
    let queued = ''
    let hearing = false
    let sending = false
    let armed = false
    let echo = ''
    let echoUntil = 0
    let deadline = 0
    // Joining an active turn binds us to its existing root message.
    if (run.summary.status === 'running') {
      const user = run.transcript.slice().reverse().find(e => e.agentId === root && e.block.kind === 'user' && e.source !== 'harness')
      if (!user || user.block.kind !== 'user') {
        discardVoice(owner)
        return error('Waiting for the first message. Try again shortly.')
      }
      pending = { before: new Set(run.transcript.slice(0, run.transcript.indexOf(user)).map(e => e.id)), asked: user.block.text.trim() }
      deadline = Date.now() + 180000
    }
    const guard = () => {
      signal.throwIfAborted()
      const now = currentRun(runId, draftKey)
      if (!now || !box.current?.getClientRects().length || !['idle', 'running'].includes(now.summary.status) ||
        (!pending && (now.summary.status !== 'idle' || now.transcript.at(-1)?.id !== baseline))) {
        throw new Error('Conversation changed. Voice stopped.')
      }
      return now
    }
    const preserve = (text: string) => {
      if (!text) return
      const store = useAppStore.getState()
      store.setComposerDraft(draftKey, restoreDraft({ text, images: [] }, store.composerDrafts[draftKey]))
    }
    const fail = (err: unknown) => {
      if (signal.aborted) return
      error(cleanIpcError(err, 'Conversation stopped. Check your microphone or voice setup.'))
      discardVoice(owner)
    }
    const gate = playbackGate(fail)
    const play = async (reply: string) => {
      const interrupt = new AbortController()
      speaking = interrupt
      echo = reply
      echoUntil = Infinity
      setStage('Speaking · Talk to interrupt')
      setSkip(interrupt)
      interrupt.signal.addEventListener('abort', () => {
        release = window.orgai.voice.cancel().catch(() => {})
      }, { once: true })
      try {
        await speakTurn(reply, prefs, AbortSignal.any([signal, interrupt.signal]), gate.output)
      } catch (err) {
        if (!interrupt.signal.aborted) throw err
      } finally {
        await release
        echoUntil = performance.now() + 1200
        speaking = undefined
        if (box.current?.querySelector('[data-testid="voice-skip"]') === document.activeElement) {
          box.current?.querySelector('button')?.focus()
        }
        setSkip(undefined)
        if (!hearing) setStage('Listening')
      }
    }
    const advance = () => {
      const latest = guard()
      if (!armed || sending || speaking) return
      if (pending) {
        const reply = turnReply(latest.transcript, pending.before, root, pending.asked)
        if (Date.now() > deadline) throw new Error('Reply timed out. Voice stopped.')
        if (latest.summary.status !== 'idle' || reply === undefined) return
        baseline = latest.transcript.at(-1)?.id
        pending = undefined
        if (!hearing && !queued && reply) {
          void play(reply).catch(fail)
          return
        }
        if (!hearing && !queued) setStage('Listening')
      }
      if (hearing || !queued) return
      if (!baseline) throw new Error('Wait for the first reply.')
      const text = queued
      queued = ''
      pending = { before: new Set(latest.transcript.map(e => e.id)), asked: text }
      sending = true
      deadline = Date.now() + 180000
      setHeard('')
      setStage('Waiting for reply · Keep talking')
      void window.orgai.runs.send({ runId, text, voiceAfter: baseline }).catch(err => {
        preserve(text)
        fail(err)
      }).finally(() => { sending = false })
    }
    const monitor = setInterval(() => {
      try { advance() } catch (err) { fail(err) }
    }, 100)
    let checkEcho = false
    try {
      await captureVoice(signal, () => {
        guard()
        armed = true
        setStage(pending ? 'Waiting for reply · Keep talking' : 'Listening')
      }, () => setStage('Finishing your words…'),
      text => setHeard([queued, words, text].filter(Boolean).join(' ')),
      text => {
        words = [words, text].join(' ').trim()
        setHeard([queued, words].filter(Boolean).join(' '))
      }, {
        pauseMs: prefs.pauseMs ?? 1200,
        filter: gate.filter,
        attach: gate.attach,
        begin() {
          guard()
          hearing = true
          checkEcho = performance.now() < echoUntil
          speaking?.abort()
          setStage(pending ? 'Listening · Follow-up waits for this turn' : 'Listening')
        },
        ready: () => release,
        respond() {
          guard()
          hearing = false
          const audible = words && !/^\s*(?:\[.*\]|\(.*\)|[.\s…]+)$/s.test(words)
          if (audible && checkEcho && echoOfReply(words, echo)) {
            throw new Error('Possible speaker echo. Check the draft before sending.')
          }
          if (audible) {
            queued = [queued, words].filter(Boolean).join(' ')
          }
          words = ''
          setHeard(queued)
          setStage(queued && pending ? 'Follow-up queued · Keep talking' : pending ? 'Waiting for reply · Keep talking' : 'Listening')
          advance()
        }
      })
    } catch (err) {
      fail(err)
    } finally {
      clearInterval(monitor)
      preserve([queued, words].filter(Boolean).join(' '))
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
          {active && stage !== 'Starting microphone…' && ' · Mic on'}
        </strong>
        <div id={description}>{active ? heard || (stage === 'Listening' ? 'Speak now' : '')
          : 'The mic stays on during replies. Speak to interrupt. Pauses send to your provider and may cost money. Follow-ups wait for the current turn. Esc stops voice.'}</div>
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
