import { createHash } from 'node:crypto'

export class Fault extends Error {
  constructor(code, message, details = {}) {
    super(message)
    this.code = code
    this.details = details
  }

  describe() {
    return {
      code: this.code,
      message: this.message,
      ...this.details
    }
  }
}

export function ensure(condition, code, message, details) {
  if (!condition) {
    throw new Fault(code, message, details)
  }
}

export function exact(value, names, field) {
  ensure(value !== null && typeof value === 'object' && !Array.isArray(value),
    'SHAPE', '需要对象', { field })
  const keys = Object.keys(value)
  for (const name of names) {
    ensure(Object.hasOwn(value, name), 'MISSING', '缺少字段', { field, name })
  }
  for (const name of keys) {
    ensure(names.includes(name), 'UNKNOWN', '存在未知字段', { field, name })
  }
  return value
}

export function numeric(n, min, max, field) {
  ensure(Number.isSafeInteger(n) && n >= min && n <= max,
    'RANGE', '整数超出允许范围', { field, min, max })
  return n
}

export function id(s, field = 'id') {
  ensure(typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(s),
    'ID', '标识格式错误', { field })
  return s
}

export function note(s) {
  ensure(typeof s === 'string' && s.trim().length > 0 && s.length <= 300 &&
    !/[\u0000-\u001f]/.test(s), 'NOTE', '需要单行有效说明')
  return s.trim()
}

export function choose(value, choices, field) {
  ensure(choices.includes(value), 'CHOICE', '选项无效', { field, choices })
  return value
}

export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

export function canonical(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonical).join(',') + ']'
  }
  const fields = Object.keys(value).sort().map(key => {
    return JSON.stringify(key) + ':' + canonical(value[key])
  })
  return '{' + fields.join(',') + '}'
}

export function fingerprint(value) {
  return digest(canonical(value))
}

export function readJson(text, field = 'input') {
  try {
    return JSON.parse(text)
  } catch {
    throw new Fault('JSON', '无法解析 JSON', { field })
  }
}

export function from64(text, limit) {
  ensure(typeof text === 'string' && text.length <= 4 * Math.ceil(limit / 3),
    'SIZE', '编码内容过大或格式错误')
  const bytes = Buffer.from(text, 'base64')
  ensure(bytes.length <= limit && bytes.toString('base64') === text,
    'BASE64', '需要规范的 Base64')
  return bytes
}
