// Hold Studio at the loading boundary. Playback uses the shipped British
// clips and real Web Audio. No model, account or physical microphone is used.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_DIR, check, cleanup, createProject, findProject, finish, launch, makeFixtureRepo, removeFixture, setReduceMotion, setThemeAndWait, sleep, t } from './lib.mjs'

if (process.env.E2E_DATA_DIR) throw Error('Use an isolated profile for this walkthrough.')
process.env.ORGAI_MOCK = '1'
const repo = makeFixtureRepo('voice-startup')
const name = 'Studio startup'
const response = 'The tests passed. We can move on.'
process.env.ORGAI_MOCK_SCRIPT = join(DATA_DIR, 'startup.json')
// Keep automatic plan reminders silent so only the intended reply counts.
writeFileSync(process.env.ORGAI_MOCK_SCRIPT, JSON.stringify({
  delayMs: 120, work: [{ type: 'text', text: response }], continue: [[], [], []]
}))
const { app, page, shot } = await launch({ shotPrefix: 'voice-startup', fakeMedia: true })
page.setDefaultTimeout(t(22000))
const by = id => page.getByTestId(id)
const phase = value => page.locator('[data-testid="voice-turn"][data-phase="' + value + '"]')
const speech = text => phase('speaking').filter({ hasText: text }).waitFor()
const identities = new Map()
const inspectVoices = async (tag, ids) => {
  for (const [index, id] of ids.entries()) {
    await by('voice-speaker').click()
    const selected = by('voice-mark-' + id)
    await selected.waitFor()
    const shape = await selected.getAttribute('data-shape')
    const label = await by('voice-option-' + id).locator('.ui-opt-name').innerText()
    if (identities.has(label)) check(identities.get(label) === shape, label + ' keeps the same shape across engines')
    identities.set(label, shape)
    if (!index) {
      await page.waitForFunction(() => [...document.querySelectorAll('.voice-option-art canvas')].every(c => c.width > 0))
      await shot(tag + '-choices')
    }
    await by('voice-option-' + id).click()
    await page.locator('[data-testid=voice-preview-orb][data-shape="' + shape + '"]').waitFor()
    await by('voice-settings-done').click()
    const orb = page.locator('[data-testid=voice-orb][data-shape="' + shape + '"]')
    await orb.waitFor()
    await page.locator('.voice-speaker').filter({ hasText: label }).waitFor()
    check(await orb.getAttribute('data-motion') === 'off' &&
      await orb.evaluate(el => el.getContext('2d').getImageData(0, 0, el.width, el.height).data.some(v => v > 0)),
    label + ' has the same visible, still signature on the canvas, preview and picker')
    if (process.env.ORGAI_VOICE_PORTRAITS === '1') await shot(tag + '-' + label.toLowerCase())
    await by('voice-canvas-settings').click()
  }
}
try {
  await app.evaluate(({ BrowserWindow, ipcMain }) => {
    BrowserWindow.getAllWindows()[0].webContents.setAudioMuted(true)
    const mock = (name, fn) => {
      ipcMain.removeHandler('voice:' + name)
      ipcMain.handle('voice:' + name, fn)
    }
    globalThis.loads = 0
    globalThis.requests = []
    globalThis.resetStudio = () => {
      globalThis.ready = false
      globalThis.loading = new Promise(resolve => {
        globalThis.release = () => { globalThis.ready = true; resolve() }
      })
    }
    globalThis.resetStudio()
    globalThis.pack = 'ready'
    mock('status', () => ({ phase: 'ready', bundled: true, progress: 1, downloadBytes: 0,
      studioPack: { phase: globalThis.pack, bytes: 4235180000, progress: globalThis.pack === 'installing' ? .36 : 0 },
      speakers: globalThis.pack === 'ready' ? [
        { id: 408, name: 'Daniel' }, { id: 404, name: 'Jasper' }, { id: 400, name: 'Aiden' },
        { id: 409, name: 'Isabella' }, { id: 406, name: 'Eva' }, { id: 402, name: 'Sohee' }
      ] : [
        { id: 324, name: 'Daniel · British' }, { id: 316, name: 'Michael · American' }, { id: 318, name: 'Puck · American' },
        { id: 303, name: 'Heart · American' }, { id: 302, name: 'Bella · American' }, { id: 322, name: 'Isabella · British' }
      ] }))
    mock('remove', (_, pack) => {
      if (pack !== 'studio') throw Error('Wrong pack')
      globalThis.pack = 'missing'
    })
    mock('install', (_, pack) => {
      if (pack !== 'studio') throw Error('Wrong pack')
      globalThis.pack = 'installing'
      return new Promise(resolve => {
        globalThis.finishPack = state => { globalThis.pack = state; globalThis.finishPack = undefined; resolve() }
      })
    })
    mock('warm', () => { globalThis.loads++; return globalThis.loading })
    mock('arm', () => {})
    mock('cancel', () => globalThis.finishPack?.('missing'))
    mock('transcribe', () => globalThis.heard ?? 'Please check the latest changes.')
    mock('stream', (event, { id, input }) => {
      globalThis.requests.push({ ready: globalThis.ready, ...input })
      const samples = Float32Array.from({ length: 24000 }, (_, i) => .075 * Math.sin(i * .077))
      event.senderFrame.send('voice:audio', id, { samples, sampleRate: 24000 })
    })
  })
  await page.evaluate(() => {
    document.hasFocus = () => true
    Object.defineProperty(document, 'hidden', { configurable: true, value: false })
    window.dispatchEvent(new Event('focus'))
    const context = new AudioContext()
    const mic = context.createMediaStreamDestination()
    window.opens = 0
    window.clips = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.context !== context && this.buffer?.sampleRate === 24000) {
        window.clips.push({ duration: this.buffer.duration, peak: this.buffer.getChannelData(0).reduce((n, x) => Math.max(n, Math.abs(x)), 0) })
      }
      return start.apply(this, args)
    }
    navigator.mediaDevices.getUserMedia = async () => { window.opens++; return mic.stream }
    window.ask = async () => {
      await context.resume()
      const source = context.createBufferSource()
      source.buffer = context.createBuffer(1, 32000, 24000)
      source.buffer.copyToChannel(Float32Array.from({ length: 32000 }, (_, i) => .08 * Math.sin(i * .12)), 0)
      source.connect(mic)
      source.start()
    }
  })
  await createProject(page, { mode: 'existing', path: repo, name })
  const project = await findProject(page, name)
  const runs = () => page.evaluate(id => window.orgai.runs.list(id), project.id)
  await page.getByRole('tablist', { name: 'Project sections' }).getByRole('tab', { name: 'Live', exact: true }).click()
  await by('new-run-jarvis').waitFor()
  await app.evaluate(async () => {
    for (let i = 0; !globalThis.loads && i < 80; i++) await new Promise(resolve => setTimeout(resolve, 50))
    if (!globalThis.loads) throw Error('New run did not request Studio')
  })
  check(await page.evaluate(() => window.opens === 0 && !window.clips.length) && (await runs()).length === 0,
    'New run prepares Studio silently before opening Voice Assistant')
  await by('new-run-jarvis').click()
  await setReduceMotion(page, 'on')
  await setThemeAndWait(page, 'light')
  check(await page.getByText('Voice Assistant', { exact: true }).isVisible() && !/\bJarvis\b/i.test(await page.locator('body').innerText()),
    'New run labels the experience Voice Assistant')
  await by('voice-canvas-settings').click()
  await by('voice-metal-remove').click()
  await by('voice-metal-keep').click()
  check(await app.evaluate(() => globalThis.pack === 'ready'), 'Cancelling removal keeps the Apple Studio pack')
  await by('voice-metal-remove').click()
  await by('voice-metal-confirm').click()
  await by('voice-metal-install').waitFor()
  check(await by('voice-speaker-name').innerText() === 'Daniel', 'Removing Studio leaves built-in voices available')
  await shot('apple-download')
  await inspectVoices('neural', [316, 318, 303, 302, 322, 324])
  await setThemeAndWait(page, 'dark')
  await by('voice-metal-install').click()
  await page.waitForFunction(() => document.querySelector('[data-testid=voice-metal-progress]')?.value === 36)
  await by('voice-metal-cancel').click()
  await by('voice-metal-install').waitFor()
  await by('voice-metal-install').click()
  await page.waitForFunction(() => document.querySelector('[data-testid=voice-metal-progress]')?.value === 36)
  await shot('apple-progress')
  await app.evaluate(() => globalThis.finishPack('ready'))
  await by('voice-metal-remove').waitFor()
  await inspectVoices('studio', [404, 400, 406, 402, 409, 408])
  check(identities.size === 10 && new Set(identities.values()).size === 10, 'The ten named speakers have distinct shapes')
  await setReduceMotion(page, 'off')
  check(await page.evaluate(() => !window.opens && !window.clips.length), 'Apple setup, cancel and retry never start a microphone or audio')
  await shot('apple-installed')
  await by('voice-studio-state').filter({ hasText: /preview now/i }).waitFor()
  await by('voice-startup-options').click()
  check(await by('voice-studio-startup').evaluate(el => document.activeElement === el && el.value === 'run'),
    'Startup options beside the preview takes keyboard focus to the current setting')
  await page.getByText('Long reply', { exact: true }).click()
  await by('voice-preview').click()
  await page.waitForFunction(() => window.clips.some(clip => clip.duration > 20 && clip.peak > .1))
  await by('voice-preview').click()
  check(await page.evaluate(() => window.opens === 0), 'A full-length Daniel preview plays while Studio loads with the mic off')
  await by('voice-speaker').click()
  await by('voice-option-409').click()
  await by('voice-nav-conversation').click()
  await by('voice-require-address').click()
  check(await by('voice-address').inputValue() === 'speaker' &&
    (await by('voice-address').innerText()).includes('Isabella'), 'Addressing follows the selected profile by default')
  await by('voice-address').selectOption('fixed')
  await by('voice-nav-commands').click()
  check((await page.locator('.voice-command-list').innerText()).includes('Voice Assistant, repeat reply'),
    'A fixed address updates command examples without switching the profile')
  await by('voice-nav-conversation').click()
  await by('voice-address').selectOption('speaker')
  await by('voice-nav-commands').click()
  check((await page.locator('.voice-command-list').innerText()).includes('Isabella, repeat reply'),
    'The selected name is used for local controls')
  await by('voice-nav-conversation').click()
  await by('voice-require-address').click()
  await by('voice-settings-done').click()
  await by('voice-turn-start').click()
  await speech(/what should we work on/i)
  await phase('listening').waitFor()
  check(await page.evaluate(() => window.opens === 1 && window.clips.at(-1).peak > .1), 'Isabella greets before Studio is ready')
  // Mimic hearing the speaker at the microphone while its last words decay.
  await app.evaluate(() => { globalThis.heard = 'I’m here. What should we work on?' })
  await page.evaluate(() => window.ask())
  await phase('hearing').waitFor()
  await speech(/again|repeat/i)
  await phase('clarifying').waitFor()
  check(!(await runs()).length && await page.evaluate(() => window.opens === 1), 'A cold echo prompts a verbal retry without starting a run')
  await app.evaluate(() => { globalThis.heard = undefined })
  await sleep(480)
  await page.evaluate(() => window.ask())
  await phase('hearing').waitFor()
  await speech(/got it.*give me a moment/i)
  check((await runs()).length === 1 && await app.evaluate(() => !globalThis.requests.length),
    'Cold speech starts exactly one run and acknowledges it without invoking the waiting model')
  await phase('waiting').filter({ hasText: response }).waitFor()
  check(!await app.evaluate(() => globalThis.requests.length), 'The answer is readable while the selected speaker warms up')
  await speech(/got a reply/i)
  await app.evaluate(() => globalThis.release())
  await speech(/tests passed/i)
  await phase('listening').waitFor()
  const matches = async count => {
    const requests = await app.evaluate(() => globalThis.requests)
    return requests.length === count && requests.every(r => r.speaker === 409 && r.text === response && r.ready)
  }
  check(await matches(1), 'The pending answer plays once in the same voice')
  const firstRun = (await runs())[0].id
  await by('voice-turn-stop').click()
  await app.evaluate(() => globalThis.resetStudio())
  await page.locator('.run-tab-new').click()
  await by('new-run-jarvis').click()
  await page.locator('.new-run .composer textarea').fill('Please check the tests again.')
  await by('new-run-start').click()
  await speech(/got it.*give me a moment/i)
  await phase('ready').filter({ hasText: response }).waitFor()
  check(await matches(1), 'A typed run shows the answer in the canvas before audio is ready')
  check(await by('voice-turn-start').evaluate(el => {
    const notice = document.getElementById(el.getAttribute('aria-describedby'))
    return notice?.getClientRects().length && /mic.*provider.*cost money/.test(notice.textContent)
  }), 'The microphone and cost notice stays visible and describes Start conversation during warm-up')
  const runId = (await runs()).find(run => run.id !== firstRun).id
  const push = event => app.evaluate(({ BrowserWindow }, event) =>
    BrowserWindow.getAllWindows()[0].webContents.send('runs:event', event), event)
  await push({ type: 'permission.request', runId, request: {
    id: 'p_typed', runId, agentId: 'root', toolName: 'Read', input: { file_path: 'private.txt' },
    summary: 'Read the private document', createdAt: Date.now()
  } })
  await speech(/need your approval/i)
  await app.evaluate(() => globalThis.release())
  await sleep(400)
  check(await matches(1) && await page.evaluate(() => window.opens === 1),
    'An approval during a typed start defers the reply and keeps the microphone off')
  await push({ type: 'permission.resolved', runId, requestId: 'p_typed', cancelled: true })
  await speech(/tests passed/i)
  check(await page.evaluate(() => window.opens === 1) && await matches(2),
    'A typed cold start acknowledges and speaks the real answer with no extra capture')
} catch (error) {
  await shot('failure').catch(() => {})
  console.log(await by('voice-turn').allInnerTexts())
  throw error
} finally {
  await app.evaluate(() => globalThis.release()).catch(() => {})
  await cleanup(app, page, name)
  removeFixture(repo)
}
finish('voice-startup')
