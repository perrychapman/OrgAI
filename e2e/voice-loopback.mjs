// Optional, offline-only walkthrough. ORGAI_VOICE_STUDIO=1 tests an installed Studio pack.
// Supply previously verified local model directories.
// No fake speech IPC. The microphone input is a synthesized message over a Web Audio stream.
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DATA_DIR, check, finish, launch, sleep, t } from './lib.mjs'

const fixture = process.env.ORGAI_VOICE_MODEL_FIXTURE
if (!fixture || !existsSync(join(fixture, '.verified-models')) || process.env.E2E_DATA_DIR) {
  throw Error('Set ORGAI_VOICE_MODEL_FIXTURE to an existing development voice-models-v1 folder and use a fresh test profile.')
}
process.env.ORGAI_MOCK = '1'
const pocket = resolve(fixture, '..', 'voice-pocket-v1')
const natural = process.env.ORGAI_VOICE_NATURAL_FIXTURE
const requireStudio = process.env.ORGAI_VOICE_STUDIO === '1'
// Optional short public non-speech recording. Only disposable test inputs are used.
const background = process.env.ORGAI_VOICE_BACKGROUND ? readFileSync(process.env.ORGAI_VOICE_BACKGROUND).toString('base64') : ''
for (const [source, name] of [[fixture, 'voice-models-v1'], [natural, 'voice-natural-v1'],
  [!natural && existsSync(join(pocket, '.verified-models')) && pocket, 'voice-pocket-v1']]) {
  if (source) cpSync(source, join(DATA_DIR, 'data', 'voice', name), { recursive: true, force: false, errorOnExist: true })
}
const { app, page, shot } = await launch({ shotPrefix: 'voice-loopback', fakeMedia: true })
page.setDefaultTimeout(t(45000))
const voice = id => page.getByTestId('voice-' + id)
const phase = id => page.locator('[data-testid="voice-turn"][data-phase="' + id + '"]')
try {
  await app.evaluate(({ BrowserWindow, Menu }) => {
    BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true)
    Menu.getApplicationMenu().getMenuItemById('ask-about-orgai').click()
  })
  const field = page.locator('[data-testid=assistant-start-quick] .composer textarea')
  await field.waitFor()
  const state = await page.evaluate(() => window.orgai.voice.status())
  if (state.phase !== 'ready') throw Error('The existing voice fixture did not pass the desktop integrity checks')
  const studio = state.speakers.some(s => s.id === 400)
  if (natural && !studio && !state.speakers.some(s => s.id === 324)) throw Error('The neural voice fixture did not pass verification')
  if (studio || natural) check(state.speakers.length === 6, 'A single six-voice menu is available')
  if (existsSync(join(fixture, 'silero-vad', 'silero_vad.onnx'))) {
    check(state.activityDetection === true, 'The verified local speech detector is available')
  }
  if (requireStudio && !studio) throw new Error('The local Studio pack is not installed')
  const speaker = studio ? 400 : natural ? 324 : state.speakers.find(s => s.id === 110)?.id ?? 9
  const seconds = await page.evaluate(async ({ speaker, background }) => {
    // Hidden CI windows never have OS focus. Only this disposable mock window is simulated.
    document.hasFocus = () => true
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    localStorage.setItem('orgai.voice', JSON.stringify({ speaker, speed: 1, delivery: 'expressive', pauseMs: 800, greeting: false }))
    const context = new AudioContext()
    const signal = context.createMediaStreamDestination()
    const create = async text => {
      const { samples, sampleRate } = await window.orgai.voice.speak({ speaker: speaker >= 300 ? 303 : 3, text, speed: 1 })
      const buffer = context.createBuffer(1, samples.length, sampleRate)
      buffer.copyToChannel(new Float32Array(samples), 0)
      return buffer
    }
    const ambient = background && await context.decodeAudioData(Uint8Array.from(atob(background), c => c.charCodeAt(0)).buffer)
    const nearby = background && await create('Please send the report to the team.')
    const question = await create((background ? (speaker === 400 ? 'Aiden, ' : 'Daniel, ') : '') + 'Please check the latest changes and tell me what you find.')
    const interruption = await create('Wait a moment. Please check the second file instead.')
    const clarification = await create('Please check the second file instead.')
    const recap = !background && await create('Can you catch me up?')
    window.syntheticSpeech = async (which) => {
      await context.resume()
      const source = context.createBufferSource()
      if (which === 'fan') {
        source.buffer = ambient
        source.loop = true
        const volume = context.createGain()
        const pcm = ambient.getChannelData(0)
        const rms = Math.sqrt(pcm.reduce((sum, x) => sum + x * x, 0) / pcm.length)
        volume.gain.value = .04 / rms
        source.connect(volume).connect(signal)
        source.start()
        source.stop(context.currentTime + 3)
      } else {
        source.buffer = which === 'question' ? question : which === 'recap' ? recap : which === 'clarify' ? clarification : which === 'nearby' ? nearby : interruption
        source.connect(signal)
        source.start()
      }
    }
    if (background) {
      navigator.mediaDevices.enumerateDevices = async () => [
        { kind: 'audioinput', deviceId: 'fixture-headset', label: 'Test headset' }
      ]
    }
    navigator.mediaDevices.getUserMedia = async options => {
      if (background && options.audio.deviceId?.exact !== 'fixture-headset') throw Error('Unexpected microphone')
      if (options.video !== false || !options.audio.noiseSuppression || !options.audio.echoCancellation) throw Error('Unexpected capture request')
      window.loopbackTrack = signal.stream.getAudioTracks()[0]
      return signal.stream
    }
    const sample = AnalyserNode.prototype.getFloatTimeDomainData
    window.loopbackMeasure = { mic: 0, reply: 0 }
    window.scheduled = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.context !== context && this.buffer?.sampleRate === 24000) {
        window.scheduled.push({ at: args[0] ?? 0, duration: this.buffer.duration, queuedAt: this.context.currentTime })
      }
      return start.apply(this, args)
    }
    AnalyserNode.prototype.getFloatTimeDomainData = function (data) {
      sample.call(this, data)
      const side = this.context.sampleRate === 16000 ? 'mic' : 'reply'
      window.loopbackMeasure[side] = Math.max(window.loopbackMeasure[side], Math.max(...data))
    }
    return [question.duration, interruption.duration]
  }, { speaker, background })
  console.log('Synthetic prompt durations', seconds, 'reply speaker', speaker)
  await field.fill('Review the current plan [mock:model-switch]')
  await field.press('Enter')
  await voice('conversation').waitFor()
  const runId = await page.getByTestId('chat-thread').getAttribute('data-run')
  const turns = () => page.evaluate(async id => (await window.orgai.runs.get(id)).transcript
    .filter(e => e.agentId === 'root' && e.block.kind === 'user' && !e.source).map(e => e.block.text), runId)
  await page.waitForFunction(async id => (await window.orgai.runs.get(id)).summary.status === 'idle', runId)
  const count = (await turns()).length
  await voice('conversation').click()
  if (studio) {
    const before = performance.now()
    await voice('canvas-settings').click()
    await voice('studio-state').waitFor()
    check(await voice('speaker-name').innerText() === 'Aiden', 'A saved Studio voice is selected')
    await shot('studio')
    await voice('speaker').click()
    await voice('option-400').waitFor()
    check(await voice('speaker-list').getByRole('option').count() === 6, 'The picker presents only the six active voices')
    for (const [gender, british] of [['Male', 'Daniel'], ['Female', 'Isabella']]) {
      const group = voice('speaker-list').getByRole('group', { name: gender + ' voices', exact: true })
      const uk = group.getByRole('option').filter({ hasText: 'British' })
      check(await group.getByRole('option').count() === 3 && await uk.count() === 1 && (await uk.innerText()).includes(british),
        gender + ' group includes three voices with ' + british + ' as its British speaker')
    }
    await shot('six-voices')
    await page.keyboard.press('Escape')
    await voice('speaker-list').waitFor({ state: 'hidden' })
    await page.getByText('Long reply', { exact: true }).click()
    const example = await voice('long-sample').inputValue()
    check(example.length > 400 && example.split('\n\n').length === 3, 'The longer sample spans multiple paragraphs')
    await page.getByText('Short sample', { exact: true }).click()
    check(await voice('studio-startup').inputValue() === 'run', 'Studio prepares once on entry to New run by default')
    await voice('studio-startup').selectOption('app')
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('orgai.voice')).prepareStudio === true && !window.loopbackTrack),
      'Keeping Studio warm is an explicit output-only preference')
    await voice('studio-startup').selectOption('voice')
    check(await page.evaluate(() => {
      const prefs = JSON.parse(localStorage.getItem('orgai.voice'))
      return !prefs.prepareStudio && !prefs.preloadNewRun && !window.loopbackTrack
    }), 'On-demand mode turns off both early starts')
    await voice('studio-startup').selectOption('run')
    await voice('preview').click()
    await page.waitForFunction(() => window.scheduled.length > 0)
    check(await page.evaluate(() => !window.loopbackTrack), 'The prepared preview starts with the microphone off')
    await voice('preview').click()
    await voice('nav-conversation').click()
    await voice('noise-filter').waitFor()
    await voice('require-address').click()
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('orgai.voice')).requireAddress === true),
      'Shared-space addressing is opt-in and persists')
    await shot('listening-options')
    await voice('require-address').click()
    await voice('nav-sound').click()
    await page.locator('[data-testid="voice-studio-state"][data-state="ready"]').waitFor({ timeout: t(125000) })
    console.log('Studio ready after opening the canvas, ms', Math.round(performance.now() - before))
    await page.getByText('Long reply', { exact: true }).click()
    await page.evaluate(() => { window.scheduled = [] })
    await voice('preview').click()
    await page.waitForFunction(() => window.scheduled.length >= 3)
    await shot('long-voice')
    await voice('preview').filter({ hasText: 'Preview voice' }).waitFor({ timeout: t(65000) })
    const seconds = await page.evaluate(() => window.scheduled.reduce((sum, frame) => sum + frame.duration, 0))
    check(seconds > 15 && seconds < 55 && !await page.evaluate(() => !!window.loopbackTrack),
      'A long reply plays from start to finish without opening the microphone', seconds)
    await voice('settings-done').click()
    await page.evaluate(() => { window.scheduled = []; window.loopbackMeasure.reply = 0 })
  }
  if (background) {
    if (!state.activityDetection) throw Error('This test requires the detector fixture')
    await voice('canvas-settings').click()
    await voice('nav-conversation').click()
    await voice('input-device').selectOption('fixture-headset')
    await voice('require-address').click()
    await voice('settings-done').click()
    check(await page.evaluate(() => !window.loopbackTrack), 'Picking an input does not activate it')
  }
  await voice('turn-start').click()
  await phase('listening').waitFor()
  if (!background) {
    await page.evaluate(() => window.syntheticSpeech('recap'))
    await phase('hearing').waitFor()
    await phase('speaking').filter({ hasText: 'Run update' }).waitFor()
    check((await turns()).length === count, 'Real Whisper catch-up plays the latest answer locally without a new turn')
    await voice('skip').click()
    await phase('listening').waitFor()
    await sleep(1300)
    await page.evaluate(() => { window.scheduled = []; window.loopbackMeasure.reply = 0 })
  }
  if (background) {
    await page.evaluate(() => {
      window.falseStarts = 0
      const panel = document.querySelector('[data-testid=voice-turn]')
      new MutationObserver(() => { if (panel.dataset.phase === 'hearing') window.falseStarts++ })
        .observe(panel, { attributes: true, attributeFilter: ['data-phase'] })
      return window.syntheticSpeech('fan')
    })
    await sleep(4200)
    const fan = await page.evaluate(() => ({ starts: window.falseStarts, peak: window.loopbackMeasure.mic }))
    console.log('Fan-only observation', fan)
    check(fan.starts === 0 && fan.peak > .01 &&
      (await turns()).length === count, 'A sustained fan moves the microphone meter without starting a turn')
    await page.evaluate(() => window.syntheticSpeech('nearby'))
    await phase('hearing').waitFor()
    await phase('listening').waitFor()
    check((await turns()).length === count, 'An unaddressed request from another voice is discarded locally')
    await sleep(400)
  }
  await page.evaluate(() => window.syntheticSpeech('question'))
  await phase('hearing').waitFor()
  await shot('hearing')
  await phase('speaking').waitFor()
  await page.waitForFunction(() => window.loopbackMeasure.reply > 0.005)
  const first = await turns()
  check(first.length === count + 1 && /check.*changes/i.test(first.at(-1)), 'Whisper delivered one recognized message to the active mock run', first.at(-1))
  console.log('First transcription', first.at(-1), 'meter peaks', await page.evaluate(() => window.loopbackMeasure))
  await shot('speaking')
  check(await page.evaluate(() => window.loopbackMeasure.mic > 0.005 && window.loopbackMeasure.reply > 0.005),
    'The real local speech paths drive both sides of the canvas')
  if (studio) {
    await page.waitForFunction(() => window.scheduled.length >= 3)
    const frames = await page.evaluate(() => window.scheduled)
    console.log('First Studio packets', frames.slice(0, 3))
    check(frames[0].duration <= .48 && frames.slice(1, 3).every((frame, i) =>
      Math.abs(frame.at - (frames[i].at + frames[i].duration)) < .001),
    'Studio starts with streamed audio and queues contiguous output')
  }
  if (background) {
    check(!/aid[ea]n|daniel|send the report/i.test(first.at(-1)), 'Only the addressed instruction reaches the run')
  } else {
    await page.evaluate(() => window.syntheticSpeech('interrupt'))
    await phase('hearing').waitFor({ timeout: t(3500) })
    check(!await voice('skip').count(), 'Sustained speech cuts off actual synthesized playback')
    await phase('speaking').waitFor()
    const uncertain = await voice('turn').getAttribute('data-clarifying') === 'true'
    if (uncertain) {
      check((await turns()).length === count + 1, 'Unclear speech produces only a local question')
      await phase('clarifying').waitFor()
      await sleep(400)
      await page.evaluate(() => window.syntheticSpeech('clarify'))
      await phase('hearing').waitFor()
      await phase('speaking').waitFor()
    }
    const follow = await turns()
    console.log('Interrupt transcription', follow.at(-1))
    check(follow.length === count + 2 && (uncertain ? /^please check the second file/i : /wait.*second file/i).test(follow.at(-1)),
      'One complete spoken follow-up stays on the same run', follow.at(-1))
  }
  await voice('skip').click()
  await phase('listening').waitFor()
  // Send a real card event to Chat while using the actual recognizer,
  // activity detector and playback engine. The input track is synthetic.
  const push = event => app.evaluate(({ BrowserWindow }, event) =>
    BrowserWindow.getAllWindows()[0].webContents.send('runs:event', event), event)
  const beforeCard = (await turns()).length
  await page.evaluate(() => { window.cardTrack = window.loopbackTrack })
  await push({ type: 'permission.request', runId, request: {
    id: 'p_audio', runId, agentId: 'root', toolName: 'Read', input: { file_path: 'private.txt' },
    summary: 'Read a document', createdAt: Date.now()
  } })
  await phase('speaking').filter({ hasText: /need your approval/i }).waitFor()
  await phase('decision').waitFor()
  await sleep(450)
  await page.evaluate(() => window.syntheticSpeech('question'))
  await phase('hearing').waitFor()
  await phase('decision').waitFor()
  check((await turns()).length === beforeCard, 'Even a complete spoken request stays local while Chat waits for a decision')
  await push({ type: 'permission.resolved', runId, requestId: 'p_audio', cancelled: true })
  await phase('listening').waitFor()
  await page.evaluate(() => window.syntheticSpeech('question'))
  await phase('hearing').waitFor()
  await phase('speaking').waitFor()
  const resumed = await turns()
  check(resumed.length === beforeCard + 1 && /check.*changes/i.test(resumed.at(-1)) &&
    await page.evaluate(() => window.cardTrack === window.loopbackTrack && window.cardTrack.readyState === 'live'),
  'The next request after a card goes to Chat once, on the original microphone')
  await page.keyboard.press('Escape')
  await voice('turn').waitFor({ state: 'hidden' })
  await sleep(120)
  check(await page.evaluate(() => window.loopbackTrack.readyState === 'ended'), 'Escape releases the audio source')
} catch (err) {
  console.log('Displayed error or caption',await page.locator('.voice-caption,.ui-banner,.voice-engine').allTextContents().catch(() => []))
  await shot('failure').catch(() => {})
  throw err
} finally {
  await app.close()
}
finish('voice-loopback')
