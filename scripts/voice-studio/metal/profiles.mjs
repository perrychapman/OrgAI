import { createHash } from 'node:crypto'

// Bake the six app-owned synthetic profiles into the helper at build time.
// The native process never accepts an audio reference or a speaker path.
export function readProfiles(bytes, digest, ids) {
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw Error('Invalid Studio profile bundle')
  const end = 8 + Number(bytes.readBigUInt64LE())
  if (end < 10 || end > bytes.length) throw Error('Invalid profile header')
  const header = JSON.parse(bytes.subarray(8, end).toString('utf8'))
  function tensor(name, dtype, count) {
    const tensor = header[name]
    const [start, stop] = tensor.data_offsets
    if (tensor.dtype !== dtype || !Number.isSafeInteger(start) || !Number.isSafeInteger(stop) ||
      start < 0 || end + stop > bytes.length || stop - start !== count * (dtype === 'I32' ? 4 : 2)) {
      throw Error('Invalid profile tensor ' + name)
    }
    return bytes.subarray(end + start, end + stop)
  }
  return ids.map(id => {
    const text = header.__metadata__[id]
    const [frames, groups] = header[id + '.codes'].shape
    if (typeof text !== 'string' || !text || text.includes('\0') || text.length > 1000 ||
      !Number.isSafeInteger(frames) || frames < 12 || frames > 160 || groups !== 16 ||
      header[id + '.speaker'].shape.join() !== '2048') throw Error('Invalid speaker profile')
    const raw = tensor(id + '.speaker', 'BF16', 2048)
    const bits = Buffer.alloc(4)
    const speaker = Array.from({ length: 2048 }, (_, i) => {
      bits.writeUInt16LE(raw.readUInt16LE(i * 2), 2)
      const value = bits.readFloatLE()
      if (!Number.isFinite(value)) throw Error('Non-finite speaker feature')
      return value
    })
    const rvq = tensor(id + '.codes', 'I32', frames * 16)
    // Qwen PyTorch stores [time, codebook]. The native ABI expects [codebook, time].
    const codes = Array.from({ length: frames * 16 }, (_, i) => {
      const value = rvq.readInt32LE(((i % frames) * 16 + Math.floor(i / frames)) * 4)
      if (value < 0 || value >= 2048) throw Error('Invalid acoustic code')
      return value
    })
    return { id, text, speaker, codes, frames }
  })
}

export function profileHeader(profiles, models) {
  const arrays = profiles.flatMap(({ id, speaker, codes }) => [
    'static constexpr float speaker' + id + '[] = {' + speaker.join(',') + '};',
    'static constexpr int32_t codes' + id + '[] = {' + codes.join(',') + '};'
  ])
  const rows = profiles.map(({ id, text, frames }) =>
    '  {' + [id, JSON.stringify(text), 'speaker' + id, 'codes' + id, frames].join(', ') + '},')
  return [
    ...arrays, 'static constexpr Profile profiles[] = {', ...rows, '};',
    'static constexpr Weight weights[] = {',
    ...models.map(m => '  {' + JSON.stringify(m.name) + ', ' + m.bytes + 'LL, "' + m.sha256 + '"},'),
    '};', ''
  ].join('\n')
}
