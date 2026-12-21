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
    if (process.env.ORGAI_VOICE_POCKET_FIXTURE === '1') {
      await page.evaluate(() => window.orgai.voice.install('pocket'))
      const result = await page.evaluate(async () => {
        const audio = await window.orgai.voice.speak({ text: 'Good evening. Shall we go through the results together?', speaker: 110, speed: 1 })
        return window.orgai.voice.transcribe(audio.samples.filter((_, i) => i % 3 !== 2))
      })
      check(/evening|results|together/i.test(result), 'Verified Pocket TTS download and speech round trip', result)
    }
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
  await app.evaluate(({ ipcMain, Menu, BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true)
    const state = { phase: 'missing', downloadBytes: 1000, pocketBytes: 98337865, progress: 0, speakers: [{ id: 0, name: 'A' }, { id: 101, name: 'B' }, { id: 9, name: 'George' }] }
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
      return calls.nextWords ?? 'dictated words'
    })
    mock('speak', (_, request) => {
      calls.spoken.push(request)
      return { samples: Float32Array.from({ length: 16000 * 5 }, (_, i) => Math.sin(i * 0.1) * 0.08), sampleRate: 16000 }
    })
    Menu.getApplicationMenu().getMenuItemById('ask-about-orgai').click()
  })
  await field.waitFor()
  const fakeMic = deny => {
    window.denyVoice = deny
    const ctx = new AudioContext()
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (!constraints.audio?.noiseSuppression || !constraints.audio.echoCancellation || constraints.video) throw Error('Expected noise and echo suppression')
      if (window.denyVoice) throw new DOMException('Denied', 'NotAllowedError')
      await ctx.resume()
      const destination = ctx.createMediaStreamDestination()
      window.resumeSpeech = () => {
        const more = ctx.createOscillator()
        more.connect(destination)
        more.start()
        window.voiceOscillator = more
      }
      const tone = ctx.createOscillator()
      tone.start()
      tone.connect(destination)
      window.voiceOscillator = tone
      window.voiceTrack = destination.stream.getAudioTracks()[0]
      return destination.stream
    }
  }
  await page.evaluate(fakeMic, true)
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
        check(await by('preview').evaluate(el => el === document.activeElement), 'Keyboard reaches preview from speaker')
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
  await by('delivery').getByText('Steady',{exact:true}).click()
  check(await by('speaker-name').innerText() === 'George' && await by('speed').inputValue() === '0.9', 'British assistant selects George and measured speed')
  await by('nav-conversation').click()
  await by('pause').selectOption('800')
  await by('live').click()
  await page.keyboard.press('Escape')
  await by('setup').click()
  await by('nav-conversation').click()
  check(await by('live').getAttribute('aria-checked') === 'false', 'Live switch survives reopening')
  check(await by('pause').inputValue() === '800', 'Conversation preferences survive reopening')
  await by('live').click()
  await by('nav-sound').click()
  check(await by('delivery').locator('input:checked').inputValue()==='steady','Delivery setting survives reopening')
  await by('delivery').getByText('Conversational',{exact:true}).click()
  await by('speaker').click()
  await by('option-101').click()
  await by('speed').press('Home')
  await by('volume').press('End')
  await by('volume').press('ArrowLeft')
  await by('preview').click()
  await sleep(300)
  await page.keyboard.press('Escape')
  await by('setup').click()
  check(await by('speaker-name').innerText() === 'B' && await by('speed').inputValue() === '0.7' &&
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
  check(calls.recordings >= 2 && calls.spoken.length >= 2 && calls.spoken.every(s => s.speaker === 101 && s.speed >= 0.7 && s.speed < 0.74),
    'Preview and reply use selected voice and rate, cancelled capture never transcribes')
  check(/stop/i.test(await read.getAttribute('aria-label')), 'Reply playback can be stopped')
  await read.click()
  // Hidden Electron tests have no OS focus. Simulate a focused conversation for this turn.
  await page.evaluate(() => {
    document.hasFocus = () => true
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  })
  await page.evaluate(() => {
    const create = AudioContext.prototype.createMediaElementSource
    AudioContext.prototype.createMediaElementSource = function (element) {
      window.replyPlayer = element
      window.replyContext = this
      return create.call(this, element)
    }
  })
  await by('conversation').press('Enter')
  await shot('consent')
  await by('turn-start').press('Enter')
  await sleep(300)
  await shot('started')
  await by('turn').filter({ hasText: 'Listening' }).waitFor()
  await by('turn').filter({ hasText: 'dictated words' }).waitFor()
  await shot('listening')
  if (process.env.ORGAI_VOICE_LAYOUT === '1') {
    await setWindowSize(app, page, 1024, 640)
    await setThemeAndWait(page, 'light')
    await shot('listening-small')
  }
  await page.evaluate(() => window.voiceOscillator.stop())
  await sleep(2400)
  await shot('reply')
  await by('skip').waitFor()
  check(await page.evaluate(() => window.voiceTrack.enabled), 'Microphone stays on for hands-free interruption')
  await app.evaluate(() => { globalThis.voiceTest.nextWords = 'Wait, go back to yesterday' })
  await sleep(350)
  await page.evaluate(() => window.resumeSpeech())
  await by('skip').waitFor({ state: 'hidden' })
  await by('turn').filter({ hasText: 'Wait, go back to yesterday' }).waitFor()
  await page.evaluate(() => window.voiceOscillator.stop())
  await by('skip').waitFor()
  check(await page.locator('.entry.user').filter({ hasText: 'Wait, go back to yesterday' }).count() === 1,
    'Speaking interrupts playback and sends exactly one follow-up without a button')
  // A brief speaker reflection dies away while playback is suspended.
  await sleep(300)
  const sentCount = await page.locator('.entry.user').count()
  await page.evaluate(() => {
    window.resumeSpeech()
    window.voiceOscillator.stop(window.voiceOscillator.context.currentTime + 0.16)
  })
  await page.waitForFunction(() => window.replyContext?.state === 'suspended' && window.replyPlayer.paused)
  const pausedAt = await page.evaluate(() => window.replyPlayer.currentTime)
  await page.waitForFunction(time => window.replyContext.state === 'running' && window.replyPlayer.currentTime > time + 0.1, pausedAt)
  check(await by('skip').isVisible() && await page.locator('.entry.user').count() === sentCount,
    'Brief playback reflection resumes the reply without a turn')
  await app.evaluate(() => { globalThis.voiceTest.nextWords = 'dictated words' })
  await by('skip').click()
  await by('turn').filter({ hasText: 'Listening' }).waitFor()
  check(await page.evaluate(() => window.voiceTrack.enabled), 'Conversation returns to listening')
  await app.evaluate(() => { globalThis.voiceTest.nextWords = 'Please repeat the first point' })
  await sleep(350)
  await page.evaluate(() => window.resumeSpeech())
  await by('turn').filter({ hasText: 'Please repeat the first point' }).waitFor()
  await page.evaluate(() => window.voiceOscillator.stop())
  await by('skip').waitFor()
  await sleep(350)
  const beforeEcho = await page.locator('.entry.user').count()
  await app.evaluate(() => { globalThis.voiceTest.nextWords = 'Mock reply to: Please repeat the first point' })
  await page.evaluate(() => window.resumeSpeech())
  // The stage now captions both sides. Wait for the mic's words, not the identical playback caption.
  await page.locator('[data-testid=voice-turn][data-phase=hearing]').filter({ hasText: 'Mock reply to:' }).waitFor()
  await page.evaluate(() => window.voiceOscillator.stop())
  await page.locator('[data-testid=voice-turn][data-clarifying=true][data-phase=speaking]').waitFor()
  const draft = page.locator('.composer textarea:visible').last()
  check(await draft.inputValue() === '' && await page.locator('.entry.user').count() === beforeEcho &&
    await page.evaluate(() => window.voiceTrack.readyState === 'live'), 'Speaker overlap gets a local verbal question on the same mic without writing a draft')
  await page.locator('[data-testid=voice-turn][data-phase=clarifying]').waitFor()
  await sleep(370)
  await app.evaluate(() => { globalThis.voiceTest.nextWords = 'Never mind.' })
  await page.evaluate(() => window.resumeSpeech())
  await page.locator('[data-testid=voice-turn][data-phase=hearing]').filter({ hasText: 'Never mind.' }).waitFor()
  await page.evaluate(() => window.voiceOscillator.stop())
  await page.locator('[data-testid=voice-turn]:not([data-clarifying])').waitFor()
  check(await draft.inputValue() === '' && await page.locator('.entry.user').count() === beforeEcho, 'Spoken dismissal sends nothing to the provider')
  await by('turn-stop').click()
  await page.waitForFunction(() => window.voiceTrack.readyState === 'ended')
  await app.evaluate(() => { globalThis.voiceTest.nextWords = 'dictated words' })
  await by('setup').click()
  await by('remove').press('Enter')
  await page.getByText('Removing voice models…').waitFor()
  await page.keyboard.press('Escape')
  await app.evaluate(() => globalThis.completeVoiceRemoval())
  await page.getByRole('button', { name: 'Set up voice dictation' }).waitFor()
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'voice-dictate')
  check(true, 'Closing after removal returns focus to the microphone')
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('voice:status')
    ipcMain.handle('voice:status', () => ({
      phase: 'ready', progress: 1, downloadBytes: 0, bundled: true,
      speakers: [{ id: 200, name: 'Arthur · British' }, { id: 201, name: 'Ivy · British' }]
    }))
  })
  await page.evaluate(() => {
    localStorage.removeItem('orgai.voice')
  })
  // A packaged launch starts with a fresh renderer and no previous voice session.
  await page.reload()
  await page.waitForSelector('#sidebar')
  await sleep(350)
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().getMenuItemById('ask-about-orgai').click())
  await sleep(350)
  await shot('restart')
  await field.waitFor()
  await by('setup').waitFor()
  await shot('built-in')
  await by('setup').press('Enter')
  await by('speaker').waitFor()
  check(await by('speaker-name').innerText() === 'Arthur' && await by('speed').inputValue() === '1',
    'Built-in voice starts on Arthur without setup')
  check(!await by('install').count() && !await by('pocket').count() && !await by('remove').count(),
    'Bundled voice preferences have no model management')
  await sleep(350)
  await shot('bundled-preferences')
  await page.keyboard.press('Escape')
  await field.fill('Hello [mock:model-switch]')
  await field.press('Enter')
  await by('conversation').waitFor()
  check(true, 'Built-in conversation available without downloading models')
  await by('setup').click()
  await by('speed').press('ArrowLeft')
  await by('preview').click()
  await by('preview').filter({ hasText: 'Stop preview' }).waitFor()
  await sleep(350)
  check(await by('preview').innerText() === 'Stop preview', 'Pitch-preserving playback runs at custom speed')
  await by('preview').click()
  await page.keyboard.press('Escape')
  await page.evaluate(fakeMic, false)
  await page.evaluate(() => {
    document.hasFocus = () => true
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
  })
  const input = page.locator('.composer textarea:visible').last()
  await input.fill('Please keep working [mock:model-switch-hold]')
  await input.press('Enter')
  await page.locator('.entry.text').filter({ hasText: 'Please keep working' }).last().waitFor()
  await by('conversation').click()
  await by('turn-start').click()
  await by('turn').filter({ hasText: 'dictated words' }).waitFor()
  await page.evaluate(() => window.voiceOscillator.stop())
  await by('turn').filter({ hasText: 'Follow-up queued' }).waitFor()
  check(!await page.locator('.entry.user').filter({ hasText: /^dictated words$/ }).count(), 'A running turn holds the hands-free follow-up')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => [...document.querySelectorAll('.composer textarea')].some(t => t.value === 'dictated words'))
  check(true, 'Stopping before dispatch preserves the follow-up in its draft')
  await page.getByTestId('nav-schedules').click()
  const ask = page.getByTestId('schedules-ask')
  const mic = ask.getByTestId('voice-dictate')
  await page.evaluate(fakeMic, false)
  await mic.press('Enter')
  await ask.getByTestId('voice-dictation-cancel').waitFor()
  await ask.locator('.voice-input-words').filter({ hasText: 'dictated words' }).waitFor()
  await mic.press('Enter')
  await page.waitForFunction(() => document.querySelector('[data-testid=schedules-ask-input]')?.value.includes('dictated words'))
  check(true, 'Voice drafts schedule requests without submitting them')
  await shot('schedule-draft')
  await mic.press('Enter')
  await ask.locator('.voice-input-words').waitFor()
  await page.evaluate(() => {
    const dialog = document.createElement('dialog')
    dialog.id = 'voice-modal-test'
    dialog.textContent = 'Confirm request'
    document.body.append(dialog)
    dialog.showModal()
  })
  await page.waitForFunction(() => window.voiceTrack.readyState === 'ended')
  await ask.getByTestId('voice-dictation-cancel').waitFor({ state: 'hidden' })
  await page.evaluate(() => document.querySelector('#voice-modal-test').remove())
  check(true, 'Opening a modal stops capture behind it')
  await mic.press('Enter')
  await ask.locator('.voice-input-words').waitFor()
  await ask.getByTestId('voice-dictation-cancel').press('Enter')
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'voice-dictate')
  check(true, 'Compact cancellation returns keyboard focus to the mic')
} finally {
  await app.close()
}
finish('voice')
