import { useEffect, useRef } from 'react'
import Artplayer, { type Option } from 'artplayer'

export interface VideoPlayerInstance {
  destroy(removeHtml?: boolean): void
}
export type VideoPlayerFactory = (
  option: Partial<Option> & { container: HTMLDivElement; url: string }
) => VideoPlayerInstance
const defaultFactory: VideoPlayerFactory = (option) =>
  new Artplayer(option as Option)

export function VideoPlayer({
  option,
  createPlayer = defaultFactory,
  onReady,
  onError,
}: {
  option: Partial<Option>
  createPlayer?: VideoPlayerFactory
  onReady?: (player: VideoPlayerInstance) => void
  onError?: () => void
}) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!host.current || !option.url) return
    let player: VideoPlayerInstance
    try {
      player = createPlayer({
        ...option,
        url: option.url,
        container: host.current,
        lang: 'zh-cn',
      })
    } catch (error) {
      if (!onError) throw error
      onError()
      return
    }
    onReady?.(player)
    return () => player.destroy(false)
  }, [createPlayer, onReady, onError, option])
  return (
    <div className="video-player">
      <div className="video-player__host" ref={host} />
    </div>
  )
}
export default VideoPlayer
