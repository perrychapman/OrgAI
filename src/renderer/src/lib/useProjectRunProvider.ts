import { useEffect, useMemo, useState } from 'react'
import { modelFamily, projectConnection, settingTier } from '@shared/defaults'
import { projectForRunProvider } from '@shared/projectRunProvider'
import { isVirtualProjectId, type AppSettings, type Project } from '@shared/types'
import { useAppStore } from '../store/useAppStore'
import { connectionLabel } from './connectionLabel'

function useDesktopRunSettings(enabled: boolean, attempt: number) {
  const [failed, setFailed] = useState(false)
  const [settings, setSettings] = useState<Pick<AppSettings, 'projectRunProvider' | 'quickRunModel' | 'providerAuth' | 'proxies'>>()
  useEffect(() => {
    if (!enabled) return
    setFailed(false)
    let pending = true
    const off = window.orgai.onSettingsChanged((next) => {
      pending = false
      setSettings(next)
    })
    void window.orgai.settings.get().then((next) => {
      if (pending) setSettings(next)
    }, () => {
      if (pending) setFailed(true)
    })
    return () => {
      pending = false
      off()
    }
  }, [enabled, attempt])
  return { settings: enabled ? settings : undefined, failed: enabled && failed && !settings }
}

/** Project the selected provider the same way when previewing or starting a manual run. */
export function useProjectRunProvider(project: Project) {
  const connections = useAppStore((s) => s.connections)
  const loadConnections = useAppStore((s) => s.loadConnections)
  const loadModels = useAppStore((s) => s.loadModels)
  const allModels = useAppStore((s) => s.models)
  const virtual = isVirtualProjectId(project.id)
  const [attempt, setAttempt] = useState(0)
  const { settings, failed } = useDesktopRunSettings(!virtual, attempt)
  const provider = settings?.projectRunProvider
  const connection = provider ?? projectConnection(project)
  const catalog = allModels[connection]
  const connectionsError = useAppStore((s) => s.connectionsError)
  const modelsError = useAppStore((s) => s.modelsError[connection])
  const info = connections?.find((c) => c.connection.id === connection)
  const tierModels = info?.connection.tierModels
  useEffect(() => {
    if (virtual) return
    if (!connections) void loadConnections()
    if (!catalog) void loadModels(connection)
  }, [virtual, connections, catalog, connection, loadConnections, loadModels])

  const runProject = useMemo(() => provider ? projectForRunProvider(project, {
    connection: provider,
    tierModels: tierModels ?? {},
    catalog: Object.values(allModels).flatMap((models) => models ?? []),
    anthropicAuth: settings?.providerAuth,
    proxies: settings?.proxies
  }) : project, [project, provider, tierModels, allModels, settings])
  const label = info && 'name' in info.connection ? info.connection.name : connectionLabel(connection)
  const unavailable = provider && connections && info?.status.state !== 'connected' && project.provider.id !== 'mock'
    ? `Connect ${label} to start this run, or choose another provider.`
    : null

  const askSetting = settings?.quickRunModel
  const askModelAvailable = !askSetting || settingTier(askSetting) || catalog?.some((m) => m.id === askSetting) ||
    Object.values(tierModels ?? {}).includes(askSetting) || (connection === 'anthropic' && modelFamily(askSetting) === 'claude')
  const quickRunModel = provider && !askModelAvailable ? 'everyday' : askSetting
  const preview = { expectedRunProvider: provider ?? null, expectedProjectConnection: projectConnection(project) }
  const needsCatalog = !!provider && project.provider.id !== 'mock'
  const loadFailed = failed || (needsCatalog && ((!connections && connectionsError) || (!catalog && modelsError)))
  const retry = loadFailed ? () => {
    if (failed) setAttempt((n) => n + 1)
    else {
      if (!connections) void loadConnections()
      if (!catalog) void loadModels(connection)
    }
  } : undefined
  const blocked = unavailable ?? (loadFailed ? 'Could not load provider settings.'
    : (!virtual && !settings) || (needsCatalog && (!connections || !catalog)) ? 'Loading provider settings…' : undefined)
  return { preview, blocked, retry, project: runProject, provider, label, unavailable, connections, catalog, tierModels, quickRunModel }
}
