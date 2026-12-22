import { open } from 'node:fs/promises'
import { endianness } from 'node:os'

// The Metal backend on some Apple GPUs cannot consume BF16. These two
// verified GGUF v3 files use fixed-width BF16 and F32 tensors. Convert only
// BF16 tensors to IEEE half in the private, unpublished staging directory.
// Both representations occupy two bytes. The F32 tensors are untouched.
const limit = 16 * 1024 * 1024
const invalid = () => new Error('Unexpected Studio weight layout.')

export function halfBits(bits: number): number {
  const sign = bits & 0x8000
  const exponent = (bits >>> 7) & 255
  const fraction = bits & 127
  if (exponent >= 143) throw invalid()
  if (exponent >= 113) return sign | ((exponent - 112) << 10) | (fraction << 3)
  if (exponent < 102) return sign
  const scaled = (128 + fraction) * 2 ** (exponent - 110)
  const rounded = Math.round(scaled)
  return sign | (scaled === rounded - .5 ? rounded & ~1 : rounded)
}

export function tensorRanges(header: Buffer, bytes: number) {
  let cursor = 0
  function take(size: number) {
    const at = cursor
    cursor += size
    if (!Number.isSafeInteger(cursor) || size < 0 || cursor > header.length) throw invalid()
    return at
  }
  const u32 = () => header.readUInt32LE(take(4))
  const u64 = () => Number(header.readBigUInt64LE(take(8)))
  function string() {
    const len = u64()
    const pos = take(len)
    return header.toString('utf8', pos, pos + len)
  }
  function skip(type: number, count: number) {
    const widths = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8]
    if (type === 8) {
      if (count > limit / 8) throw invalid()
      for (let i = 0; i < count; i++) take(u64())
    } else {
      if (!widths[type]) throw invalid()
      take(count * widths[type])
    }
  }
  if (u32() !== 0x46554747 || u32() !== 3) throw invalid()
  const tensors = u64(), keys = u64()
  if (!tensors || tensors > 10000 || keys > 100000) throw invalid()
  let alignment = 32
  for (let i = 0; i < keys; i++) {
    const key = string()
    const type = u32()
    if (key === 'general.alignment' && type === 4) alignment = u32()
    else if (type === 9) skip(u32(), u64())
    else skip(type, 1)
  }
  if (alignment < 2 || alignment > 4096 || (alignment & (alignment - 1))) throw invalid()
  const ranges = []
  for (let i = 0; i < tensors; i++) {
    string()
    const rank = u32()
    if (rank < 1 || rank > 4) throw invalid()
    let elements = 1
    for (let d = 0; d < rank; d++) elements *= u64()
    const field = cursor
    const type = u32()
    const offset = u64()
    if (![0, 1, 30].includes(type) || !elements || offset % alignment) throw invalid()
    ranges.push({ type, field, offset, length: elements * (type === 0 ? 4 : 2) })
  }
  const data = Math.ceil(cursor / alignment) * alignment
  let previous = data
  for (const range of ranges.sort((a, b) => a.offset - b.offset)) {
    range.offset += data
    const end = range.offset + range.length
    if (range.offset < previous || !Number.isSafeInteger(end) || end > bytes) throw invalid()
    previous = end
  }
  return { data, ranges: ranges.filter(r => r.type === 30) }
}

export async function convertForMetal(path: string) {
  if (endianness() !== 'LE') throw invalid()
  const file = await open(path, 'r+')
  try {
    const { size } = await file.stat()
    const buffer = Buffer.alloc(Math.min(limit, size))
    if ((await file.read(buffer, 0, buffer.length, 0)).bytesRead !== buffer.length) throw invalid()
    const { data, ranges } = tensorRanges(buffer, size)
    if (!ranges.length || data > buffer.length) throw invalid()
    const header = Buffer.from(buffer.subarray(0, data))
    const lookup = new Uint16Array(65536)
    for (let i = 0; i < lookup.length; i++) if (((i >>> 7) & 255) < 143) lookup[i] = halfBits(i)
    const values = new Uint16Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.length / 2))
    for (const { offset, length, field } of ranges) {
      header.writeUInt32LE(1, field)
      for (let index = 0; index < length; index += buffer.length) {
        const n = Math.min(buffer.length, length - index)
        if ((await file.read(buffer, 0, n, offset + index)).bytesRead !== n) throw invalid()
        for (let j = 0; j < n / 2; j++) {
          const original = values[j]
          if (((original >>> 7) & 255) >= 143) throw invalid()
          values[j] = lookup[original]
        }
        if ((await file.write(buffer, 0, n, offset + index)).bytesWritten !== n) throw invalid()
      }
    }
    if ((await file.write(header, 0, data, 0)).bytesWritten !== data) throw invalid()
  } finally { await file.close() }
}
