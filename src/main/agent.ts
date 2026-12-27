// Claude Code나 Codex를 한 번 실행하고 멈춘다. Electron을 쓰지 않아 시험에서도 그대로 돈다.
// aixel의 src/main/runner와 game-workbench의 src/main/agents에서 이 앱에 필요한 만큼만 옮겼다.
import { execFile, spawn } from 'node:child_process'
import { accessSync, constants, createWriteStream, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

export type AgentTool = 'claude' | 'codex'
export const AGENT_LABELS: Record<AgentTool, string> = { claude: 'Claude', codex: 'Codex' }

export interface AgentSpec {
  tool: AgentTool
  /** AI가 쓸 수 있는 유일한 폴더. 실행 위치이기도 하다. */
  work: string
  /** `film` 실행 파일이 있는 폴더. */
  bin: string
  prompt: string
  /** 원래 출력 전체를 남기는 파일. */
  log: string
  onActivity(text: string): void
}

export type AgentEnd = { state: 'done' } | { state: 'failed'; reason: string } | { state: 'stopped' }
export interface AgentRun { ended: Promise<AgentEnd>; stop(): Promise<void> }

const STOP_GRACE_MS = 5000
const HEADLESS = '영상 작업실 앱이 비대화형으로 실행한 세션입니다. 질문할 사람이 없으니 막히면 이유를 남기고 끝냅니다. 개인 규칙과 개인 스킬은 적용하지 않습니다.'

// ---------- 실행 파일 찾기 ----------

/** Dock에서 연 앱은 PATH가 짧아 로그인 셸의 PATH를 한 번 묻는다. */
let shellPath: Promise<string> | null = null
function loginShellPath(): Promise<string> {
  const mark = '__FILM_PATH__'
  shellPath ??= new Promise((resolve) => {
    execFile(process.env.SHELL || '/bin/zsh', ['-ilc', `printf '${mark}%s${mark}' "$PATH"`], { timeout: 5000, encoding: 'utf8' },
      (_error, stdout) => resolve(new RegExp(`${mark}(.*?)${mark}`, 's').exec(stdout ?? '')?.[1] ?? ''))
  })
  return shellPath
}

function nvmBins(): string[] {
  const root = join(homedir(), '.nvm', 'versions', 'node')
  try {
    return readdirSync(root).sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map((v) => join(root, v, 'bin'))
  } catch {
    return []
  }
}

function runnable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export async function searchPath(): Promise<string[]> {
  const usual = [join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', ...nvmBins()]
  return [...new Set([...(process.env.PATH ?? '').split(delimiter), ...(await loginShellPath()).split(delimiter), ...usual].filter(Boolean))]
}

export async function findProgram(name: string): Promise<string | null> {
  return (await searchPath()).map((dir) => join(dir, name)).find(runnable) ?? null
}

// ---------- 인자 ----------

const RULE_UNSAFE = /[?\\\u0000-\u001f]/
const escapeRule = (dir: string): string => dir.replace(/[*[\]]/g, '\\$&')

/** `dontAsk`는 규칙에 없는 호출을 모두 거절한다. 쓰기는 work 안, 셸은 film만 된다. */
export function claudeArgs(spec: AgentSpec): string[] {
  const dir = escapeRule(spec.work)
  return ['-p', spec.prompt, '--output-format', 'stream-json', '--verbose', '--mcp-config', '{"mcpServers":{}}', '--strict-mcp-config',
    '--permission-mode', 'dontAsk', '--setting-sources', '', '--tools', 'Read,Write,Edit,Glob,Bash', '--append-system-prompt', HEADLESS,
    '--allowedTools', 'Read', 'Glob', `Write(/${dir}/**)`, `Edit(/${dir}/**)`, 'Bash(film *)']
}

/** 샌드박스가 work 밖의 쓰기와 네트워크를 막는다. */
export function codexArgs(spec: AgentSpec): string[] {
  return ['exec', '--json', '--skip-git-repo-check', '-c', `developer_instructions=${JSON.stringify(HEADLESS)}`,
    ...['plugins', 'apps', 'hooks', 'image_generation'].flatMap((name) => ['--disable', name]),
    '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '-c', 'sandbox_workspace_write.network_access=false', '-c', 'sandbox_workspace_write.exclude_slash_tmp=true',
    '-s', 'workspace-write', '-C', spec.work, '--', spec.prompt]
}

// ---------- 하는 일 읽기 ----------

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim().slice(0, 200)

interface LineEvent { activity?: string; end?: { ok: boolean; message: string } }

function toolWords(name: string, input: unknown): string {
  if (name === 'Bash') {
    const command = isObject(input) ? text(input.command) : ''
    if (/\bfilm sound\b/.test(command)) return '소리 재기'
    return command.includes('check') ? '자동 검수' : '화면 확인'
  }
  return name === 'Write' || name === 'Edit' ? '고치기' : '파일 읽기'
}

export function readLine(tool: AgentTool, line: string): LineEvent {
  let e: unknown
  try {
    e = JSON.parse(line)
  } catch {
    return {}
  }
  if (!isObject(e)) return {}
  if (tool === 'claude') {
    if (e.type === 'result') return { end: { ok: e.subtype === 'success' && e.is_error !== true, message: oneLine(text(e.result)) } }
    if (e.type !== 'assistant' || !isObject(e.message) || !Array.isArray(e.message.content)) return {}
    const call = e.message.content.filter(isObject).find((block) => block.type === 'tool_use')
    return call ? { activity: toolWords(text(call.name), call.input) } : {}
  }
  if (e.type === 'turn.completed') return { end: { ok: true, message: '' } }
  if (e.type === 'turn.failed') return { end: { ok: false, message: oneLine(isObject(e.error) ? text(e.error.message) : '') } }
  if (e.type !== 'item.started' || !isObject(e.item)) return {}
  if (e.item.type === 'file_change') return { activity: toolWords('Edit', null) }
  if (e.item.type !== 'command_execution') return {}
  const command = text(e.item.command)
  return { activity: /\bfilm\b/.test(command) ? toolWords('Bash', { command }) : toolWords('Read', null) }
}

// ---------- 실행 ----------

/** 이 앱을 연 Claude Code 세션의 변수. 실행은 새 세션이어야 한다. */
const PARENT_SESSION = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_PID']

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function signalGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch {
    /* 이미 끝났다 */
  }
}

async function waitGone(pid: number, ms: number): Promise<void> {
  const until = Date.now() + ms
  while (groupAlive(pid) && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 20))
}

