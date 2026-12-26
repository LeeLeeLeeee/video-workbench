import type { FilmApi } from '../preload/api'

declare global {
  interface Window { film: FilmApi }
}
