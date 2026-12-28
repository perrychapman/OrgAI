import { useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement } from 'react'
import { ArrowRight, Plus, Trash2, Volume2 } from 'lucide-react'
import { voiceAddress } from './voiceIdentity'
import { studioVoice } from '@shared/studioVoices'
import type { VoiceState } from '@shared/types'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { IconButton } from '../ui/IconButton'
import { Input } from '../ui/Input'
import { Select } from '../ui/Select'
import { SegmentedControl } from '../ui/SegmentedControl'
import { SettingRow, settingDescId } from '../ui/SettingRow'
import { Switch } from '../ui/Switch'
import { SettingsRowsCard } from '../settingsFrame/SettingsBlocks'
import { pronunciations } from './pronunciations'
import type { VoicePreferences } from './voicePlayback'
import { cancelVoiceInstall, changeVoiceModels, useVoiceSetup } from './voiceSession'

interface SettingsProps {
  selected: VoicePreferences
  update: (preferences: Partial<VoicePreferences>) => void
}

function Range({ name, label, value, min, max, step, display, change }: {
  name: string; label: string; value: number; min: number; max: number; step: number; display: string; change: (n: number) => void
}): ReactElement {
  return (
    <div className="voice-range">
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} aria-valuetext={display}
        style={{ '--voice-level': (value - min) / (max - min) * 100 + '%' } as CSSProperties}
        data-testid={'voice-' + name} onChange={event => change(event.currentTarget.valueAsNumber)} />
      <span aria-hidden="true">{display}</span>
    </div>
  )
}

export function AppleStudioSettings({ pack, choose }: {
  pack: NonNullable<VoiceState['studioPack']>
  choose: boolean
}): ReactElement {
  const id = useId()
  const { busy, action, cancelling } = useVoiceSetup('studio')
  const [confirm, setConfirm] = useState(false)
  const size = (pack.bytes / 1e9).toFixed(2) + ' GB'
  const installing = pack.phase === 'installing' || action === 'install'
  const installed = pack.phase === 'ready'
  const damaged = pack.phase === 'damaged'
  const percent = Math.round(pack.progress * 100)
  const remove = () => {
    setConfirm(false)
    void changeVoiceModels('remove', 'studio')
  }
  let description = 'Includes Daniel and Isabella with British accents. Download once from Hugging Face to speak offline.'
  if (installed) description = choose ? 'Choose a Studio voice above to get started.' : 'Runs locally on Apple silicon. Uses ' + size + ' of storage.'
  if (damaged) description = 'The download is incomplete or damaged. Remove it to free up space, or download a fresh copy.'
  if (confirm) description = 'Remove Studio files from this Mac and return to the built-in voices?'
  if (action === 'remove') description = 'Removing Studio voices…'
  if (installing) description = cancelling ? 'Cancelling download…' : percent >= 99 ? 'Verifying the voice files…' : 'Downloading to this Mac…'
  const download = <Button size="sm" testId="voice-metal-install" inert={busy || !!action}
    onClick={() => void changeVoiceModels('install', 'studio')}>Download · {size}</Button>
  const controls = installing
    ? <Button size="sm" testId="voice-metal-cancel" inert={action !== 'install' || cancelling}
      onClick={() => void cancelVoiceInstall('studio')}>Cancel download</Button>
    : confirm ? <div className="voice-options">
      <Button size="sm" testId="voice-metal-keep" onClick={() => setConfirm(false)}>Keep files</Button>
      <Button variant="danger" size="sm" testId="voice-metal-confirm" inert={busy || !!action} onClick={remove}>Remove</Button>
    </div> : <div className="voice-options">
      {(installed || damaged) && <Button variant="link" size="sm" testId="voice-metal-remove" inert={busy || !!action}
        onClick={() => setConfirm(true)}>Remove Studio…</Button>}
      {!installed && download}
    </div>
  return <SettingsRowsCard id={id} title="Studio for Apple silicon">
    <SettingRow id={id + '-model'} title={installed ? 'Studio voices installed' : 'Six Studio voices'}
      description={description} control={controls} />
    {installing && <div className="voice-progress" role="status">
      <progress aria-label="Studio download" value={percent} max={100} data-testid="voice-metal-progress" />
      <span>{percent}%</span>
    </div>}
  </SettingsRowsCard>
}

