import type { BrowserWindowConstructorOptions } from 'electron'

/** `QUIET_WINDOW=1`이면 사용자의 초점을 빼앗지 않는 투명 창으로 연다. aixel, game-workbench와 같은 이름을 쓴다. */
export const quiet = process.env.QUIET_WINDOW === '1'
export const quietOptions: BrowserWindowConstructorOptions = quiet ? { show: false, opacity: 0 } : {}
