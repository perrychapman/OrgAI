# UX review: Sign in with GitHub (device sign-in)

Reviewer: UX Researcher. Build: 4857e404 (dev merge), `npm run build`, run with `ORGAI_MOCK=1`, throwaway data dir, `ORGAI_MOCK_DEVICE_SIGNIN` set per walk (sequences such as `declined,expired,network,disabled,badclient,pending,pending,success`; the last walk used `pending,success,...`). Also one launch without the variable.
Sizes: 1024x640 and 1600x1000. Themes: dark and light (`data-theme`). Mouse walk, then a keyboard-only pass at 1024x640.
Spec compared with: the brief for this change (no separate design doc read). Shots: `e2e/shots/ux/github-sign-in/` (gitignored). Walk scripts are beside them.

Severity words used here: blocker / should fix / nice to have.

## Status after the fix round (UI Engineer, 2026-12-11)

Each finding below, with what was done. Evidence: `e2e/connectors-device.mjs` (mock outcomes
`declined,expired,disabled,network,pending,pending,success`, bounding boxes at 1024x640 and 1600x1000, both themes),
`e2e/connectors.mjs`, `connectorFlow.test.ts`, `connectors.test.ts`. Renderer facts: `docs/agent-notes/renderer.md`
"Sign in with GitHub, renderer".

| # | Finding | Status | What changed |
| --- | --- | --- | --- |
| 1 | Failure out of view at 1024x640 | fixed | The sentence and its action sit at the top of the body where the code step was; asserted by bounding box for declined, expired, disabled and network; focus lands on Try again, or on "Use a personal access token instead" when that is the way out. |
| 2 | Token fallback dead end | fixed | Old error gone (a saved error counts only for the variant the entry was made with), button is "Add token" and enabled once a token is typed, one line above the field says why. |
| 3 | "Remove service" / "Signs out" before connected; tile "Finish setup" / "Error" | fixed | Sign out and Remove show only when connected (never while waiting). A sign-in that ends without connecting removes the entry it created, so the tile stays "Sign in". No runtime change needed. A signed-out device entry has no Remove in the dialog (open, minor). |
| 4 | Disconnect wording and lost focus | fixed | "Sign out" for signed-in entries ("Disconnect" kept for token entries), confirm "Sign out of GitHub?", focus on the primary button after it. |
| 5 | Connected state buried | fixed | Who is signed in and "Read-only" / "Read and write" at the top, in view at both sizes, with Check connection; the locked access list is below. |
| 6 | Read-only copy heavy and jargony | fixed | Plain main sentence (permission that includes writing; OrgAI limits it to reading), detail line names the "repo" scope and the X-MCP-Readonly header, no "enforced". The own-app card keeps its older wording (open). |
| 7 | Six cards, own app unexplained | fixed | Three headings with one line each when a sign-in variant exists; unchanged flat list otherwise. No collapsing. The read / full choice is still one card each. |
| 8 | Maintainer notes shown | fixed | The dialog and the Tools detail panel filter notes for a service with a sign-in variant (rule in `noteForUser`); catalogue notes unchanged. "Not yet tested with OrgAI" stays. |
| 9 | Code step details | partly fixed | Added a polite "Code copied" / "Could not copy" status. The intro line, "After you enter it ..." and "Cancel stops waiting" lines were not added (nice to have, open). Expiry countdown not observed over time (open). |
| 10 | Escape and focus | fixed | Escape and Cancel leave no tile state behind, and a reopen shows no error for a sign-in that never connected. |
| 11 | Consistency | fixed | Failure wording is one map (`deviceFailure`) used by the dialog and, through `savedFailureWords`, the detail panel; the garbled connected sentence now reads "Roles that may use it act as this account and can use every tool the service offers." |
| - | Not driven (screen reader speech, real GitHub, library "Authorize" control) | open | Still not driven; the control got code fixes (focus return, "Getting a sign-in code") that no e2e reaches. |

## Verdict: WORKS, with two things that make failures and sign-out hard to follow

The happy path is good. A first-time user finds "Sign in" on the GitHub tile, the dialog opens with focus on "Sign in with GitHub", the code arrives large, monospaced and with a Copy button, the page address and "Open GitHub" sit under it, and success lands on "Connected as ...". Key repeat starts one sign-in only. The code step fits in view at both sizes and in both themes.

