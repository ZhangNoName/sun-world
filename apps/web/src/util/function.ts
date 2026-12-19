export function formatDate(value: string, format = 'yyyy-MM-DD HH:mm') {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  const values: Record<string, string> = {
    yyyy: String(date.getFullYear()),
    YYYY: String(date.getFullYear()),
    MM: String(date.getMonth() + 1).padStart(2, '0'),
    DD: String(date.getDate()).padStart(2, '0'),
    HH: String(date.getHours()).padStart(2, '0'),
    mm: String(date.getMinutes()).padStart(2, '0'),
    ss: String(date.getSeconds()).padStart(2, '0'),
  }
  return format.replace(
    /yyyy|YYYY|MM|DD|HH|mm|ss/g,
    (token) => values[token] ?? token
  )
}

export interface ExportTile {
  left: number
  top: number
  image: string
}

export function saveTileImages(tiles: ExportTile[][]) {
  tiles.flat().forEach((tile, index) => {
    if (tile.image) downloadBlob(dataUriToBlob(tile.image), `${index + 1}.png`)
  })
}

export function downloadUrl(url: string, fileName: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  downloadUrl(url, fileName)
  URL.revokeObjectURL(url)
}

function dataUriToBlob(dataUri: string) {
  const match = dataUri.match(/^data:([^;,]+)(;base64)?,(.*)$/)
  if (!match) throw new Error('Invalid data URI format')
  const raw = match[2] ? atob(match[3]) : decodeURIComponent(match[3])
  const bytes = Uint8Array.from(raw, (character) => character.charCodeAt(0))
  return new Blob([bytes], { type: match[1] })
}
