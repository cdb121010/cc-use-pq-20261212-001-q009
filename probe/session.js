import { choose, exact, ensure, id, numeric } from '../lib/check.js'
import { createProbe, kernelId } from './kernel.js'
import { encode } from './wire.js'

export const maxRows = 256
export const maxWidth = 4096
export const exposureFields = [
  'study', 'site', 'role', 'run', 'pitchUm', 'floor', 'rows'
]

export function validateHeader(header) {
  exact(header, [
    'study', 'site', 'role', 'run', 'pitchUm', 'floor',
    'kernel', 'count', 'width'
  ], 'header')
  id(header.study, 'study')
  id(header.site, 'site')
  id(header.run, 'run')
  choose(header.role, ['reference', 'trial'], 'role')
  numeric(header.pitchUm, 1, 10000, 'pitchUm')
  numeric(header.floor, 0, 253, 'floor')
  numeric(header.count, 1, maxRows, 'count')
  numeric(header.width, 1, maxWidth, 'width')
  ensure(header.kernel === kernelId, 'KERNEL', '无法复演该构建')
  return header
}

function readPixels(row, width) {
  exact(row, ['key', 'pixels'], 'row')
  id(row.key, 'key')
  ensure(Array.isArray(row.pixels) && row.pixels.length === width,
    'WIDTH', '条带必须等宽', { key: row.key })
  const pixels = Buffer.alloc(width)
  for (let i = 0; i < width; i++) {
    pixels[i] = numeric(row.pixels[i], 0, 255, row.key + '/' + i)
  }
  return pixels
}

export function capture(exposure) {
  exact(exposure, exposureFields, 'exposure')
  const { rows, ...identity } = exposure
  ensure(Array.isArray(rows), 'ROWS', '需要条带序列')
  const header = validateHeader({
    ...identity,
    kernel: kernelId,
    count: rows.length,
    width: rows[0]?.pixels?.length
  })
  const scan = createProbe()
  const seen = new Set()
  const frames = []
  for (const row of rows) {
    const pixels = readPixels(row, header.width)
    ensure(!seen.has(row.key), 'DUPLICATE_ROW', '重复条带', { key: row.key })
    seen.add(row.key)
    const observation = scan(pixels, header.floor)
    frames.push({
      key: row.key,
      pixels,
      ...observation
    })
  }
  return encode(header, frames)
}
