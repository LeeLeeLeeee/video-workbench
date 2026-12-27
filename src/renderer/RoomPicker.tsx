import { useEffect, useState } from 'react'
import { prepareAssets, type DrawAssets } from '../core/draw'
import type { Asset, FilmRoom } from '../shared/types'

export interface RoomPreview { asset: Asset; draw: DrawAssets }

const view = { side: '옆모습', quarter: '쿼터뷰', 'top-down': '탑다운' }

export function RoomPicker({ rooms, errors, assets, current, preview, show, cancel, confirm }: {
  rooms: FilmRoom[]; errors: string[]; assets: DrawAssets; current?: FilmRoom; preview?: RoomPreview
  show(next?: RoomPreview): void; cancel(): void; confirm(asset: Asset): void
}) {
  const [choice, setChoice] = useState('')
  const [error, setError] = useState('')
  const room = rooms.find(r => r.id === choice) ?? rooms[0]
  const picked = preview?.asset.id === room?.id ? preview?.asset : undefined
  useEffect(() => {
    if (!room) return
    let active = true
    setError('')
    async function load() {
      const saved = Object.values(assets.assets).find(a => a.room?.id === room.id)
      if (saved) return show({ asset: saved, draw: assets })
      const asset = await window.film.previewRoom(room.id)
      if (!active) return
      const draw = await prepareAssets({ [asset.name]: asset })
      if (!active) return
      show({ asset, draw: { ...draw, assets: { ...assets.assets, ...draw.assets },
        cuts: new Map([...assets.cuts, ...draw.cuts]), images: new Map([...assets.images, ...draw.images]) } })
    }
    void load().catch(e => { if (active) setError(String(e)) })
    return () => { active = false; show() }
  }, [room, assets, show])
  return <section className="room-pick">
    <section className="room-list">
      {rooms.map(r => <button key={r.id} className={r === room ? 'on' : ''} onClick={() => setChoice(r.id)}>
        {r === room && picked && <img alt="" src={picked.motions.기준그림.src} />}
        <strong>{r.room}{current?.id === r.id ? ' · 이 씬에 사용 중' : rooms.some(o => o.key === r.key && o.sent < r.sent) ? ' · 다시 보냄' : ''}</strong>
        <small>{r.game} · {r.edition}판{r === room ? <br /> : ' · '}{view[r.view]} · {r.size.join(' × ')} px</small>
      </button>)}
    </section>
    {!room && <p>게임 앱의 「방 → 그 밖의 일 → 영상으로 보내기」에서 방을 보내세요.</p>}
    {picked && <p>무대에서 함께 미리 보고 있습니다.<br />방을 넣어도 인물과 카메라의 움직임은 그대로입니다.</p>}
    {room?.notes.map(note => <p key={note} role="status">{note}</p>)}
    {!!errors.length && <p role="alert">{[...new Set(errors)].join(' ')}</p>}
    {error && <p role="alert">{error}</p>}
    <footer><button onClick={cancel}>취소</button>
      <button className="main" disabled={!picked || picked.id === current?.id} onClick={() => picked && confirm(picked)}>
        {current ? '이 씬의 방 교체' : '배경으로 넣기'}
      </button></footer>
  </section>
}
