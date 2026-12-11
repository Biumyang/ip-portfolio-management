import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

function verify(directory) {
  let count = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) count += verify(path)
    if (entry.isFile() && /\.(?:mjs|js)$/.test(path)) {
      const result = spawnSync(process.execPath, ['--check', path], { stdio: 'inherit' })
      if (result.status !== 0) process.exit(result.status || 1)
      count++
    }
  }
  return count
}

const count = ['backend', 'frontend', 'tests', 'tools'].reduce((sum, directory) => sum + verify(directory), 0)
console.log('JavaScript syntax checked in ' + count + ' files.')

const python = spawnSync('python3', ['-I', '-c',
  'import ast, pathlib; files=list(pathlib.Path("backend").rglob("*.py")); [ast.parse(p.read_text()) for p in files]; print(f"Python syntax checked in {len(files)} files.")'],
{ stdio: 'inherit' })
if (python.status !== 0) process.exit(python.status || 1)
