// Token-free. Never open a physical microphone, fetch models or send to a live provider.
import { cpSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR, check, finish, launch, setThemeAndWait, setWindowSize, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
const fixture = process.env.ORGAI_VOICE_MODEL_FIXTURE
if (fixture) {
  if (process.env.E2E_DATA_DIR) throw Error('Use a fresh temporary app for the native fixture')
  cpSync(fixture, join(DATA_DIR, 'data', 'voice', 'voice-models-v1'), { recursive: true, force: false, errorOnExist: true })
}
const { app, page, shot } = await launch({ shotPrefix: 'voice', fakeMedia: true })
const by = id => page.getByTestId('voice-' + id)
const field = page.locator('[data-testid=assistant-start-quick] .composer textarea')
page.setDefaultTimeout(t(15000))
try {
  const initial = await page.evaluate(() => window.orgai.voice.status())
  if (fixture) {
    check(initial.phase === 'ready', 'Electron found the installed models')
    const result = await page.evaluate(async () => {
      const audio = await window.orgai.voice.speak({ text: 'Hello world. This is a local speech test.', speaker: 0, speed: 1 })
      const pcm = new Float32Array(Math.floor(audio.samples.length * 2 / 3))
      for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-1, Math.min(1, audio.samples[Math.floor(i * 1.5)]))
      return window.orgai.voice.transcribe(pcm)
    })
    check(/hello world/i.test(result), 'Real offline speech round trip through the Electron bridge', result)
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('ask-about-orgai').click())
    await field.waitFor()
    const refused = video => page.evaluate(async video => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video })
        stream.getTracks().forEach(track => track.stop())
        return false
      } catch { return true }
    }, video)
    check(await page.evaluate(() => window.orgai.voice.arm().then(() => false, () => true)), 'Programmatic arming refused')
    check(await refused(false) && await refused(true), 'Unarmed microphone and camera requests denied')
    await by('dictate').press('Enter')
    await page.getByRole('button', { name: 'Stop recording', exact: true }).waitFor()
    check(await refused(false), 'The fake microphone grant is single-use')
    await by('dictation-cancel').click()
    await page.evaluate(() => window.orgai.voice.remove())
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await page.getByRole('button', { name: 'Set up voice dictation' }).waitFor()
  } else check(initial.phase === 'missing', 'Fresh app has the native runtime and no voice packs')
  await app.evaluate(({ ipcMain, Menu }) => {
    const state = { phase: 'missing', downloadBytes: 1000, progress: 0, speakers: [{ id: 0, name: 'A' }, { id: 1, name: 'B' }, { id: 9, name: 'George' }] }
    const calls = globalThis.voiceTest = { spoken: [], recordings: 0 }
    const mock = (operation, fn) => {
      ipcMain.removeHandler('voice:' + operation)
      ipcMain.handle('voice:' + operation, fn)
    }
    mock('arm', () => {})
    mock('status', () => state)
    mock('install', () => { state.phase = 'ready'; state.progress = 1 })
    mock('remove', async () => {
      await new Promise(resolve => { globalThis.completeVoiceRemoval = resolve })
      state.phase = 'missing'
      state.progress = 0
    })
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
    window.voiceOscillator = oscillator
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
  await by('dictate').press('Enter')
  await by('install').press('Enter')
  await by('speaker').waitFor()
  if (process.env.ORGAI_VOICE_LAYOUT === '1') {
    for (const [width, height] of [[1024, 640], [1600, 1000]]) {
      for (const theme of ['light', 'dark']) {
        await setWindowSize(app, page, width, height)
        await setThemeAndWait(page, theme)
        await by('speaker').focus()
        await page.keyboard.press('Tab')
        check(await by('speed').evaluate(el => el === document.activeElement), 'Keyboard reaches speed from speaker')
        const size = await by('preview').evaluate(el => {
          const rect = el.getBoundingClientRect()
          return [innerWidth, innerHeight, rect.bottom <= innerHeight && rect.right <= innerWidth]
        })
        check(size[2], 'Preview fits ' + theme + ' ' + size.slice(0, 2).join('x'))
        await shot('setup-' + theme + '-' + width)
      }
    }
  }
  await by('british-assistant').click()
  check(await by('speaker').inputValue() === '9' && await by('speed').inputValue() === '0.9', 'British assistant selects George and measured speed')
  await by('live').click()
  await page.keyboard.press('Escape')
  await by('setup').click()
  check(await by('live').getAttribute('aria-checked') === 'false', 'Live switch survives reopening')
  await by('live').click()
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
  check(await app.evaluate(() => globalThis.voiceTest.recordings === 0), 'Cancelled early capture did not transcribe')
  await by('live-preview').filter({ hasText: 'dictated words' }).waitFor()
  check(await field.inputValue() === 'Keep this', 'Provisional speech is visible before Stop without replacing typed text')
  await page.evaluate(() => window.voiceOscillator.stop())
  await page.waitForFunction(() => document.querySelector('[data-testid=assistant-start-quick] textarea')?.value.includes('dictated words'))
  check(await page.evaluate(() => window.voiceTrack.readyState === 'live'), 'A pause commits text while listening continues')
  await by('dictate').click()
  await by('dictation-cancel').waitFor({ state: 'hidden' })
  check((await field.inputValue()).includes('Keep this') && await page.evaluate(() => window.voiceTrack.readyState === 'ended'),
    'Dictation releases mic and stays in editable draft until explicitly sent')
  await field.press('Enter')
  const read = by('read-aloud').first()
  await read.click()
  await sleep(400)
  const calls = await app.evaluate(() => globalThis.voiceTest)
  check(calls.recordings >= 2 && calls.spoken.length >= 2 && calls.spoken.every(s => s.speaker === 1 && s.speed === 0.7),
    'Preview and reply use selected voice and rate, cancelled capture never transcribes')
  check(/stop/i.test(await read.getAttribute('aria-label')), 'Reply playback can be stopped')
  await read.click()
  await by('setup').click()
  await by('remove').press('Enter')
  await page.getByText('Removing voice models…').waitFor()
  await page.keyboard.press('Escape')
  await app.evaluate(() => globalThis.completeVoiceRemoval())
  await page.getByRole('button', { name: 'Set up voice dictation' }).waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'voice-dictate')
  check(true, 'Closing after removal returns focus to the microphone')
} finally {
  await app.close()
}
finish('voice')
