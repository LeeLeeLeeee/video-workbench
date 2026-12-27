export const folderName = (name: string) => name.trim().replace(/\s+/g, '-')

export function projectNameProblem(name: string) {
  const folder = folderName(name)
  if (!folder || /[/\\\0]/.test(folder)) return '영상 이름을 확인해 주세요.'
  if (folder.startsWith('.')) return '영상 이름은 점(.)으로 시작할 수 없습니다.'
  if (new TextEncoder().encode(folder).length > 255) return '이름이 너무 깁니다. 한글은 85자, 영문은 255자까지 쓸 수 있습니다.'
  return ''
}
