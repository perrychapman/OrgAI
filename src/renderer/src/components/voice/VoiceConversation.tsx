import { useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { TranscriptEntry } from '@shared/types'
import { activeRun, pendingDecisionCount, useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { VoicePanel } from './VoicePanel'
import { checkedCommand, compareInterruption, lastReply, voiceBrief, type StartReview, type VoiceCommand, type VoicePhase } from './voiceRun'
import { speechOnly } from './voiceNoise'
import type { VoiceMeters } from './voiceSignal'
import type { VoiceLaunch } from './voiceLaunch'
import { captureVoice } from './voiceAudio'
import { speakTurn, voicePreferences } from './voicePlayback'
import { playbackGate } from './playbackGate'
import { claimVoice, discardVoice, useVoiceActivity, useVoiceOwner, useVoiceState } from './voiceSession'
import { echoOfReply, restoreDraft, turnReplies } from './voiceText'

const REPLY_INACTIVITY = 3 * 60 * 1000

interface Props {
  runId: string
  draftKey: string
  origin: RefObject<HTMLElement | null>
  canvas?: HTMLElement | null
  compactCanvas?: HTMLElement
  launch?: VoiceLaunch
  lead?: string
  opening?: boolean
  request?: number
  close: () => void
  error: (text: string) => void
}

function foreground(): boolean {
  return !document.hidden && document.hasFocus() && !document.querySelector('dialog[open], [aria-modal="true"]')
}

function draftReady(launch: VoiceLaunch, key: string): boolean {
  const state = useAppStore.getState()
  const draft = state.composerDrafts[key]
  return !!launch.submit && state.selectedProjectId === launch.projectId && !!state.draftPage[launch.projectId] &&
    !draft?.text && !draft?.images.length && foreground()
}

function currentRun(runId: string, draftKey: string) {
  const state = useAppStore.getState()
  const run = activeRun(state)
  const draft = state.composerDrafts[draftKey]
  if (!run || run.summary.id !== runId || pendingDecisionCount(run) || run.summary.hold ||
    draft?.text || draft?.images.length || !foreground()) return
  return run
}

export function VoiceConversation({ runId: displayedId, draftKey: displayedKey, origin, canvas, compactCanvas, launch, lead, opening, request, close, error }: Props): ReactElement {
  const owner = useMemo(() => ({}), [])
  const box = useRef<HTMLDivElement>(null)
  const meters = useMemo<VoiceMeters>(() => ({ pause: 0 }), [])
  const [compact, setCompact] = useState(false)
  const [still, setStill] = useState(false)
  const expanded = !!canvas && (!compact || (!!launch && !compactCanvas))
  const hasDraft = useAppStore(s => {
    const draft = s.composerDrafts[displayedKey]
    return !!(draft?.text || draft?.images.length)
  })
  const openingRun = useAppStore(s => s.runs[displayedId]?.summary.status === 'starting')
  const activity = useVoiceActivity(owner)
  const active = activity === 'own'
  const state = useVoiceState()
  const prefs = voicePreferences(state?.speakers ?? [])
  const [stage, setStage] = useState<VoicePhase>('ready')
  const [heard, setHeard] = useState('')
  const [phrase, setPhrase] = useState('')
  const [skip, setSkip] = useState<AbortController>()
  const paused = useRef(false)
  const quiet = useRef(false)
  const [muted, setMuted] = useState(false)
  const [readTyped, setReadTyped] = useState(true)
  // The panel can remount in the dock. Keep its read position with the run.
  const spokenTyped = useMemo(() => new Set<string>(), [])
  // The bridge can acknowledge cancellation before the OS settles getUserMedia.
  // Do not reuse this owner until that capture (and any playback) has drained.
  const [capturing, setCapturing] = useState(false)
  const [, refreshPreferences] = useState(0)
  const shortcut = useRef<(command: VoiceCommand) => void>(undefined)
  // The portal moves between the canvas and the composer. Its source remains the
  // visibility guard, including when a user hides the entire dock.
  useVoiceOwner(owner, active, origin)
  useLayoutEffect(() => { setCompact(false) }, [request])
  const focusPrimary = () => box.current?.querySelector<HTMLElement>('[data-voice-primary] button')?.focus({ preventScroll: true })
  useLayoutEffect(focusPrimary, [expanded])
  useLayoutEffect(() => {
    const stop = () => {
      if (launch) {
        paused.current = true
        setReadTyped(false)
      }
      discardVoice(owner)
    }
    window.addEventListener('blur', stop)
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open], [aria-modal="true"]') &&
        !(event.target instanceof Element && event.target.closest('.voice-art:has([data-voice-details])'))) {
        event.preventDefault()
        event.stopPropagation()
        stop()
        close()
      }
    }
    window.addEventListener('keydown', key, true)
    return () => {
      if (box.current?.contains(document.activeElement)) {
        const field = origin.current?.closest('.composer')?.querySelector('textarea')
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) field?.focus({ preventScroll: true })
        })
      }
      window.removeEventListener('blur', stop)
      window.removeEventListener('keydown', key, true)
    }
  }, [owner, close, origin, launch])

  async function start() {
    if (capturing || opening || (!displayedId && (launch?.starting || launch?.runId))) return
    let runId = displayedId
    let draftKey = displayedKey
    const run = currentRun(runId, draftKey)
    if (!foreground()) return error('Bring OrgAI to the front and close any dialogs to start voice.')
    if (runId ? !run || !['idle', 'running'].includes(run.summary.status) : !launch || !draftReady(launch, draftKey)) {
      return error(hasDraft ? 'Send or clear your draft before talking.' : 'Wait for the run to open, then start voice.')
    }
    const job = claimVoice(owner, 'dictation', true)
    if (!job) return
    if (launch?.typed) setReadTyped(false)
    error('')
    paused.current = false
    setStage('starting')
    setHeard('')
    setPhrase('')
    const { signal } = job.controller
    const root = run ? Object.values(run.agents).find(agent => agent.parentId === null)?.id ?? 'root' : 'root'
    let words = ''
    let provisional = ''
    let baseline = run?.transcript.at(-1)?.id
    let pending: {
      before: Set<string>
      asked?: string
      checked?: TranscriptEntry[]
      replies?: ReturnType<typeof turnReplies>
    } | undefined
    const spoken = new Set(launch?.typed ? spokenTyped : [])
    let progress = baseline
    let speaking: AbortController | undefined
    let playback: Promise<void> | undefined
    let release = Promise.resolve()
    let queued = ''
    let hearing = false
    let sending = false
    let armed = false
    let echo = ''
    let echoUntil = 0
    let deadline = 0
    // Joining an active turn binds us to its existing root message.
    if (run?.summary.status === 'running') {
      const user = run.transcript.slice().reverse().find(e => e.agentId === root && e.block.kind === 'user' && e.source !== 'harness')
      if (!user || user.block.kind !== 'user') {
        discardVoice(owner)
        return error('Waiting for the first message. Try again shortly.')
      }
      pending = { before: new Set(run.transcript.slice(0, run.transcript.indexOf(user)).map(e => e.id)), asked: user.block.text.trim() }
      deadline = Date.now() + REPLY_INACTIVITY
    }
    setCapturing(true)
    const guard = () => {
      signal.throwIfAborted()
      if (!runId && launch?.runId) {
        runId = launch.runId
        draftKey = runId
      }
      if (!runId && launch && draftReady(launch, draftKey) && box.current?.getClientRects().length && origin.current?.getClientRects().length) return
      const now = currentRun(runId, draftKey)
      const starting = !!launch && !!pending && now?.summary.status === 'starting'
      if (!now || !box.current?.getClientRects().length || !origin.current?.getClientRects().length || (!starting && !['idle', 'running'].includes(now.summary.status))) {
        throw new Error('Conversation changed. Voice stopped.')
      }
      if (!pending && (now.summary.status !== 'idle' || now.transcript.at(-1)?.id !== baseline)) {
        const anchor = now.transcript.findIndex(e => e.id === baseline)
        if (anchor < 0) throw new Error('The conversation changed. Review your draft before sending.')
        // The scheduler can send a harness nudge just after idle. Stay bound
        // to this exact transcript, and reject any new human message below.
        pending = { before: new Set(now.transcript.slice(0, anchor + 1).map(e => e.id)) }
        deadline = Date.now() + REPLY_INACTIVITY
      }
      const last = now.transcript.at(-1)?.id
      if (last !== progress) {
        progress = last
        deadline = Date.now() + REPLY_INACTIVITY
      }
      // The monitor also runs during speech. Validate changed turns immediately,
      // but avoid reformatting a long, unchanged transcript on every tick.
      if (pending && pending.checked !== now.transcript) {
        pending.replies = turnReplies(now.transcript, pending.before, root, pending.asked)
        pending.checked = now.transcript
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
    const gate = playbackGate(fail, prefs.pauseMs, prefs.interruptible)
    const play = async (reply: string) => {
      const interrupt = new AbortController()
      speaking = interrupt
      echo = reply
      echoUntil = Infinity
      setStage('preparing')
      setPhrase(reply.slice(0, 160))
      setSkip(interrupt)
      interrupt.signal.addEventListener('abort', () => {
        release = window.orgai.voice.cancel().catch(() => {})
      }, { once: true })
      try {
        await speakTurn(reply, prefs, AbortSignal.any([signal, interrupt.signal]), gate.output, {
          meters,
          phrase(text) {
            if (interrupt.signal.aborted || signal.aborted) return
            setStage('speaking')
            setPhrase(text)
          }
        })
      } catch (err) {
        if (!interrupt.signal.aborted) throw err
      } finally {
        await release
        echoUntil = performance.now() + 1200
        if (pending) deadline = Date.now() + REPLY_INACTIVITY
        speaking = undefined
        if (box.current?.querySelector('[data-testid="voice-skip"]') === document.activeElement) {
          focusPrimary()
        }
        setSkip(undefined)
        setPhrase('')
        if (!hearing && !signal.aborted) setStage(queued ? 'queued' : pending ? 'waiting' : 'listening')
      }
    }
    const narrate = (text: string) => {
      playback = play(text).catch(fail)
    }
    const command = (action: VoiceCommand) => {
      const latest = guard()
      if (action === 'stop' || action === 'pause') {
        paused.current = action === 'pause'
        discardVoice(owner)
        return
      }
      if (speaking || hearing || !armed) return
      if (action === 'mute' || action === 'unmute' || action === 'skip') {
        if (action !== 'skip') {
          quiet.current = action === 'mute'
          setMuted(quiet.current)
          setPhrase(quiet.current || !prefs.volume ? 'Spoken replies are off.' : 'Spoken replies are on.')
        }
        setStage(queued ? 'queued' : pending ? 'waiting' : 'listening')
        return
      }
      const answer = !latest ? 'No run has started yet. Tell me what you want the team to do.' : action === 'status'
        ? sending && latest.summary.status === 'idle' ? 'I’m waiting for the run to accept your message.'
          : voiceBrief(latest.summary.status, Object.values(latest.agents), latest.plan)
        : lastReply(latest.transcript, root) || 'There is no reply to repeat yet.'
      if (quiet.current || !prefs.volume) {
        setPhrase(answer)
        setStage(queued ? 'queued' : pending ? 'waiting' : 'listening')
      } else narrate(answer)
    }
    shortcut.current = action => {
      try { command(action) } catch (err) { fail(err) }
    }
    const advance = () => {
      const latest = guard()
      if (!armed || sending || speaking) return
      if (!latest) {
        if (hearing || !queued || pending || !launch?.submit) return
        const instruction = queued
        queued = ''
        pending = { before: new Set(), asked: instruction }
        sending = true
        deadline = Date.now() + REPLY_INACTIVITY
        setStage('waiting')
        setHeard('')
        // No separate or reduced start contract. The current New run draft
        // owns routing, scope, model, budget and every required confirmation.
        void launch.submit(instruction).catch(err => {
          preserve(instruction)
          fail(err)
        }).finally(() => { sending = false })
        return
      }
      if (pending) {
        const replies = pending.replies
        if (Date.now() > deadline) throw new Error('Reply timed out. Voice stopped.')
        if (!replies || hearing) return
        // A team can keep working after the lead posts a completed text block.
        // Speak that block now, never partial output, tools or thinking. Mark
        // it before playback so Skip and the later idle event cannot replay it.
        const next = replies.find(reply => !spoken.has(reply.id))
        if (next && !queued && !quiet.current && prefs.volume) {
          spoken.add(next.id)
          narrate(next.text)
          return
        }
        for (const reply of replies) spoken.add(reply.id)
        if (latest.summary.status !== 'idle') return
        baseline = latest.transcript.at(-1)?.id
        pending = undefined
        spoken.clear()
        if (!hearing && !queued) {
          setPhrase(quiet.current ? replies.at(-1)?.text ?? '' : '')
          setStage('listening')
        }
      }
      if (hearing || !queued) return
      if (!baseline) throw new Error('Wait for the first reply.')
      const text = queued
      queued = ''
      pending = { before: new Set(latest.transcript.map(e => e.id)), asked: text }
      sending = true
      deadline = Date.now() + REPLY_INACTIVITY
      setHeard('')
      setStage('waiting')
      void window.orgai.runs.send({ runId, text, voiceAfter: baseline }).catch(err => {
        preserve(text)
        fail(err)
      }).finally(() => { sending = false })
    }
    const monitor = setInterval(() => {
      try { advance() } catch (err) { fail(err) }
    }, 100)
    let checkEcho = false
    let overlap: ReturnType<typeof gate.takeOverlap>
    let reviewStart: StartReview
    try {
      await captureVoice(signal, () => {
        guard()
        armed = true
        if (prefs.greeting !== false && !pending && !quiet.current && prefs.volume) {
          narrate(runId ? 'I’m here. What would you like to know?' : 'I’m here. What should we work on?')
          return
        }
        setStage(pending ? 'waiting' : 'listening')
      }, () => setStage('finishing'),
      text => {
        if (text) provisional = text
        setHeard([queued, words, text].filter(Boolean).join(' '))
      },
      text => {
        provisional = ''
        words = [words, text].join(' ').trim()
        setHeard([queued, words].filter(Boolean).join(' '))
      }, {
        meters,
        pauseMs: prefs.pauseMs ?? 1200,
        filter: gate.filter,
        attach: gate.attach,
        begin() {
          guard()
          hearing = true
          overlap = gate.takeOverlap()
          reviewStart = undefined
          checkEcho = performance.now() < echoUntil
          speaking?.abort()
          setPhrase('')
          setStage('hearing')
        },
        ready: async () => {
          await release
          if (speaking?.signal.aborted) await playback
        },
        async checkStart(pcm, text) {
          const start = overlap
          overlap = undefined
          if (start === undefined) return text
          if (!start || !text || echoOfReply(text, echo)) {
            reviewStart = text && echoOfReply(text, echo) ? 'echo' : 'clipped'
            return text
          }
          // Independently decode the short overlap plus the first clean phrase.
          // The playback gate has already confirmed sustained, fresh speech.
          const combined = new Float32Array(start.reduce((n, frame) => n + frame.length, 0) + pcm.length)
          let offset = 0
          for (const frame of start) {
            combined.set(frame, offset)
            offset += frame.length
          }
          combined.set(pcm, offset)
          const complete = speechOnly(await window.orgai.voice.transcribe(combined))
          signal.throwIfAborted()
          const result = compareInterruption(text, complete)
          reviewStart = result.review ? 'clipped' : result.localOnly ? 'local' : undefined
          return result.text
        },
        respond() {
          guard()
          hearing = false
          const audible = words && !/^\s*(?:\[.*\]|\(.*\)|[.\s…]+)$/s.test(words)
          const action = audible && checkedCommand(words, checkEcho && echoOfReply(words, echo) ? 'echo' : reviewStart)
          if (action) {
            words = ''
            setHeard(queued)
            command(action)
            return
          }
          if (audible) {
            queued = [queued, words].filter(Boolean).join(' ')
          }
          words = ''
          setHeard(queued)
          setStage(queued && pending ? 'queued' : pending ? 'waiting' : 'listening')
          advance()
        }
      })
    } catch (err) {
      fail(err)
    } finally {
      clearInterval(monitor)
      shortcut.current = undefined
      const draft = [queued, words, paused.current ? provisional : ''].filter(Boolean).join(' ')
      preserve(draft)
      discardVoice(owner)
      await playback
      setCapturing(false)
      if (box.current && paused.current && !draft) {
        setStage('paused')
        setPhrase('')
        setHeard('')
        focusPrimary()
      } else if (box.current) close()
    }
  }

  const panel = <VoicePanel box={box} runId={displayedId} expanded={expanded} meters={meters} stage={stage}
    typed={launch && (!displayedId || launch.typed) ? { enabled: readTyped, setEnabled: setReadTyped, spoken: spokenTyped } : undefined}
    lead={lead} hasDraft={hasDraft} opening={!!opening || openingRun}
    still={still} onMotion={() => setStill(value => !value)}
    active={active} busy={activity === 'busy' || (capturing && !active)} heard={heard} phrase={phrase} muted={muted}
    speaker={state?.speakers.find(s => s.id === prefs.speaker)?.name} pauseMs={prefs.pauseMs ?? 1200}
    volume={prefs.volume} toggleCanvas={canvas && (!launch || compactCanvas) ? () => setCompact(value => !value) : undefined}
    command={action => shortcut.current?.(action)}
    onPreferences={() => refreshPreferences(n => n + 1)}
    onMute={() => {
      quiet.current = !quiet.current
      setMuted(quiet.current)
      if (quiet.current) skip?.abort()
    }}
    onPause={() => {
      paused.current = true
      discardVoice(owner)
    }}
    onStart={() => void start()} onClose={() => {
      paused.current = false
      discardVoice(owner)
      close()
    }}
    onSkip={skip ? () => {
      focusPrimary()
      skip.abort()
      setStage('stopping')
    } : undefined} />
  return expanded && canvas ? createPortal(panel, canvas) : compactCanvas ? createPortal(panel, compactCanvas) : panel
}
