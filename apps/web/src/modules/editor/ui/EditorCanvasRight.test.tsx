import { fireEvent, render, screen } from '@testing-library/react'
import { EditorCanvasRight } from './EditorCanvasRight'

describe('EditorCanvasRight', () => {
  it('commits a typed numeric value when the field loses focus', () => {
    const onUpdate = vi.fn()
    render(
      <EditorCanvasRight
        zoom={1}
        selectedCount={1}
        name="Rect"
        attrs={{ width: 150 }}
        onUpdate={onUpdate}
      />
    )

    const width = screen.getByRole('spinbutton', { name: '宽度' })
    fireEvent.change(width, { target: { value: '220' } })
    fireEvent.blur(width)

    expect(onUpdate).toHaveBeenCalledWith({ width: 220 })
  })

  it('restores an empty field without recording a zero or an unchanged value', () => {
    const onUpdate = vi.fn()
    render(
      <EditorCanvasRight
        zoom={1}
        selectedCount={1}
        attrs={{ width: 150, name: 'A' }}
        onUpdate={onUpdate}
      />
    )
    const width = screen.getByRole('spinbutton', { name: '宽度' })
    fireEvent.blur(width)
    fireEvent.blur(screen.getByRole('textbox', { name: '名称' }))
    fireEvent.change(width, { target: { value: '' } })
    fireEvent.blur(width)
    expect(width).toHaveValue(150)
    expect(onUpdate).not.toHaveBeenCalled()
  })
})

it('accepts degrees while preserving the underlying radians on an unchanged blur', () => {
  const onUpdate = vi.fn()
  render(
    <EditorCanvasRight
      zoom={1}
      selectedCount={1}
      attrs={{ rotation: Math.PI / 7 }}
      onUpdate={onUpdate}
    />
  )
  const angle = screen.getByRole('spinbutton', { name: /旋转角度/ })
  expect(angle).toHaveValue(25.7143)
  fireEvent.blur(angle)
  expect(onUpdate).not.toHaveBeenCalled()
  fireEvent.change(angle, { target: { value: '90' } })
  fireEvent.blur(angle)
  expect(onUpdate).toHaveBeenCalledWith({ rotation: Math.PI / 2 })
})
