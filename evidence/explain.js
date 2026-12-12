import { ensure, id } from '../lib/check.js'
import { verify } from './replay.js'

function find(proof, key) {
  const frame = proof.frames.find(item => item.key === key)
  ensure(frame, 'NO_ROW', '不存在指定条带', { key })
  return frame
}

function branch(frame, i) {
  if (frame.trace[2 * i] === 255) return 'masked'
  if (frame.trace[2 * i + 1]) return 'active'
  return 'background'
}

function origin(proof, frame) {
  return {
    site: proof.header.site,
    run: proof.header.run,
    hash: proof.hash,
    sequence: frame.seq,
    weight: frame.mass,
    moment: frame.moment,
    floor: proof.header.floor,
    pitchUm: proof.header.pitchUm
  }
}

function contribution(frame, start, stop) {
  let mass = 0
  let moment = 0
  let low = 255
  let high = 0
  for (let i = start; i < stop; i++) {
    const value = frame.pixels[i]
    const weight = frame.trace[2 * i + 1]
    low = Math.min(low, value)
    high = Math.max(high, value)
    mass += weight
    moment += weight * i
  }
  return {
    branch: branch(frame, start),
    inputRange: [low, high],
    mass,
    moment,
    firstByte: frame.traceOffset + 2 * start,
    endByte: frame.traceOffset + 2 * stop
  }
}

function category(a, b, index) {
  const l = branch(a, index)
  const r = branch(b, index)
  if (l !== r) {
    return l === 'masked' || r === 'masked' ? 'mask-change' : 'threshold-crossing'
  }
  if (a.trace[2 * index + 1] !== b.trace[2 * index + 1]) {
    return 'response-change'
  }
  if (a.pixels[index] !== b.pixels[index]) return 'input-only'
  return 'same'
}

function group(a, b, start) {
  const kind = category(a, b, start)
  const l = branch(a, start)
  const r = branch(b, start)
  let stop = start + 1
  while (stop < a.pixels.length &&
         branch(a, stop) === l && branch(b, stop) === r &&
         category(a, b, stop) === kind) {
    stop++
  }
  return {
    start,
    stop,
    kind,
    reference: contribution(a, start, stop),
    trial: contribution(b, start, stop)
  }
}

export function explain(leftPacket, rightPacket, key) {
  id(key, 'key')
  const left = verify(leftPacket)
  const right = verify(rightPacket)
  ensure(left.header.study === right.header.study &&
    left.header.role === 'reference' && right.header.role === 'trial' &&
    left.header.width === right.header.width,
  'PAIR', '需要来自同一研究的等宽对照与复测')
  const a = find(left, key)
  const b = find(right, key)
  const changes = []
  let same = 0
  let position = 0
  let netMass = 0
  let netMoment = 0
  while (position < a.pixels.length) {
    const section = group(a, b, position)
    if (section.kind === 'same') {
      same += section.stop - section.start
    } else {
      changes.push(section)
      netMass += section.trial.mass - section.reference.mass
      netMoment += section.trial.moment - section.reference.moment
    }
    position = section.stop
  }
  ensure(netMass === b.mass - a.mass && netMoment === b.moment - a.moment,
    'BALANCE', '分段归因与返回值不符')
  return {
    key,
    reference: origin(left, a),
    trial: origin(right, b),
    same,
    netMass,
    netMoment,
    changes
  }
}
