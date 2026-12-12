import { useEffect, useState } from 'react'
import { SunIcon } from '@sun-world/icons/react'

export function ImageAttachmentPreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState<string>()

  useEffect(() => {
    const nextUrl = URL.createObjectURL(file)
    setUrl(nextUrl)
    return () => URL.revokeObjectURL(nextUrl)
  }, [file])

  return url && url !== failed ? (
    <img
      className="sw-ai-composer__attachment-image"
      src={url}
      alt={file.name}
      onError={() => setFailed(url)}
    />
  ) : (
    <SunIcon name="image" size="md" />
  )
}
