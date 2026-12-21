// Chromium may hide input labels when there is no active media grant. Keep a
// snapshot inside this window only, taken during an explicit listening session.
// This function never opens a device or asks for a permission.
let lastInputs: MediaDeviceInfo[] = []

export function microphoneOptions(devices: MediaDeviceInfo[]): MediaDeviceInfo[] {
  const found = devices.filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')
  return found.length ? found : lastInputs
}

export function rememberMicrophones(stream: MediaStream): void {
  if (!navigator.mediaDevices?.enumerateDevices) return
  void navigator.mediaDevices.enumerateDevices().then(devices => {
    if (stream.active) lastInputs = devices.filter(d => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')
  }).catch(() => {})
}