export function PlaybackSettings({ selected, update, outputs, startupId, metal }: SettingsProps & {
  outputs: MediaDeviceInfo[]; startupId: string; metal?: boolean
}): ReactElement {
  const id = useId()
  const delivery = selected.delivery ?? 'conversational'
  const hint = studioVoice(selected.speaker)
    ? { expressive: 'More variation in phrasing.', conversational: 'Shorter groups of related thoughts.', steady: 'More even delivery for long passages.' }
    : { expressive: 'Varies pace and emphasis.', conversational: 'Groups short thoughts together.', steady: 'Keeps an even pace through long passages.' }
  const missing = selected.output && !outputs.some(d => d.deviceId === selected.output)
  const adjusted = selected.speed !== 1
  return (
    <SettingsRowsCard id={id} title="Playback" action={adjusted &&
      <Button variant="link" size="sm" testId="voice-normal-speed" onClick={() => update({ speed: 1 })}>Reset speed</Button>}>
      <SettingRow title="Delivery" description={hint[delivery]} width="select"
        control={<div data-testid="voice-delivery">
          <SegmentedControl label="Delivery" value={delivery} options={[
            { value: 'expressive', label: 'Expressive' }, { value: 'conversational', label: 'Conversational' },
            { value: 'steady', label: 'Steady' }
          ]} onChange={value => update({ delivery: value })} />
        </div>} />
      <SettingRow title="Speed" width="select" control={<Range name="speed" label="Speed" value={selected.speed}
        min={.7} max={1.4} step={.1} display={selected.speed.toFixed(1) + '×'} change={speed => update({ speed })} />} />
      <SettingRow title="Volume" width="select" control={<Range name="volume" label="Volume" value={selected.volume}
        min={0} max={100} step={5} display={selected.volume + '%'} change={volume => update({ volume })} />} />
      <SettingRow id={id + '-device'} title="Audio output" width="select"
        description={missing ? 'Reconnect this device or choose System default.' : 'Where you’ll hear spoken replies.'}
        control={<Select label="Audio output" describedBy={settingDescId(id + '-device')} testId="voice-output"
          value={selected.output ?? ''} invalid={!!missing} options={[
            { value: '', label: 'System default' },
            ...outputs.map((d, i) => ({ value: d.deviceId, label: d.label || 'Audio output ' + (i + 1) })),
            ...(missing ? [{ value: selected.output!, label: 'Saved output · unavailable', disabled: true }] : [])
          ]} onChange={output => update({ output })} />} />
      {studioVoice(selected.speaker) && <SettingRow id={id + '-startup'} title="Studio startup" width="select"
        description={selected.prepareStudio
          ? metal ? 'Loads when OrgAI opens and stays in unified memory. The mic stays off.'
            : 'Loads when OrgAI opens and holds about 4 GB of GPU memory. The mic stays off.'
          : metal ? 'Releases unified memory after four idle minutes. The mic stays off.'
            : 'Uses about 4 GB of GPU memory and releases it after four idle minutes. The mic stays off.'}
        control={<Select id={startupId} label="Studio startup" describedBy={settingDescId(id + '-startup')} testId="voice-studio-startup"
          value={selected.prepareStudio ? 'app' : selected.preloadNewRun === false ? 'voice' : 'run'}
          options={[
            { value: 'voice', label: 'Only when I use voice' },
            { value: 'run', label: 'When I open New run' },
            { value: 'app', label: 'Keep Studio ready' }
          ]} onChange={value => update({ prepareStudio: value === 'app', preloadNewRun: value === 'run' })} />} />}
    </SettingsRowsCard>
  )
}