/** 도구가 띄운 film과 ffmpeg까지 함께 끝낸다. */
async function endGroup(pid: number): Promise<void> {
  if (!groupAlive(pid)) return
  signalGroup(pid, 'SIGTERM')
  await waitGone(pid, STOP_GRACE_MS)
  if (!groupAlive(pid)) return
  signalGroup(pid, 'SIGKILL')
  await waitGone(pid, 2000)
}

export async function startAgent(spec: AgentSpec): Promise<AgentRun> {
  const label = AGENT_LABELS[spec.tool]
  if (spec.tool === 'claude' && RULE_UNSAFE.test(spec.work)) throw new Error('프로젝트 폴더 이름에 ?나 \\가 있어 Claude로 실행할 수 없습니다. Codex를 고르거나 폴더 이름을 바꿔 주세요.')
  const program = await findProgram(spec.tool)
  if (!program) throw new Error(`${label}를 찾지 못했습니다. 설치하고 로그인한 뒤 앱을 다시 열어 주세요.`)
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: [spec.bin, ...await searchPath(), dirname(program)].join(delimiter) }
  for (const name of PARENT_SESSION) delete env[name]
  if (spec.tool === 'codex') env.TMPDIR = spec.work

  const child = spawn(program, spec.tool === 'claude' ? claudeArgs(spec) : codexArgs(spec), { cwd: spec.work, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const log = createWriteStream(spec.log)
  let stopped = false
  let end: LineEvent['end']
  let lastError = ''
  let rest = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    log.write(chunk)
    const lines = (rest + chunk).split('\n')
    rest = lines.pop() ?? ''
    for (const line of lines) {
      const event = readLine(spec.tool, line)
      if (event.end) end = event.end
      if (event.activity && !stopped) spec.onActivity(event.activity)
    }
  })
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    log.write(chunk)
    lastError = oneLine(chunk) || lastError
  })
  const ended = new Promise<AgentEnd>((resolve) => {
    child.on('error', (error) => { lastError = error.message; if (child.pid === undefined) finish(null) })
    child.on('exit', () => { if (child.pid !== undefined) void endGroup(child.pid) })
    child.on('close', finish)
    function finish(code: number | null): void {
      if (rest) end = readLine(spec.tool, rest).end ?? end
      log.end()
      if (stopped) return resolve({ state: 'stopped' })
      if (code === 0 && end?.ok) return resolve({ state: 'done' })
      resolve({ state: 'failed', reason: end?.message || lastError || `${label}가 결과 없이 끝났습니다.` })
    }
  })
  return {
    ended,
    async stop() {
      stopped = true
      if (child.pid !== undefined) await endGroup(child.pid)
      await ended
    }
  }
}
