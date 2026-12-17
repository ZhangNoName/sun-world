import type { ComponentProps, RefObject } from 'react'
import { DialogContent } from '@sun-world/base-ui/dialog'

export type SwDialogContentProps = ComponentProps<typeof DialogContent> & {
  finalFocus?:
    | RefObject<HTMLElement | null>
    | (() => HTMLElement | null | boolean)
}

export function SwDialogContent({
  finalFocus,
  onCloseAutoFocus,
  ...props
}: SwDialogContentProps) {
  return (
    <DialogContent
      {...props}
      onCloseAutoFocus={(event) => {
        onCloseAutoFocus?.(event)
        if (event.defaultPrevented || !finalFocus) return
        const target =
          typeof finalFocus === 'function' ? finalFocus() : finalFocus.current
        if (target === true) return
        event.preventDefault()
        if (target) target.focus()
      }}
    />
  )
}
