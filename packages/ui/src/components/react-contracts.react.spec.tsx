import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { SunButton } from '../compat/button'
import { SunCheckbox } from '../compat/checkbox'
import { SunDialog } from '../compat/dialog'
import { SunDropdownMenu } from '../compat/dropdown-menu'
import { SunInput } from '../compat/input'
import { SunLoadingSkeleton } from './loading-skeleton'
import { SunSelect } from '../compat/select'
import { SwInput } from './sw-input'
import { SwNativeSelect, SwSelect } from './sw-select'
import { SunTabs } from '../compat/tabs'
import { SunTag } from './tag'
import { SunTooltip } from '../compat/tooltip'
import { SunTextarea } from '../compat/textarea'
import { SunChatComposer } from '../patterns/chat-composer'
import { SunDatePicker } from '../patterns/date-picker'
import { SunList } from '../patterns/list'
import { SunPagination } from '../patterns/pagination'
import { SunThemeProvider } from '../patterns/theme-provider'
import { Dialog, DialogContent, DialogTitle } from '@sun-world/base-ui/dialog'

describe('@sun-world/ui React contracts', () => {
  it('renders and invokes an enabled button', async () => {
    const onClick = vi.fn()
    render(<SunButton onClick={onClick}>Save</SunButton>)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onClick).toHaveBeenCalledOnce()
  })

  it('blocks disabled button interaction and exposes its label', async () => {
    const onClick = vi.fn()
    render(
      <SunButton disabled label="Primary action" onClick={onClick}>
        Save
      </SunButton>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(onClick).not.toHaveBeenCalled()
    expect(screen.getByText('Primary action')).toBeVisible()
  })

  it('associates input labels and reports controlled changes', async () => {
    const onValueChange = vi.fn()
    render(<SunInput label="Title" value="" onValueChange={onValueChange} />)
    await userEvent.type(screen.getByLabelText('Title'), 'Sun')
    expect(onValueChange).toHaveBeenCalled()
  })

  it('forwards deprecated SunInput compatibility props to SwInput', async () => {
    const onValueChange = vi.fn()
    render(
      <SunInput
        label="Legacy keyword"
        value="Sun"
        inputSize="lg"
        clearable
        onValueChange={onValueChange}
      />
    )

    await userEvent.click(screen.getByRole('button', { name: 'Clear input' }))

    expect(onValueChange).toHaveBeenCalledWith('')
    expect(screen.getByLabelText('Legacy keyword')).toHaveAttribute(
      'data-size',
      'lg'
    )
  })

  it('associates a SwInput label and emits its string value', async () => {
    const onValueChange = vi.fn()
    render(
      <SwInput
        label="Configuration name"
        value=""
        onValueChange={onValueChange}
      />
    )

    await userEvent.type(screen.getByLabelText('Configuration name'), 'D')

    expect(onValueChange).toHaveBeenCalledWith('D')
  })

  it('keeps SwInput clearable compatibility through its protocol API', async () => {
    const onValueChange = vi.fn()
    render(
      <SwInput
        label="Keyword"
        value="Sun World"
        inputSize="lg"
        clearable
        onValueChange={onValueChange}
      />
    )

    await userEvent.click(screen.getByRole('button', { name: 'Clear input' }))

    expect(onValueChange).toHaveBeenCalledWith('')
    expect(screen.getByLabelText('Keyword')).toHaveAttribute('data-size', 'lg')
  })

  it('renders SwSelect options and emits the selected value', async () => {
    const onValueChange = vi.fn()
    render(
      <SwSelect
        label="Provider"
        value=""
        options={[
          { value: 'deepseek', label: 'DeepSeek' },
          { value: 'openai', label: 'OpenAI' },
        ]}
        onValueChange={onValueChange}
      />
    )

    await userEvent.click(screen.getByRole('combobox', { name: 'Provider' }))
    expect(
      (await screen.findByRole('listbox')).closest(
        '[data-slot="select-content"]'
      )
    ).toHaveAttribute('data-state', 'open')
    await userEvent.click(await screen.findByRole('option', { name: 'OpenAI' }))

    expect(onValueChange).toHaveBeenCalledWith('openai')
  })

  it.each([false, true])(
    'only truncates label text when requested (multiple=%s)',
    async (multiple) => {
      const user = userEvent.setup()
      const props = {
        label: 'Category',
        multiple,
        options: [
          { value: 'one', label: 'One' },
          { value: 'two', label: 'Two' },
        ],
      }
      const { rerender } = render(<SwSelect {...props} />)
      const trigger = screen.getByRole('combobox', { name: 'Category' })
      await user.click(trigger)
      expect(
        screen.getByRole('option', { name: 'One' }).querySelector('.truncate')
      ).toBeNull()
      await user.keyboard('{Escape}')
      rerender(<SwSelect {...props} showOverflowTooltip />)
      await user.click(trigger)
      const option = screen.getByRole('option', { name: 'One' })
      const label = option.querySelector('.truncate')!
      Object.defineProperties(label, {
        clientWidth: { value: 50 },
        scrollWidth: { value: 80 },
      })
      await user.hover(option)
      expect(await screen.findByRole('tooltip')).toHaveTextContent('One')
      await user.hover(screen.getByRole('option', { name: 'Two' }))
      expect(screen.queryByRole('tooltip')).toBeNull()
    }
  )

  it('submits the original empty value after clearing a category', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { container } = render(
      <form>
        <SwSelect
          label="Category"
          name="category"
          defaultValue="new"
          options={[
            { value: '', label: 'No category' },
            { value: 'new', label: 'New' },
          ]}
          onValueChange={onChange}
        />
      </form>
    )
    const trigger = screen.getByRole('combobox', { name: 'Category' })
    await user.click(trigger)
    await user.click(await screen.findByRole('option', { name: 'No category' }))
    expect(onChange).toHaveBeenLastCalledWith('')
    expect(trigger).toHaveTextContent('No category')
    expect(
      new FormData(container.querySelector('form')!).getAll('category')
    ).toEqual([''])
  })

  it('keeps a multiple selection open and submits each selected tag', async () => {
    const user = userEvent.setup()
    const { container } = render(
      <form>
        <SwSelect
          label="Tags"
          multiple
          name="tag"
          defaultValue={['one']}
          options={[
            { value: 'one', label: 'One' },
            { value: 'two', label: 'Two' },
          ]}
        />
      </form>
    )
    const trigger = screen.getByRole('combobox', { name: 'Tags' })
    const form = container.querySelector('form')!
    await user.click(trigger)
    await user.click(await screen.findByRole('option', { name: 'Two' }))
    expect(screen.getByRole('listbox')).toHaveAttribute(
      'aria-multiselectable',
      'true'
    )
    expect(new FormData(form).getAll('tag')).toEqual(['one', 'two'])
    await user.click(screen.getByRole('option', { name: 'One' }))
    expect(new FormData(form).getAll('tag')).toEqual(['two'])
    await user.keyboard('{Escape}')
    expect(trigger).toHaveTextContent('Two')
    expect(trigger).toHaveFocus()
  })

  it('keeps hidden SwSelect labels available to assistive technology', () => {
    render(
      <SwSelect
        label="Sort"
        hideVisibleLabel
        options={[{ value: 'newest', label: 'Newest' }]}
      />
    )

    expect(screen.getByRole('combobox', { name: 'Sort' })).toBeVisible()
    expect(screen.queryByText('Sort')).not.toBeInTheDocument()
  })

  it('emits selected values from a multiple SwNativeSelect', async () => {
    const onValueChange = vi.fn()
    render(
      <SwNativeSelect
        multiple
        label="Tags"
        value={['one']}
        options={[
          { value: 'one', label: 'One' },
          { value: 'two', label: 'Two' },
        ]}
        onValueChange={onValueChange}
      />
    )

    await userEvent.selectOptions(screen.getByLabelText('Tags'), ['two'])

    expect(onValueChange).toHaveBeenCalledWith(['one', 'two'])
  })

  it('uses the listbox for multiple SwSelect values', async () => {
    const onValueChange = vi.fn()
    render(
      <SwSelect
        multiple
        label="Tags"
        value={['one']}
        options={[
          { value: 'one', label: 'One' },
          { value: 'two', label: 'Two' },
        ]}
        onValueChange={onValueChange}
      />
    )

    const trigger = screen.getByRole('combobox', { name: 'Tags' })
    expect(trigger).toHaveTextContent('One')
    await userEvent.click(trigger)
    const two = await screen.findByRole('option', { name: 'Two' })
    await userEvent.click(two)

    expect(onValueChange).toHaveBeenCalledWith(['one', 'two'])
  })

  it('keeps the modal SwSelect surface marker while using Radix portals', async () => {
    const onValueChange = vi.fn()
    render(
      <Dialog defaultOpen>
        <DialogContent
          onOpenAutoFocus={(event) => event.preventDefault()}
          showCloseButton={false}
        >
          <DialogTitle>Provider settings</DialogTitle>
          <SwSelect
            label="Provider"
            surface="modal"
            value="deepseek"
            options={[
              { value: 'deepseek', label: 'DeepSeek' },
              { value: 'openai', label: 'OpenAI' },
            ]}
            onValueChange={onValueChange}
          />
        </DialogContent>
      </Dialog>
    )

    const dialog = screen.getByRole('dialog', { name: 'Provider settings' })
    expect(dialog.querySelector('[data-slot="select-content"]')).toBeNull()
    await userEvent.click(screen.getByRole('combobox', { name: 'Provider' }))
    const popup = await screen.findByRole('listbox')
    expect(popup.closest('[data-slot="select-content"]')).toHaveClass(
      'sun-select-content--modal'
    )
    await userEvent.click(await screen.findByRole('option', { name: 'OpenAI' }))

    expect(onValueChange).toHaveBeenCalledWith('openai')
  })

  it('submits trimmed chat text with Enter and preserves Shift+Enter', async () => {
    const onSubmit = vi.fn()
    const onValueChange = vi.fn()
    const { rerender } = render(
      <SunChatComposer
        value=" Hello Sun "
        onValueChange={onValueChange}
        onSubmit={onSubmit}
      />
    )
    const textarea = screen.getByRole('textbox')
    await userEvent.type(textarea, '{shift>}{enter}{/shift}')
    expect(onSubmit).not.toHaveBeenCalled()
    rerender(
      <SunChatComposer
        value=" Hello Sun "
        onValueChange={onValueChange}
        onSubmit={onSubmit}
      />
    )
    await userEvent.type(textarea, '{enter}')
    expect(onSubmit).toHaveBeenCalledWith('Hello Sun')
  })

  it('opens a dialog with keyboard semantics and restores focus', async () => {
    render(
      <SunDialog trigger="Open settings" title="Settings">
        Dialog content
      </SunDialog>
    )
    const trigger = screen.getByRole('button', { name: 'Open settings' })
    trigger.focus()
    await userEvent.click(trigger)
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('supports controlled state and custom surface classes', async () => {
    function ControlledDialog() {
      const [open, setOpen] = useState(false)
      return (
        <SunDialog
          trigger={<button type="button">Open navigation</button>}
          title="Navigation"
          open={open}
          onOpenChange={setOpen}
          overlayClassName="drawer-overlay"
          contentClassName="mob-drawer"
        >
          Navigation content
        </SunDialog>
      )
    }
    render(<ControlledDialog />)
    await userEvent.click(
      screen.getByRole('button', { name: 'Open navigation' })
    )
    expect(screen.getByRole('dialog', { name: 'Navigation' })).toHaveClass(
      'mob-drawer'
    )
    expect(document.querySelector('.drawer-overlay')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('selects an option using the keyboard', async () => {
    const onValueChange = vi.fn()
    const user = userEvent.setup()
    render(
      <SunSelect
        label="Category"
        value=""
        options={[
          { value: 'tech', label: 'Tech' },
          { value: 'life', label: 'Life' },
        ]}
        onValueChange={onValueChange}
      />
    )
    const trigger = screen.getByRole('combobox', { name: 'Category' })
    trigger.focus()
    await user.keyboard('{Enter}')
    const list = await screen.findByRole('listbox')
    const popup = list.closest('[data-slot="select-content"]')
    await waitFor(() => expect(popup).toContainElement(document.activeElement))
    await user.keyboard('{Home}')
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Tech' })).toHaveFocus()
    )
    await user.keyboard('{Enter}')
    expect(onValueChange).toHaveBeenCalledWith('tech')
  })

  it('changes checkbox and tabs through accessible controls', async () => {
    const onCheckedChange = vi.fn()
    const onValueChange = vi.fn()
    render(
      <>
        <SunCheckbox label="Publish" onCheckedChange={onCheckedChange} />
        <SunTabs
          value="one"
          onValueChange={onValueChange}
          items={[
            { value: 'one', label: 'One', content: 'First panel' },
            { value: 'two', label: 'Two', content: 'Second panel' },
          ]}
        />
      </>
    )
    await userEvent.click(screen.getByRole('checkbox', { name: 'Publish' }))
    await userEvent.click(screen.getByRole('tab', { name: 'Two' }))
    expect(onCheckedChange).toHaveBeenCalledWith(true)
    expect(onValueChange).toHaveBeenCalledWith('two')
  })

  it('supports textarea, dropdown and tooltip interaction', async () => {
    const onValueChange = vi.fn()
    const onSelect = vi.fn()
    render(
      <>
        <SunTextarea label="Summary" value="" onValueChange={onValueChange} />
        <SunDropdownMenu
          trigger="Actions"
          items={[{ label: 'Delete', value: 'delete' }]}
          onSelect={onSelect}
        />
        <SunTooltip content="Helpful hint">
          <button type="button">Help</button>
        </SunTooltip>
      </>
    )
    await userEvent.type(screen.getByLabelText('Summary'), 'Hello')
    await userEvent.click(screen.getByRole('button', { name: 'Actions' }))
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Delete' })
    )
    await userEvent.hover(screen.getByRole('button', { name: 'Help' }))
    expect(onValueChange).toHaveBeenCalled()
    expect(onSelect).toHaveBeenCalledWith('delete')
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Helpful hint')
  })

  it('renders date, list, pagination, tag, skeleton and theme protocols', async () => {
    const onDateChange = vi.fn()
    const onSelect = vi.fn()
    const onPageChange = vi.fn()
    render(
      <SunThemeProvider theme={{ primaryColor: '#14b8a6', radius: '12px' }}>
        <SunDatePicker label="Publish date" onValueChange={onDateChange} />
        <SunList
          label="Articles"
          items={[{ id: 1, title: 'First' }]}
          columns={[{ key: 'title', label: 'Title' }]}
          onSelect={onSelect}
        />
        <SunPagination
          page={1}
          pageSize={10}
          total={30}
          onPageChange={onPageChange}
        />
        <SunTag label="React" />
        <SunLoadingSkeleton lines={2} />
      </SunThemeProvider>
    )
    await userEvent.type(screen.getByLabelText('Publish date'), '2026-07-17')
    await userEvent.click(screen.getByRole('button', { name: /First/ }))
    await userEvent.click(screen.getByRole('button', { name: '2' }))
    expect(onDateChange).toHaveBeenCalledWith('2026-07-17')
    expect(onSelect).toHaveBeenCalledWith({ id: 1, title: 'First' })
    expect(onPageChange).toHaveBeenCalledWith(2)
    expect(screen.getByText('React')).toBeVisible()
    expect(screen.getByRole('status', { name: '正在加载' })).toHaveAttribute(
      'aria-busy',
      'true'
    )
    expect(screen.getAllByTestId('sun-skeleton-line')).toHaveLength(4)
    expect(screen.getAllByTestId('sun-skeleton-line')[0]).toHaveAttribute(
      'data-slot',
      'skeleton'
    )
    expect(screen.getByTestId('sun-theme-provider')).toHaveStyle({
      '--sun-ui-color-primary': '#14b8a6',
      '--sun-ui-radius': '12px',
    })
  })
})
