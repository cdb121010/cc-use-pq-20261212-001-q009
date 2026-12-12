import { canonical, digest, ensure, id, readJson } from '../lib/check.js'

const magic = Buffer.from('SWB1')
const checksumSize = 32
export const maxPacket = 4 * 1024 * 1024

function word(n) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(n)
  return bytes
}

function block(bytes) {
  return Buffer.concat([word(bytes.length), bytes])
}

function frameBody(frame, seq) {
  return Buffer.concat([
    word(seq),
    block(Buffer.from(frame.key)),
    frame.pixels,
    frame.trace,
    word(frame.mass),
    word(frame.moment)
  ])
}

function seal(previous, payload) {
  return Buffer.from(digest(Buffer.concat([previous, payload])), 'hex')
}

export function encode(header, frames) {
  const prefix = Buffer.concat([
    magic,
    block(Buffer.from(canonical(header)))
  ])
  let previous = seal(Buffer.alloc(0), prefix)
  const chunks = [prefix, previous]
  for (const [seq, frame] of frames.entries()) {
    const payload = block(frameBody(frame, seq))
    previous = seal(previous, payload)
    chunks.push(payload, previous)
  }
  return Buffer.concat(chunks)
}

class Reader {
  constructor(bytes, base = 0) {
    this.bytes = bytes
    this.pos = 0
    this.base = base
  }

  get offset() {
    return this.pos + this.base
  }

  take(length) {
    ensure(this.pos + length <= this.bytes.length,
      'TRUNCATED', '记录提前结束', { offset: this.offset, length })
    const piece = this.bytes.subarray(this.pos, this.pos + length)
    this.pos += length
    return piece
  }

  number() {
    return this.take(4).readUInt32LE()
  }

  block(limit) {
    const length = this.number()
    ensure(length <= limit, 'BLOCK_SIZE', '帧长超限',
      { offset: this.offset - 4, length })
    return this.take(length)
  }

  end() {
    ensure(this.pos === this.bytes.length, 'TRAILING', '存在未解释的尾部数据',
      { offset: this.offset })
  }

  checksum(start, previous, seq) {
    const payload = this.bytes.subarray(start, this.pos)
    const expected = seal(previous, payload)
    const offset = this.offset
    const stored = this.take(checksumSize)
    ensure(stored.equals(expected), 'CHECKSUM', '记录摘要不符', { offset, seq })
    return stored
  }
}

function unpack(bytes, base, seq, width) {
  const reader = new Reader(bytes, base)
  const found = reader.number()
  ensure(seq === found, 'SEQUENCE', '执行顺序有缺口', { seq, found })
  const key = id(reader.block(48).toString('utf8'), 'key')
  const pixelOffset = reader.offset
  const pixels = reader.take(width)
  const traceOffset = reader.offset
  const trace = reader.take(2 * width)
  const mass = reader.number()
  const moment = reader.number()
  reader.end()
  return {
    key,
    seq,
    pixelOffset,
    traceOffset,
    pixels,
    trace,
    mass,
    moment
  }
}

export function decode(bytes, checkHeader) {
  ensure(Buffer.isBuffer(bytes) && bytes.length <= maxPacket,
    'SIZE', '需要有界的二进制记录')
  const reader = new Reader(bytes)
  ensure(reader.take(4).equals(magic), 'MAGIC', '无法识别记录版本')
  const raw = reader.block(2048)
  let previous = reader.checksum(0, Buffer.alloc(0), -1)
  const header = checkHeader(readJson(raw.toString('utf8'), 'header'))
  ensure(raw.equals(Buffer.from(canonical(header))), 'HEADER', '头部编码不规范')
  const keys = new Set()
  const frames = []
  for (let seq = 0; seq < header.count; seq++) {
    const start = reader.pos
    const body = reader.block(64 + header.width * 3)
    previous = reader.checksum(start, previous, seq)
    const frame = unpack(body, start + 4, seq, header.width)
    ensure(!keys.has(frame.key), 'DUPLICATE_ROW', '重复条带', { key: frame.key })
    keys.add(frame.key)
    frames.push(frame)
  }
  reader.end()
  return {
    header,
    frames,
    chain: previous.toString('hex'),
    hash: digest(bytes)
  }
}