Two problems matter most. At 1024x640 every failure message (declined, expired, network, "problem with OrgAI's sign-in app") appears far below the visible part of the dialog, so the user presses the button, the code vanishes and nothing says why. And "Use a personal access token instead" turns into a dead end: the dialog keeps the red sign-in error, the button still says "Try again" and is disabled.

## Findings, ranked

### 1. Blocker-ish: the failure message is out of view at 1024x640 (also at 1600x1000 after a scroll)
Where: Tools and services > GitHub dialog, any failed sign-in. Shots: `07-declined-1024-dark`, `10-disabled-1024-dark`, `20-disabled-scrolled-1024-dark`.
Repro: 1024x640, open GitHub, press "Sign in with GitHub" with `declined` (or `disabled`, `expired`, `network`). Measured with `disabled`: the error line's top is at y=1095 while the dialog body ends at y=566 (scrollTop 0), about 530 px below the visible area; the body is 1038 px tall in a 493 px viewport. At 1600x1000 it was at y=749, inside the body only because the body was already scrolled.
What the user thinks: "The code disappeared and the button now says Try again. Did it work? What went wrong?" For "problem with OrgAI's sign-in app" the way out ("Use a personal access token instead") is also below the fold, so the user's one useful option is invisible.
Fix: show the result where the code step was (top of the body, in the same box), and scroll or focus it into view. Keep the footer button. Move focus to the message (or make it a live region that is announced) instead of leaving it on "Try again". The message sentences themselves are fine (see 4).

### 2. Should fix: "Use a personal access token instead" lands in a state that still says the sign-in failed
Where: same dialog, after the disabled / badclient failure. Shot: `23-after-pat-button-1600-light`.
Repro: trigger `disabled`, press "Use a personal access token instead".
What happens: the access choice jumps to "Personal access token, read-only", focus goes to the token field (good), but: the red line "GitHub has not turned on device sign-in for OrgAI's app. Use a personal access token for now." stays under the token field; the footer button still reads "Try again" and is greyed out until a token is typed; the dialog title changes to "Add GitHub with a token" with no explanation. "Try again" suggests retrying the sign-in, not saving a token.
Fix: when switching variant, clear the sign-in error and relabel the primary button "Add token" (as in the launch without the mock variable). If you want to keep a note, put a calm line above the field: "Sign-in with GitHub is not available right now. Paste a personal access token instead."

### 3. Should fix: "Remove service" and "Signs out. The service stays." appear before anything is connected, and sit next to Cancel
Where: dialog after any attempt (declined, expired, while waiting). Shots: `05-code-1024-dark` (tab order), `20-disabled-scrolled-1024-dark`.
Repro: start a sign-in, press Tab from Copy code: Copy code, Open GitHub, then "Remove service", then Cancel (tab order observed: `device-open`, `connector-remove`, `connector-cancel`). After a failed attempt the footer area shows "Signs out. The service stays." (no Disconnect button, nothing to sign out of) and "Remove service".
What the user thinks: a half-added service exists and the destructive "Remove service" is one Tab from Cancel. Also the tile now reads "Finish setup" (after Escape or cancel) or "Error / Fix" (after a failed attempt) for a service the user never finished adding.
Fix: show the remove / sign-out block only when the connector is connected; before that, Cancel and Close are enough. If the service must exist after the first attempt, name that on the tile ("Not signed in") and keep Remove out of the waiting state.

### 4. Should fix: disconnect (sign out) is worded three ways and focus is lost afterwards
Where: connected dialog. Shots: `42-connected-1024-dark`, `49-after-signout-1600-dark`.
The button is "Disconnect" with the note "Signs out. The service stays."; the confirm says "Disconnect GitHub? This signs OrgAI out of the service on this computer. No project uses it right now."; the sign-in button was "Sign in". A user asked "how do I sign out?" has to map "Disconnect" to it by reading the note. After the confirm, keyboard focus drops to the page body (observed `BODY`), so a keyboard user restarts from the top of the app. The dialog itself reverts correctly to "Sign in with GitHub", and signing in again worked (connected as mock@example.com a second time).
Fix: label the button "Sign out" for sign-in connectors (keep "Disconnect" for token ones if you want) and keep the note: "Signs OrgAI out of GitHub on this computer. Your GitHub account is not changed." After the confirm, put focus on "Sign in with GitHub".

