import { useId, type ChangeEventHandler } from 'react'
import { SunIcon } from '@sun-world/icons/react'
import { Label } from '@sun-world/base-ui/label'
import { SwTooltip } from '@sun-world/ui/sw-tooltip'

interface AiFilePickerProps {
  accept?: string
  hint?: string
  disabled?: boolean
  multiple?: boolean
  onChange: ChangeEventHandler<HTMLInputElement>
}

export function AiFilePicker({
  accept,
  hint,
  disabled,
  multiple = true,
  onChange,
}: AiFilePickerProps) {
  const description = useId()
  return (
    <SwTooltip content={hint ?? '添加附件'}>
      <Label className="sw-ai-composer__icon-button sw-ai-composer__attachment-trigger">
        <SunIcon name="plus" />
        <span className="sr-only">添加附件</span>
        {hint && (
          <span className="sr-only" id={description}>
            {hint}
          </span>
        )}
        <input
          type="file"
          aria-label="添加附件"
          aria-describedby={hint ? description : undefined}
          accept={accept}
          multiple={multiple}
          disabled={disabled}
          onChange={onChange}
        />
      </Label>
    </SwTooltip>
  )
}