export function ConversationSettings({ selected, update, detection, inputs, speaker }: SettingsProps & { speaker: string; detection?: boolean; inputs: MediaDeviceInfo[] }): ReactElement {
  const address = voiceAddress(speaker, selected)
  const missing = selected.input && !inputs.some(d => d.deviceId === selected.input)
  const id = useId()
  const toggle = (field: 'greeting' | 'progress' | 'interruptible' | 'continuous' | 'noiseFilter' | 'requireAddress', test: string, title: string, description: string) =>
    <SettingRow id={id + field} title={title} description={description} control={
      <Switch label={title} describedBy={settingDescId(id + field)} testId={'voice-' + test} checked={field === 'requireAddress' ? !!selected[field] : selected[field] !== false}
        onChange={value => update({ [field]: value })} />
    } />
  return <>
    <SettingsRowsCard id={id + '-speech'} title="Spoken feedback">
      {toggle('greeting', 'greeting', 'Greeting', 'Hear a welcome when you start listening.')}
      {toggle('progress', 'progress', 'Progress updates', 'Hear milestones, blockers and requests for your input while the team works.')}
    </SettingsRowsCard>
    <SettingsRowsCard id={id + '-capture'} title="Listening">
      <SettingRow id={id + '-mic'} title="Microphone" width="select"
        description={missing ? 'Reconnect this mic or choose System default.'
          : inputs.length ? 'Use a headset mic when other people are talking.' : 'More inputs may appear after you start listening.'}
        control={<Select label="Microphone" describedBy={settingDescId(id + '-mic')} testId="voice-input-device"
          value={selected.input ?? ''} invalid={!!missing} options={[
            { value: '', label: 'System default' },
            ...inputs.map((d, i) => ({ value: d.deviceId, label: d.label || 'Microphone ' + (i + 1) })),
            ...(missing ? [{ value: selected.input!, label: 'Saved mic · unavailable', disabled: true }] : [])
          ]} onChange={input => update({ input })} />} />
      {detection && toggle('noiseFilter', 'noise-filter', 'Filter background noise', 'Listen for speech before pausing or sending. Other voices can still be heard.')}
      {toggle('requireAddress', 'require-address', 'Require a name first',
        selected.requireAddress ? 'Start each request with “' + address + '” or “Hey ' + address + '”. Nearby speech can still interrupt.'
          : 'In shared spaces, wait for a name before sending a request.')}
      {selected.requireAddress && <SettingRow id={id + '-address'} title="Listen for" width="select"
        description="Use the speaker’s name, or choose a fixed phrase if names are often misheard."
        control={<Select label="Listen for" describedBy={settingDescId(id + '-address')} testId="voice-address"
          value={selected.fixedAddress ? 'fixed' : 'speaker'}
          options={[{ value: 'speaker', label: speaker + ' · selected voice' }, { value: 'fixed', label: 'Voice Assistant' }]}
          onChange={value => update({ fixedAddress: value === 'fixed' })} />} />}
      {toggle('interruptible', 'interruptible', 'Talk to interrupt', 'Start speaking to pause a reply. If words overlap, you may be asked to repeat.')}
      <SettingRow id={id + '-pause'} title="Send after" width="select"
        description={selected.adaptive ? 'Wait longer if your thought sounds unfinished.' : 'How long to wait after you stop speaking.'}
        control={<Select label="Send after" describedBy={settingDescId(id + '-pause')}
          value={selected.adaptive ? 'natural' : String(selected.pauseMs)} testId="voice-pause"
          options={[{ value: 'natural', label: 'Natural pauses · 0.7–1.8 s' },
            ...[800, 1200, 1800, 2500].map(ms => ({ value: String(ms), label: ms / 1000 + ' s of silence' }))]}
          onChange={value => update(value === 'natural' ? { adaptive: true, pauseMs: 1200 } : { adaptive: false, pauseMs: Number(value) })} />} />
      {toggle('continuous', 'live', 'Live dictation', selected.continuous !== false
        ? 'The dictation mic adds words to a draft as you pause. You choose when to send.'
        : 'Record up to 30 seconds. Stop to add the words to your draft.')}
    </SettingsRowsCard>
    <p className="voice-settings-note">Answer cards in OrgAI. Your session stays open and resumes after a quiet pause. Switching apps stops the microphone.</p>
  </>
}

const phrases = [
  ['Catch me up', 'Hear how far the run has come and the latest reply for this turn.'],
  ['How’s it going?', 'Hear current team activity and plan progress.'],
  ['What’s blocked?', 'Check for blocked steps, stalled assignments and agent errors.'],
  ['What’s next?', 'Check the plan for work in progress and steps ready to start.'],
  ['Who’s working?', 'Hear which specialists are active.'],
  ['Repeat reply', 'Hear the last spoken summary again.'],
  ['Read the next part', 'Hear more of a long reply, one section at a time.'],
  ['Read full reply', 'Read the longer version from the conversation.'],
  ['Cancel follow-up', 'Clear words still waiting to send. Work already started continues.'],
  ['Quiet updates', 'Pause check-ins. Say “Resume updates” to bring them back.'],
  ['Skip reply', 'Stop the current reply and keep listening.'],
  ['Never mind', 'Drop a request during clarification or clear a queued follow-up.'],
  ['Mute replies', 'Switch to captions. Say “Unmute replies” to hear replies again.'],
  ['Pause microphone', 'Pause speech and listening until you resume.'],
  ['Stop listening', 'Close voice mode and leave the run active.']
] as const

