import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createProbe, kernelId } from '../probe/kernel.js'
import { capture, validateHeader } from '../probe/session.js'
import { decode, encode, maxPacket } from '../probe/wire.js'
import { inspect, verify, window } from '../evidence/replay.js'
import { from64 } from '../lib/check.js'
import { packet, sample } from './data.js'

test('二进制实际访问覆盖边沿、遮挡值和有效像素', () => {
  const scan = createProbe()
  const pixels = Buffer.from([0, 20, 21, 254, 255])
  const run = scan(pixels, 20)
  assert.equal(run.mass, 235)
  assert.equal(run.moment, 704)
  assert.deepEqual([...run.trace], [0, 0, 20, 0, 21, 1, 254, 234, 255, 0])
  const quiet = scan(Buffer.from([255]), 0)
  assert.equal(quiet.mass, 0)
  assert.equal(quiet.moment, 0)
  assert.equal(quiet.trace.length, 2)
  assert.equal(run.trace[6], 254)
})

test('最大宽度和最高全行响应的整数积分', () => {
  const scan = createProbe()
  const row = Buffer.alloc(4096, 254)
  const full = scan(row, 0)
  assert.equal(full.mass, 4096 * 254)
  assert.equal(full.moment, 4095 * 2048 * 254)
  assert.equal(full.trace.length, 8192)
  assert.equal(scan(row, 253).mass, 4096)
  assert.throws(() => scan(Buffer.alloc(4097), 1), { code: 'WIDTH' })
  assert.throws(() => scan(Buffer.alloc(0), 0), { code: 'WIDTH' })
  assert.throws(() => scan(row, 254), { code: 'FLOOR' })
})

test('对每个有效门限复算全部输入字节', () => {
  const values = Buffer.from(Array.from({ length: 256 }, (_, i) => i))
  const run = createProbe()
  for (let floor = 0; floor <= 253; floor++) {
    const { trace, mass, moment } = run(values, floor)
    let count = 0
    let firstMoment = 0
    for (const value of values) {
      const accepted = value > floor && value !== 255
      const weight = accepted ? value - floor : 0
      count += weight
      firstMoment += weight * value
      assert.equal(trace[value * 2], value)
      assert.equal(trace[value * 2 + 1], weight)
    }
    assert.equal(mass, count)
    assert.equal(moment, firstMoment)
  }
})

test('原始像素与回调现场均可按文件偏移核对', () => {
  const bytes = packet('mask')
  const proof = verify(bytes)
  assert.equal(proof.header.kernel, kernelId)
  assert.equal(proof.rows[0].counts.masked, 2)
  assert.equal(proof.rows[1].regions, 2)
  assert.equal(proof.rows[0].first, 3)
  assert.equal(proof.rows[0].last, 3)
  const trace = window(bytes, 'north', 2, 3)
  for (const step of trace.steps) {
    assert.equal(bytes[step.inputAt], step.sample)
    assert.equal(bytes[step.observedAt], step.sample)
    assert.equal(bytes[step.observedAt + 1], step.weight)
  }
  assert.deepEqual(trace.steps.map(v => v.branch), ['masked', 'active', 'masked'])
  assert.throws(() => window(bytes, 'other', 0, 1), { code: 'NO_ROW' })
  assert.throws(() => window(bytes, 'north', 7, 2), { code: 'RANGE' })
})

test('无响应与零坐标可区分', () => {
  const unlocated = inspect(packet('lost')).rows[0]
  assert.equal(unlocated.positionUm, null)
  assert.equal(unlocated.first, null)
  assert.equal(unlocated.regions, 0)
  const rows = [{ key: 'start', pixels: [80, 0] }]
  const atOrigin = inspect(packet('clear', { rows })).rows[0]
  assert.equal(atOrigin.positionUm, 0)
  assert.equal(atOrigin.first, 0)
})

test('规范编码与属性排列无关', () => {
  const input = sample('double')
  const reordered = Object.fromEntries(Object.entries(input).reverse())
  assert.deepEqual(capture(reordered), capture(input))
  const bytes = capture(input)
  const { header, frames } = decode(bytes, validateHeader)
  assert.deepEqual(encode(header, frames), bytes)
  assert.deepEqual(from64(bytes.toString('base64'), maxPacket), bytes)
  assert.throws(() => from64('a*', 22), { code: 'BASE64' })
  assert.throws(() => from64('AAAA', 2), { code: 'BASE64' })
})

test('截断、帧损坏与尾随字节均不能得到有效结论', () => {
  const bytes = packet('reference')
  for (let end = 0; end < bytes.length; end++) {
    assert.throws(() => inspect(bytes.subarray(0, end)), { code: 'TRUNCATED' })
  }
  const broken = Buffer.from(bytes)
  broken[broken.length - 33] ^= 1
  assert.throws(() => inspect(broken), error => {
    assert.equal(error.code, 'CHECKSUM')
    assert.equal(error.details.seq, 1)
    return true
  })
  assert.throws(() => inspect(Buffer.concat([bytes, Buffer.of(1)])), { code: 'TRAILING' })
  assert.throws(() => inspect(Buffer.alloc(4)), { code: 'MAGIC' })
  assert.throws(() => inspect(Buffer.alloc(maxPacket + 1)), { code: 'SIZE' })
})

test('摘要自洽仍须核实实际执行记录', () => {
  const { header, frames } = verify(packet('reference'))
  frames[0].trace[7]++
  assert.throws(() => inspect(encode(header, frames)), error => {
    assert.equal(error.code, 'TRACE')
    assert.equal(error.details.key, 'north')
    assert.equal(error.details.index, 3)
    return true
  })
  frames[0].trace[7]--
  frames[1].moment++
  assert.throws(() => inspect(encode(header, frames)), { code: 'RESULT' })
  frames[1].moment--
  frames[1].key = 'north'
  assert.throws(() => inspect(encode(header, frames)), { code: 'DUPLICATE_ROW' })
  header.kernel = 'other'
  assert.throws(() => inspect(encode(header, frames)), { code: 'KERNEL' })
})

test('来件契约限制身份、采样、行数和宽度', () => {
  const row = { key: 'x', pixels: [2] }
  const extra = { ...row, data: 'other' }
  const cases = [
    [{ rows: [] }, 'RANGE'],
    [{ rows: Array(257).fill(row) }, 'RANGE'],
    [{ rows: [row, row] }, 'DUPLICATE_ROW'],
    [{ rows: [row, { key: 'y', pixels: [1, 2] }] }, 'WIDTH'],
    [{ rows: [extra] }, 'UNKNOWN'],
    [{ rows: [{ key: 'x', pixels: [-1] }] }, 'RANGE'],
    [{ site: 'bad id' }, 'ID'],
    [{ role: 'operator' }, 'CHOICE'],
    [{ floor: 1.5 }, 'RANGE'],
    [{ pitchUm: 0 }, 'RANGE']
  ]
  for (const [overrides, code] of cases) {
    assert.throws(() => packet('mask', overrides), { code })
  }
})
