import type { ReactElement, ReactNode, RefObject } from 'react'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Headphones } from 'lucide-react'
import { VoiceConversation } from './voice/VoiceConversation'
import { useVoiceState } from './voice/voiceSession'
import type { ImageAttachment } from '@shared/types'
import { MAX_IMAGES_PER_MESSAGE } from '@shared/defaults'
import { useAppStore } from '../store/useAppStore'
import { ComposerImages, filesToImages } from './ImageAttachments'
import { ArrowUp, CircleHelp, Paperclip, Square } from 'lucide-react'
import { Button, buttonClass } from './ui/Button'
import { IconButton } from './ui/IconButton'
import { Popover } from './ui/Popover'
import { useFrameAnnounce } from './layout/frameAnnounce'
import { Banner } from './ui/Banner'
import { Icon } from './ui/Icon'
import { cleanIpcError } from '../lib/ipcError'
import { imageFilesFrom, pasteBelongsToBox, type PasteTargetLike } from '../lib/composerPaste'
import { isStrayPrimaryClick, primaryButton, type ComposerForm, type ComposerStop } from './composerForm'
import { DictationControl } from './voice/DictationControl'
import { continuousVoice, discardVoice } from './voice/voiceSession'
import { appendDictation, restoreDraft } from './voice/voiceText'
import '../styles/message-box.css'

const HINT = 'Enter to send · Shift+Enter for a new line · paste or drop images'

/** The keyboard part stays in a narrow composer; the paste and drop part is hidden there (run.css). */
function HintText({ hint }: { hint: string }): ReactElement {
  const at = hint.indexOf(' · paste')
  if (at < 0) return <span className="composer-hint-text">{hint}</span>
  return (
    <span className="composer-hint-text">
      {hint.slice(0, at)}
      <span className="composer-hint-extra">{hint.slice(at)}</span>
    </span>
  )
}

/** After a handoff (Home opened New run), Enter in any composer does nothing for this long: a quick second Enter never sends. */
export const HANDOFF_ENTER_HOLD_MS = 600
let enterHeldUntil = 0
/** Called by a handoff just before it opens the page whose composer would otherwise take the user's next Enter. */
export function holdEnterAfterHandoff(): void {
  enterHeldUntil = performance.now() + HANDOFF_ENTER_HOLD_MS
}

/** Measure wrapping without shrinking the focused textarea or disturbing selection and scroll. */
function DraftMeasure({ text }: { text: string }): ReactElement {
  const mirror = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const node = mirror.current
    const row = node?.parentElement
    if (!node || !row) return
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.borderBoxSize[0]?.blockSize
      if (height) row.style.setProperty('--draft-height', Math.ceil(height) + 'px')
    })
    observer.observe(node, { box: 'border-box' })
    const field = row.querySelector('textarea')
    const container = row.closest<HTMLElement>('.live-composer-region, .chat-live-box, .chat-box-col')
    if (!field || !container) return () => observer.disconnect()
    // A paste can add more than a window of text in a frame. Follow the end only while
    // editing there, never while reading back or selecting text earlier in the draft.
    const follow = new ResizeObserver(() => {
      if (field === document.activeElement && field.selectionStart === field.value.length && field.value) {
        container.scrollTop = container.scrollHeight
      }
    })
    follow.observe(field)
    return () => {
      observer.disconnect()
      follow.disconnect()
    }
  }, [])
  // Count the blank line after Shift+Enter.
  return <div className="textarea composer-measure" aria-hidden="true" ref={mirror}>{text + '\u200b'}</div>
}