### 5. Should fix: the connected state is at the bottom of a long dialog and does not say what access was granted
Where: connected dialog at both sizes. Shots: `42-connected-1024-dark`, `47-connected-1600-light`.
Repro: sign in successfully. Focus goes to "Check connection" and the dialog scrolls to the bottom, so the first thing seen is a list of the six access options with a faint disabled radio on the chosen one, then "Access is fixed once connected. Disconnect to change it." and "Connected as mock@example.com" under it. At 1600x1000 the status line is still below the fold on opening (visible only after scrolling). The access that applies ("read-only") is only shown as a disabled, low-contrast selected card.
What the user thinks: "Did it connect? As whom? Can agents write?"
Fix: put one summary line at the top once connected: "Connected as mock@example.com. Agents can read; they cannot change anything." (or "... can read and change things"). Hide the unchosen options while connected, or collapse them under "Change access" (which is Disconnect). The side panel already says "Connected as mock@example.com" and "Read tools only"; reuse that sentence.

### 6. Should fix: the read-only sign-in explanation is accurate but heavy and mixes jargon
Where: the preselected option. Shot: `02-dialog-1024-dark`.
Text now: "You type a short code on github.com; no app or token to create. GitHub is asked for the repo scope, which can also write; read-only is enforced by a header OrgAI sends (X-MCP-Readonly), which switches on only the read tools. Agents can look things up but cannot create, edit or delete anything."
It is not buried (it is inside the selected card, above the fold at both sizes), and it is honest. But "scope", "header" and "X-MCP-Readonly" mean nothing to someone who has never made an OAuth app, and "which can also write" next to "cannot create, edit or delete anything" reads as a contradiction and is the part most likely to alarm. It also repeats "You type a short code" in the intro line, in each sign-in card and in a bullet below.
Fix, suggested copy for the read-only card: "Agents can look things up but cannot change anything. GitHub will show OrgAI asking for broad access (it only offers one choice, called "repo"). OrgAI uses it for reading only, and turns off the tools that write." Put the term "X-MCP-Readonly" in a small "Details" line or tooltip. Drop "You type a short code on github.com" from the cards and keep it once, in the lead line.

### 7. Should fix: three choices for the same thing, and "your own GitHub app" is never explained
Where: access list. Six cards: Sign in (read-only / full), Personal access token (read-only / full), Your own GitHub app (read-only / full). The two token and own-app descriptions say nothing about when to choose them. "Your own GitHub app" assumes the user has made one (client id and secret, shown later); a first-time user will not know whether they need it.
Fix: group under two headings, "Easiest: Sign in with GitHub" and "Other ways to connect", and add a one-line reason to each other way: "Personal access token: paste a token you made on GitHub. Choose this if sign-in does not work." and "Your own GitHub app: for organisations that want to approve the app themselves." Show the read / full choice as one control per method instead of six cards.

### 8. Should fix: developer notes show to users
Where: bottom of the dialog, for every GitHub variant (also in the launch without the mock variable: `plain-dialog-1024-dark`). Shot: `20-disabled-scrolled-1024-dark`.
Text such as "GitHub's MCP host integration guide says a host signs users in through its own GitHub App or OAuth App (there is no dynamic client registration) ... Unverified: the scopes it needs ... a 127.0.0.1 callback URL on the app form." and "Sign in with GitHub uses OrgAI's own GitHub app ... Unverified until it is tried live." plus a "Not yet tested with OrgAI" line. The first is older, the second is new in this change. These are maintainer notes. A user reading "Unverified until it is tried live" under a button called "Sign in" will hesitate.
Fix: move to docs; keep one user line: "If your organisation's repositories are missing, an owner may need to approve OrgAI's GitHub app (link)." The "Not yet tested" badge can stay if the owner wants it, worded "Not tested with GitHub yet" and placed with the title.

