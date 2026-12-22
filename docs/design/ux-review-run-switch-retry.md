# Run switching check, 15 December 2026

The UX researcher ran a partial automated check of the app built that day. It used the mock adapter and a temporary profile.

## Observations

- Both Usage → transcript and Settings → Live completed. After returning to Live, the script found the expected conversation.
- Files listed the generated outputs. A preview the user opened stayed open after switching to Usage. The automatic preview was absent or closing when Files opened.

## Open questions

The check did not cover abrupt switching between run tabs, transcript restoration per tab, keyboard-only navigation, or both themes at both window sizes. It did not assess whether the transitions felt abrupt or a new user could understand the flow. The script stored its screenshots in `e2e/shots/`.

This record describes the earlier build. Use a current walkthrough to assess later changes.
