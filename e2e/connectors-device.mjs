// Token- and network-free (ORGAI_MOCK=1, ORGAI_MOCK_DEVICE_SIGNIN): "Sign in with GitHub" in the connector dialog.
// One launch with ORGAI_MOCK_DEVICE_SIGNIN=declined,expired,pending,pending,success walks: the variant picker words,
// the code step (code, Copy code, page, Open GitHub only on github.com, browser line, expiry line, one polite
// announcement, focus on Copy code), key repeat starting one sign-in only, decline, expiry, Cancel while pending,
// Escape while pending and a re-open without a stale code, then success and the connected state; screenshots and
// overflow checks of the code step at 1024x640 and 1600x1000 in both themes. The launch without the variable (no
// sign-in variant listed) is in e2e/connectors.mjs, which runs without it.
import { check, finish, launch, openAppSettings, setThemeAndWait, setWindowSize, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
process.env.ORGAI_MOCK_DEVICE_SIGNIN = 'declined,expired,pending,pending,success'

const { app, page, shot } = await launch({ shotPrefix: 'cnrdev' })
const tile = (id) => page.locator(`[data-testid=connector-tile][data-connector=${id}]`)
const dialog = () => page.locator('[data-testid=connector-dialog]')
const step = () => dialog().locator('[data-testid=device-signin]')
const connectBtn = () => dialog().locator('[data-testid=connector-connect]')
const errLine = () => dialog().locator('[data-testid=connector-error]')
const focused = () =>
  page.evaluate(() => {
    const a = document.activeElement
    return a ? a.getAttribute('data-testid') ?? a.tagName : null
  })
async function openGallery() {
  await openAppSettings(page)
  await page.getByRole('tab', { name: 'Tools and services', exact: true }).click()
  await page.locator('[data-testid=connectors-section]').waitFor({ timeout: t(10_000) })
  await tile('github').waitFor({ timeout: t(10_000) })
}
async function openDialog() {
  await tile('github').locator('[data-testid=connector-action]').click()
  await dialog().waitFor({ timeout: t(10_000) })
}
async function waitCode() {
  await step().locator('[data-testid=device-code]').waitFor({ timeout: t(10_000) })
}
const dialogOverflow = () =>
  dialog().evaluate((d) => {
    const panel = d.querySelector('.dialog-body')
    return panel ? panel.scrollWidth - panel.clientWidth : -1
  })

try {
  await setWindowSize(app, page, 1280, 800)
  await openGallery()
  check((await tile('github').locator('[data-testid=connector-action]').textContent())?.trim() === 'Sign in', 'with the mock sign-in, the GitHub tile offers "Sign in"')
  await openDialog()

  // ---- the variant picker in plain words ----
  const variantText = async (id) => ((await dialog().locator(`[data-testid=connector-variant][data-variant=${id}]`).textContent()) ?? '').replace(/\s+/g, ' ')
  check(await dialog().locator('[data-testid=connector-variant][data-variant=signin-readonly] input').isChecked(), 'the read-only sign-in is preselected')
  const ro = await variantText('signin-readonly')
  check(/Sign in with GitHub/.test(ro) && /repo scope, which can also write/.test(ro) && /header OrgAI sends/.test(ro), 'the read-only sign-in says it asks for repo, which can write, and that a header enforces read-only', ro)
  check(/^Personal access token/.test((await variantText('readonly')).trim()), 'the token variant says "Personal access token"', await variantText('readonly'))
  check(/^Your own GitHub app/.test((await variantText('app-readonly')).trim()), 'the own-app variant says "Your own GitHub app"', await variantText('app-readonly'))
  check((await connectBtn().textContent())?.trim() === 'Sign in with GitHub', 'the primary action reads "Sign in with GitHub"', (await connectBtn().textContent()) ?? '')
  check((await dialog().locator('input[type=password], input#client-id').count()) === 0, 'no client id, secret or token field for the sign-in')
  check((await focused()) === 'connector-connect', 'focus starts on "Sign in with GitHub"', String(await focused()))

  // ---- attempt 1 (declined), started from the keyboard with key repeat: only one sign-in starts ----
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await waitCode()
  check((await step().locator('[data-testid=device-code]').textContent()) === 'MOCK-2468', 'the code is shown as text')
  check((await step().locator('h3').textContent()) === 'Enter this code on GitHub', 'the step has its heading')
  check((await step().locator('[data-testid=device-uri]').textContent()) === 'https://github.com/login/device', 'the page address is shown as plain text')
  check((await step().locator('[data-testid=device-open]').getAttribute('href')) === 'https://github.com/login/device', 'Open GitHub links the github.com page')
  check((await step().locator('[data-testid=device-open]').getAttribute('target')) === '_blank', 'Open GitHub goes through the external-link path')
  check(/did not open your browser/.test((await step().locator('[data-testid=device-browser]').textContent()) ?? ''), 'the step says the browser was not opened')
  check((await step().locator('[data-testid=device-expiry]').textContent()) === 'Expires in 15 min.', 'the expiry line reads "Expires in 15 min."', (await step().locator('[data-testid=device-expiry]').textContent()) ?? '')
  check((await step().locator('[data-testid=device-expiry]').evaluate((el) => !el.closest('[aria-live],[role=status],[role=alert]'))), 'the expiry line is not in a live region')
  const announce = (await step().locator('[data-testid=device-announce]').textContent()) ?? ''
  check(/M O C K dash 2 4 6 8/.test(announce) && (await step().locator('[data-testid=device-announce]').getAttribute('aria-live')) === 'polite', 'the code is announced once through a polite live region', announce)
  check((await focused()) === 'device-copy', 'focus moves to Copy code when the code arrives', String(await focused()))
  check(await step().locator('[data-testid=device-code]').evaluate((el) => getComputedStyle(el).userSelect === 'all' || getComputedStyle(el).webkitUserSelect === 'all'), 'the code selects as one piece')
  // Copy by keyboard.
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('[data-testid=device-copy]')?.textContent?.includes('Copied'), null, { timeout: t(3000) }).catch(() => {})
  const clip = await app.evaluate(({ clipboard }) => clipboard.readText())
  check(clip === 'MOCK-2468', 'Copy code puts the code on the clipboard', clip)
  check((await dialog().locator('[data-testid=connector-waiting]').textContent())?.trim() === 'Waiting for GitHub…', 'the footer says it is waiting for GitHub')
  await errLine().waitFor({ timeout: t(10_000) })
  check((await errLine().getAttribute('data-code')) === 'declined', 'only one sign-in started: the first outcome (declined) landed', (await errLine().getAttribute('data-code')) ?? '')
  check(/nothing was connected/.test((await errLine().textContent()) ?? ''), 'a decline says nothing was connected', (await errLine().textContent()) ?? '')
  check((await step().count()) === 0, 'the code step is gone after the decline')
  check((await connectBtn().textContent())?.trim() === 'Try again', 'the primary action offers Try again')
  check((await focused()) === 'connector-connect', 'focus returns to Try again after the sign-in ended', String(await focused()))

  // ---- attempt 2 (expired) ----
  await connectBtn().click()
  await waitCode()
  check(/less than a minute|expired/.test((await step().locator('[data-testid=device-expiry]').textContent()) ?? ''), 'a code about to expire says so', (await step().locator('[data-testid=device-expiry]').textContent()) ?? '')
  await page.waitForFunction(() => document.querySelector('[data-testid=connector-error]')?.getAttribute('data-code') === 'expired', null, { timeout: t(10_000) })
  check(/expired/.test((await errLine().textContent()) ?? ''), 'an expired code says so and offers Try again', (await errLine().textContent()) ?? '')
  check((await connectBtn().textContent())?.trim() === 'Try again', 'Try again after expiry')

  // ---- attempt 3 (pending): Cancel returns quietly to the start; layout checks while the code is up ----
  await connectBtn().click()
  await waitCode()
  check((await errLine().count()) === 0, 'the old failure is hidden while a new code is up')
  for (const [w, h] of [[1024, 640], [1600, 1000]]) {
    await setWindowSize(app, page, w, h)
    for (const theme of ['dark', 'light']) {
      await setThemeAndWait(page, theme)
      const over = await dialogOverflow()
      check(over <= 0, `code step: no horizontal overflow in the dialog at ${w}x${h} ${theme}`, String(over))
      const box = await step().locator('[data-testid=device-code]').boundingBox()
      check(!!box && box.width > 0 && box.height >= 24, `code step: the code is large at ${w}x${h} ${theme}`, JSON.stringify(box))
      const fits = await dialog().evaluate((d) => {
        const body = d.querySelector('.dialog-body')?.getBoundingClientRect()
        const last = d.querySelector('[data-testid=device-expiry]')?.getBoundingClientRect()
        return !!body && !!last && last.bottom <= body.bottom + 1 && last.top >= body.top - 1
      })
      check(fits, `code step: the whole step is in view without scrolling at ${w}x${h} ${theme}`)
      await shot(`code-${w}x${h}-${theme}`)
    }
  }
  await setThemeAndWait(page, 'dark')
  await setWindowSize(app, page, 1280, 800)
  await dialog().locator('[data-testid=connector-cancel]').click()
  await step().waitFor({ state: 'detached', timeout: t(5000) })
  await sleep(400)
  check((await errLine().count()) === 0, 'Cancel returns to the start without an error')
  check((await connectBtn().textContent())?.trim() === 'Sign in with GitHub', 'after Cancel the primary action reads "Sign in with GitHub" again', (await connectBtn().textContent()) ?? '')
  check(!(await dialog().locator('[data-testid=connector-variant][data-variant=signin-full] input').isDisabled()), 'after Cancel the access choice is open again')

  // ---- attempt 4 (pending): Escape cancels and closes; a re-open shows no stale code ----
  await connectBtn().click()
  await waitCode()
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'detached', timeout: t(10_000) })
  check(true, 'Escape closes the dialog while waiting')
  await openDialog()
  await sleep(500)
  check((await step().count()) === 0, 'a re-open shows no stale code')
  // Main keeps the last real failure (attempt 2's expiry) across cancels, so a re-open may show it with Try again.
  const reopenErr = (await errLine().count()) ? ((await errLine().textContent()) ?? '') : ''
  check(reopenErr === '' || /expired/.test(reopenErr), 'a re-open shows at most the last real failure, never the cancel', reopenErr)
  check(!(await connectBtn().isDisabled()), 'a re-open can start a new sign-in')

  // ---- attempt 5 (success) ----
  await connectBtn().click()
  await waitCode()
  await dialog().locator('[data-testid=connector-status]').waitFor({ timeout: t(15_000) })
  check(/Connected as mock@example\.com/.test((await dialog().locator('[data-testid=connector-status]').textContent()) ?? ''), 'success shows the connected state with the account')
  check((await focused()) === 'connector-test', 'focus moves to Check connection after the sign-in', String(await focused()))
  check(await dialog().locator('[data-testid=connector-variant][data-variant=signin-readonly] input').isChecked(), 'connected on the read-only sign-in')
  await shot('connected')

  // Clean up for later scripts sharing a data dir: remove the service.
  await dialog().locator('[data-testid=connector-remove]').click()
  await page.getByRole('dialog').last().getByRole('button', { name: 'Remove service', exact: true }).click()
  await dialog().waitFor({ state: 'detached', timeout: t(10_000) })
  await page.locator('[data-testid=connector-tile][data-connector=github][data-state=available]').waitFor({ timeout: t(10_000) })
  check(true, 'GitHub removed again')
} catch (e) {
  check(false, 'device sign-in flow ran without throwing', e.stack ?? String(e))
  await shot('error').catch(() => {})
} finally {
  await app.close().catch(() => {})
}
finish('e2e/connectors-device')
