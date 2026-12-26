// AI가 쓰는 `film` 명령. Codex 샌드박스 안에서는 Electron이 뜨지 못하므로, 명령은 부탁을 파일로 남기고 앱이 대신 실행한다.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const quote = (word: string): string => `'${word.replaceAll("'", `'\\''`)}'`

export function serveFilm({ work, bin, program, script }: { work: string; bin: string; program: string; script: string }): { close(): void } {
  const box = join(work, '.film')
  mkdirSync(box)
  mkdirSync(bin)
  writeFileSync(join(bin, 'film'), `#!/bin/sh
box=${quote(box)}
printf '%s\\n' "$@" > "$box/$$.tmp" && mv "$box/$$.tmp" "$box/$$.ask" || exit 1
while [ ! -f "$box/$$.code" ]; do sleep 0.1; done
cat "$box/$$.out"
exit "$(cat "$box/$$.code")"
`, { mode: 0o755 })

  const taken = new Set<string>()
  const children = new Set<ChildProcess>()
  const run = (id: string): void => {
    const args = readFileSync(join(box, `${id}.ask`), 'utf8').split('\n').slice(0, -1)
    const { ELECTRON_RUN_AS_NODE: _node, ...env } = process.env
    // film은 실행 폴더의 프로젝트만 읽고 그 안에만 쓴다.
    const child = spawn(program, [script, ...args], { cwd: work, env, stdio: ['ignore', 'pipe', 'pipe'] })
    children.add(child)
    let out = ''
    child.stdout.setEncoding('utf8').on('data', (text: string) => { out += text })
    child.stderr.setEncoding('utf8').on('data', (text: string) => { out += text })
    let done = false
    const end = (code: number): void => {
      children.delete(child)
      if (done || closed) return
      done = true
      writeFileSync(join(box, `${id}.out`), out)
      writeFileSync(join(box, `${id}.tmp`), String(code))
      renameSync(join(box, `${id}.tmp`), join(box, `${id}.code`))
    }
    child.on('error', (error) => { out += error.message; end(1) })
    child.on('close', (code) => end(code ?? 1))
  }
  let closed = false
  const timer = setInterval(() => {
    for (const name of readdirSync(box)) {
      const id = /^(\d+)\.ask$/.exec(name)?.[1]
      if (!id || taken.has(id)) continue
      taken.add(id)
      run(id)
    }
  }, 100)
  return {
    close() {
      closed = true
      clearInterval(timer)
      for (const child of children) child.kill('SIGTERM')
    }
  }
}
