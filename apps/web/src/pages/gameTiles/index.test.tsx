import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { saveTilesAsZip, saveTilesJson } from '@/util/function'
import {
  GameTilesPage,
  clampTileConfig,
  createTiles,
  exportTileSelection,
} from './index'

vi.mock('@/util/function', () => ({
  saveTilesAsZip: vi.fn(),
  saveTilesJson: vi.fn(),
  downloadUrl: vi.fn(),
}))

describe('game tile helpers', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })
  it('bounds rows, columns, tile size and gap', () => {
    expect(
      clampTileConfig({ row: 0, col: 101, width: 3, height: 999, gap: -2 })
    ).toEqual({
      row: 1,
      col: 100,
      width: 10,
      height: 100,
      gap: 0,
      sourceGap: 0,
    })
    expect(
      createTiles('blob:image', {
        row: 2,
        col: 2,
        width: 16,
        height: 8,
        gap: 1,
      })[1]?.[1]
    ).toMatchObject({ left: 16, top: 8 })
  })
  it('dispatches whole, split and JSON exports independently', async () => {
    const exporters = { whole: vi.fn(), split: vi.fn(), json: vi.fn() }
    await exportTileSelection(
      ['all', 'split', 'json'],
      {
        imageUrl: 'blob:image',
        imageSize: { width: 16, height: 16 },
        tiles: [],
        config: { row: 1, col: 1, width: 16, height: 16, gap: 0 },
      },
      exporters
    )
    expect(exporters.whole).toHaveBeenCalled()
    expect(exporters.split).toHaveBeenCalled()
    expect(exporters.json).toHaveBeenCalled()
  })

  it('validates the final crop before starting any output while allowing whole-image export', async () => {
    const exporters = { whole: vi.fn(), split: vi.fn(), json: vi.fn() }
    const config = {
      row: 2,
      col: 2,
      width: 16,
      height: 16,
      sourceGap: 2,
      gap: 75,
    }
    const context = {
      imageUrl: 'blob:image',
      imageSize: { width: 34, height: 33 },
      tiles: createTiles('blob:image', config),
      config,
    }
    await expect(
      exportTileSelection(['all', 'split', 'json'], context, exporters)
    ).rejects.toThrow('切片范围超出源图')
    expect(exporters.whole).not.toHaveBeenCalled()
    expect(exporters.split).not.toHaveBeenCalled()
    expect(exporters.json).not.toHaveBeenCalled()
    await exportTileSelection(['all'], context, exporters)
    expect(exporters.whole).toHaveBeenCalledOnce()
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
    render(<GameTilesPage />)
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
    expect(vi.mocked(saveTilesAsZip).mock.calls[0][0][1][1]).toMatchObject({
      left: 18,
      top: 18,
    })
    expect(saveTilesJson).toHaveBeenCalledWith(
      expect.objectContaining({
        tiles: [
          [
            { left: 0, top: 0 },
            { left: 18, top: 0 },
          ],
          [
            { left: 0, top: 18 },
            { left: 18, top: 18 },
          ],
        ],
      })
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
    render(<GameTilesPage />)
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
    const { unmount } = render(<GameTilesPage />)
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
