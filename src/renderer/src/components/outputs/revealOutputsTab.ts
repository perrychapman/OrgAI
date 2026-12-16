/**
 * After the user's own action, moves focus to the Outputs tab. Call it after `openRunOutput`; the run view's stored-tab
 * effect opens the dock and the tab.
 */
export function revealOutputsTab(): void {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      // A shown item's heading is the better landing; otherwise the tab itself.
      const target = document.querySelector<HTMLElement>('[data-testid=output-detail-heading]') ?? document.querySelector<HTMLElement>('[data-testid=side-tab-outputs]')
      target?.focus({ preventScroll: true })
    })
  )
}
