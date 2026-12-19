import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import GameTilesPage from './GameTilesPage'
import { exportTiles, downloadTile } from './tile-export'

vi.mock('./tile-export', () => ({
  exportTiles: vi.fn(),
  downloadTile: vi.fn(),
}))

describe('map tile workspace', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('fits the sample, scales the preview independently and lets users override or restore the grid', () => {
    const source = new Image()
    Object.defineProperties(source, {
      naturalWidth: { value: 192 },
      naturalHeight: { value: 96 },
    })
    vi.stubGlobal(
      'Image',
      vi.fn(() => source)
    )
    render(
      <MemoryRouter>
        <GameTilesPage />
      </MemoryRouter>
    )
    fireEvent.click(screen.getByRole('button', { name: '试用示例地图' }))
    fireEvent.load(source)
    expect(screen.getByLabelText('行数')).toHaveValue(3)
    expect(screen.getByLabelText('列数')).toHaveValue(6)
    fireEvent.click(screen.getByRole('button', { name: '放大' }))
    expect(screen.getByRole('button', { name: '第 1 行第 2 列' })).toHaveStyle({
      backgroundPosition: '-128px 0px',
    })
    fireEvent.change(screen.getByLabelText('列数'), { target: { value: '4' } })
    fireEvent.change(screen.getByLabelText('左边距'), {
      target: { value: '3' },
    })
    expect(screen.getByLabelText('列数')).toHaveValue(4)
    fireEvent.click(screen.getByRole('button', { name: '自动行列' }))
    expect(screen.getByLabelText('列数')).toHaveValue(5)
    expect(screen.getByText(/右侧 29 px/)).toBeVisible()
  })
  it('keeps source spacing in sync for preview, ZIP and JSON, without cropping the preview gap', async () => {
    const source = new Image()
    Object.defineProperties(source, {
      naturalWidth: { value: 34 },
      naturalHeight: { value: 34 },
    })
    vi.stubGlobal(
      'Image',
      vi.fn(() => source)
    )
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => 'blob:image')
        static revokeObjectURL = vi.fn()
      }
    )
    render(
      <MemoryRouter>
        <GameTilesPage />
      </MemoryRouter>
    )
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    change('行数', '2')
    change('列数', '2')
    change('源图间距', '2')
    change('预览间距', '75')
    const exportButton = screen.getByRole('button', { name: '导出' })
    fireEvent.change(screen.getByLabelText('图片文件'), {
      target: {
        files: [new File(['image'], 'tile.png', { type: 'image/png' })],
      },
    })
    expect(exportButton).toBeDisabled()
    fireEvent.load(source)
    expect(screen.getByText('tile.png')).toBeVisible()
    const last = screen.getByRole('button', { name: '第 2 行第 2 列' })
    expect(last).toHaveStyle({
      backgroundPosition: '-18px -18px',
    })
    fireEvent.click(last)
    expect(last).toHaveAttribute('aria-pressed', 'true')
    expect(
      screen.getByRole('button', { name: '第 1 行第 1 列' })
    ).toHaveAttribute('aria-pressed', 'false')
    change('源图间距', '3')
    expect(screen.getByRole('alert')).toHaveTextContent('切片范围超出源图')
    expect(exportButton).toBeDisabled()
    change('源图间距', '2')
    expect(exportButton).toBeEnabled()
    fireEvent.click(screen.getByRole('checkbox', { name: '瓦片 JSON' }))
    await act(async () => {
      fireEvent.click(exportButton)
    })
    expect(exportTiles).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'tile.png' }),
      expect.objectContaining({ sourceGap: 2, gap: 75 }),
      ['split', 'json'],
      expect.any(AbortSignal),
      expect.any(Function)
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '下载此块' }))
    })
    expect(downloadTile).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      1,
      1,
      expect.any(AbortSignal)
    )
    fireEvent.click(screen.getByRole('button', { name: '清空' }))
    expect(screen.queryByText('tile.png')).toBeNull()
    expect(exportButton).toBeDisabled()
  })

  it('ignores a replaced image loading late and releases both URLs on decode failure', () => {
    const first = new Image()
    const second = new Image()
    vi.stubGlobal(
      'Image',
      vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second)
    )
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi
          .fn()
          .mockReturnValueOnce('blob:first')
          .mockReturnValueOnce('blob:second')
        static revokeObjectURL = vi.fn()
      }
    )
    render(
      <MemoryRouter>
        <GameTilesPage />
      </MemoryRouter>
    )
    for (const name of ['first.png', 'second.png']) {
      fireEvent.change(screen.getByLabelText('图片文件'), {
        target: { files: [new File(['image'], name, { type: 'image/png' })] },
      })
    }
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:first')
    fireEvent.load(first)
    expect(screen.getByRole('status')).toHaveTextContent('正在读取图片')
    fireEvent.error(second)
    expect(screen.getByRole('alert')).toHaveTextContent('图片读取失败')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:second')
    expect(screen.getByRole('button', { name: '导出' })).toBeDisabled()
  })

  it('rejects non-images and revokes valid object URLs on cleanup', () => {
    const createObjectURL = vi.fn(() => 'blob:tile-image')
    const revokeObjectURL = vi.fn()
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createObjectURL
        static revokeObjectURL = revokeObjectURL
      }
    )
    const { unmount } = render(
      <MemoryRouter>
        <GameTilesPage />
      </MemoryRouter>
    )
    const input = screen.getByLabelText('图片文件')
    fireEvent.change(input, {
      target: { files: [new File(['bad'], 'bad.txt', { type: 'text/plain' })] },
    })
    expect(createObjectURL).not.toHaveBeenCalled()
    fireEvent.change(input, {
      target: {
        files: [new File(['image'], 'tile.png', { type: 'image/png' })],
      },
    })
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:tile-image')
  })
})
