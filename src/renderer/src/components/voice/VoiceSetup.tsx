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

const PREVIEW = 'This is a preview of your OrgAI voice.'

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
  const speakerId = useId()
  const speedId = useId()
  const volumeId = useId()
  const speakers = state?.speakers ?? []
  const george = speakers.find(s => s.name === 'George')
  const preferences = voicePreferences(speakers)
  const selected = saved && speakers.some(s => s.id === saved.speaker) ? saved : preferences
  const update = (change: Partial<VoicePreferences>): void => {
    const next = { ...selected, ...change }
    saveVoicePreferences(next)
    setSaved(next)
  }
  const installing = action === 'install' || state?.phase === 'installing'
  const ready = state?.phase === 'ready'
  const progress = Math.round((state?.progress ?? 0) * 100)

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
    <Dialog open={open} onClose={close} title="Voice setup" size="sm" testId="voice-setup-dialog"
      description="Install local voice models to dictate drafts and read assistant replies aloud.">
      <div className="voice-setup-body" ref={box}>
        {error && <Banner tone="danger">{error}</Banner>}
        {state?.phase === 'unsupported' && <p>Voice is unavailable on this device.</p>}
        {!state && <p>Voice is currently unavailable.</p>}
        {state && state.phase !== 'unsupported' && (
          <div className="voice-model-actions">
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
        {ready && speakers.length > 0 && (
          <div className="voice-preferences">
            <span>Live dictation</span>
            <Switch checked={selected.continuous !== false} label="Live dictation" testId="voice-live"
              onChange={continuous => update({ continuous })} />
            <p className="voice-mode-note">{selected.continuous !== false
              ? 'The microphone stays on through pauses and sends in this composer until you stop it. Pause to add words to the draft.'
              : 'Record up to 30 seconds. Stop to add the recording to your draft.'}</p>
            {george && <Button size="sm" testId="voice-british-assistant" inert={previewing}
              onClick={() => update({ speaker: george.id, speed: 0.9 })}>British assistant · George at 0.9×</Button>}
            <label htmlFor={speakerId}>Speaker</label>
            <Select id={speakerId} value={String(selected.speaker)} options={speakers.map(s => ({ value: String(s.id), label: s.name }))}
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
            <Button size="sm" testId="voice-preview" inert={activity === 'busy'} onClick={() => {
              if (previewing) discardVoice(owner)
              else {
                setPreviewError('')
                void readVoice(owner, PREVIEW, selected, setPreviewError)
              }
            }}>
              {previewing ? 'Stop preview' : 'Preview voice'}
            </Button>
            {previewError && <Banner tone="danger">{previewError}</Banner>}
          </div>
        )}
      </div>
    </Dialog>
  )
}
