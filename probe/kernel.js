import { digest, ensure } from '../lib/check.js'

// The binary is assembled locally. Only the fixed module below can be instantiated.
function size(n) {
  const out = []
  do {
    const part = n & 127
    n >>>= 7
    out.push(n ? part | 128 : part)
  } while (n)
  return out
}

function vector(bytes) {
  return [...size(bytes.length), ...bytes]
}

function name(text) {
  return vector([...Buffer.from(text)])
}

function section(code, body) {
  return [code, ...vector(body)]
}

const i32 = 0x7f
const get = index => [0x20, index]
const put = index => [0x21, index]
const constant = value => [0x41, value]
const add = 0x6a
const mul = 0x6c
const sub = 0x6b

function assemble() {
  // scan(width, floor) returns the weight and first moment.
  // The callback observes position, sample and actual weight at the branch join.
  const types = [
    2,
    0x60, 3, i32, i32, i32, 0,
    0x60, 2, i32, i32, 2, i32, i32
  ]
  const imports = [1, ...name('lab'), ...name('observe'), 0, 0]
  const functions = [1, 1]
  const memories = [1, 1, 1, 1]
  const exports = [
    2,
    ...name('scan'), 0, 1,
    ...name('pixels'), 2, 0
  ]
  const index = 2
  const pixel = 3
  const weight = 4
  const mass = 5
  const moment = 6
  const body = [
    1, 5, i32,
    0x03, 0x40, // loop
      ...get(index), 0x2d, 0, 0, ...put(pixel),
      ...constant(0), ...put(weight),
      ...get(pixel), ...get(1), 0x4b, // unsigned greater than
      ...get(pixel), 0x41, 0xff, 0x01, 0x47,
      0x71,
      0x04, 0x40,
        ...get(pixel), ...get(1), sub, ...put(weight),
        ...get(mass), ...get(weight), add, ...put(mass),
        ...get(moment), ...get(weight), ...get(index), mul, add, ...put(moment),
      0x0b,
      ...get(index), ...get(pixel), ...get(weight), 0x10, 0,
      ...get(index), ...constant(1), add, ...put(index),
      ...get(index), ...get(0), 0x49, 0x0d, 0,
    0x0b,
    ...get(mass), ...get(moment),
    0x0b
  ]
  return Buffer.from([
    0, 97, 115, 109, 1, 0, 0, 0,
    ...section(1, types),
    ...section(2, imports),
    ...section(3, functions),
    ...section(5, memories),
    ...section(7, exports),
    ...section(10, [1, ...vector(body)])
  ])
}

const binary = assemble()
const program = new WebAssembly.Module(binary)
export const kernelId = digest(binary)

export function createProbe() {
  let trace
  let calls = 0
  function observe(index, pixel, weight) {
    ensure(index === calls && index < trace.length / 2,
      'CALL_ORDER', '探针访问次序异常', { index, calls })
    trace[2 * index] = pixel
    trace[2 * index + 1] = weight
    calls++
  }
  const instance = new WebAssembly.Instance(program, { lab: { observe } })
  const memory = new Uint8Array(instance.exports.pixels.buffer)
  return function scan(pixels, floor) {
    ensure(pixels instanceof Uint8Array && pixels.length > 0 && pixels.length <= 4096,
      'WIDTH', '采样宽度无效')
    ensure(Number.isInteger(floor) && floor >= 0 && floor <= 253,
      'FLOOR', '响应门限无效')
    memory.set(pixels)
    calls = 0
    trace = Buffer.alloc(pixels.length * 2)
    const [mass, moment] = instance.exports.scan(pixels.length, floor)
    ensure(calls === pixels.length, 'CALL_COUNT', '观测未覆盖整行')
    return { trace, mass, moment }
  }
}
