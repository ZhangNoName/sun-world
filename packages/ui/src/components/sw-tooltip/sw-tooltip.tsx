import type { ComponentProps, ReactElement, ReactNode } from 'react'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@sun-world/base-ui/tooltip'

export function SwTooltip({
  children,
  content,
  delay = 350,
  disabled,
  side,
}: {
  children: ReactElement
  content: ReactNode
  delay?: number
  disabled?: boolean
  side?: ComponentProps<typeof TooltipContent>['side']
}) {
  if (disabled) return children
  return (
    <TooltipProvider delayDuration={delay}>
      <Tooltip>
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side={side}>{content}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
