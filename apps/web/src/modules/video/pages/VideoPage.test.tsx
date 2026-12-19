import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { toast } from '@sun-world/ui/toast'
import artplayerPluginDanmuku from 'artplayer-plugin-danmuku'
import { VideoPage } from './VideoPage'

const player = vi.hoisted(() => ({
  urls: [] as string[],
  onErrors: [] as Array<(fatal: boolean) => void>,
  contextCopy: () => {},
  destroy: vi.fn(),
}))
vi.mock('@sun-world/ui/toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))
vi.mock('artplayer-plugin-danmuku', () => ({ default: vi.fn() }))
vi.mock('artplayer-plugin-document-pip', () => ({ default: vi.fn() }))
vi.mock('artplayer-plugin-hls-control', () => ({ default: vi.fn() }))
vi.mock('artplayer', () => ({
  default: class {
    cleanup?: () => void
    constructor(options: {
      url: string
      contextmenu: [{ click: () => void }]
      customType: {
        m3u8: (video: HTMLVideoElement, source: string, art: unknown) => void
      }
    }) {
      player.contextCopy = options.contextmenu[0].click
      options.customType.m3u8(
        document.createElement('video'),
        options.url,
        this
      )
    }
    on(event: string, handler: () => void) {
      if (event === 'destroy') this.cleanup = handler
    }
    destroy() {
      this.cleanup?.()
    }
  },
}))
vi.mock('hls.js', () => ({
  default: class {
    static isSupported = () => true
    static Events = { ERROR: 'error' }
    on(
      _event: string,
      handler: (event: string, data: { fatal: boolean }) => void
    ) {
      player.onErrors.push((fatal) => handler('error', { fatal }))
    }
    loadSource(url: string) {
      player.urls.push(url)
    }
    attachMedia() {}
    destroy = player.destroy
  },
}))

const initial = 'https://cdn.test/live.m3u8'
function openPage(url = initial) {
  return render(
    <MemoryRouter initialEntries={['/video?url=' + encodeURIComponent(url)]}>
      <VideoPage />
    </MemoryRouter>
  )
}

describe('HLS playback', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    player.urls.length = player.onErrors.length = 0
  })
  afterEach(() => vi.unstubAllGlobals())

  it('loads the route address, keeps playing during edits and retries only the current source', () => {
    openPage()
    expect(screen.getByRole('link', { name: '返回工具箱' })).toHaveAttribute(
      'href',
      '/tools'
    )
    const input = screen.getByLabelText('HLS 视频地址')
    const submit = screen.getByRole('button', { name: '加载视频' })
    fireEvent.change(input, { target: { value: 'invalid' } })
    fireEvent.click(submit)
    expect(screen.getByText(/请输入有效/)).toBeInTheDocument()
    const next = 'https://cdn.test/other.m3u8'
    fireEvent.change(input, { target: { value: next } })
    expect(player.urls).toEqual([initial])
    expect(player.destroy).not.toHaveBeenCalled()
    fireEvent.click(submit)
    expect(player.destroy).toHaveBeenCalledOnce()
    expect(player.urls).toEqual([initial, next])
    expect(artplayerPluginDanmuku).toHaveBeenLastCalledWith({ danmuku: [] })
    act(() => {
      player.onErrors[0](true)
      player.onErrors[1](false)
    })
    expect(screen.queryByRole('alert')).toBeNull()
    act(() => player.onErrors[1](true))
    expect(screen.getByRole('alert')).toHaveTextContent('视频加载失败')
    expect(player.destroy).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: '重试播放' }))
    expect(player.urls).toEqual([initial, next, next])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('does not initialize a player for an unsupported protocol', () => {
    openPage('file:///local/video.m3u8')
    expect(screen.getByText(/请输入有效/)).toBeInTheDocument()
    expect(player.urls).toHaveLength(0)
    expect(screen.queryByRole('button', { name: '复制地址' })).toBeNull()
  })

  it('reports success only after clipboard write and shows context menu failures', async () => {
    let confirm!: () => void
    const writeText = vi
      .fn()
      .mockReturnValueOnce(
        new Promise<void>((resolve) => {
          confirm = resolve
        })
      )
      .mockRejectedValueOnce(new Error('access denied'))
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, { clipboard: { value: { writeText } } })
    )
    openPage()
    fireEvent.click(screen.getByRole('button', { name: '复制地址' }))
    expect(writeText).toHaveBeenCalledWith(initial)
    expect(toast.success).not.toHaveBeenCalled()
    confirm()
    await waitFor(() => expect(toast.success).toHaveBeenCalledOnce())
    player.contextCopy()
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringContaining('复制失败')
      )
    )
    expect(toast.success).toHaveBeenCalledOnce()
  })
})
