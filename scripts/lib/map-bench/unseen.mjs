export const unseenCases = [
  { id: 'parse-model-id', level: 'simple', question: 'Where is parseModelId defined?', evidence: [
    { file: 'src/shared/modelFamily.ts', contains: 'export function parseModelId(model: string): ParsedModelId | undefined {' },
  ] },
  { id: 'provider-reset-time', level: 'simple', question: 'Where is the provider reset time formatted into minutes, hours or days?', evidence: [
    { file: 'src/renderer/src/components/connections/providerModel.ts', contains: 'export function untilText(at: number | null | undefined, now: number): string | null {' },
  ] },
  { id: 'preview-fallback', level: 'simple', question: 'Where is the fallback sentence for a file without a preview selected?', evidence: [
    { file: 'src/renderer/src/components/outputs/previewStatus.ts', contains: 'export function noPreviewSentence(kind: OutputKind, reason: string): string {' },
  ] },
  { id: 'terminal-separator', level: 'standard', question: 'Where does the terminal choose its list separator for screen readers and ASCII mode, and which assertions cover both?', evidence: [
    { file: 'src/cli/tui/theme.ts', contains: "if (env.screenReader) return ', '" },
    { file: 'src/cli/tui/theme.ts', contains: "return asciiOnly(env as TuiEnv) ? ' | ' : ' · '" },
    { file: 'src/cli/tui/theme.test.ts', contains: "expect(separatorFor(env({ screenReader: true }))).toBe(', ')" },
    { file: 'src/cli/tui/theme.test.ts', contains: "expect(separatorFor(env({ unicode: false }))).toBe(' | ')" },
  ] },
  { id: 'proxy-status', level: 'standard', question: 'Where does the provider pane choose the Testing and Turned off states for a proxy?', evidence: [
    { file: 'src/renderer/src/components/connections/providerModel.ts', contains: "if (proxy && testing) return { text: 'Testing', state: 'working' }" },
    { file: 'src/renderer/src/components/connections/providerModel.ts', contains: "if (proxy && (c.connection as ProxyConnection).enabled === false) return { text: 'Turned off', state: 'idle' }" },
  ] },
  { id: 'dictation-backlog', level: 'standard', question: 'Where does live dictation stop on recognition backlog, and which assertion verifies the overload callback?', evidence: [
    { file: 'src/renderer/src/components/voice/liveDictation.ts', contains: 'if (pending >= 3) {' },
    { file: 'src/renderer/src/components/voice/liveDictation.ts', contains: '      overload()' },
    { file: 'src/renderer/src/components/voice/liveDictation.test.ts', contains: 'expect(s.overload).toHaveBeenCalledOnce()' },
  ] },
  { id: 'doctor-model-age', level: 'complex', question: 'Trace how the CLI doctor resolves a tier model and detects a newer model in the same family, including the family comparison definition.', evidence: [
    { file: 'src/cli/doctor/connectionChecks.ts', contains: 'const r = resolveTier(t, id, tierModels, catalog)' },
    { file: 'src/cli/doctor/connectionChecks.ts', contains: 'const newer = newerInFamily(r.model, ids)' },
    { file: 'src/cli/commands/models.ts', contains: 'export function resolveTier(tier: ModelTier, connection: ConnectionId, tierModels: Partial<Record<ModelTier, string>>, catalog: readonly ProviderModel[]): ResolvedModel {' },
    { file: 'src/shared/modelFamily.ts', contains: 'export function newerInFamily(model: string, catalog: readonly string[]): string | undefined {' },
  ] },
  { id: 'dashboard-removed-secrets', level: 'complex', question: 'Trace how the Dashboard notice finds services affected by secrets removed by an older version, from the rendered notices to the key mapping.', evidence: [
    { file: 'src/renderer/src/components/dashboard/SecretNotices.tsx', contains: 'const notices = useMemo(() => (status ? secretNotices(status, names) : []), [status, names])' },
    { file: 'src/shared/view/secretNotices.ts', contains: 'const removed = legacySoftDeletes(s)' },
    { file: 'src/shared/view/secretNotices.ts', contains: 'const { named, unnamed } = servicesOf(removed.map((d) => d.key), names)' },
    { file: 'src/shared/view/secretNotices.ts', contains: 'const n = serviceOfKey(k, names)' },
    { file: 'src/shared/view/secretNotices.ts', contains: "if (key === 'connection:litellm:apiKey') return 'LiteLLM'" },
  ] },
  { id: 'diagram-status', level: 'complex', question: 'Trace how a drawing diagram supplies status text to the output preview status context, including cleanup when it unmounts.', evidence: [
    { file: 'src/renderer/src/components/outputs/diagram/DiagramViewer.tsx', contains: "usePreviewStatus(state === 'drawing' ? 'Drawing the diagram…' : '')" },
    { file: 'src/renderer/src/components/outputs/previewStatus.ts', contains: 'const set = useContext(PreviewStatusContext)' },
    { file: 'src/renderer/src/components/outputs/previewStatus.ts', contains: "return () => set('')" },
    { file: 'src/renderer/src/components/outputs/OutputPreview.tsx', contains: 'const [bodyStatus, setBodyStatus] = useState(' },
  ] },
  { id: 'offline-legacy-count', level: 'critical', question: 'If the CLI doctor changes how it identifies pending legacy secrets, trace the offline file reads, hash comparison and warning condition.', evidence: [
    { file: 'src/cli/doctor/secretsChecks.ts', contains: 'const legacy = readLegacyShape(dataDir)' },
    { file: 'src/cli/doctor/secretsChecks.ts', contains: "const view = meta.state === 'present' ? readVaultLegacyView(dataDir) : null" },
    { file: 'src/cli/doctor/secretsChecks.ts', contains: 'const pending = pendingLegacyCount(legacy.values, view)' },
    { file: 'src/cli/doctor/secretsChecks.ts', contains: 'const h = legacyHash(value)' },
    { file: 'src/cli/doctor/secretsChecks.ts', contains: "if (t?.by === 'vault' && t.legacyHash === h) continue" },
    { file: 'src/cli/doctor/secretsChecks.ts', contains: 'if (b === undefined || b !== h) n += 1' },
  ] },
  { id: 'dictation-speech-filter', level: 'critical', question: 'If filtering recognized speech changes, trace its effect on live dictation previews, final commits and the stopped tail.', evidence: [
    { file: 'src/renderer/src/components/voice/voiceNoise.ts', contains: 'export function speechOnly(text: string): string {' },
    { file: 'src/renderer/src/components/voice/liveDictation.ts', contains: 'const text = speechOnly(await recognize(pcm, final))' },
    { file: 'src/renderer/src/components/voice/liveDictation.ts', contains: 'if (final) { if (text) commit(text) }' },
    { file: 'src/renderer/src/components/voice/liveDictation.ts', contains: '        preview(text)' },
    { file: 'src/renderer/src/components/voice/liveDictation.ts', contains: 'return speechOnly(await recognize(buffer.slice(0, size), true))' },
  ] },
  { id: 'terminal-theme-impact', level: 'critical', question: 'If terminal theme detection changes, trace how the chosen theme reaches the TUI composer colors and locate the plain-output guard.', evidence: [
    { file: 'src/cli/tui/index.ts', contains: 'terminalTheme: terminalThemeFor(ctx.env),' },
    { file: 'src/cli/tui/theme.ts', contains: "if (env.ORGAI_THEME === 'dark' || env.ORGAI_THEME === 'light') return env.ORGAI_THEME" },
    { file: 'src/cli/tui/theme.ts', contains: "return TERMINAL_PALETTES[env.terminalTheme === 'light' ? 'light' : 'dark']" },
    { file: 'src/cli/tui/theme.ts', contains: 'if (!env.color || env.screenReader || env.dumbTerminal) return {}' },
    { file: 'src/cli/tui/theme.ts', contains: 'return { backgroundColor: palette.surface, color: palette.primary }' },
    { file: 'src/cli/tui/Composer.tsx', contains: 'const surface = band ? composerSurface(env) : {}' },
  ] },
]
