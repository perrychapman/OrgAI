// Token-free. Never open a physical microphone, fetch models or send to a live provider.
import { check, finish, launch, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const { app, page } = await launch({ shotPrefix: 'voice' })
const by = id => page.getByTestId('voice-' + id)
const field = page.locator('[data-testid=assistant-start-quick] .composer textarea')
page.setDefaultTimeout(t(15000))
try {
  const initial = await page.evaluate(() => window.orgai.voice.status())
  check(['missing', 'unsupported'].includes(initial.phase), 'Fresh app has no voice packs')
  await app.evaluate(({ ipcMain, Menu }) => {
    const state = { phase: 'missing', downloadBytes: 1000, progress: 0, speakers: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }] }
    const calls = globalThis.voiceTest = { spoken: [], recordings: 0 }
    const mock = (operation, fn) => {
      ipcMain.removeHandler('voice:' + operation)
      ipcMain.handle('voice:' + operation, fn)
    }
    mock('status', () => state)
    mock('install', () => { state.phase = 'ready'; state.progress = 1 })
    mock('remove', () => { state.phase = 'missing'; state.progress = 0 })
    mock('transcribe', (_, samples) => {
      if (!(samples instanceof Float32Array) || samples.length < 1000 || samples.length > 480000) throw Error('Bad PCM')
      calls.recordings++
      return 'dictated words'
    })
    mock('speak', (_, request) => {
      calls.spoken.push(request)
      return { samples: new Float32Array(16000 * 5), sampleRate: 16000 }
    })
    Menu.getApplicationMenu().getMenuItemById('ask-about-orgai').click()
  })
  await field.waitFor()
  await page.evaluate(() => {
    window.denyVoice = true
    const ctx = new AudioContext()
    const oscillator = ctx.createOscillator()
    oscillator.start()
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (!constraints.audio || constraints.video) throw Error('Expected audio only')
      if (window.denyVoice) throw new DOMException('Denied', 'NotAllowedError')
      await ctx.resume()
      const destination = ctx.createMediaStreamDestination()
      oscillator.connect(destination)
      window.voiceTrack = destination.stream.getAudioTracks()[0]
      return destination.stream
    }
  })
  await by('dictate').click()
  await by('install').click()
  await by('speaker').waitFor()
  await by('speaker').selectOption({ index: 1 })
  await by('speed').press('Home')
  await by('volume').press('End')
  await by('volume').press('ArrowLeft')
  await by('preview').click()
  await sleep(300)
  await page.keyboard.press('Escape')
  await by('setup').click()
  check(await by('speaker').inputValue() === '1' && await by('speed').inputValue() === '0.7' &&
    await by('volume').inputValue() === '95', 'Speaker, speed and volume survive reopening settings')
  await page.keyboard.press('Escape')
  await field.fill('Keep this')
  await by('dictate').click()
  await sleep(350)
  check(await field.inputValue() === 'Keep this' && !(await by('dictation-cancel').isVisible()), 'Denied capture preserves draft')
  await page.evaluate(() => { window.denyVoice = false })
  await by('dictate').click()
  await by('dictation-cancel').click()
  await page.waitForFunction(() => window.voiceTrack?.readyState === 'ended')
  check(await field.inputValue() === 'Keep this', 'Cancel releases mic and preserves draft')
  await by('dictate').click()
  await by('dictation-cancel').waitFor()
  await sleep(1200)
  await by('dictate').click()
  await page.waitForFunction(() => document.querySelector('[data-testid=assistant-start-quick] textarea')?.value.includes('dictated words'))
  check((await field.inputValue()).includes('Keep this') && await page.evaluate(() => window.voiceTrack.readyState === 'ended'),
    'Dictation releases mic and stays in editable draft until explicitly sent')
  await field.press('Enter')
  const read = by('read-aloud').first()
  await read.click()
  await sleep(400)
  const calls = await app.evaluate(() => globalThis.voiceTest)
  check(calls.recordings === 1 && calls.spoken.length >= 2 && calls.spoken.every(s => s.speaker === 1 && s.speed === 0.7),
    'Preview and reply use selected voice and rate, cancelled capture never transcribes')
  check(/stop/i.test(await read.getAttribute('aria-label')), 'Reply playback can be stopped')
  await read.click()
} finally {
  await app.close()
}
finish('voice')
