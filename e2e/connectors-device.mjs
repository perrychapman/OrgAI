// Token- and network-free (ORGAI_MOCK=1, ORGAI_MOCK_DEVICE_SIGNIN): "Sign in with GitHub" in the connector dialog.
// One launch with ORGAI_MOCK_DEVICE_SIGNIN=declined,expired,disabled,network,pending,pending,success walks: the grouped
// choices and their plain words (three headings, no maintainer notes, the read-only copy), the code step (code, Copy
// code and its status, page, Open GitHub only on github.com/login/device, browser line, expiry line, one polite
// announcement, focus on Copy code), key repeat starting one sign-in only, and for each failure (declined, expired,
// disabled, network) at 1024x640 and 1600x1000 in both themes: the sentence and its action fully inside the visible
// body, in the place the code step was, focus on the primary action, no "Remove service" or sign-out text, and the
// gallery tile back to "Sign in" (nothing half-added). The token fallback (no stale error, "Add token", why line,
// enabled once a token is typed), Cancel and Escape while pending (no stale code), then success: who and what access at
// the top in view at both sizes, Sign out wording and focus on the primary button after the confirm, and signing in again.
// The launch without the variable (sign-in listed first, token and own-app choices still there) is in e2e/connectors.mjs.
import { check, finish, launch, openAppSettings, setThemeAndWait, setWindowSize, sleep, t } from './lib.mjs'

process.env.ORGAI_MOCK = '1'
process.env.ORGAI_MOCK_DEVICE_SIGNIN = 'declined,expired,disabled,network,pending,pending,success'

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
/** Is the element (by selector inside the dialog) fully inside the dialog body's visible area, with no scrolling? */
const inBody = (selector) =>
  dialog().evaluate((d, sel) => {
    const body = d.querySelector('.dialog-body')?.getBoundingClientRect()
    const el = d.querySelector(sel)
    if (!body || !el) return { found: false }
    const r = el.getBoundingClientRect()
    return { found: true, ok: r.height > 0 && r.top >= body.top - 1 && r.bottom <= body.bottom + 1, top: Math.round(r.top), bottom: Math.round(r.bottom), bodyTop: Math.round(body.top), bodyBottom: Math.round(body.bottom) }
  }, selector)
/** Is the element inside the dialog's own box (the footer sits outside the scrolling body)? */
const inDialog = (selector) =>
  dialog().evaluate((d, sel) => {
    const box = d.getBoundingClientRect()
    const el = d.querySelector(sel)
    if (!el) return false
    const r = el.getBoundingClientRect()
    return r.height > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1
  }, selector)
const tileState = () => tile('github').getAttribute('data-state')
async function waitTileAvailable(label) {
  await page.waitForFunction(() => document.querySelector('[data-testid=connector-tile][data-connector=github]')?.getAttribute('data-state') === 'available', null, { timeout: t(10_000) }).catch(() => {})
  const s = await tileState()
  check(s === 'available', `${label}: the GitHub tile is back to "Sign in", not "Finish setup" or "Error"`, String(s))
  check(/Sign in/.test((await tile('github').locator('[data-testid=connector-action]').textContent()) ?? ''), `${label}: the tile button still reads "Sign in"`)
}
const noRemove = async (label) => {
  check((await dialog().locator('[data-testid=connector-remove]').count()) === 0, `${label}: no "Remove service" before the sign-in connected`)
  check((await dialog().locator('[data-testid=connector-disconnect]').count()) === 0, `${label}: no Sign out button before the sign-in connected`)
  check(!/Signs OrgAI out|Signs out|Remove service/.test((await dialog().innerText()) ?? ''), `${label}: no sign-out or remove text in the dialog`)
}

