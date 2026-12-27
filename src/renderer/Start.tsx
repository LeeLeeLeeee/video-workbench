import { useEffect, useState } from 'react'
import type { Folder, Movie, StartInfo, View } from '../preload/api'
import './start.css'

const folderName = (name: string) => name.trim().replace(/\s+/g, '-')
const occupied = (folder: Folder, name: string) => folder.names.some(n => n.toLowerCase() === folderName(name).normalize().toLowerCase())

function available(folder: Folder, name: string) {
  let next = name
  for (let i = 2; occupied(folder, next); i++) next = name + ' ' + i
  return next
}

function date(time: number) {
  const day = new Date(time)
  if (day.toDateString() === new Date().toDateString()) return '오늘'
  return (day.getMonth() + 1) + '월 ' + day.getDate() + '일'
}

const lengthOf = (movie: Movie) => `씬 ${movie.count}개 · ${+(movie.ms / 1000).toFixed(1)}초`
const blank = { id: '', title: '빈 영상', count: 1, ms: 4000, image: '' }

export function Start({ show, back, problem }: { show(view: View, fresh: boolean): Promise<void>; back?: () => void; problem: string }) {
  const [info, setInfo] = useState<StartInfo>()
  const [examples, setExamples] = useState<typeof blank[]>([])
  const [chosen, choose] = useState(blank)
  const [typed, setTyped] = useState<string>()
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(problem)
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e))
  useEffect(() => {
    window.film.start().then(setInfo, fail)
    window.film.examples().then(setExamples, fail)
  }, [])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() } catch (e) { fail(e) } finally { setBusy(false) }
  }
  const open = (root?: string, previous?: string) => run(async () => {
    const next = await window.film.open(root, previous)
    if (next) await show(next, false)
  })
  const name = typed ?? (info ? available(info.folder, chosen.id ? chosen.title : '첫 예고편') : '')
  const path = info && info.folder.parent + '/' + folderName(name)
  const invalid = info?.folder.unavailable ? '이 폴더를 읽을 수 없습니다. 폴더를 바꿔 주세요.'
    : !name.trim() || /[/\\\0]/.test(name) || ['.', '..'].includes(name.trim()) ? '영상 이름을 확인해 주세요.'
    : info && occupied(info.folder, name) ? '같은 이름이 있습니다. 다른 이름을 적어 주세요.' : ''
  const recent = info?.recent ?? []
  const last = Math.max(0, Math.ceil(recent.length / 4) - 1)
  const first = Math.min(page, last) * 4

  return <main className="start">
    <header className="top">
      <i className="logo"><svg viewBox="0 0 14 14" width="13"><path d="M3 0l10 7-10 7z" /></svg></i><h1>영상 작업실</h1>
      <span className="notice" role="alert" title={error}>{error}</span>
      {back && <button disabled={busy} onClick={back}>편집으로 돌아가기</button>}
      <button disabled={busy} onClick={() => open()}>다른 폴더에서 열기</button>
    </header>
    {info && <>
      <h2>새로 만들기</h2>
      <section>
        {[blank, ...examples].map(movie => <button key={movie.id} className={chosen.id === movie.id ? 'movie on' : 'movie'}
          disabled={busy} onClick={() => { choose(movie); setTyped(undefined); setError('') }}>
          {movie.image ? <img alt="" src={movie.image} /> : <span>＋</span>}
          <b>{movie.title}</b><small>{movie.id && '예제 · '}{lengthOf(movie)}</small>
        </button>)}
        <form onSubmit={e => {
          e.preventDefault()
          if (busy || invalid) return
          void run(async () => show(await window.film.create(info.folder.parent, name, chosen.id), !chosen.id))
        }}>
          <input aria-label="영상 이름" disabled={busy} value={name} onChange={e => { setTyped(e.target.value); setError('') }} />
          <p title={path}>{path?.replace(info.home + '/', '~/')}</p>
          <button type="button" disabled={busy} onClick={() => run(async () => {
            const folder = await window.film.folder()
            if (folder) setInfo({ ...info, folder })
          })}>폴더 바꾸기</button>
          <small>{invalid ? <strong role="alert">{invalid}</strong> : <>가로 화면 16:9 · 도트 320×180<br />내보내면 1920×1080, 1초 60프레임</>}</small>
          <button className="main" disabled={busy || Boolean(invalid)}>만들기</button>
        </form>
      </section>
      <h2>내 영상{last > 0 && <>
        <button aria-label="앞 영상" disabled={!first || busy} onClick={() => setPage(first / 4 - 1)}>‹</button>
        <button aria-label="다음 영상" disabled={first === last * 4 || busy} onClick={() => setPage(first / 4 + 1)}>›</button>
      </>}</h2>
      <section>
        {!recent.length && <p>열어 본 영상이 여기에 나옵니다.</p>}
        {recent.slice(first, first + 4).map(row => <div key={row.root}>
          <button className="movie" title={row.root} disabled={busy || row.missing} onClick={() => open(row.root)}>
            {row.image ? <img alt="" src={row.image} /> : <span />}
            <b>{row.title}</b><small>{row.missing ? '영상 폴더나 영상 정보를 찾을 수 없습니다.' : lengthOf(row) + (row.time ? ' · ' + date(row.time) : '')}</small>
          </button>
          {row.missing && <button className="find" disabled={busy} onClick={() => open(undefined, row.root)}>다시 찾기</button>}
          <button className="forget" title="목록에서만 빼기" aria-label={row.title + ' 목록에서 빼기'} disabled={busy} onClick={() => run(async () => {
            await window.film.forget(row.root)
            setInfo({ ...info, recent: recent.filter(r => r !== row) })
          })}>×</button>
        </div>)}
      </section>
    </>}
  </main>
}
