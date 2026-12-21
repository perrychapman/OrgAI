import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { AudioLines, Command, Headphones, Languages, MessageCircle, Play, ShieldCheck, SkipForward, Square } from 'lucide-react'
import { formatBytes } from '../../lib/outputs'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Input } from '../ui/Input'
import { Selector } from '../ui/Selector'
import { VoiceOrb } from './VoiceOrb'
import { ConversationSettings, PlaybackSettings, PronunciationSettings, VoiceCommands } from './VoiceSettingsPanes'
import { readVoice, saveVoicePreferences, voicePreferences, type VoicePreferences } from './voicePlayback'
import type { VoiceMeters } from './voiceSignal'
import { cancelVoiceInstall, changeVoiceModels, discardVoice, refreshVoice, useVoiceActivity, useVoiceOwner, useVoiceSetup, useVoiceState } from './voiceSession'
import '../../styles/voice.css'

const PREVIEW = 'The team has finished the review. Would you like to hear what changed?'
const sections = [
  ['sound', 'Voice & audio', AudioLines],
  ['conversation', 'Conversation', MessageCircle],
  ['pronunciations', 'Pronunciations', Languages],
  ['commands', 'Voice commands', Command]
] as const
type VoiceSection = typeof sections[number][0]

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
  const [section, setSection] = useState<VoiceSection>('sound')
  const [playing, setPlaying] = useState(false)
  const meters = useMemo<VoiceMeters>(() => ({ pause: 0 }), [])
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
    setSection('sound')
    setPreviewError('')
    onClose()
  }

  const hasVoices = ready && speakers.length > 0
  const speaker = speakers.find(s => s.id === selected.speaker)
  const [speakerName, accent] = (speaker?.name ?? 'Voice').replace(/^Pocket · /, '').split(' · ')
  const groups = [
    { label: 'Neural voices', voices: natural },
    { label: natural.length ? 'Classic voices' : 'Voices', voices: speakers.filter(s => s.id < 300) }
  ].filter(group => group.voices.length).map(group => ({
    label: group.label,
    options: group.voices.map(voice => {
      const [label, region] = voice.name.replace(/^Pocket · /, '').split(' · ')
      return { value: String(voice.id), label, testId: 'voice-option-' + voice.id,
        description: region ? region + ' English' : voice.name.startsWith('Pocket · ') ? 'Pocket TTS' : undefined }
    })
  }))
  const preview = (line: string, prefs = selected) => {
    setPreviewError('')
    setPlaying(false)
    void readVoice(owner, line, prefs, setPreviewError, { meters, phrase: () => setPlaying(true) })
  }
  const settings = { selected, update }
  useLayoutEffect(() => {
    const body = box.current?.closest('.dialog-body')
    if (body) body.scrollTop = 0
  }, [section, open])
  const navigation = hasVoices ? <>
    {sections.map(([key, label, Icon]) => <button type="button" key={key}
      className="voice-nav-item" data-testid={'voice-nav-' + key} aria-current={section === key ? 'page' : undefined}
      onClick={() => {
        if (key === section) return
        discardVoice(owner)
        setPreviewError('')
        setSection(key)
      }}>
      <Icon size={17} aria-hidden="true" />{label}
    </button>)}
  </> : undefined
  return (
    <Dialog open={open} onClose={close} title={state?.bundled || hasVoices ? 'Voice preferences' : 'Voice setup'}
      size={hasVoices ? 'modal' : 'md'} testId="voice-setup-dialog" nav={navigation} navLabel="Voice preferences"
      description={hasVoices ? undefined : 'Speech recognition and playback run on this device.'}
      footer={hasVoices && <>
        <span className="voice-privacy"><ShieldCheck size={16} aria-hidden="true" />Audio stays on this device. Sent text goes to your provider.</span>
        <Button variant="primary" onClick={close} testId="voice-settings-done">Done</Button>
      </>}>
      <div className={hasVoices ? 'voice-setup-body voice-config' : 'voice-setup-body'} ref={box}>
        {error && <Banner tone="danger">{error}</Banner>}
        <div role="status" className={state && state.phase !== 'unsupported' ? 'sr-only' : undefined}>
          {!state ? 'Voice is currently unavailable.' : state.phase === 'unsupported'
            ? 'Voice is unavailable. Check your device support or reinstall OrgAI to repair the voice files.' : ''}
        </div>
        {ready && !speakers.length && <p role="status">Dictation is available. Reinstall OrgAI to restore spoken replies.</p>}
        {hasVoices && (section === 'sound' || section === 'pronunciations') && <>
          <section className="voice-audition" aria-label="Voice preview" data-previewing={previewing || undefined}>
            <div className="voice-audition-head">
              <div className="voice-audition-art" aria-hidden="true">
                <VoiceOrb meters={meters} phase={previewing ? playing ? 'speaking' : 'preparing' : 'ready'} still={false}
                  testId="voice-preview-orb" />
              </div>
              <div className="voice-identity">
                <div className="voice-identity-picker">
                  <Selector compact label="Speaker" title="Choose a voice" groups={groups} value={String(selected.speaker)}
                    testId="voice-speaker" menuTestId="voice-speaker-list" valueTestId="voice-speaker-name"
                    onChange={value => update({ speaker: Number(value) })} />
                </div>
                <div className="voice-identity-detail">
                  <span>{accent ? accent + ' English' : 'English'}</span>
                  <span className="voice-technology">{selected.speaker >= 300 ? 'Neural' : selected.speaker >= 200 ? 'Classic' : 'Local'}</span>
                </div>
              </div>
              <div className="voice-audition-actions">
                <Button variant="primary" testId="voice-preview" inert={activity === 'busy'}
                  onClick={() => previewing ? discardVoice(owner) : preview(sample.trim() || PREVIEW)}>
                  <span className="voice-play-icon" data-playing={previewing || undefined} aria-hidden="true">
                    <Play size={15} /><Square size={14} />
                  </span>
                  {previewing ? 'Stop preview' : 'Preview voice'}
                </Button>
                {nextVoice && <Button icon={SkipForward} testId="voice-next" inert={activity !== 'idle'}
                  title="Select the next neural voice and compare the same line" onClick={() => {
                    const speaker = nextVoice.id
                    update({ speaker })
                    preview(sample.trim() || PREVIEW, { ...selected, speaker })
                  }}>Try {nextVoice.name.split(' · ')[0]}</Button>}
              </div>
            </div>
            <div className="voice-test-line">
              <Headphones size={16} aria-hidden="true" />
              <Input aria-label="Preview text" maxLength={220} data-testid="voice-sample"
                value={sample} onChange={setSample} placeholder={PREVIEW} />
            </div>
            <span className="sr-only" role="status">{previewing ? playing ? 'Playing ' + speakerName : 'Preparing voice preview' : ''}</span>
          </section>
          {previewError && <Banner tone="danger">{previewError}</Banner>}
        </>}
        {hasVoices && section === 'sound' && <>
          <PlaybackSettings {...settings} outputs={outputs} />
          {!state?.bundled && <div className="voice-options">
            {speakers.some(s => s.id === 110) ? <Button size="sm" testId="voice-pocket-lewis" inert={previewing}
              onClick={() => update({ speaker: 110, speed: 1, delivery: 'conversational' })}>Use Lewis at 1×</Button>
              : george && <Button size="sm" testId="voice-british-assistant" inert={previewing}
                onClick={() => update({ speaker: george.id, speed: 0.9 })}>George · 0.9×</Button>}
            {!!state?.pocketBytes && <Button size="sm" testId="voice-pocket" inert={busy || !!action}
              onClick={() => void changeVoiceModels('install', 'pocket')}>Add Pocket TTS · {formatBytes(state.pocketBytes)}</Button>}
            {speakers.some(s => s.id === 110) && <span className="voice-settings-note">Pocket TTS · Kyutai / KevinAHM · CC BY 4.0</span>}
          </div>}
        </>}
        {hasVoices && section === 'conversation' && <ConversationSettings {...settings} />}
        {hasVoices && section === 'pronunciations' && <PronunciationSettings {...settings} play={preview} busy={activity !== 'idle'} />}
        {hasVoices && section === 'commands' && <VoiceCommands />}
        {state && !state.bundled && state.phase !== 'unsupported' && (!hasVoices || section === 'sound') && (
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
