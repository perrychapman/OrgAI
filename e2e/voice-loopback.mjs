// Optional, offline-only CPU walkthrough. Supply previously verified local model directories.
// No fake speech IPC. The microphone input is a synthesized message over a Web Audio stream.
import { cpSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DATA_DIR, check, finish, launch, sleep, t } from './lib.mjs'

const fixture = process.env.ORGAI_VOICE_MODEL_FIXTURE
if (!fixture || !existsSync(join(fixture, '.verified-models')) || process.env.E2E_DATA_DIR) {
  throw Error('Set ORGAI_VOICE_MODEL_FIXTURE to an existing development voice-models-v1 folder and use a fresh test profile.')
}
process.env.ORGAI_MOCK = '1'
const pocket = resolve(fixture, '..', 'voice-pocket-v1')
const natural = process.env.ORGAI_VOICE_NATURAL_FIXTURE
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
  if (natural && !state.speakers.some(s => s.id === 324)) throw Error('The neural voice fixture did not pass verification')
  const speaker = natural ? 324 : state.speakers.find(s => s.id === 110)?.id ?? 9
  const seconds = await page.evaluate(async speaker => {
    // Hidden CI windows never have OS focus. Only this disposable mock window is simulated.
    document.hasFocus = () => true
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    localStorage.setItem('orgai.voice', JSON.stringify({ speaker, speed: 1, delivery: 'expressive', pauseMs: 800, greeting: false }))
    const context = new AudioContext()
    const signal = context.createMediaStreamDestination()
    const create = async text => {
      const { samples, sampleRate } = await window.orgai.voice.speak({ speaker: speaker === 324 ? 303 : 3, text, speed: 1 })
      const buffer = context.createBuffer(1, samples.length, sampleRate)
      buffer.copyToChannel(new Float32Array(samples), 0)
      return buffer
    }
    const question = await create('Please check the latest changes and tell me what you find.')
    const interruption = await create('Wait a moment. Please check the second file instead.')
    const clarification = await create('Please check the second file instead.')
    window.syntheticSpeech = async (which) => {
      await context.resume()
      const source = context.createBufferSource()
      source.buffer = which === 'question' ? question : which === 'clarify' ? clarification : interruption
      source.connect(signal)
      source.start()
    }
    navigator.mediaDevices.getUserMedia = async options => {
      if (options.video !== false || !options.audio.noiseSuppression || !options.audio.echoCancellation) throw Error('Unexpected capture request')
      window.loopbackTrack = signal.stream.getAudioTracks()[0]
      return signal.stream
    }
    const sample = AnalyserNode.prototype.getFloatTimeDomainData
    window.loopbackMeasure = { mic: 0, reply: 0 }
    AnalyserNode.prototype.getFloatTimeDomainData = function (data) {
      sample.call(this, data)
      const side = this.context.sampleRate === 16000 ? 'mic' : 'reply'
      window.loopbackMeasure[side] = Math.max(window.loopbackMeasure[side], Math.max(...data))
    }
    return [question.duration, interruption.duration]
  }, speaker)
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
  await voice('turn-start').click()
  await phase('listening').waitFor()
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
  await voice('skip').click()
  await phase('listening').waitFor()
  await page.keyboard.press('Escape')
  await voice('turn').waitFor({ state: 'hidden' })
  await sleep(120)
  check(await page.evaluate(() => window.loopbackTrack.readyState === 'ended'), 'Escape releases the audio source')
} catch (err) {
  await shot('failure').catch(() => {})
  throw err
} finally {
  await app.close()
}
finish('voice-loopback')
