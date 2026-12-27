import { useEffect, useState } from 'react'
import type { BundleInfo, Scene } from '../shared/types'
import { isLayer } from '../shared/background'

const colors = ['#0b1020', '#2a3350', '#87b5d9', '#efe4c8', '#ffffff']

export function Guide({ scene, selected, pick, color, text, comment, close }: {
  scene: Scene; selected: string; pick(bundle: BundleInfo): Promise<void>; color(hex: string): void
  text(): void; comment(id: string): void; close(): void
}) {
  const [bundles, setBundles] = useState<BundleInfo[]>([])
  useEffect(() => { window.film.bundles().then(setBundles, () => setBundles([])) }, [])
  const backgrounds = bundles.filter(b => b.kind === 'background').slice(0, 3)
  const objects = bundles.filter(b => b.kind !== 'background').slice(0, 4)
  const bg = scene.items.find(isLayer)
  const objectsOnStage = scene.items.filter(i => 'asset' in i && !isLayer(i))
  const placed = objectsOnStage.find(i => i.id === selected) ?? objectsOnStage.at(-1)
  const button = (bundle: BundleInfo) => {
    const active = bundle.kind === 'background' ? bg?.asset === bundle.name
      : scene.items.some(i => i.id === selected && 'asset' in i && i.asset === bundle.name)
    return <button key={bundle.id} title={bundle.name} className={active ? 'on' : ''}
      onClick={() => void pick(bundle)}>
      <img src={bundle.preview} alt="" />{bundle.name}
    </button>
  }
  return <aside className="guide">
    <h2><b className={bg || scene.background ? 'ready' : ''}>{bg || scene.background ? '✓' : '1'}</b>배경 깔기</h2>
    {backgrounds.length ? <div className="backdrops">{backgrounds.map(button)}</div>
      : <p>aixel에서 내보낸 배경이 없습니다.<br />단색으로 시작할 수 있습니다.</p>}
    <div className="swatches">{colors.map(hex => <button key={hex} aria-label={'배경색 ' + hex}
      className={!bg && scene.background === hex ? 'on' : ''} style={{ background: hex }} onClick={() => color(hex)} />)}</div>
    <h2><b className={placed ? 'ready' : ''}>{placed ? '✓' : '2'}</b>인물·물건 놓기</h2>
    {objects.length ? <div className="objects">{objects.map(button)}</div> : <p>aixel에서 내보낸 인물과 물건이 여기에 나옵니다.</p>}
    <h2><b>3</b>움직임과 자막</h2>
    <button onClick={text}>자막 쓰기</button>
    <button disabled={!placed} onClick={() => placed && comment(placed.id)}>AI에게 움직임 맡기기</button>
    <small>{placed ? '그림은 aixel에서 내보낸 에셋입니다.' : '먼저 인물이나 물건을 놓으세요.'}</small>
    <button onClick={close}>안내 닫기</button>
  </aside>
}
