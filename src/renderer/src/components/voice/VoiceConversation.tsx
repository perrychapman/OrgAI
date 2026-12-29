import { useLayoutEffect, useMemo, useRef, useState, type ReactElement, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { TranscriptEntry } from '@shared/types'
import { studioVoice } from '@shared/studioVoices'
import { STUDIO_LINES, VOICE_CUES } from '@shared/voiceCues'
import { activeRun, pendingDecisionCount, useAppStore } from '../../store/useAppStore'
import { cleanIpcError } from '../../lib/ipcError'
import { VoicePanel } from './VoicePanel'
import { compareInterruption, voiceTurn, type StartReview, type VoiceCommand, type VoicePhase } from './voiceRun'
import { speechOnly } from './voiceNoise'
import type { VoiceMeters } from './voiceSignal'
import type { VoiceLaunch } from './voiceLaunch'
import { voiceAddress } from './voiceIdentity'
import { captureVoice } from './voiceAudio'
import { speakTurn, voicePreferences } from './voicePlayback'
import { playbackGate } from './playbackGate'
import { claimVoice, discardVoice, useVoiceActivity, useVoiceOwner, useVoiceState } from './voiceSession'
import { echoOfReply, ReplyReader, restoreDraft, turnReplies } from './voiceText'
import { VoiceNarrator } from './voiceNarrator'
import { announceAttention, decisionCue, needsAttention } from './voiceAttention'
import { prepareReading } from './voiceBriefing'
import { pronunciations } from './pronunciations'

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
  if (!run || run.summary.id !== runId || run.summary.hold ||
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
  const [clarifying, setClarifying] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [skip, setSkip] = useState<AbortController>()
  const paused = useRef(false)
  const quiet = useRef(false)
  const [muted, setMuted] = useState(false)
  // A new voice launch can opt into spoken replies before sending. In an
  // existing run, listening without the mic always starts switched off.
  const [readTyped, setReadTyped] = useState(!!launch)
  const reader = useMemo(() => new ReplyReader(), [])
  const typedProgress = useMemo(() => ({ user: '', narrator: new VoiceNarrator(0) }), [])
  // The panel can remount in the dock. Keep its read position with the run.
  const spokenTyped = useMemo(() => new Set<string>(), [])
  // The bridge can acknowledge cancellation before the OS settles getUserMedia.
  // Do not reuse this owner until that capture (and any playback) has drained.
  const [capturing, setCapturing] = useState(false)
  const [sessionSpeaker, setSessionSpeaker] = useState<string>()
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
      if (launch) paused.current = true
      setReadTyped(false)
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
    if (prefs.unavailable) return error('Choose an available voice in Voice preferences.')
    const job = claimVoice(owner, 'dictation', true)
    if (!job) return
    setReadTyped(false)
    error('')
    paused.current = false
    setStage('starting')
    setClarifying(false)
    setHeard('')
    setPhrase('')
    const { signal } = job.controller
    // Pin this selection across greeting, progress, replies and clarification.
    // UI refreshes and a slow GPU start must never swap the speaker.
    const selectedSpeaker = state?.speakers.find(s => s.id === prefs.speaker)?.name
    const name = voiceAddress(selectedSpeaker, prefs)
    setSessionSpeaker(selectedSpeaker)
    let warming = studioVoice(prefs.speaker)
    let warmFailed = false
    if (warming) {
      void window.orgai.voice.warm().then(() => { warming = false }, () => {
        warmFailed = true
        warming = false
      })
    }
    const root = run ? Object.values(run.agents).find(agent => agent.parentId === null)?.id ?? 'root' : 'root'
    let words = ''
    let provisional = ''
    let baseline = run?.transcript.at(-1)?.id
    let pending: {
      before: Set<string>
      asked?: string
      checked?: TranscriptEntry[]
      replies?: ReturnType<typeof turnReplies>
      narrator: VoiceNarrator
    } | undefined
    const spoken = new Set(launch?.typed ? spokenTyped : [])
    let progress = baseline
    let planUpdate = run?.plan?.updatedAt
    let partial = run?.partial[root]
    let speaking: AbortController | undefined
    let playback: Promise<void> | undefined
    let release = Promise.resolve()
    let queued = ''
    let hearing = false
    // The question is local to this capture. Never retain a disputed instruction
    // to confirm, put in the composer, or append to the next user message.
    let question = ''
    let giveUpdates = prefs.progress !== false
    let decision = ''
    let announced = false
    let resetInput: ((leavingDecision: boolean) => void) | undefined
    let localWords = ''
    let changing = false
    let awaitingQuiet = false
    let boundary = 0
    const listeningPhase = (): VoicePhase => decision ? 'decision' : awaitingQuiet ? 'settling' :
      question ? 'clarifying' : queued ? 'queued' : pending ? 'waiting' : 'listening'
    let sending = false
    let armed = false
    let echo = ''
    const dictionary = pronunciations(prefs.pronunciations)
    let echoUntil = 0
    let deadline = 0
    // On joining a busy run, start at the live edge. Earlier messages remain
    // available via Catch me up. Reject any competing human turn from here.
    if (run?.summary.status === 'running') {
      const user = run.transcript.findLast(e => e.agentId === root && e.block.kind === 'user' && e.source !== 'harness')
      if (!user) {
        discardVoice(owner)
        return error('Waiting for the first message. Try again shortly.')
      }
      pending = {
        before: new Set(run.transcript.map(e => e.id)),
        narrator: typedProgress.user === user.id ? typedProgress.narrator : new VoiceNarrator(Date.now())
      }
      pending.narrator.join(partial)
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
      if (pendingDecisionCount(now)) return now
      if (!pending && (now.summary.status !== 'idle' || now.transcript.at(-1)?.id !== baseline)) {
        const anchor = now.transcript.findIndex(e => e.id === baseline)
        if (anchor < 0) throw new Error('The conversation changed. Review your draft before sending.')
        // The scheduler can send a harness nudge just after idle. Stay bound
        // to this exact transcript, and reject any new human message below.
        pending = { before: new Set(now.transcript.slice(0, anchor + 1).map(e => e.id)), narrator: new VoiceNarrator(Date.now()) }
        deadline = Date.now() + REPLY_INACTIVITY
      }
      const last = now.transcript.at(-1)?.id
      if (last !== progress || planUpdate !== now.plan?.updatedAt || partial !== now.partial[root]) {
        progress = last
        planUpdate = now.plan?.updatedAt
        partial = now.partial[root]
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
    // A very short interjection may end during the acoustic decay check.
    // Only ask a question. Neither the overlap nor an older request can be sent.
    const gate = playbackGate(fail, prefs.pauseMs, prefs.interruptible, () => {
      if (decision || !speaking || speaking.signal.aborted || question || hearing || !armed ||
          quiet.current || !prefs.volume || signal.aborted || !foreground()) return false
      question = VOICE_CUES.entire
      queued = words = provisional = ''
      setHeard('')
      setClarifying(true)
      speaking.abort()
      void playback?.then(() => {
        if (signal.aborted || hearing || speaking || !question || !foreground()) return
        guard()
        askAgain(question)
      }).catch(fail)
      return true
    })
    const play = async (reply: string, current?: () => boolean, fixedPrompt = false, delivered?: () => void) => {
      const interrupt = new AbortController()
      speaking = interrupt
      echo = question === reply || fixedPrompt ? reply : dictionary.apply(reply)
      echoUntil = Infinity
      setStage('preparing')
      setPhrase(reply)
      setSkip(interrupt)
      interrupt.signal.addEventListener('abort', () => {
        if (interrupt.signal.reason === 'skip') pending?.narrator.skipReply()
        release = window.orgai.voice.cancel().catch(() => {})
      }, { once: true })
      try {
        await speakTurn(reply, prefs, AbortSignal.any([signal, interrupt.signal]), gate.output, {
          meters, current, clarification: question === reply, fixedPrompt,
          checkEcho: state?.activityDetection === true && prefs.noiseFilter !== false && prefs.interruptible !== false,
          phrase(text) {
            if (interrupt.signal.aborted || signal.aborted) return
            delivered?.()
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
        pending?.narrator.finished(Date.now())
        setUpdating(false)
        speaking = undefined
        if (box.current?.querySelector('[data-testid="voice-skip"]') === document.activeElement) {
          focusPrimary()
        }
        setSkip(undefined)
        setPhrase('')
        if (!hearing && !signal.aborted) setStage(listeningPhase())
      }
    }
    const narrate = (text: string, current?: () => boolean, fixedPrompt = false, delivered?: () => void) => {
      playback = play(text, current, fixedPrompt, delivered).catch(fail)
    }
    const askAgain = (prompt: string) => {
      question = prompt
      setClarifying(true)
      setHeard('')
      if (quiet.current || !prefs.volume) {
        setPhrase(prompt)
        setStage('clarifying')
      } else narrate(prompt)
    }
    const command = (action: VoiceCommand) => {
      const latest = guard()
      if (action === 'stop' || action === 'pause') {
        paused.current = action === 'pause'
        discardVoice(owner)
        return
      }
      if (speaking || hearing || !armed) return
      if (decision && action !== 'mute' && action !== 'unmute' && action !== 'skip') {
        if (!quiet.current && prefs.volume) narrate(decision, () => !!decision, true)
        return
      }
      if (question && action === 'repeat') {
        askAgain(question)
        return
      }
      if (action === 'cancelFollowUp') {
        const message = queued ? 'I cleared your follow-up.' : 'There’s no follow-up waiting to send.'
        queued = ''
        setHeard('')
        if (quiet.current || !prefs.volume) {
          setPhrase(message)
          setStage(listeningPhase())
        } else narrate(message)
        return
      }
      if (action === 'quiet' || action === 'updates') {
        giveUpdates = action === 'updates'
        const acknowledgement = giveUpdates ? STUDIO_LINES.affirm : STUDIO_LINES.focus
        if (!quiet.current && prefs.volume) narrate(acknowledgement, undefined, true)
        else {
          setPhrase(acknowledgement)
          setStage(listeningPhase())
        }
        return
      }
      if (action === 'mute' || action === 'unmute' || action === 'skip') {
        if (action === 'skip') pending?.narrator.skipReply()
        if (action !== 'skip') {
          quiet.current = action === 'mute'
          setMuted(quiet.current)
          setPhrase(quiet.current || !prefs.volume ? 'Spoken replies are off.' : 'Spoken replies are on.')
        }
        if (question && action === 'unmute') askAgain(question)
        else setStage(listeningPhase())
        return
      }
      const waiting = sending && latest?.summary.status === 'idle' && action === 'status'
      const reading = latest && !waiting ? prepareReading(action, latest, root, reader) : undefined
      const answer = !latest ? 'No run has started yet. Tell me what you want the team to do.'
        : waiting ? 'I’m waiting for the run to accept your message.' : reading?.text || STUDIO_LINES.noReply
      if (quiet.current || !prefs.volume) {
        reading?.delivered?.()
        setPhrase(answer)
        setStage(listeningPhase())
      } else {
        setUpdating(reading?.update ?? true)
        const valid = () => {
          if (!runId) return !latest && foreground()
          const now = currentRun(runId, draftKey)
          return !!now && !pendingDecisionCount(now) && (waiting ? sending : !!reading?.current(now))
        }
        narrate(answer, valid, answer === STUDIO_LINES.noReply, reading?.delivered)
      }
    }
    shortcut.current = action => {
      try { command(action) } catch (err) { fail(err) }
    }
    let checkEcho = false
    let interrupted = false
    let overlap: ReturnType<typeof gate.takeOverlap>
    let reviewStart: StartReview
    const changeDecision = (cue: string) => {
      if (cue === decision) return
      decision = cue
      announced = false
      const version = ++boundary
      // Keep this microphone lease. Only the card can authorize a tool or
      // answer a question. Never replay held or partially decoded words.
      awaitingQuiet = !cue
      resetInput?.(awaitingQuiet)
      gate.discardInput()
      hearing = false
      queued = question = words = provisional = localWords = ''
      overlap = reviewStart = undefined
      interrupted = checkEcho = false
      setClarifying(false)
      setUpdating(false)
      setHeard('')
      setPhrase('')
      setStage(listeningPhase())
      if (pending) deadline = Date.now() + REPLY_INACTIVITY
      changing = true
      if (speaking) speaking.abort('decision')
      else release = window.orgai.voice.cancel().catch(() => {})
      void release.then(() => { if (version === boundary) changing = false })
    }
    const advance = () => {
      const latest = guard()
      if (!armed) return
      if (latest) changeDecision(decisionCue(latest))
      if (sending || speaking || changing) return
      if (decision) {
        if (!announced && !hearing) {
          announced = true
          const version = boundary
          if (!warmFailed && !quiet.current && prefs.volume && giveUpdates) {
            narrate(decision, () => version === boundary && !!decision, true)
          }
        }
        return
      }
      if (warmFailed && !quiet.current && prefs.volume) throw new Error('The selected voice could not start. Reopen Voice preferences to try again.')
      // Keep checking the actual run and its transcript above, but neither
      // speak over the answer nor dispatch anything until the user is clear.
      if (question) return
      if (!latest) {
        if (hearing || !queued || pending || !launch?.submit) return
        const instruction = queued
        queued = ''
        pending = { before: new Set(), asked: instruction, narrator: new VoiceNarrator(Date.now()) }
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
        if (warming && !queued && !quiet.current && prefs.volume) {
          const prompt = giveUpdates && pending.asked && pending.narrator.preparing(Date.now(), latest, root, replies)
          if (prompt) {
            setUpdating(true)
            narrate(prompt, () => warming && (prompt === STUDIO_LINES.warming ||
              currentRun(runId, draftKey) === latest), true)
          } else {
            // The answer may arrive long before a cold Studio model loads.
            // Show it now without consuming the pending spoken reply.
            const reply = replies.at(-1)
            if (reply && !spoken.has(reply.id)) setPhrase(reply.text)
          }
          // Only select an update after warming, when we can check it is still current.
          return
        }
        const next = !queued && !quiet.current && prefs.volume &&
          pending.narrator.next(Date.now(), latest, root, replies, spoken, giveUpdates)
        if (next) {
          setUpdating(next.kind === 'progress')
          narrate(next.text, pending.narrator.guard(next, latest, root, () => currentRun(runId, draftKey)))
          return
        }
        for (const reply of replies) spoken.add(reply.id)
        if (latest.summary.status !== 'idle') return
        baseline = latest.transcript.at(-1)?.id
        pending = undefined
        spoken.clear()
        if (!hearing && !queued) {
          setPhrase(quiet.current ? replies.at(-1)?.text ?? '' : '')
          setStage(listeningPhase())
        }
      }
      if (hearing || !queued) return
      if (!baseline) throw new Error('Wait for the first reply.')
      const text = queued
      queued = ''
      pending = { before: new Set(latest.transcript.map(e => e.id)), asked: text, narrator: new VoiceNarrator(Date.now()) }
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
    const unwatch = useAppStore.subscribe(state => {
      if (!armed || signal.aborted || !runId) return
      const current = activeRun(state)
      if (current?.summary.id !== runId) return
      if (needsAttention(current)) {
        void announceAttention(runId, owner, prefs, () => !quiet.current && !!prefs.volume && giveUpdates).catch(() => {})
      } else changeDecision(decisionCue(current))
    })
    try {
      await captureVoice(signal, () => {
        const current = guard()
        armed = true
        if (current && pendingDecisionCount(current)) {
          changeDecision(decisionCue(current))
          return
        }
        if (prefs.greeting !== false && !pending && !quiet.current && prefs.volume) {
          narrate(prefs.requireAddress ? STUDIO_LINES.address : runId ? STUDIO_LINES.returning : STUDIO_LINES.welcome, undefined, true)
          return
        }
        setStage(pending ? 'waiting' : 'listening')
      }, () => setStage('finishing'),
      text => {
        if (decision || changing) return
        if (text) provisional = text
        setHeard([question ? '' : queued, words, text].filter(Boolean).join(' '))
      },
      text => {
        provisional = ''
        if (decision || changing) {
          // Card-side speech lives only in this local command buffer.
          // Never copy it to the composer, captions, or provider queue.
          localWords = [localWords, text].join(' ').trim().slice(0, 256)
          return
        }
        words = [words, text].join(' ').trim()
        setHeard([question ? '' : queued, words].filter(Boolean).join(' '))
      }, {
        meters,
        pauseMs: prefs.pauseMs ?? 1200,
        adaptive: prefs.adaptive,
        input: prefs.input,
        detectSpeech: state?.activityDetection === true && prefs.noiseFilter !== false,
        filter: gate.filter,
        attach: gate.attach,
        onReset(reset) { resetInput = reset },
        onQuiet() {
          if (!awaitingQuiet || signal.aborted) return
          awaitingQuiet = false
          if (!speaking && !hearing) setStage(listeningPhase())
        },
        begin() {
          guard()
          hearing = true
          overlap = gate.takeOverlap()
          interrupted = !!speaking || overlap !== undefined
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
        async checkStart(pcm, text, current) {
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
          current.throwIfAborted()
          const result = compareInterruption(text, complete, name)
          reviewStart = result.review ? 'clipped' : result.localOnly ? 'local' : undefined
          return result.text
        },
        respond(buffered) {
          const current = guard()
          hearing = false
          const speech = decision ? localWords : words
          const review = speech && checkEcho && echoOfReply(speech, echo) ? 'echo' : reviewStart
          const turn = voiceTurn(speech, review, !!question, interrupted, prefs.requireAddress, name, !!queued)
          words = provisional = localWords = ''
          if (decision || changing || (current && pendingDecisionCount(current))) {
            setHeard('')
            setStage(listeningPhase())
            if (decision && turn.kind === 'command') command(turn.action)
            return
          }
          if (turn.kind === 'clarify') {
            gate.beforeClarification(buffered)
            // The entire unsent turn can be superseded by this correction.
            // Stopping or pausing must not resurrect an older queued request.
            const prompt = queued ? VOICE_CUES.entire : turn.prompt
            queued = ''
            if (interrupted && question === prompt) {
              setHeard('')
              setStage('clarifying')
            } else askAgain(prompt)
            return 'clarify'
          }
          if (turn.kind === 'command') {
            setHeard(question ? '' : queued)
            command(turn.action)
            return
          }
          if (turn.kind === 'ignore') {
            setHeard(question ? '' : queued)
            setStage(listeningPhase())
            return
          }
          question = ''
          setClarifying(false)
          setPhrase('')
          if (turn.kind === 'dismiss') {
            queued = ''
            setHeard('')
            if (!quiet.current && prefs.volume) narrate(STUDIO_LINES.done, undefined, true)
            else setStage(listeningPhase())
            return
          }
          queued = [queued, turn.text].filter(Boolean).join(' ')
          if (pending) deadline = Date.now() + REPLY_INACTIVITY
          setHeard(queued)
          setStage(listeningPhase())
          advance()
        }
      })
    } catch (err) {
      fail(err)
    } finally {
      unwatch()
      clearInterval(monitor)
      shortcut.current = undefined
      const uncertain = prefs.requireAddress || question || reviewStart === 'clipped' || reviewStart === 'echo' || reviewStart === 'local'
      const draft = [queued, uncertain ? '' : words, paused.current && !uncertain ? provisional : ''].filter(Boolean).join(' ')
      if (!decision && !changing) preserve(draft)
      setClarifying(false)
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

  const panel = <VoicePanel box={box} runId={displayedId} expanded={expanded} meters={meters} stage={stage} reader={reader}
    typed={{ enabled: readTyped, setEnabled: setReadTyped, spoken: spokenTyped, progress: typedProgress }}
    lead={lead} hasDraft={hasDraft} opening={!!opening || openingRun} clarifying={clarifying} updating={updating}
    still={still} onMotion={() => setStill(value => !value)}
    active={active} busy={activity === 'busy' || (capturing && !active)} heard={heard} phrase={phrase} muted={muted}
    speaker={active ? sessionSpeaker : state?.speakers.find(s => s.id === prefs.speaker)?.name} pauseMs={prefs.pauseMs ?? 1200}
    volume={prefs.volume} toggleCanvas={canvas && (!launch || compactCanvas) ? () => setCompact(value => !value) : undefined}
    command={action => shortcut.current?.(action)}
    onPreferences={() => refreshPreferences(n => n + 1)}
    onMute={() => {
      if (quiet.current && stage === 'clarifying') {
        shortcut.current?.('unmute')
        return
      }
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
      skip.abort('skip')
      setStage('stopping')
    } : undefined} />
  return expanded && canvas ? createPortal(panel, canvas) : compactCanvas ? createPortal(panel, compactCanvas) : panel
}
