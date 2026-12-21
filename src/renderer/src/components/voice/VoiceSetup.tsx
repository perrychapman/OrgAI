import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import { formatBytes } from '../../lib/outputs'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Select } from '../ui/Select'
import { Switch } from '../ui/Switch'
import { readVoice, saveVoicePreferences, voicePreferences, type VoicePreferences } from './voicePlayback'
import { cancelVoiceInstall, changeVoiceModels, discardVoice, refreshVoice, useVoiceActivity, useVoiceOwner, useVoiceSetup, useVoiceState } from './voiceSession'
import '../../styles/voice.css'

const PREVIEW = 'The team has finished the review. Would you like to hear what changed?'

export function VoiceSetup({ open, onClose }: { open: boolean; onClose: () => void }): ReactElement {
  const state = useVoiceState()
  const { action, error, cancelling, busy } = useVoiceSetup()
  const owner = useMemo(() => ({}), [])
  const box = useRef<HTMLDivElement>(null)
  const activity = useVoiceActivity(owner)
  const previewing = activity === 'own'
  useVoiceOwner(owner, previewing, box)
  const [previewError, setPreviewError] = useState('')
  const [saved, setSaved] = useState<VoicePreferences | null>(null)
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([])
  const [sample, setSample] = useState(PREVIEW)
  const outputId = useId()
  const sampleId = useId()
  const speakerId = useId()
  const speedId = useId()
  const volumeId = useId()
  const pauseId = useId()
  const deliveryId = useId()
  const speakers = state?.speakers ?? []
  const george = speakers.find(s => s.name === 'George')
  const preferences = voicePreferences(speakers)
  const selected = saved && speakers.some(s => s.id === saved.speaker) ? saved : preferences
  const natural = speakers.filter(s => s.id >= 300)
  const nextVoice = natural.length > 1 ? natural[(natural.findIndex(s => s.id === selected.speaker) + 1) % natural.length] : undefined
  const update = (change: Partial<VoicePreferences>): void => {
    if (previewing) discardVoice(owner)
    setPreviewError('')
    const next = { ...selected, ...change }
    saveVoicePreferences(next)
    setSaved(next)
  }
  const installing = action === 'install' || state?.phase === 'installing'
  const ready = state?.phase === 'ready'
  const progress = Math.round((state?.progress ?? 0) * 100)

  useEffect(() => {
    const devices = navigator.mediaDevices
    if (!open || !devices?.enumerateDevices || !('setSinkId' in AudioContext.prototype)) return
    let live = true
    const refresh = () => {
      void devices.enumerateDevices().then(items => {
        if (live) setOutputs(items.filter(d => d.kind === 'audiooutput' && d.deviceId && d.deviceId !== 'default'))
      }).catch(() => { if (live) setOutputs([]) })
    }
    refresh()
    devices.addEventListener('devicechange', refresh)
    return () => { live = false; devices.removeEventListener('devicechange', refresh) }
  }, [open])

  useEffect(() => {
    if (!open) return
    void refreshVoice()
    if (state?.phase !== 'installing' || action === 'install') return
    const timer = setInterval(() => void refreshVoice(), 500)
    return () => clearInterval(timer)
  }, [open, state?.phase, action])

  const close = (): void => {
    discardVoice(owner)
    setSaved(null)
    setPreviewError('')
    onClose()
  }

  return (
    <Dialog open={open} onClose={close} title={state?.bundled ? 'Voice preferences' : 'Voice setup'} size="md" testId="voice-setup-dialog"
      description={state?.bundled ? 'Voice is built in. Recognition and playback run on this device.' : 'Speech recognition and playback run on this device.'}>
      <div className="voice-setup-body" ref={box}>
        {error && <Banner tone="danger">{error}</Banner>}
        <div role="status" className={state && state.phase !== 'unsupported' ? 'sr-only' : undefined}>
          {!state ? 'Voice is currently unavailable.' : state.phase === 'unsupported'
            ? 'Voice is unavailable. Check your device support or reinstall OrgAI to repair the voice files.' : ''}
        </div>
        {ready && !speakers.length && <p role="status">Dictation is available. Reinstall OrgAI to restore spoken replies.</p>}
        {ready && speakers.length > 0 && (
          <div className="voice-preferences">
            <strong className="voice-section">Spoken replies</strong>
            {speakers.some(s => s.id === 110) && <p className="voice-mode-note">Pocket TTS · Kyutai / KevinAHM · CC BY 4.0</p>}
            <label htmlFor={speakerId}>Speaker</label>
            <Select id={speakerId} value={String(selected.speaker)} options={speakers.map(s => ({
              value: String(s.id), label: s.id >= 300 ? s.name + ' · Neural'
                : s.id >= 200 && natural.length ? s.name + ' · Classic' : s.name
            }))}
              testId="voice-speaker" onChange={value => update({ speaker: Number(value) })} />
            <label htmlFor={speedId}>Speed</label>
            <div className="voice-range">
              <input id={speedId} type="range" min="0.7" max="1.4" step="0.1" value={selected.speed}
                aria-valuetext={`${selected.speed} times`} data-testid="voice-speed" onChange={e => update({ speed: e.target.valueAsNumber })} />
              <span aria-hidden="true">{selected.speed}×</span>
            </div>
            <label htmlFor={volumeId}>Volume</label>
            <div className="voice-range">
              <input id={volumeId} type="range" min="0" max="100" step="5" value={selected.volume}
                aria-valuetext={`${selected.volume} percent`} data-testid="voice-volume" onChange={e => update({ volume: e.target.valueAsNumber })} />
              <span aria-hidden="true">{selected.volume}%</span>
            </div>
            <label htmlFor={outputId}>Audio output</label>
            <Select id={outputId} testId="voice-output" value={selected.output ?? ''}
              options={[
                { value: '', label: 'System default' },
                ...outputs.map((d, i) => ({ value: d.deviceId, label: d.label || 'Audio output ' + (i + 1) })),
                ...(selected.output && !outputs.some(d => d.deviceId === selected.output)
                  ? [{ value: selected.output, label: 'Saved output · unavailable', disabled: true }] : [])
              ]} onChange={output => update({ output })} />
            <label htmlFor={deliveryId}>Delivery</label>
            <Select id={deliveryId} value={selected.delivery ?? 'conversational'} testId="voice-delivery"
              options={[{ value: 'expressive', label: 'Expressive' }, { value: 'conversational', label: 'Conversational' }, { value: 'steady', label: 'Steady' }]}
              onChange={value => update({ delivery: value === 'expressive' || value === 'steady' ? value : 'conversational' })} />
            <label htmlFor={sampleId}>Try a line</label>
            <input type="text" id={sampleId} maxLength={220} data-testid="voice-sample" className="voice-sample"
              value={sample} onChange={event => setSample(event.target.value)} placeholder={PREVIEW} />
            <div className="voice-options">
            <Button size="sm" variant="primary" testId="voice-preview" inert={activity === 'busy'} onClick={() => {
              if (previewing) discardVoice(owner)
              else {
                setPreviewError('')
                void readVoice(owner, sample.trim() || PREVIEW, selected, setPreviewError)
              }
            }}>
              {previewing ? 'Stop preview' : 'Preview voice'}
            </Button>
            {nextVoice && <Button size="sm" testId="voice-next" inert={activity !== 'idle'}
              title="Switch to the next neural voice and hear the same line" onClick={() => {
                const speaker = nextVoice.id
                update({ speaker })
                void readVoice(owner, sample.trim() || PREVIEW, { ...selected, speaker }, setPreviewError)
              }}>Try {nextVoice.name.split(' · ')[0]}</Button>}
            {natural.length > 0 && selected.speed !== 1 && <Button size="sm" testId="voice-normal-speed"
              onClick={() => update({ speed: 1 })}>Reset to 1×</Button>}
            {speakers.some(s => s.id === 110) ? <Button size="sm" testId="voice-pocket-lewis" inert={previewing}
              onClick={() => update({ speaker: 110, speed: 1, delivery: 'conversational' })}>Use Lewis at 1×</Button>
              : george && <Button size="sm" testId="voice-british-assistant" inert={previewing}
              onClick={() => update({ speaker: george.id, speed: 0.9 })}>George · 0.9×</Button>}
            {state.pocketBytes && <Button size="sm" testId="voice-pocket" inert={busy || !!action}
              onClick={() => void changeVoiceModels('install', 'pocket')}>Add Pocket TTS · {formatBytes(state.pocketBytes)}</Button>}
            </div>
            {previewError && <Banner tone="danger">{previewError}</Banner>}
            <strong className="voice-section">Conversation</strong>
            <span>Spoken greeting</span>
            <Switch label="Spoken greeting" testId="voice-greeting" checked={selected.greeting !== false}
              onChange={greeting => update({ greeting })} />
            <span>Talk to interrupt</span>
            <Switch label="Talk to interrupt" testId="voice-interruptible" checked={selected.interruptible !== false}
              onChange={interruptible => update({ interruptible })} />
            <p className="voice-mode-note">If the room or speakers keep cutting replies short, turn off Talk to interrupt. You can still use Skip reply.</p>
            <label htmlFor={pauseId}>Send after</label>
            <Select id={pauseId} value={String(selected.pauseMs)} testId="voice-pause"
              options={[800, 1200, 1800, 2500].map(ms => ({ value: String(ms), label: ms / 1000 + ' s of silence' }))}
              onChange={value => update({ pauseMs: Number(value) })} />
            <p className="voice-mode-note">Use Open Jarvis from Home or New run. Keep OrgAI in front while talking. Headphones reduce echo.</p>
            <p className="voice-mode-note">Say “Run status”, “Repeat reply”, “Skip reply”, “Mute replies”, “Unmute replies”, “Pause microphone” or “Stop listening”. These shortcuts stay local when recognized.</p>
            <span>Live dictation</span>
            <Switch checked={selected.continuous !== false} label="Live dictation" testId="voice-live"
              onChange={continuous => update({ continuous })} />
            <p className="voice-mode-note">{selected.continuous !== false
              ? 'The microphone adds words to your draft as you pause. You press Send.'
              : 'The microphone records up to 30 seconds. Stop to add words to your draft.'}</p>
          </div>
        )}
        {state && !state.bundled && state.phase !== 'unsupported' && (
          <div className="voice-model-actions" data-ready={ready || undefined}>
            <div role="status">
              {cancelling ? 'Cancelling installation…'
                : installing ? 'Installing voice models…'
                : action === 'remove' ? 'Removing voice models…'
                : ready ? 'Voice models installed.'
                : state.downloadBytes > 0 ? `Download size ${formatBytes(state.downloadBytes)}.` : 'Voice models are ready to download.'}
            </div>
            {installing && (
              <div className="voice-progress">
                <progress aria-label="Voice models download" max={100} value={progress} data-testid="voice-install-progress" />
                <span aria-hidden="true">{progress}%</span>
              </div>
            )}
            <Button
              variant={installing || ready ? 'secondary' : 'primary'}
              size="sm"
              inert={busy || action === 'remove' || (installing && action !== 'install')}
              testId={installing ? 'voice-install-cancel' : ready ? 'voice-remove' : 'voice-install'}
              onClick={() => installing ? void cancelVoiceInstall() : void changeVoiceModels(ready ? 'remove' : 'install')}
            >
              {installing ? 'Cancel installation' : ready ? 'Remove voice models' : 'Install voice models'}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  )
}
