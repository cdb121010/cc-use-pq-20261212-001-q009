import { createInterface } from 'node:readline'
import { once } from 'node:events'
import { Fault, readJson } from '../lib/check.js'
import { Lab } from '../desk/lab.js'
import { dispatch } from './dispatch.js'

async function serve(path) {
  const lab = new Lab(path)
  const lines = createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
    terminal: false
  })
  let sequence = 0
  try {
    for await (const line of lines) {
      if (!line.trim()) continue
      sequence++
      let reply
      try {
        const request = readJson(line)
        const result = dispatch(lab, request)
        reply = { sequence, ok: true, result }
      } catch (error) {
        if (!(error instanceof Fault)) throw error
        reply = {
          sequence,
          ok: false,
          error: error.describe()
        }
      }
      if (!process.stdout.write(JSON.stringify(reply) + '\n')) {
        await once(process.stdout, 'drain')
      }
    }
  } finally {
    lines.close()
    lab.close()
  }
}

if (process.argv.length !== 3) {
  console.error('用法 node bin/desk.js <本地数据库路径或 :memory:>')
  process.exitCode = 2
} else {
  await serve(process.argv[2])
}
