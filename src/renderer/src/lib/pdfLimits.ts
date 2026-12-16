// Only the pinned, bundled PDFium module goes through here. Keep the original
// unsigned LEB128 field width so section lengths and code offsets stay intact.
export function limitPdfium(bytes: Uint8Array): Uint8Array {
  let cursor = 8
  function read(): number {
    let value = 0
    for (let shift = 0; shift <= 28 && cursor < bytes.length; shift += 7) {
      const byte = bytes[cursor++]
      value += (byte & 127) * 2 ** shift
      if (byte < 128) return value
    }
    throw new Error('Invalid WASM section')
  }
  while (cursor < bytes.length) {
    const section = read()
    const size = read()
    const end = cursor + size
    if (section === 5) {
      if (read() !== 1 || read() !== 1 || read() > 2048) break
      const start = cursor
      if (read() !== 32768 || cursor !== end || cursor - start !== 3) break
      // 2048 64 KiB pages = 128 MiB for all decoder allocations.
      bytes.set([0x80, 0x90, 0x00], start)
      return bytes
    }
    cursor = end
  }
  throw new Error('Unexpected PDFium memory declaration')
}

export const PDF_PAGE_TEXT_LIMIT = 100000

export function validPdfPage(data: unknown, page: number): data is {
  count: number; width: number; height: number; pixels: Uint8ClampedArray<ArrayBuffer>; text: string | null
} {
  if (!data || typeof data !== 'object') return false
  const { count, width, height, pixels, text } = data as Record<string, unknown>
  const dimension = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 2048
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= page &&
    dimension(width) && dimension(height) && pixels instanceof Uint8ClampedArray &&
    pixels.length === width * height * 4 && (text === null || (typeof text === 'string' && text.length <= PDF_PAGE_TEXT_LIMIT))
}
export function rasterSize(width: number, height: number): { width: number; height: number } {
  if (![width, height].every(n => Number.isFinite(n) && n >= 1 && n <= 14400)) {
    throw new Error('Invalid page dimensions')
  }
  const scale = Math.min(3, 2048 / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}