interface Props {
  voiceRunId?: string
  /** The run's own stage. Opening a canvas never starts a microphone. */
  voiceCanvas?: RefObject<HTMLElement | null>
  voiceRequest?: number
  /** Key of the draft in the store: a run's chain key (one draft per conversation), or newRunDraftKey(projectId). */
  draftKey: string
  /** Says what the primary button does ("Replying to Orchestrator", "New run: 2 open runs keep going"). */
  modeLabel: string
  primaryLabel: string
  placeholder: string
  /** Segmented control or other mode switch shown beside the mode label. */
  modeSwitch?: ReactNode
  /** The run settings bar: in the box's foot row, after Attach and before the primary button (Tab order: field, Attach, settings, button). */
  settings?: ReactNode
  /** page (Chat, project Home; default), banner (New run: the settings bar is the box's foot) or compact (the run view: its region is the box). */
  form?: ComposerForm
  /** The primary button reads Stop (or `label`) and calls onStop; Enter in the field still sends. */
  stop?: ComposerStop
  /** Look of the primary button ("secondary" for a start that skips a recommended step). Default primary. */
  primaryVariant?: 'primary' | 'secondary'
  /** No effect: the placeholder is always used as written (the hint line says the keys). Kept so callers still compile. */
  plainPlaceholder?: boolean
  /** Notices above the field (continued-by link, blocked session). */
  notices?: ReactNode
  /** Id of a note shown under the composer that describes the message box (read after its label and hint). */
  describedBy?: string
  /** Take focus on mount. */
  autoFocus?: boolean
  /** Take focus whenever this number changes (and is not 0). */
  focusToken?: number
  /** Send the message. Throw to keep the draft; `onFail` may claim the error. */
  onSubmit: (text: string, images: ImageAttachment[] | undefined) => Promise<void>
  /** Return true when the error was handled elsewhere; otherwise it shows as a notice. */
  onFail?: (err: unknown) => boolean
  /**
   * Content that belongs to the composer's own element but is laid out beside the field (the New run page's "Who will
   * work on it" panel, which carries the one visible Start). Rendered after the field, inside `.composer`.
   */
  side?: (api: ComposerSendApi) => ReactNode
  /** The single Start is drawn by `side` (through the api), so the field shows no button of its own. Needs `side`. */
  sendInSide?: boolean
  /**
   * The primary action hands the draft to another page instead of sending it (project Home opens New run): the draft stays
   * in the store as it is, text and images, and an empty draft may be handed over too.
   */
  handoff?: boolean
  sendBlocked?: string
  /** The keyboard hint beside the label (default: Enter to send ...). */
  hint?: string
  /** Draw the label as this heading level instead of a span (a page whose box is one of its regions). */
  labelAs?: 'h2'
  /** Test ids: the composer element, its text field and its primary button. */
  testId?: string
  fieldTestId?: string
  primaryTestId?: string
  /**
   * Also take an image pasted anywhere inside the nearest `[data-paste-scope]` ancestor (or with nothing focused) when no
   * other text field has focus. A paste into a text field is never taken. One mounted composer per page should set it.
   */
  pasteAnywhere?: boolean
  /** The field's accessible name when the placeholder is too long to be one (default: the placeholder). */
  fieldLabel?: string
  /**
   * Compact form: quiet icon buttons (the run's Interrupt turn, End session ...) drawn in the foot row to the left of
   * the primary button, set apart from it by a divider so Send is never hit by aiming for them. Ignored by the other forms.
   */
  actions?: ReactNode
  /**
   * Compact form: the primary button is the accent arrow (Send) or a square (Stop), an icon button named by its label.
   * Never for a button that names an action that spends (New run's Start): leave it off there.
   */
  iconSend?: boolean
}

/** What `side` needs to draw the Start of this composer. */
export interface ComposerSendApi {
  /** Same as the field's own button and Enter: sends the draft. */
  submit: () => void
  canSend: boolean
  busy: boolean
  /** Why Start is off (empty draft); read it through `reasonId` on the button. */
  reason: string
  reasonId: string
}

/**
 * The message box shared by the run page and the New run page. Its text and images live in the store under
 * `draftKey`, so a half-typed task survives switching tabs, runs and projects and never lands in the wrong run.
 */
