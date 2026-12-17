import * as React from 'react'

import { Button } from '@sun-world/base-ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@sun-world/base-ui/dropdown-menu'
import { ChevronDownIcon } from 'lucide-react'
import { Label } from '@sun-world/base-ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@sun-world/base-ui/select'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@sun-world/base-ui/tooltip'
import { cn } from '../../lib/cn'

export type SwOption = {
  value: string
  label: React.ReactNode
  disabled?: boolean
  description?: React.ReactNode
}

type Selection<Multiple extends boolean> = Multiple extends true
  ? string[]
  : string

export type SwSelectProps<Multiple extends boolean = false> = {
  id?: string
  label?: React.ReactNode
  hideVisibleLabel?: boolean
  description?: React.ReactNode
  error?: React.ReactNode
  placeholder?: string
  options: SwOption[]
  multiple?: Multiple
  value?: Selection<Multiple>
  defaultValue?: Selection<Multiple>
  onValueChange?: (value: Selection<Multiple>) => void
  disabled?: boolean
  name?: string
  required?: boolean
  modal?: boolean
  surface?: 'default' | 'modal'
  size?: 'sm' | 'default'
  className?: string
  popupClassName?: string
  /** Keep labels on one line and reveal clipped text on hover or keyboard focus. */
  showOverflowTooltip?: boolean
  'aria-label'?: string
}

export type SwNativeSelectProps = Omit<
  React.ComponentProps<'select'>,
  'id' | 'value' | 'defaultValue' | 'onChange' | 'aria-describedby'
> & {
  id?: string
  label?: React.ReactNode
  description?: React.ReactNode
  error?: React.ReactNode
  options: SwOption[]
  value?: string | number | string[]
  defaultValue?: string | number | string[]
  onValueChange?: (value: string | string[]) => void
  onChange?: React.ChangeEventHandler<HTMLSelectElement>
}

