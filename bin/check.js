import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { kernelId } from '../probe/kernel.js'

for (const dir of ['lib', 'bin', 'probe', 'desk', 'evidence', 'tests']) {
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.js')) continue
    const path = join(dir, name)
    const result = spawnSync(process.execPath, ['--check', path], { stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) throw new Error(path)
  }
}
console.log('已核验语法和测量内核', kernelId)