export default function Composer({ voiceRunId, voiceCanvas, voiceRequest, draftKey, modeLabel, primaryLabel, placeholder, modeSwitch, settings, form = 'page', stop, primaryVariant = 'primary', notices, describedBy, autoFocus, focusToken, onSubmit, onFail, side, sendInSide, handoff, sendBlocked, hint, labelAs, testId, fieldTestId, primaryTestId, pasteAnywhere, fieldLabel, actions, iconSend }: Props): ReactElement {
  const compact = form === 'compact'
  const voiceState = useVoiceState()
  const [panel, setPanel] = useState<string>()
  const headset = useRef<HTMLSpanElement>(null)
  const closeVoice = useCallback(() => {
    setPanel(undefined)
    headset.current?.querySelector('button')?.focus()
  }, [])
  // The keyboard hint row already says Enter and Shift+Enter, so the placeholder never repeats it.
  const fieldPlaceholder = placeholder
  const draft = useAppStore((s) => s.composerDrafts[draftKey])
  const setDraft = useAppStore((s) => s.setComposerDraft)
  const text = draft?.text ?? ''
  const images = draft?.images ?? []
  const [notice, setNotice] = useState<{ text: string; tone: 'warning' | 'danger' } | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const voiceOwner = useMemo(() => ({}), [draftKey])
  const [liveWords, setLiveWords] = useState<string | null>(null)
  const voiceBlocked = !!text || !!images.length || busy || !!sendBlocked || liveWords !== null
  useEffect(() => setPanel(undefined), [voiceRunId, draftKey, voiceBlocked])
  const lastVoiceRequest = useRef(voiceRequest)
  useEffect(() => {
    if (lastVoiceRequest.current === voiceRequest) return
    lastVoiceRequest.current = voiceRequest
    if (!voiceRequest || !voiceRunId) return
    if (voiceBlocked) {
      setNotice({ text: 'Finish dictation and send or clear your draft before starting a voice conversation.', tone: 'warning' })
      ref.current?.focus()
    } else setPanel(voiceRunId)
  }, [voiceRequest, voiceRunId, voiceBlocked])
  // Notices (the ended-session line) enter only when they appear while the user is looking, never on mount (motion.md 3.20).
  const noticesAbsentBefore = useRef(false)
  if (!notices) noticesAbsentBefore.current = true
  const ref = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const labelId = useId()
  const hintId = useId()
  const reasonId = useId()
  const announce = useFrameAnnounce()
  useEffect(() => {
    if (sendBlocked) announce?.(sendBlocked)
  }, [announce, sendBlocked])
  const sendRef = useRef<HTMLSpanElement>(null)
  const Label = labelAs ?? 'span'
  const canSend = !sendBlocked && images.length <= MAX_IMAGES_PER_MESSAGE && (handoff || text.trim().length > 0 || images.length > 0) && !busy
  const primary = primaryButton({ primaryLabel, primaryVariant, canSend, stop })
  const asIcon = form === 'compact' && !!iconSend
  const trailed = form === 'compact' && !!actions

  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])
  // The token is global: only a change after this composer mounted is a request to focus (not a tab switch).
  const mountToken = useRef(focusToken)
  useEffect(() => {
    if (focusToken && focusToken !== mountToken.current) ref.current?.focus()
  }, [focusToken])
  useEffect(() => setNotice(null), [draftKey])
  // An Enter that went down before this field had focus (it opened the page, or pressed a button that moved focus here)
  // must never send: only a fresh keydown that starts in the field does. Cleared when the key comes up or the window blurs.
  const enterDownElsewhere = useRef(false)
  useEffect(() => {
    const down = (e: KeyboardEvent): void => {
      if (e.key === 'Enter' && e.target !== ref.current) enterDownElsewhere.current = true
    }
    const up = (e: KeyboardEvent): void => {
      if (e.key === 'Enter') enterDownElsewhere.current = false
    }
    const clear = (): void => {
      enterDownElsewhere.current = false
    }
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', clear)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', clear)
    }
  }, [])
  // When a popover (a selector menu) last closed: the second click of a double click on a menu option must not press Send.
  const menuClosedAt = useRef(-Infinity)
  useEffect(() => {
    const onToggle = (e: Event): void => {
      if ((e as ToggleEvent).newState === 'closed') menuClosedAt.current = performance.now()
    }
    document.addEventListener('toggle', onToggle, true)
    return () => document.removeEventListener('toggle', onToggle, true)
  }, [])
  // Button takes no aria-describedby; point the Send button at the reason it is disabled.
  useEffect(() => {
    const btn = sendRef.current?.querySelector('button')
    if (!btn) return
    if (canSend) btn.removeAttribute('aria-describedby')
    else btn.setAttribute('aria-describedby', reasonId)
  })

  const addImages = async (files: File[]): Promise<void> => {
    const current = useAppStore.getState().composerDrafts[draftKey]
    const { images: added, notice: n } = await filesToImages(files, current?.images.length ?? 0)
    if (added.length > 0) {
      // A failed send may restore attachments while conversion is in progress.
      const latest = useAppStore.getState().composerDrafts[draftKey]
      setDraft(draftKey, { text: latest?.text ?? '', images: [...(latest?.images ?? []), ...added] })
    }
    setNotice(n ? { text: n, tone: 'warning' } : null)
  }
  const addImagesRef = useRef(addImages)
  addImagesRef.current = addImages

  // An image pasted on the page outside the field (focus on a button, or nowhere) lands here; text pastes are never taken.
  useEffect(() => {
    if (!pasteAnywhere) return undefined
    const onPaste = (e: ClipboardEvent): void => {
      const field = ref.current
      if (!field || !e.clipboardData) return
      const target = e.target instanceof Element ? e.target : null
      const scope = field.closest('[data-paste-scope]')
      const take = pasteBelongsToBox({
        target: target as (Element & PasteTargetLike) | null,
        isField: target === field,
        isBody: target === document.body || target === document.documentElement || target === null,
        inScope: !!(scope && target && scope.contains(target)),
        inDialog: !!(target?.closest('dialog, [role=dialog], [role=alertdialog], [popover], [role=menu], [role=listbox]') || document.querySelector('dialog[open]')),
        handled: e.defaultPrevented
      })
      if (!take) return
      const files = imageFilesFrom(e.clipboardData.items)
      if (files.length === 0) return
      e.preventDefault()
      void addImagesRef.current(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [pasteAnywhere])

  const submit = async (): Promise<void> => {
    if (!canSend) return
    if (handoff || !continuousVoice(voiceOwner)) discardVoice(voiceOwner)
    if (handoff) {
      // Handing over: the draft stays where it is (the next page reads the same store draft).
      setNotice(null)
      setBusy(true)
      try {
        await onSubmit(text.trim(), images.length > 0 ? images : undefined)
      } catch (err) {
        if (!onFail?.(err)) setNotice({ text: cleanIpcError(err, 'Could not open New run.'), tone: 'danger' })
      } finally {
        setBusy(false)
      }
      return
    }
    const sending = images
    const sentText = text
    setDraft(draftKey, { text: '', images: [] })
    setNotice(null)
    setBusy(true)
    try {
      await onSubmit(sentText.trim(), sending.length > 0 ? sending : undefined)
    } catch (err) {
      // Keep the draft and attachments so nothing is lost on failure.
      const now = useAppStore.getState().composerDrafts[draftKey]
      setDraft(draftKey, restoreDraft({ text: sentText, images: sending }, now))
      if (!onFail?.(err)) setNotice({ text: cleanIpcError(err, 'Could not send the message.'), tone: 'danger' })
    } finally {
      setBusy(false)
    }
  }

  const mode = (
    <div className="composer-mode">
      <Label className="composer-mode-label" id={labelId} title={compact ? modeLabel : undefined}>
        {modeLabel}
      </Label>
      {modeSwitch}
      <span className="composer-hint">
        {compact ? (
          <Popover trigger={<Icon icon={CircleHelp} size="xs" />} triggerLabel="Message shortcuts"
            triggerTitle={hint ?? HINT} triggerClassName="icon-btn size-sm" placement="top-start"
            label="Message shortcuts" triggerTestId="message-help" testId="message-shortcuts">
            {hint ?? HINT}
          </Popover>
        ) : <Icon icon={CircleHelp} size="xs" />}
        <span id={hintId} className={compact ? 'sr-only' : 'composer-hint-text'}>
          <HintText hint={hint ?? HINT} />
        </span>
      </span>
    </div>
  )

  const sendButton = (
    <span
      ref={sendRef}
      className="composer-send"
      onClickCapture={(e) => {
        if (isStrayPrimaryClick(e.detail, performance.now() - menuClosedAt.current, primary.action)) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
    >
      {asIcon ? (
        <IconButton
          icon={primary.action === 'stop' ? Square : ArrowUp}
          label={primary.label}
          size="sm"
          variant={primary.action === 'stop' ? 'ghost' : 'primary'}
          disabled={primary.disabled}
          onClick={() => (primary.action === 'stop' ? stop?.onStop() : void submit())}
          testId={primaryTestId}
        />
      ) : (
        <Button
          variant={primary.variant}
          size={form === 'compact' ? 'sm' : undefined}
          disabled={primary.disabled}
          title={sendBlocked ?? (primary.action === 'stop' || canSend || handoff ? undefined : `Type a message to enable ${primaryLabel}`)}
          onClick={() => (primary.action === 'stop' ? stop?.onStop() : void submit())}
          testId={primaryTestId}
        >
          {primary.label}
        </Button>
      )}
      <span id={reasonId} className="sr-only">
        {sendBlocked ?? (primary.action === 'stop' || canSend || handoff ? '' : `Type a message to enable ${primaryLabel}`)}
      </span>
    </span>
  )

  return (
    <div
      className={`composer ui-composer ${dragOver ? 'drag' : ''}${side ? ' composer--with-side' : ''}`}
      data-form={form}
      data-testid={testId}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false)
      }}
      onDrop={(e) => {
        setDragOver(false)
        const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'))
        if (files.length === 0) return
        e.preventDefault()
        void addImages(files)
      }}
    >
      <div className="composer-field">
        {!compact && mode}
        {notices && <div className={`composer-notices${noticesAbsentBefore.current ? ' motion-enter' : ''}`}>{notices}</div>}
        {notice && (
          <Banner tone={notice.tone} testId="composer-error" onDismiss={() => setNotice(null)}>
            {notice.text}
          </Banner>
        )}
        {images.length > MAX_IMAGES_PER_MESSAGE && <Banner tone="warning">Remove extra images before sending. Maximum {MAX_IMAGES_PER_MESSAGE} per message.</Banner>}
        <ComposerImages
          images={images}
          onRemove={(i) => setDraft(draftKey, { text, images: images.filter((_, j) => j !== i) })}
        />
        {liveWords !== null && <div className="voice-live-preview" data-testid="voice-live-preview">
          <strong>Mic on</strong> {liveWords || 'Listening… Pause to add words to your draft.'}
        </div>}
        {voiceRunId && panel === voiceRunId && !voiceBlocked &&
          <VoiceConversation key={draftKey} runId={voiceRunId} draftKey={draftKey} origin={headset}
            canvas={voiceCanvas?.current} request={voiceRequest}
            close={closeVoice} error={message => setNotice(message ? { text: message, tone: 'warning' } : null)} />}
        <div className="composer-row">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? [])
              e.target.value = ''
              if (files.length > 0) void addImages(files)
            }}
          />
          <DraftMeasure text={text} />
          <textarea
            ref={ref}
            className="textarea"
            aria-label={fieldLabel ?? fieldPlaceholder}
            aria-describedby={[labelId, hintId, describedBy, sendBlocked && reasonId].filter(Boolean).join(' ')}
            value={text}
            onChange={(e) => setDraft(draftKey, { text: e.target.value, images })}
            data-testid={fieldTestId}
            onPaste={(e) => {
              const files = imageFilesFrom(e.clipboardData.items)
              if (files.length === 0) return
              if (!e.clipboardData.getData('text/plain')) e.preventDefault()
              void addImages(files)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                // Enter and Ctrl+Enter send once per press: a held key (repeat) or a press that began elsewhere does not.
                if (e.repeat || enterDownElsewhere.current || performance.now() < enterHeldUntil) return
                void submit()
              }
            }}
            placeholder={fieldPlaceholder}
            rows={compact ? 1 : 2}
          />
        </div>
        <div className="composer-foot composer-actions">
          <IconButton icon={Paperclip} label="Attach images" size="sm" onClick={() => fileRef.current?.click()} />
          <DictationControl key={draftKey} owner={voiceOwner} disabled={busy} onPreview={setLiveWords}
            onResult={(result, focus) => {
              const now = useAppStore.getState().composerDrafts[draftKey]
              setDraft(draftKey, { text: appendDictation(now?.text ?? '', result), images: now?.images ?? [] })
              if (focus) requestAnimationFrame(() => {
                // Only restore focus if this draft is still mounted and the user has stayed in the voice controls.
                const field = ref.current
                if (field?.getClientRects().length && document.activeElement?.closest('.voice-mic-controls')?.closest('.composer') === field.closest('.composer')) {
                  field.focus({ preventScroll: true })
                  field.setSelectionRange(field.value.length, field.value.length)
                }
              })
            }}
            onError={(message) => setNotice({ text: message, tone: 'warning' })}
          />
          {voiceRunId && voiceState?.phase === 'ready' && voiceState.speakers.length > 0 && <span className="voice-mic-controls" ref={headset}>
            <button type="button" className={buttonClass('ghost', 'sm', 'voice-launch')} aria-label="Voice conversation"
              aria-expanded={panel === voiceRunId} aria-disabled={voiceBlocked || undefined} data-testid="voice-conversation"
              title={voiceBlocked ? 'Finish dictation and send or clear your draft to use voice' : panel ? 'Close voice mode' : 'Open the Jarvis voice canvas'}
              onKeyDown={e => { if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault() }}
              onClick={() => { if (!voiceBlocked) setPanel(panel ? undefined : voiceRunId) }}>
              <Icon icon={Headphones} size="sm" /><span>Voice</span>
            </button>
          </span>}
          {compact && mode}
          {settings && <div className="composer-foot-settings">{settings}</div>}
          {!(side && sendInSide) && (trailed ? <div className="composer-trail"><div className="composer-trail-actions">{actions}</div>{sendButton}</div> : sendButton)}
        </div>
      </div>
      {side?.({ submit: () => void submit(), canSend, busy, reason: sendBlocked ?? (canSend ? '' : `Type a message to enable ${primaryLabel}`), reasonId })}
    </div>
  )
}