try {
  await setWindowSize(app, page, 1280, 800)
  await openGallery()
  check((await tile('github').locator('[data-testid=connector-action]').textContent())?.trim() === 'Sign in', 'with the mock sign-in, the GitHub tile offers "Sign in"')
  await openDialog()

  // ---- the choices in plain words, grouped ----
  const variantText = async (id) => ((await dialog().locator(`[data-testid=connector-variant][data-variant=${id}]`).innerText()) ?? '').replace(/\s+/g, ' ')
  check(await dialog().locator('[data-testid=connector-variant][data-variant=signin-readonly] input').isChecked(), 'the read-only sign-in is preselected')
  const headings = await dialog().locator('[data-testid=connector-variant-group] h3').allTextContents()
  check(JSON.stringify(headings) === JSON.stringify(['Sign in with GitHub', 'Paste a token', 'Use your own GitHub app']), 'the six choices sit under three plain headings', JSON.stringify(headings))
  const groupLines = await dialog().locator('[data-testid=connector-variant-group] .connector-group-line').allTextContents()
  check(groupLines.length === 3 && groupLines.every((l) => l.trim().length > 10), 'each group has one explaining line', JSON.stringify(groupLines))
  check(/register their own app/.test(groupLines[2] ?? ''), 'the own-app group says it is for organisations that register their own app', groupLines[2] ?? '')
  check((await dialog().locator('[data-testid=connector-variant-group][data-group=signIn] [data-testid=connector-variant]').count()) === 2, 'two sign-in choices sit in the first group')
  // Settings review M4: each choice is a short plain label and one plain sentence; scopes and headers are one closed "Technical details".
  const shortRo = (await variantText('signin-readonly')).trim()
  check(/^Read only \(recommended\) Agents can look things up but cannot create, edit or delete anything\. GitHub's sign-in screen will say OrgAI can write\. OrgAI turns the write tools off for this connection\.$/.test(shortRo), 'the read-only sign-in is a short label, one plain sentence and the consent warning, visible before Technical details is opened', shortRo)
  check((await dialog().locator('[data-testid=connector-variant][data-variant=signin-readonly] [data-testid=connector-consent-notice]').isVisible()) && (await dialog().locator('[data-testid=connector-variant][data-variant=signin-full] [data-testid=connector-consent-notice]').count()) === 0, 'the consent warning shows with the read-only choice only')
  check(!/scope|header|X-MCP-Readonly|enforced|\brepo\b/i.test(shortRo), 'the visible read-only choice has no scope, header or X-MCP-Readonly', shortRo)
  check((await variantText('signin-full')).trim().startsWith('Read and change Agents can also create, edit or delete things'), 'the full sign-in reads "Read and change" with one plain sentence', await variantText('signin-full'))
  check((await dialog().locator('[data-testid=connector-variant][data-variant=readonly]').evaluate((el) => el.closest('[data-testid=connector-variant-group]')?.getAttribute('data-group'))) === 'token' && (await dialog().locator('[data-testid=connector-variant][data-variant=app-readonly]').evaluate((el) => el.closest('[data-testid=connector-variant-group]')?.getAttribute('data-group'))) === 'ownApp', 'the token and own-app choices sit under their own headings with the same short labels')
  const tech = dialog().locator('[data-testid=connector-tech]')
  check((await tech.count()) === 1 && (await tech.evaluate((el) => !el.open)), 'one "Technical details" disclosure is closed at first')
  check(!/X-MCP-Readonly|"repo" scope/.test((await dialog().innerText()) ?? ''), 'no scope or header name shows while Technical details is closed')
  check(!((await dialog().locator('[data-testid=connector-ease]').getAttribute('class')) ?? '').includes('tone-success') && /Not signed in/.test((await dialog().locator('[data-testid=connector-ease]').textContent()) ?? ''), 'the chip beside "by GitHub" says "Not signed in" and is not success-coloured')
  check((await connectBtn().textContent())?.trim() === 'Sign in with GitHub', 'the primary action reads "Sign in with GitHub"', (await connectBtn().textContent()) ?? '')
  check((await dialog().locator('input[type=password], input#client-id').count()) === 0, 'no client id, secret or token field for the sign-in')
  check((await focused()) === 'connector-connect', 'focus starts on "Sign in with GitHub"', String(await focused()))
  const startText = (await dialog().innerText()) ?? ''
  check(!/Unverified|integration guide|dynamic client registration|tried live|callback URL/i.test(startText), 'no maintainer note shows in the dialog', startText.match(/.{0,40}(Unverified|integration guide|tried live).{0,40}/i)?.[0] ?? '')
  check(/organisation owner may need to approve OrgAI's GitHub app/.test(startText), 'one plain line says an organisation owner may need to approve the app')
  await tech.locator('summary').click()
  const detailRo = ((await tech.locator('li[data-variant=signin-readonly] [data-testid=connector-variant-detail]').textContent()) ?? '').replace(/\s+/g, ' ')
  check(/permission that includes writing/.test(detailRo) && /limits this connection to reading/.test(detailRo) && /repo/.test(detailRo) && /header OrgAI sends \(X-MCP-Readonly\)/.test(detailRo), 'Technical details names the permission, the limit and the header', detailRo)
  await tech.locator('summary').click()
  check(await tech.evaluate((el) => !el.open), 'Technical details closes again')
  await connectBtn().focus()
  await noRemove('start')

  // ---- attempt 1 (declined) at 1024x640, started from the keyboard with key repeat: only one sign-in starts ----
  await setWindowSize(app, page, 1024, 640)
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.down('Enter')
  await page.keyboard.up('Enter')
  await waitCode()
  check((await step().locator('[data-testid=device-code]').textContent()) === 'MOCK-2468', 'the code is shown as text')
  check((await step().locator('h3').textContent()) === 'Enter this code on GitHub', 'the step has its heading')
  check((await step().locator('[data-testid=device-uri]').textContent()) === 'https://github.com/login/device', 'the page address is shown as plain text')
  check((await step().locator('[data-testid=device-open]').getAttribute('href')) === 'https://github.com/login/device', 'Open GitHub links the github.com/login/device page')
  check((await step().locator('[data-testid=device-open]').getAttribute('target')) === '_blank', 'Open GitHub goes through the external-link path')
  check(/did not open your browser/.test((await step().locator('[data-testid=device-browser]').textContent()) ?? ''), 'the step says the browser was not opened')
  check((await step().locator('[data-testid=device-expiry]').textContent()) === 'Expires in 15 min.', 'the expiry line reads "Expires in 15 min."', (await step().locator('[data-testid=device-expiry]').textContent()) ?? '')
  check((await step().locator('[data-testid=device-expiry]').evaluate((el) => !el.closest('[aria-live],[role=status],[role=alert]'))), 'the expiry line is not in a live region')
  const announce = (await step().locator('[data-testid=device-announce]').textContent()) ?? ''
  check(/M O C K dash 2 4 6 8/.test(announce) && (await step().locator('[data-testid=device-announce]').getAttribute('aria-live')) === 'polite', 'the code is announced once through a polite live region', announce)
  check((await focused()) === 'device-copy', 'focus moves to Copy code when the code arrives', String(await focused()))
  check(await step().locator('[data-testid=device-code]').evaluate((el) => getComputedStyle(el).userSelect === 'all' || getComputedStyle(el).webkitUserSelect === 'all'), 'the code selects as one piece')
  await noRemove('while waiting')
  check((await dialog().locator('[data-testid=connector-cancel]').count()) === 1, 'Cancel is in the footer while waiting')
  // Copy by keyboard; the status is a polite region.
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('[data-testid=device-copy]')?.textContent?.includes('Copied'), null, { timeout: t(3000) }).catch(() => {})
  const clip = await app.evaluate(({ clipboard }) => clipboard.readText())
  check(clip === 'MOCK-2468', 'Copy code puts the code on the clipboard', clip)
  const copyStatus = step().locator('[data-testid=device-copy-status]')
  check(((await copyStatus.textContent()) ?? '') === 'Code copied' && (await copyStatus.getAttribute('role')) === 'status', 'a polite status says "Code copied"', (await copyStatus.textContent()) ?? '')
  check((await dialog().locator('[data-testid=connector-waiting]').textContent())?.trim() === 'Waiting for GitHub…', 'the footer says it is waiting for GitHub')
  await errLine().waitFor({ timeout: t(10_000) })
  check((await errLine().getAttribute('data-code')) === 'declined', 'only one sign-in started: the first outcome (declined) landed', (await errLine().getAttribute('data-code')) ?? '')
  check(/nothing was connected/.test((await errLine().textContent()) ?? ''), 'a decline says nothing was connected', (await errLine().textContent()) ?? '')
  check((await step().count()) === 0, 'the code step is gone after the decline')
  check((await connectBtn().textContent())?.trim() === 'Try again', 'the primary action offers Try again')

  /** The checks every failed sign-in has to pass, at the current size and theme. */
  async function failureChecks(label, { action }) {
    const e = await inBody('[data-testid=connector-error]')
    check(e.found && e.ok, `${label}: the failure sentence is fully inside the visible body without scrolling`, JSON.stringify(e))
    const top = await dialog().evaluate((d) => {
      const body = d.querySelector('.dialog-body')
      const head = d.querySelector('.connector-dlg-head')?.getBoundingClientRect()
      const err = d.querySelector('[data-testid=connector-error]')?.getBoundingClientRect()
      const variants = d.querySelector('.connector-variants')?.getBoundingClientRect()
      return { scrollTop: body?.scrollTop ?? -1, belowHead: !!head && !!err && err.top >= head.bottom - 1, aboveChoices: !!err && !!variants && err.bottom <= variants.top + 1 }
    })
    check(top.scrollTop === 0 && top.belowHead && top.aboveChoices, `${label}: the failure is at the top of the body, where the code step was, above the choices`, JSON.stringify(top))
    if (action === 'token') {
      const b = await inBody('[data-testid=connector-use-token]')
      check(b.found && b.ok, `${label}: "Use a personal access token instead" is fully inside the visible body`, JSON.stringify(b))
      check((await focused()) === 'connector-use-token', `${label}: focus lands on the primary action, the token button`, String(await focused()))
    } else {
      check(await inDialog('[data-testid=connector-connect]'), `${label}: Try again is inside the dialog`)
      check((await focused()) === 'connector-connect', `${label}: focus lands on Try again`, String(await focused()))
    }
    await noRemove(label)
    const over = await dialogOverflow()
    check(over <= 0, `${label}: no horizontal overflow`, String(over))
  }
  await failureChecks('declined 1024x640 dark', { action: 'retry' })
  await shot('declined-1024x640-dark')
  await waitTileAvailable('declined')

  // ---- attempt 2 (expired), 1600x1000 light ----
  await setWindowSize(app, page, 1600, 1000)
  await setThemeAndWait(page, 'light')
  await connectBtn().click()
  await waitCode()
  check((await errLine().count()) === 0, 'the old failure is hidden while a new code is up')
  check(/less than a minute|expired/.test((await step().locator('[data-testid=device-expiry]').textContent()) ?? ''), 'a code about to expire says so', (await step().locator('[data-testid=device-expiry]').textContent()) ?? '')
  await page.waitForFunction(() => document.querySelector('[data-testid=connector-error]')?.getAttribute('data-code') === 'expired', null, { timeout: t(10_000) })
  check(/expired/.test((await errLine().textContent()) ?? ''), 'an expired code says so and offers Try again', (await errLine().textContent()) ?? '')
  check((await connectBtn().textContent())?.trim() === 'Try again', 'Try again after expiry')
  await failureChecks('expired 1600x1000 light', { action: 'retry' })
  await shot('expired-1600x1000-light')
  await waitTileAvailable('expired')

  // ---- attempt 3 (disabled), 1024x640 light: the way out is a token ----
  await setWindowSize(app, page, 1024, 640)
  await connectBtn().click()
  await waitCode()
  await page.waitForFunction(() => document.querySelector('[data-testid=connector-error]')?.getAttribute('data-code') === 'deviceFlowDisabled', null, { timeout: t(10_000) })
  check(/problem with OrgAI's sign-in app for GitHub/.test((await errLine().textContent()) ?? ''), 'a disabled sign-in app says it is a problem with OrgAI\'s app', (await errLine().textContent()) ?? '')
  await failureChecks('disabled 1024x640 light', { action: 'token' })
  await shot('disabled-1024x640-light')
  await waitTileAvailable('disabled')
  await dialog().locator('[data-testid=connector-use-token]').click()
  await page.waitForFunction(() => document.querySelector('[data-testid=connector-variant][data-variant=readonly] input')?.checked === true, null, { timeout: t(5000) })
  check((await dialog().locator('[data-testid=connector-variant][data-variant=readonly] input').isChecked()), 'the token fallback keeps the same access (read-only)')
  check((await errLine().count()) === 0 && (await dialog().locator('[data-testid=connector-failure]').count()) === 0, 'the old sign-in error is gone after switching to a token')
  check((await connectBtn().textContent())?.trim() === 'Add token', 'the primary button is the token flow\'s normal one: "Add token"', (await connectBtn().textContent()) ?? '')
  check((await dialog().locator('[data-testid=connector-token-why]').textContent())?.trim() === 'Sign-in is not available right now, so paste a token instead.', 'one line says why the user is here')
  const why = await inBody('[data-testid=connector-token-why]')
  check(why.found && why.ok, 'the why line is in view next to the token field at 1024x640', JSON.stringify(why))
  check((await connectBtn().isDisabled()) === true, 'Add token is disabled until a token is typed')
  check(await dialog().evaluate((d) => document.activeElement === d.querySelector('input[type=password]')), 'focus is in the token field')
  await dialog().locator('input[type=password]').fill('ghp_e2e_fake_token')
  check((await connectBtn().isDisabled()) === false, 'Add token is enabled once a token is typed')
  check(/signs? OrgAI out|Remove service/.test((await dialog().innerText()) ?? '') === false, 'no remove or sign-out text in the token form either')
  await shot('token-fallback-1024x640-light')
  // Back to the sign-in: the why line goes with the choice.
  await dialog().locator('[data-testid=connector-variant][data-variant=signin-readonly] input').check()
  check((await dialog().locator('[data-testid=connector-token-why]').count()) === 0, 'the why line is gone after picking the sign-in again')
  check((await connectBtn().textContent())?.trim() === 'Sign in with GitHub', 'picking the sign-in again restores "Sign in with GitHub"')

  // ---- attempt 4 (network), 1600x1000 dark ----
  await setWindowSize(app, page, 1600, 1000)
  await setThemeAndWait(page, 'dark')
  await connectBtn().click()
  await waitCode()
  await page.waitForFunction(() => document.querySelector('[data-testid=connector-error]')?.getAttribute('data-code') === 'network', null, { timeout: t(10_000) })
  check(/Could not reach GitHub/.test((await errLine().textContent()) ?? ''), 'a network failure says GitHub could not be reached', (await errLine().textContent()) ?? '')
  await failureChecks('network 1600x1000 dark', { action: 'retry' })
  await waitTileAvailable('network')

  // ---- attempt 5 (pending): layout while the code is up, a failed copy, then Cancel returns quietly ----
  await connectBtn().click()
  await waitCode()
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
  // A clipboard that refuses: the button says nothing changed and a polite message says how to continue.
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('denied')), configurable: true })
  })
  await step().locator('[data-testid=device-copy]').click()
  await step().locator('[data-testid=device-copy-failed]').waitFor({ timeout: t(3000) })
  check(/Could not copy/.test((await step().locator('[data-testid=device-copy-status]').textContent()) ?? '') && (await step().locator('[data-testid=device-copy]').textContent())?.trim() === 'Copy code', 'a failed copy says so in a polite status and the button stays "Copy code"', (await step().locator('[data-testid=device-copy-status]').textContent()) ?? '')
  await page.evaluate(() => {
    delete navigator.clipboard.writeText
  })
  await dialog().locator('[data-testid=connector-cancel]').click()
  await step().waitFor({ state: 'detached', timeout: t(5000) })
  await sleep(400)
  check((await errLine().count()) === 0, 'Cancel returns to the start without an error')
  check((await connectBtn().textContent())?.trim() === 'Sign in with GitHub', 'after Cancel the primary action reads "Sign in with GitHub" again', (await connectBtn().textContent()) ?? '')
  check((await focused()) === 'connector-connect', 'after Cancel focus is on the primary button', String(await focused()))
  check(!(await dialog().locator('[data-testid=connector-variant][data-variant=signin-full] input').isDisabled()), 'after Cancel the access choice is open again')
  await noRemove('after Cancel')
  await waitTileAvailable('Cancel')

  // ---- attempt 6 (pending): Escape cancels and closes; a re-open shows no stale code and no error ----
  await connectBtn().click()
  await waitCode()
  await page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'detached', timeout: t(10_000) })
  check(true, 'Escape closes the dialog while waiting')
  await waitTileAvailable('Escape')
  await openDialog()
  await sleep(500)
  check((await step().count()) === 0, 'a re-open shows no stale code')
  check((await errLine().count()) === 0, 'a re-open shows no error for a sign-in that never connected')
  check(!(await connectBtn().isDisabled()), 'a re-open can start a new sign-in')

  // ---- attempt 7 (success) ----
  await connectBtn().click()
  await waitCode()
  await dialog().locator('[data-testid=connector-status]').waitFor({ timeout: t(15_000) })
  check(/Connected as mock@example\.com/.test((await dialog().locator('[data-testid=connector-status]').textContent()) ?? ''), 'success shows the connected state with the account')
  check((await focused()) === 'connector-test', 'focus moves to Check connection after the sign-in', String(await focused()))
  check(await dialog().locator('[data-testid=connector-variant][data-variant=signin-readonly] input').isChecked(), 'connected on the read-only sign-in')
  const summary = (await dialog().locator('[data-testid=connector-access-summary]').textContent()) ?? ''
  check(/Read-only/.test(summary) && !/Read and write/.test(summary), 'the connected summary says the access in words: "Read-only"', summary)
  for (const [w, h] of [[1024, 640], [1600, 1000]]) {
    await setWindowSize(app, page, w, h)
    for (const theme of ['dark', 'light']) {
      await setThemeAndWait(page, theme)
      const where = await dialog().evaluate((d) => {
        const body = d.querySelector('.dialog-body')
        const bb = body?.getBoundingClientRect()
        const q = (s) => d.querySelector(s)?.getBoundingClientRect()
        const status = q('[data-testid=connector-status]')
        const acc = q('[data-testid=connector-access-summary]')
        const test = q('[data-testid=connector-test]')
        const variants = q('.connector-variants')
        const inView = (r) => !!r && !!bb && r.top >= bb.top - 1 && r.bottom <= bb.bottom + 1
        return { scrollTop: body?.scrollTop, status: inView(status), access: inView(acc), test: inView(test), listBelow: !!variants && !!acc && variants.top >= acc.bottom - 1 }
      })
      check(where.status && where.access && where.test && where.listBelow, `connected: who and what access are at the top, in view, above the access list at ${w}x${h} ${theme}`, JSON.stringify(where))
      check((await dialogOverflow()) <= 0, `connected: no horizontal overflow at ${w}x${h} ${theme}`)
    }
  }
  await shot('connected-1024x640-light')
  await setThemeAndWait(page, 'dark')
  await setWindowSize(app, page, 1280, 800)
  check((await dialog().locator('[data-testid=connector-locked]').textContent())?.includes('Sign out to change it'), 'the locked line says "Sign out to change it"', (await dialog().locator('[data-testid=connector-locked]').textContent()) ?? '')
  check((await dialog().locator('[data-testid=connector-disconnect]').textContent())?.trim() === 'Sign out', 'a signed-in service has "Sign out", not "Disconnect"', (await dialog().locator('[data-testid=connector-disconnect]').textContent()) ?? '')
  check(/Signs OrgAI out of GitHub on this computer\. Your GitHub account is not changed\./.test((await dialog().locator('.connector-danger').innerText()) ?? ''), 'the note under Sign out says what it does')
  check((await dialog().locator('[data-testid=connector-remove]').count()) === 1, 'Remove service shows once connected')
  await dialog().locator('[data-testid=connector-test]').click()
  await dialog().locator('[data-testid=connector-tools]').waitFor({ timeout: t(10_000) }).catch(() => {})

  // "What the team can do" in the dialog: the sentence reads whole, and a connected service is not "last sign-in failed".
  await dialog().locator('[data-testid=connector-test]').waitFor()
  await dialog().locator('[data-testid=connector-detail-toggle]').click().catch(() => {})
  const detail = await dialog().locator('[data-testid=connector-detail-note]').textContent({ timeout: t(3000) }).catch(() => null)
  if (detail && /Connected as/.test(detail)) check(/act as this account and can use every tool the service offers/.test(detail), 'the facts sentence reads whole', detail)
  else check(false, 'the connected GitHub facts say "Connected as"', String(detail))

  // Sign out: the word, the confirm, and focus on the primary button after it.
  await dialog().locator('[data-testid=connector-disconnect]').click()
  const confirmDlg = page.getByRole('dialog').last()
  check(/Sign out of GitHub\?/.test((await confirmDlg.textContent()) ?? ''), 'the confirm is titled "Sign out of GitHub?"', ((await confirmDlg.textContent()) ?? '').slice(0, 120))
  check(/Your GitHub account is not changed/.test((await confirmDlg.textContent()) ?? ''), 'the confirm says the GitHub account is not changed')
  await confirmDlg.getByRole('button', { name: 'Sign out', exact: true }).click()
  await connectBtn().waitFor({ timeout: t(10_000) })
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'connector-connect', null, { timeout: t(3000) }).catch(() => {})
  check((await focused()) === 'connector-connect', 'after the sign-out confirm, focus is on the primary button, not the page body', String(await focused()))
  check((await connectBtn().textContent())?.trim() === 'Sign in with GitHub', 'after sign-out the dialog offers "Sign in with GitHub" again')
  await noRemove('after sign-out')

  // Sign in again (the last outcome repeats), then clean up: remove the service so later scripts start clean.
  await connectBtn().click()
  await dialog().locator('[data-testid=connector-status]').waitFor({ timeout: t(15_000) })
  check(true, 'signing in again after a sign-out connects')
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