export function VoiceCommands({ requireAddress, speaker }: { requireAddress?: boolean; speaker: string }): ReactElement {
  return <Card title="Voice commands" count={phrases.length}>
    <p className="voice-settings-note">A run saves your conversation and plan. Each request starts a turn. While the team works, follow-ups wait for that turn to finish. Stopping voice leaves the session open.</p>
    <dl className="voice-command-list">
      {phrases.map(([phrase, effect]) => <div key={phrase}><dt>“{requireAddress && !['Stop listening', 'Pause microphone'].includes(phrase) ? speaker + ', ' + phrase.toLowerCase() : phrase}”</dt><dd>{effect}</dd></div>)}
    </dl>
    <p className="voice-settings-note">{requireAddress ? 'Say “' + speaker + '” first, including when you repeat a request. Pause and stop also work without a name.' : 'Say a phrase on its own.'} Recognized commands stay on this device.</p>
  </Card>
}

interface WordPair { id: number; term: string; reading: string }

export function PronunciationSettings({ selected, update, play, busy }: SettingsProps & {
  play: (line: string) => void; busy: boolean
}): ReactElement {
  const [rows, setRows] = useState<WordPair[]>(() => {
    const source = (selected.pronunciations ?? '').split('\n').filter(Boolean)
    return (source.length ? source : ['']).map((entry, id) => {
      const [term, ...rest] = entry.split('=')
      return { id, term: term.trim(), reading: rest.join('=').trim() }
    })
  })
  const next = useRef(rows.length)
  const box = useRef<HTMLDivElement>(null)
  const focusTerm = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    const index = focusTerm.current
    focusTerm.current = undefined
    // Focus when the new row is committed. A delayed frame can steal focus
    // after the user has already moved to the preview or another field.
    if (index !== undefined) box.current?.querySelectorAll<HTMLInputElement>('[data-voice-term]')[index]?.focus()
  }, [rows])
  const lines = rows.map(row => !row.term.trim() && !row.reading.trim() ? '' : row.term.trim() + ' = ' + row.reading.trim())
  const dictionary = pronunciations(lines.join('\n'))
  const change = (items: WordPair[], focus?: number) => {
    const pronunciations = items.filter(row => row.term.trim() || row.reading.trim())
      .map(row => row.term.trim() + ' = ' + row.reading.trim()).join('\n')
    focusTerm.current = focus
    setRows(items)
    update({ pronunciations })
  }
  const append = () => change([...rows, { id: next.current++, term: '', reading: '' }], rows.length)
  const remove = (index: number) => {
    const items = rows.filter((_, i) => index !== i)
    change(items.length ? items : [{ id: next.current++, term: '', reading: '' }], Math.max(0, index - 1))
  }
  return <Card title="Pronunciations" count={dictionary.size} testId="voice-dictionary"
    action={<Button icon={Plus} size="sm" testId="voice-add-word" inert={rows.length >= 24} onClick={append}>Add term</Button>}>
    <div className="voice-dict" ref={box}>
      <p className="voice-settings-note">Choose how to pronounce a name or acronym. Match the spelling and capitalization in your text.</p>
      <div className="voice-pair voice-pair-labels" aria-hidden="true"><span>Written as</span><span /><span>Say it like</span></div>
      {rows.map((row, i) => {
        const bad = dictionary.invalid.includes(i + 1)
        const changeField = (key: 'term' | 'reading', value: string) =>
          change(rows.map(other => other === row ? { ...row, [key]: value.replaceAll('=', '') } : other))
        return <div className="voice-pair" key={row.id}>
          <Input aria-label={'Written term ' + (i + 1)} data-voice-term="" data-testid={'voice-term-' + i}
            value={row.term} maxLength={48} placeholder="ACME" invalid={bad && !row.term.trim()} onChange={value => changeField('term', value)} />
          <ArrowRight size={15} aria-hidden="true" />
          <Input aria-label={'Pronunciation ' + (i + 1)} data-testid={'voice-reading-' + i}
            value={row.reading} maxLength={64} placeholder="ack me" invalid={bad && !!row.reading}
            onChange={value => changeField('reading', value)} />
          <div className="voice-pair-actions">
            <IconButton icon={Volume2} label={'Listen to ' + (row.term || 'term ' + (i + 1))} inert={busy || bad || !lines[i]}
              testId={'voice-play-word-' + i} onClick={() => play(row.term.trim())} />
            <IconButton icon={Trash2} label={'Remove term ' + (i + 1)} testId={'voice-remove-word-' + i} onClick={() => remove(i)} />
          </div>
        </div>
      })}
      <p className="voice-settings-note" role="status">{dictionary.invalid.length
        ? 'Complete both fields with a unique term and a pronunciation using words or letters.'
        : 'These changes affect speech only. Your written text stays the same.'}</p>
    </div>
  </Card>
}
