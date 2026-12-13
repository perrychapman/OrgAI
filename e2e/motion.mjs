// Token-free. Mock adapter, temp ORGAI_DATA_DIR. The motion system (docs/design/motion.md 5): with Reduce motion off a
// dialog open and a popover open start running transitions (getAnimations) and the motion tokens hold their values;
// closing a dialog keeps its panel inert while it leaves, three quick open/close cycles leave no open dialog and return
// focus; with Reduce motion on every animation on a dialog / popover is ~0 ms, the motion distance is 0px and every
// working canvas node breathes at --dur-pulse (at most 12) and stops. 1024x640 and 1600x1000, dark and light. Never
// waits on an animation to finish.
import { check, cleanup, createProject, finish, launch, makeFixtureRepo, openProject, removeFixture, setReduceMotion, setThemeAndWait, setWindowSize, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'

const NAME = 'E2E motion (orgai test)'
const repo = makeFixtureRepo('motion')

const { app, page, shot } = await launch({ shotPrefix: 'motion' })
page.setDefaultTimeout(8000)

const setSize = (w, h) => setWindowSize(app, page, w, h, 300)
const setTheme = (theme) => setThemeAndWait(page, theme, 0)
const menu = (id) =>
  app.evaluate(({ Menu }, itemId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(itemId)
    if (!item) throw new Error(`no menu item ${itemId}`)
    item.click()
  }, id)

/**
 * Arms a watcher in the renderer: when an element matching `selector` gains `attr` (dialog[open], :popover-open), it
 * records the animations running on it and its subtree (CSS transitions included) in the next frame.
 * `onStart` (the motion-on popover check): a native popover opens without any attribute change, so the first DOM mutation
 * after the click can be an unrelated one, or React's render after the toggle event, and the frame after it can fall
 * past the 160 ms transition (macOS CI saw `[]` for a popover that did open). With `onStart` the sample is taken inside
 * the first transitionrun / animationstart event on the open panel, when the transition is known to exist, so it cannot
 * be missed or read late. Without such an event within the 4 s limit the last snapshot (possibly empty) is the result.
 */
const armWatch = (selector, kind, { onStart = false } = {}) =>
  page.evaluate(
    ([sel, k, start]) => {
      window.__motionSeen = new Promise((resolve) => {
        const isOpen = (el) => (k === 'dialog' ? el.hasAttribute('open') : el.matches(':popover-open'))
        const snapshot = (el) =>
          document
            .getAnimations()
            .filter((a) => {
              const t = a.effect?.target
              return t && (t === el || el.contains(t))
            })
            .map((a) => ({
              name: a.animationName ?? a.transitionProperty ?? a.constructor.name,
              state: a.playState,
              duration: Number(a.effect?.getComputedTiming?.().duration ?? 0)
            }))
        const capture = (el) => requestAnimationFrame(() => resolve(snapshot(el)))
        const find = () => [...document.querySelectorAll(sel)].find(isOpen)
        if (start) {
          const onEvent = (e) => {
            const el = find()
            if (!el || !(e.target instanceof Node) || !el.contains(e.target)) return
            const anims = snapshot(el)
            if (!anims.some((a) => a.state === 'running' && a.duration >= 50)) return
            done()
            resolve(anims)
          }
          const done = () => {
            document.removeEventListener('transitionrun', onEvent, true)
            document.removeEventListener('animationstart', onEvent, true)
          }
          document.addEventListener('transitionrun', onEvent, true)
          document.addEventListener('animationstart', onEvent, true)
          setTimeout(() => {
            done()
            const el = find()
            resolve(el ? snapshot(el) : null)
          }, 4000)
          return
        }
        const now = find()
        if (now) return capture(now)
        const mo = new MutationObserver(() => {
          const el = find()
          if (el) {
            mo.disconnect()
            capture(el)
          }
        })
        mo.observe(document.body, { subtree: true, attributes: true, childList: true })
        setTimeout(() => {
          mo.disconnect()
          resolve(null)
        }, 4000)
      })
    },
    [selector, kind, onStart]
  )
const seen = () => page.evaluate(() => window.__motionSeen)
const token = (name) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
const DIALOG = '[data-testid=keyboard-shortcuts-dialog]'

const openShortcuts = async () => {
  await menu('keyboard-shortcuts')
  // [open], not just visible: a closing dialog stays displayed for its --dur-fast exit, so "visible" right after a
  // close can match the leaving dialog before the reopen lands.
  await page.locator(`${DIALOG}[open]`).waitFor({ timeout: t(5000) })
}
const closeShortcuts = async () => {
  await page.keyboard.press('Escape')
  await page.locator(`${DIALOG}[open]`).waitFor({ state: 'detached', timeout: t(5000) }).catch(() => {})
}

try {
  for (const [w, h] of [
    [1024, 640],
    [1600, 1000]
  ]) {
    for (const theme of ['dark', 'light']) {
      const tag = `(${w}x${h} ${theme})`
      await setSize(w, h)
      await setTheme(theme)

      // ---- Reduce motion off ----
      await setReduceMotion(page, 'off')
      check((await token('--motion-distance')) === '8px', `--motion-distance is 8px with motion on ${tag}`, await token('--motion-distance'))
      check((await token('--dur-base')) === '160ms', `--dur-base is 160ms with motion on ${tag}`, await token('--dur-base'))

      await armWatch(DIALOG, 'dialog')
      await openShortcuts()
      const opened = await seen()
      const running = (opened ?? []).filter((a) => a.state === 'running' && a.duration >= 50)
      check(running.length > 0, `a dialog open starts a running transition ${tag}`, JSON.stringify(opened))
      if (w === 1600) await shot(`dialog-${theme}`)

      // Leaving: the panel is retained inert while the exit plays, and is gone after it.
      await page.keyboard.press('Escape')
      const leaving = await page.evaluate((sel) => {
        const d = document.querySelector(sel)
        const p = d?.querySelector('.dialog-panel')
        return { open: !!d?.open, panel: !!p, inert: !!p?.inert, hidden: p?.getAttribute('aria-hidden') }
      }, DIALOG)
      check(!leaving.open, `Esc closes the dialog at once ${tag}`, JSON.stringify(leaving))
      check(!leaving.panel || (leaving.inert && leaving.hidden === 'true'), `a leaving dialog panel is inert and aria-hidden ${tag}`, JSON.stringify(leaving))
      await page.waitForFunction((sel) => !document.querySelector(`${sel} .dialog-panel`), DIALOG, { timeout: t(2000) }).catch(() => {})
      check(await page.evaluate((sel) => !document.querySelector(`${sel} .dialog-panel`), DIALOG), `the panel leaves after the exit ${tag}`)

      // Three quick cycles: no stuck open dialog, focus is not left inside a closed dialog.
      for (let i = 0; i < 3; i++) {
        await openShortcuts()
        await closeShortcuts()
      }
      const after = await page.evaluate(() => ({
        open: document.querySelectorAll('dialog[open]').length,
        focusInDialog: !!document.activeElement?.closest('dialog')
      }))
      check(after.open === 0 && !after.focusInDialog, `three quick open/close cycles leave no open dialog and no focus inside one ${tag}`, JSON.stringify(after))

      // Popover: the account popover.
      const pill = page.locator('[data-testid=auth-pill]')
      if (await pill.count()) {
        await armWatch('[data-testid=account-popover]', 'popover', { onStart: true })
        await pill.click()
        const pop = await seen()
        check((pop ?? []).some((a) => a.state === 'running' && a.duration >= 50), `a popover open starts a running transition ${tag}`, JSON.stringify(pop))
        await page.keyboard.press('Escape')
        await page.waitForFunction(() => !document.querySelector('[data-testid=account-popover]:popover-open'), null, { timeout: t(2000) }).catch(() => {})
      } else check(true, `account row not shown under the mock ${tag} (popover check skipped)`)

      // ---- Reduce motion on ----
      await setReduceMotion(page, 'on')
      check((await token('--motion-distance')) === '0px', `--motion-distance is 0px with Reduce motion on ${tag}`, await token('--motion-distance'))
      await armWatch(DIALOG, 'dialog')
      await openShortcuts()
      const reduced = await seen()
      check((reduced ?? []).every((a) => a.duration <= 1), `with Reduce motion on, every animation on an opening dialog is ~0 ms ${tag}`, JSON.stringify(reduced))
      const backdrop = await page.evaluate((sel) => getComputedStyle(document.querySelector(sel), '::backdrop').transitionDuration, DIALOG)
      check(backdrop.split(',').every((d) => Number.parseFloat(d) * (d.trim().endsWith('ms') ? 1 : 1000) <= 1), `the backdrop transition is ~0 with Reduce motion on ${tag}`, backdrop)
      await page.keyboard.press('Escape')
      check(await page.evaluate((sel) => !document.querySelector(`${sel} .dialog-panel`) || !document.querySelector(sel).open, DIALOG), `with Reduce motion on, the dialog closes at once ${tag}`)
      if (await pill.count()) {
        await armWatch('[data-testid=account-popover]', 'popover')
        await pill.click()
        const pop = await seen()
        check((pop ?? []).every((a) => a.duration <= 1), `with Reduce motion on, every animation on an opening popover is ~0 ms ${tag}`, JSON.stringify(pop))
        await page.keyboard.press('Escape')
      }
    }
  }

  // Live cues on a running canvas: working nodes breathe at --dur-pulse, at most 12, and stop under Reduce motion.
  await setReduceMotion(page, 'off')
  await setSize(1600, 1000)
  const project = await createProject(page, { mode: 'existing', path: repo, name: NAME })
  check(!!project, 'project created on the mock adapter')
  await openProject(page, NAME)
  await page.getByRole('tab', { name: 'Live', exact: true }).click()
  const ta = page.locator('.composer textarea')
  await ta.waitFor({ timeout: t(10_000) })
  await ta.fill('Motion breathe check [mock:deep-tree]')
  await page.locator('.composer .btn.primary').click()
  await page.locator('.react-flow [data-breathe]').first().waitFor({ timeout: t(20_000) }).catch(() => {})
  const breathe = () =>
    page.evaluate(() => {
      const marks = [...document.querySelectorAll('.react-flow [data-breathe]')]
      const running = marks.filter((m) =>
        [m, ...m.querySelectorAll('*')].some(
          (el) => ['', '::before', '::after'].some((p) => getComputedStyle(el, p || null).animationName.split(',').some((n) => n.trim() === 'breathe'))
        )
      )
      const pulse = getComputedStyle(document.documentElement).getPropertyValue('--dur-pulse').trim()
      return { marks: marks.length, running: running.length, pulse }
    })
  const on = await breathe()
  if (on.marks > 0) {
    check(on.marks <= 12, 'at most 12 canvas nodes carry data-breathe', JSON.stringify(on))
    check(on.running > 0 && on.pulse === '1800ms', 'working canvas nodes breathe at --dur-pulse with motion on', JSON.stringify(on))
    await setReduceMotion(page, 'on')
    const off = await breathe()
    check(off.running === 0, 'no canvas node runs breathe with Reduce motion on', JSON.stringify(off))
  } else check(true, 'no working node was caught on the canvas (the mock finished first); breathe check skipped')
  // Usage page (app redesign P2, Usage.md section 7): the page arrives in bands, a metric change replays the bars' grow,
  // the period control only changes colour, and with Reduce motion on nothing runs. The run above gives the page data.
  await setReduceMotion(page, 'off')
  await page.evaluate(async () => {
    const runs = await window.orgai.runs.list()
    for (const r of runs) if (!['finished', 'error', 'stopped'].includes(r.status)) await window.orgai.runs.stop(r.id).catch(() => {})
  }).catch(() => {})
  await sleep(2500)
  await page.locator('[data-testid=nav-usage]').click()
  // Page arrival (motion.md): the first visit stages it with the arrival classes for about 800 ms, then they go.
  // App redesign P2: cells rise with motion-arrive-band in reading order; the hero is the first band.
  const staged = await page
    .waitForFunction(() => document.querySelectorAll('[data-testid=usage-view] .motion-arrive-band').length > 0, null, { timeout: t(15_000), polling: 'raf' })
    .then(() => true)
    .catch(() => false)
  const stagedAnim = staged ? await page.evaluate(() => [...document.querySelectorAll('[data-testid=usage-view] .motion-arrive-band')].some((e) => e.getAnimations().some((a) => a.playState === 'running'))) : false
  check(staged || (await page.locator('[data-testid=usage-hero]').count()) === 0, 'usage: the first visit stages its arrival (band classes)', String(staged))
  check(!staged || stagedAnim, 'usage: the arriving bands run an animation', String(stagedAnim))
  await page.locator('[data-testid=usage-hero]').waitFor({ timeout: t(20_000) }).catch(() => {})
  await sleep(1200)
  check((await page.locator('[data-testid=usage-view] .motion-arrive-hero, [data-testid=usage-view] .motion-arrive-band').count()) === 0, 'usage: the arrival classes are gone after it (the page rests)')
  await sleep(800)
  if (await page.locator('[data-testid=usage-spend-metric]').count()) {
    // The chart kit's Columns: a person's own metric change replays the bars' grow (chart-plot-grow-y, --dur-draw); a
    // background refresh does not; with Reduce motion on nothing runs and the figures show their end state.
    const PLOT = '[data-testid=usage-spend-plot]'
    const grows = () => page.evaluate((s) => [...document.querySelectorAll(`${s} .chart-bar`)].flatMap((b) => b.getAnimations()).filter((a) => a.playState === 'running').length, PLOT)
    const running = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && (a.effect?.getComputedTiming().duration ?? 0) > 1).length)
    const metric = (label) => page.locator('[data-testid=usage-spend-metric] label', { hasText: label }).click()
    await sleep(1200)
    check((await grows()) === 0, 'usage: at rest no bar animates by itself')
    await metric('Tokens')
    await sleep(60)
    const g = await grows()
    check(g >= 1, 'usage: a metric change the person made replays the bars\' grow', String(g))
    const props = await page.evaluate((s) => [...document.querySelectorAll(`${s}, ${s} *`)].flatMap((e) => e.getAnimations().map((a) => a.transitionProperty ?? a.animationName)).filter(Boolean), PLOT)
    check(!props.some((p) => /^(width|height|top|left|margin|padding)/.test(p)), 'usage: no layout property animates on the chart', JSON.stringify(props))
    await sleep(900)
    check((await grows()) === 0, 'usage: the grow ends (nothing loops on the chart)')
    const segDur = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid=usage-period] .seg-item')).transitionDuration)
    check(/0\.16s|160ms/.test(segDur), 'usage: the period control changes colour in --dur-base (160 ms), nothing slides', segDur)
    await setReduceMotion(page, 'on')
    await sleep(300)
    await metric('Runs')
    await sleep(60)
    check((await grows()) === 0, 'usage: with Reduce motion on a metric change runs no bar animation', String(await grows()))
    check((await running()) === 0, 'usage: with Reduce motion on nothing runs on the page', String(await running()))
    const hero = await page.evaluate(() => ({ shown: document.querySelector('[data-testid=usage-hero] .chart-figure [aria-hidden=true]')?.textContent?.trim() ?? '', final: document.querySelector('[data-testid=usage-hero] .chart-figure .sr-only')?.textContent?.trim() ?? '' }))
    check(hero.final !== '' && (hero.shown === hero.final || hero.final.startsWith('At least') || hero.final === 'Nothing spent'), 'usage: with Reduce motion on the hero figure shows its final value, not a count-up frame', JSON.stringify(hero))
    await metric('Cost')
  } else check(true, 'usage: no data on the Usage page in this run; its motion checks were skipped')
  await setReduceMotion(page, 'system')
  await cleanup(app, page, NAME)
} finally {
  await app.close().catch(() => {})
  removeFixture(repo)
}
finish('motion')