function OverflowLabel({ children }: { children: React.ReactNode }) {
  const label = React.useRef<HTMLSpanElement>(null)
  // Radix keeps the popup mounted while it fades out. Keep its last text
  // and side until the next open so it cannot jump over a neighboring row.
  const [open, setOpen] = React.useState(false)
  const [tip, setTip] = React.useState<{
    text: string
    side: 'right' | 'bottom'
  } | null>(null)

  React.useEffect(() => {
    // Radix portals the selected label into the combobox. Listen on the
    // actual focus target so the whole row works without a second tab stop.
    const node = label.current
    const owner = node?.closest<HTMLElement>(
      '[role="option"], [role="combobox"]'
    )
    if (!node || !owner) return

    let pending: number | undefined
    const hide = () => {
      window.clearTimeout(pending)
      pending = undefined
      setOpen(false)
    }
    const show = () => {
      pending = undefined
      if (node.scrollWidth <= node.clientWidth || !node.textContent)
        return hide()
      const space = window.innerWidth - owner.getBoundingClientRect().right
      setTip({ text: node.textContent, side: space > 380 ? 'right' : 'bottom' })
      setOpen(true)
    }
    const hover = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') pending = window.setTimeout(show, 180)
    }
    const focus = (event: FocusEvent) => {
      // Moving the pointer over a Radix option also gives it focus.
      if (pending !== undefined) return
      // Closing a Radix menu restores focus from a detached option.
      if (!event.relatedTarget && owner.role === 'combobox') return
      if (owner.matches(':focus-visible')) show()
    }
    owner.addEventListener('pointerenter', hover)
    owner.addEventListener('pointerleave', hide)
    owner.addEventListener('pointerdown', hide)
    owner.addEventListener('focus', focus)
    owner.addEventListener('blur', hide)
    return () => {
      window.clearTimeout(pending)
      owner.removeEventListener('pointerenter', hover)
      owner.removeEventListener('pointerleave', hide)
      owner.removeEventListener('pointerdown', hide)
      owner.removeEventListener('focus', focus)
      owner.removeEventListener('blur', hide)
    }
  }, [])

  return (
    <TooltipProvider>
      <Tooltip
        open={open}
        onOpenChange={(next) => {
          if (!next) setOpen(false)
        }}
      >
        <TooltipTrigger asChild>
          <span
            ref={label}
            className="pointer-events-none block min-w-0 truncate"
          >
            {children}
          </span>
        </TooltipTrigger>
        <TooltipContent
          side={tip?.side}
          collisionPadding={12}
          sideOffset={tip?.side === 'right' ? 44 : 10}
          className="pointer-events-none! max-w-[min(22rem,calc(100vw-2rem))] text-pretty whitespace-normal [overflow-wrap:anywhere]"
        >
          {tip?.text}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

export function SwSelect<Multiple extends boolean = false>({
  id,
  label,
  hideVisibleLabel = false,
  description,
  error,
  placeholder,
  options,
  multiple,
  value,
  defaultValue,
  onValueChange,
  disabled,
  name,
  required,
  modal,
  surface = 'default',
  size,
  className,
  popupClassName,
  showOverflowTooltip = false,
  'aria-label': ariaLabel,
}: SwSelectProps<Multiple>) {
  const generatedId = React.useId()
  const selectId = id ?? generatedId
  const descriptionId =
    description || error ? `${selectId}-description` : undefined

  const [local, setLocal] = React.useState(defaultValue)
  const selected = value ?? local
  const change = (next: string | string[]) => {
    if (value === undefined) setLocal(next as Selection<Multiple>)
    onValueChange?.(next as Selection<Multiple>)
  }
  const triggerProps = {
    id: selectId,
    'aria-label': ariaLabel ?? (typeof label === 'string' ? label : undefined),
    'aria-describedby': descriptionId,
    'aria-invalid': error ? true : undefined,
    className: className ?? 'w-full',
  }
  const renderLabel = (content: React.ReactNode) =>
    showOverflowTooltip ? <OverflowLabel>{content}</OverflowLabel> : content
  const renderOption = (option: SwOption) =>
    renderLabel(
      <>
        {option.label}
        {option.description ? <> {option.description}</> : null}
      </>
    )
  const popupClass = cn(
    surface === 'modal' && 'sun-select-content--modal',
    popupClassName
  )
  const values: string[] = Array.isArray(selected) ? selected : []
  // Radix reserves the empty string for clearing a single select.
  const empty = generatedId + '-empty'
  const hasEmpty = options.some((option) => option.value === '')
  const single = selected === '' && hasEmpty ? empty : selected

  return (
    <div className="sun-ui-field">
      {label && !hideVisibleLabel ? (
        <Label htmlFor={selectId}>{label}</Label>
      ) : null}
      {multiple ? (
        <DropdownMenu modal={modal}>
          <DropdownMenuTrigger asChild>
            <Button
              {...triggerProps}
              type="button"
              variant="outline"
              size={size}
              disabled={disabled}
              role="combobox"
              aria-haspopup="listbox"
              aria-required={required}
            >
              {renderLabel(
                values.length
                  ? values.map((item, index) => (
                      <React.Fragment key={item}>
                        {index > 0 && ', '}
                        {options.find((option) => option.value === item)
                          ?.label ?? item}
                      </React.Fragment>
                    ))
                  : placeholder
              )}
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            role="listbox"
            aria-multiselectable="true"
            className={cn(
              showOverflowTooltip
                ? 'w-(--radix-dropdown-menu-trigger-width)'
                : 'min-w-(--radix-dropdown-menu-trigger-width)',
              popupClass
            )}
          >
            {options.map((option) => (
              <DropdownMenuCheckboxItem
                key={option.value}
                role="option"
                aria-selected={values.includes(option.value)}
                disabled={option.disabled}
                checked={values.includes(option.value)}
                onSelect={(event) => event.preventDefault()}
                onCheckedChange={(checked) =>
                  change(
                    checked
                      ? [...values, option.value]
                      : values.filter((item) => item !== option.value)
                  )
                }
              >
                {renderOption(option)}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
          {name &&
            values.map((item) => (
              <input
                key={item}
                type="hidden"
                disabled={disabled}
                name={name}
                value={item}
              />
            ))}
        </DropdownMenu>
      ) : (
        <Select
          value={typeof single === 'string' ? single : ''}
          onValueChange={(next) => change(next === empty ? '' : next)}
          disabled={disabled}
          name={hasEmpty ? undefined : name}
          required={required}
        >
          <SelectTrigger {...triggerProps} size={size}>
            <SelectValue placeholder={placeholder} />
          </SelectTrigger>
          <SelectContent
            position="popper"
            side="bottom"
            align="start"
            className={cn('w-(--radix-select-trigger-width)', popupClass)}
          >
            {options.map((option) => (
              <SelectItem
                key={option.value}
                className={showOverflowTooltip ? '*:last:min-w-0' : undefined}
                value={option.value || empty}
                disabled={option.disabled}
              >
                {renderOption(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {!multiple && hasEmpty && name && (
        <input
          type="hidden"
          name={name}
          disabled={disabled}
          value={selected ?? ''}
        />
      )}
      {description || error ? (
        <p
          id={descriptionId}
          className={error ? 'text-destructive' : undefined}
        >
          {error ?? description}
        </p>
      ) : null}
    </div>
  )
}

/** @deprecated Use SwSelect for single and multiple selection. */
export function SwNativeSelect({
  id,
  label,
  description,
  error,
  options,
  value,
  defaultValue,
  onValueChange,
  onChange,
  className,
  multiple = false,
  'aria-label': ariaLabel,
  ...props
}: SwNativeSelectProps) {
  const generatedId = React.useId()
  const selectId = id ?? generatedId
  const descriptionId =
    description || error ? `${selectId}-description` : undefined

  return (
    <div className="sun-ui-field">
      {label ? <Label htmlFor={selectId}>{label}</Label> : null}
      <select
        id={selectId}
        value={value}
        defaultValue={defaultValue}
        multiple={multiple}
        aria-label={
          ariaLabel ?? (typeof label === 'string' ? label : undefined)
        }
        aria-describedby={descriptionId}
        aria-invalid={error ? true : undefined}
        className={cn(
          'border-input bg-background ring-offset-background focus-visible:ring-ring h-9 w-full rounded-md border px-3 py-1 text-sm shadow-xs focus-visible:outline-none focus-visible:ring-2 disabled:opacity-50',
          className
        )}
        onChange={(event) => {
          onChange?.(event)
          onValueChange?.(
            multiple
              ? Array.from(
                  event.currentTarget.selectedOptions,
                  (option) => option.value
                )
              : event.currentTarget.value
          )
        }}
        {...props}
      >
        {options.map((option) => (
          <option
            key={option.value}
            value={option.value}
            disabled={option.disabled}
          >
            {option.label}
          </option>
        ))}
      </select>
      {description || error ? (
        <p
          id={descriptionId}
          className={error ? 'text-destructive' : undefined}
        >
          {error ?? description}
        </p>
      ) : null}
    </div>
  )
}
