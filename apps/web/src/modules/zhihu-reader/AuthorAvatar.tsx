export function AuthorAvatar({ name }: { name: string }) {
  const first = Array.from(name)[0] || '匿'
  return (
    <span
      aria-hidden="true"
      className="reader-avatar"
      data-tone={name.charCodeAt(0) % 5}
    >
      {first.toUpperCase()}
    </span>
  )
}
