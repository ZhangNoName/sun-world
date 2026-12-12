// Count non-whitespace Unicode code points in the Markdown source, as the API does.
export function articleLength(content: string) {
  let length = 0
  for (const point of content) {
    if (!/[\p{White_Space}\u001c-\u001f]/u.test(point)) length++
  }
  return length
}