### 9. Nice to have: code step details
Shots: `05-code-1024-dark`, `25-code-1600-light`.
Good: heading "Enter this code on GitHub", code large and selectable as one piece, "Copy code" (changes to "Copied", clipboard checked as MOCK-2468), address as plain text plus "Open GitHub", line "OrgAI did not open your browser. Open the page and type the code.", "Expires in 15 min.", footer "Waiting for GitHub..." with Cancel. Focus lands on Copy code.
Gaps: the intro line above ("You type a short code on GitHub's site. No keys to paste.") and the code box repeat each other; the sign-in options stay below the code while waiting (greyed), which pushes the box up against the footer at 1024x640. "Expires in 15 min." did not change during the 1.5 s mock, so whether it counts down is not seen. Under the box, add the next step: "After you enter it, GitHub asks you to approve OrgAI. This window updates by itself." Say how to stop next to the footer button: "Cancel stops waiting; nothing is connected."

### 10. Nice to have: Escape and focus
Escape while waiting closes the dialog, cancels, and returns focus to the tile button. No error appears and a reopen shows no old code (checked). Escape closes the whole dialog rather than just the waiting step; that is fine, but the tile then reads "Finish setup for GitHub", which is odd for a cancelled attempt (see 3).

### 11. Nice to have: consistency with Tools and services
- Tiles say "Sign in" on GitHub when the mock sign-in exists, and "Add token" when it does not; other OAuth tiles say "Sign in" and no-login ones "Add". Consistent.
- Detail panel sentence "Roles that may use it act with this sign-in, with every tool the service offers that account." reads garbled (missing words). Pre-existing wording but now shown on every sign-in connector.
- Failure text differs between places: dialog "This is a problem with OrgAI's sign-in app for GitHub, not with your account. Use a personal access token instead." and detail panel / token form "GitHub has not turned on device sign-in for OrgAI's app. Use a personal access token for now." Pick one.
- The footer button order is Close, then primary on the right, which matches other dialogs. The Disconnect confirm uses Cancel, Disconnect (danger colour); consistent with Remove.

## Outcomes checked

| Outcome | Message seen | Focus after | Notes |
| --- | --- | --- | --- |
| declined | "Access was declined on GitHub, so nothing was connected." | Try again | Out of view at 1024x640 (finding 1) |
| expired | "The sign-in code expired before it was entered. Try again for a new code." | Try again | Plain, says what to do |
| network | "Could not reach GitHub. Check your connection and try again." | Try again | Plain |
| disabled | "This is a problem with OrgAI's sign-in app for GitHub, not with your account. Use a personal access token instead." + button | Try again | Button works, see finding 2 |
| badclient | same copy path as disabled (the run reached it; I did not compare the text against disabled, only that it ran without error) | not recorded | |
| cancel (button) | none | Sign in with GitHub | Good |
| Escape while waiting | none | tile button | Good |
| reopen after cancel / Escape | no old code; the last real failure may show | Sign in with GitHub | Good |
| success | "Connected as mock@example.com" | Check connection | Finding 5 |
| Disconnect then sign in again | back to "Sign in with GitHub", second sign-in connects | page body | Finding 4 |

Keyboard pass (1024x640): Tab order in the start state is Close X, About GitHub, access options (one stop), Close, Sign in with GitHub, and it wraps inside the dialog (good). Enter on the tile opens the dialog with focus on Sign in; Enter starts one sign-in; focus goes to Copy code; Space copies. While waiting, Tab order is Copy code, Open GitHub, Remove service, Cancel, Close X (finding 3). Radios were not arrowed through in the keyboard pass.

## Launch without ORGAI_MOCK_DEVICE_SIGNIN
Tile reads "Add token". Dialog title "Add GitHub with a token", token and own-app choices only, nothing about sign-in as a way to connect. The line "Sign in with GitHub uses OrgAI's own GitHub app ..." does not appear. The own-app card still says "signed in through your own GitHub app", which is the old wording. Looks as before (shots `plain-*`). The developer note in finding 8 (first bullet) was already there.

## Not driven
- Screen reader speech (live region text "M O C K dash 2 4 6 8" was read from the DOM only).
- A real GitHub code, the real browser hand-off, "Open GitHub" (target blank was not clicked), real expiry countdown over 15 min, real GitHub approval screens or an organisation approval.
- `badclient` visual text and focus (ran, not inspected).
- The library / project tools list "Authorize" control for the GitHub entry: with the mock, the library list under the gallery had no GitHub row (0 rows, also after connecting and after disconnecting), and no e2e script drives `mcp-device-signin`. Not reached; read in code only (`McpAuth.tsx` uses the same hook and step with `announce={false}`), not observed.
- Windows only (win32); no macOS or Linux.
