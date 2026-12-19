import { useCallback, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import type Artplayer from 'artplayer'
import type { Option } from 'artplayer'
import Hls from 'hls.js'
import artplayerPluginDanmuku from 'artplayer-plugin-danmuku'
import artplayerPluginDocumentPip from 'artplayer-plugin-document-pip'
import artplayerPluginHlsControl from 'artplayer-plugin-hls-control'
import { toast } from '@sun-world/ui/toast'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'
import { ToolboxBackLink } from '@/components/ToolboxBackLink'
import { VideoPlayer } from '../ui/VideoPlayer'
import './video.css'

const fallbackUrl =
  'https://sunworld.site/static/videos/3064f698-8e37-4792-b4bd-cbc365ca8ab9/master.m3u8'
type ArtplayerWithHls = Artplayer & { hls?: Hls }
function safeVideoUrl(value: string) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href
  } catch {
    return ''
  }
  return ''
}

async function copyAddress(url: string) {
  try {
    await navigator.clipboard.writeText(url)
    toast.success('视频地址已复制')
  } catch {
    toast.error('复制失败，请手动复制视频地址。')
  }
}

export function VideoPage() {
  const [params] = useSearchParams()
  const initial = params.get('url') || fallbackUrl
  return <VideoWorkspace key={initial} initial={initial} />
}

function VideoWorkspace({ initial }: { initial: string }) {
  const [draft, setDraft] = useState(initial)
  const [url, setUrl] = useState(() => safeVideoUrl(initial))
  const [invalid, setInvalid] = useState(!url)
  const [attempt, setAttempt] = useState(0)
  const reload = () => setAttempt((current) => current + 1)
  const load = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const next = safeVideoUrl(draft.trim())
    setInvalid(!next)
    if (!next) return
    setUrl(next)
    reload()
  }
  return (
    <main className="video-page">
      <ToolboxBackLink />
      <section className="video-stage">
        {url ? (
          <VideoPlayback key={attempt} url={url} onRetry={reload} />
        ) : null}
      </section>
      <aside className="video-aside">
        <h1 className="mb-2 text-xl font-semibold">视频播放</h1>
        <form className="grid gap-3" onSubmit={load} noValidate>
          <SwInput
            label="HLS 视频地址"
            type="url"
            placeholder="https://example.com/master.m3u8"
            value={draft}
            error={
              invalid ? '请输入有效的 HTTP 或 HTTPS 视频地址。' : undefined
            }
            onValueChange={(value) => {
              setInvalid(false)
              setDraft(value)
            }}
          />
          <Button type="submit">加载视频</Button>
        </form>
        {url ? (
          <>
            <p className="video-url" title={url}>
              {url}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => void copyAddress(url)}
            >
              复制地址
            </Button>
          </>
        ) : null}
      </aside>
    </main>
  )
}

function VideoPlayback({ url, onRetry }: { url: string; onRetry: () => void }) {
  const [error, setError] = useState('')
  const fail = useCallback(
    () => setError('视频加载失败，请检查地址和网络后重试。'),
    []
  )
  const option = useMemo<Partial<Option>>(
    () => ({
      url,
      type: 'm3u8',
      autoSize: true,
      autoMini: true,
      playbackRate: true,
      aspectRatio: true,
      screenshot: true,
      setting: true,
      hotkey: true,
      mutex: true,
      backdrop: true,
      playsInline: true,
      airplay: true,
      theme: '#ff6b6b',
      volume: 0.7,
      autoplay: false,
      fullscreen: true,
      fullscreenWeb: true,
      miniProgressBar: true,
      plugins: [
        artplayerPluginDocumentPip({}),
        artplayerPluginDanmuku({
          danmuku:
            url === fallbackUrl
              ? 'https://artplayer.org/assets/sample/danmuku.xml'
              : [],
        }),
        artplayerPluginHlsControl({
          quality: {
            control: true,
            setting: true,
            getName: (level: { height: number }) => `${level.height}P`,
            title: 'Quality',
            auto: 'Auto',
          },
          audio: {
            control: true,
            setting: true,
            getName: (track: { name: string }) => track.name,
            title: 'Audio',
            auto: 'Auto',
          },
        }),
      ],
      contextmenu: [
        {
          html: '复制视频地址',
          click: () => void copyAddress(url),
        },
      ],
      customType: {
        m3u8: (video, source, art) => {
          const player = art as ArtplayerWithHls
          player.on('error', fail)
          if (Hls.isSupported()) {
            player.hls?.destroy()
            const hls = new Hls()
            player.hls = hls
            player.on('destroy', () => hls.destroy())
            hls.on(Hls.Events.ERROR, (_, data) => {
              if (data.fatal) fail()
            })
            hls.loadSource(source)
            hls.attachMedia(video)
          } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
            player.on('video:error', fail)
            video.src = source
          } else setError('当前浏览器不支持 HLS 播放。')
        },
      },
    }),
    [url, fail]
  )
  if (error)
    return (
      <div className="video-aside">
        <p role="alert">{error}</p>
        <Button type="button" onClick={onRetry}>
          重试播放
        </Button>
      </div>
    )
  return <VideoPlayer option={option} onError={fail} />
}
export default VideoPage
