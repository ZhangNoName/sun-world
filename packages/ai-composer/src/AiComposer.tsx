import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react'
import { SunIcon } from '@sun-world/icons/react'
import { Button } from '@sun-world/base-ui/button'
import { Textarea } from '@sun-world/base-ui/textarea'
import { SwTooltip } from '@sun-world/ui/sw-tooltip'

import { AiFilePicker } from './attachments/AiFilePicker'
import { AttachmentList } from './attachments/AttachmentList'
import { useAttachments } from './attachments/useAttachments'
import { validateTextFiles } from './attachments/files'
import { CommandPalette } from './commands/CommandPalette'
import {
  commandQuery,
  filterCommands,
  nextEnabledCommandIndex,
} from './commands/commands'
import { ModelSelector } from './model-selector/ModelSelector'
import { AiComposerSubmitError } from './errors'
import { ComposerNotice } from './feedback/ComposerNotice'
import { createBrowserSpeechAdapter } from './speech/browserSpeechAdapter'
import { useSpeechInput } from './speech/useSpeechInput'
import type {
  AiComposerCommand,
  AiComposerHandle,
  AiComposerProps,
  AiComposerSubmitOverrides,
} from './types'
import './styles/ai-composer.css'

export const AiComposer = forwardRef<AiComposerHandle, AiComposerProps>(
  function AiComposer(
    {
      variant = 'work',
      layout = 'auto',
      value,
      onValueChange,
      models,
      modelId,
      onModelChange,
      modelControl,
      commands = [],
      canSubmitWithoutModel,
      onSubmit,
      onCancel,
      loading = false,
      disabled = false,
      placeholder = '消息',
      attachmentMode,
      files: controlledFiles,
      onFilesChange,
      accept,
      maxFiles,
      maxFileSize,
      speechAdapter,
    },
    ref
  ) {
    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const submittingRef = useRef(false)
    const [submitting, setSubmitting] = useState(false)
    const [submissionError, setSubmissionError] = useState<string>()
    const [selectedCommandId, setSelectedCommandId] = useState<string>()
    const [activeCommandIndex, setActiveCommandIndex] = useState(-1)
    const [commandPaletteDismissed, setCommandPaletteDismissed] =
      useState(false)
    const [speechNoticeVisible, setSpeechNoticeVisible] = useState(false)
    const resolvedSpeechAdapter = useMemo(
      () => speechAdapter ?? createBrowserSpeechAdapter(),
      [speechAdapter]
    )
    const speech = useSpeechInput({
      adapter: resolvedSpeechAdapter,
      onFinalTranscript: (transcript) =>
        onValueChange(appendTranscript(value, transcript)),
    })

    const attachments = useAttachments({
      files: controlledFiles,
      onFilesChange,
      accept,
      maxFiles,
      maxFileSize,
      attachmentMode,
      canSubmitWithoutModel,
      value,
      modelId,
      commandId: selectedCommandId,
      disabled: disabled || loading || submitting,
    })
    const {
      files,
      duplicates,
      rejected,
      checking,
      error: fileError,
    } = attachments

    const meetsModelRequirement = (
      markdown: string,
      commandId: string | undefined,
      id: string
    ) =>
      models.some((model) => model.id === id && !model.disabled) ||
      canSubmitWithoutModel?.(markdown, commandId) === true
    const canUseSelection = meetsModelRequirement(
      value,
      selectedCommandId,
      modelId
    )
    const selectedCommand = commands.find(
      (command) => command.id === selectedCommandId
    )
    const trigger = commandQuery(value)
    const visibleCommands = trigger
      ? filterCommands(commands, trigger.query)
      : []
    const commandPaletteOpen =
      Boolean(trigger) && commands.length > 0 && !commandPaletteDismissed
    const sendReady =
      value.trim().length > 0 &&
      canUseSelection &&
      !disabled &&
      !fileError &&
      !checking
    const primaryActionState =
      submitting || loading ? 'generating' : sendReady ? 'ready' : 'disabled'
    const canSubmit = primaryActionState === 'ready'
    const speechLabel =
      speech.status === 'listening' ? '停止语音输入' : '开始语音输入'

    const resize = () => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, 220)}px`
    }

    useEffect(resize, [value])

    const submit = async (
      overrides: AiComposerSubmitOverrides = {}
    ): Promise<boolean> => {
      speech.stop()
      if (submittingRef.current || disabled || loading) return false
      const nextMarkdown = (overrides.markdown ?? value).trim()
      const nextModelId = overrides.modelId ?? modelId
      const nextCommandId = overrides.commandId ?? selectedCommandId
      const nextFiles = overrides.files ?? files
      const payload = {
        markdown: nextMarkdown,
        files: nextFiles,
        modelId: nextModelId,
        commandId: nextCommandId,
      }
      const rejection = attachments.validate(payload)
      if (rejection) {
        if (!fileError) setSubmissionError(rejection)
        return false
      }
      if (files === nextFiles && (checking || fileError)) return false
      if (
        !nextMarkdown ||
        !meetsModelRequirement(nextMarkdown, nextCommandId, nextModelId)
      )
        return false

      submittingRef.current = true
      setSubmitting(true)
      setSubmissionError(undefined)
      const submittedEditor = textareaRef.current
      try {
        if (attachmentMode && nextFiles !== files && nextFiles.length) {
          const error = await validateTextFiles(nextFiles)
          if (error) {
            setSubmissionError(error)
            return false
          }
        }
        const submission = onSubmit(payload)
        if (variant === 'chat') {
          onValueChange('')
          if (onFilesChange) attachments.replace([])
        }
        await submission
        if (variant !== 'chat') onValueChange('')
        if (variant !== 'chat' || !onFilesChange) attachments.replace([])
        setSelectedCommandId(undefined)
        return true
      } catch (error) {
        if (
          variant === 'chat' &&
          submittedEditor &&
          textareaRef.current === submittedEditor &&
          (!submittedEditor.value || submittedEditor.value === value)
        ) {
          onValueChange(value)
          onFilesChange?.(files)
        }
        setSubmissionError(
          error instanceof AiComposerSubmitError
            ? error.message
            : '发送失败，请重试。'
        )
        return false
      } finally {
        submittingRef.current = false
        setSubmitting(false)
      }
    }

    const cancel = () => {
      speech.stop()
      onCancel?.()
    }
    const reset = () => {
      speech.stop()
      setSubmissionError(undefined)
      attachments.replace([])
      setSelectedCommandId(undefined)
      setCommandPaletteDismissed(false)
      setSpeechNoticeVisible(false)
      onValueChange('')
    }

    useImperativeHandle(
      ref,
      () => ({
        focus: () => textareaRef.current?.focus(),
        setQuestion: (markdown) => {
          textareaRef.current?.focus()
          onValueChange(markdown)
        },
        submit,
        cancel,
        reset,
      }),
      [
        attachments,
        attachmentMode,
        onFilesChange,
        canSubmitWithoutModel,
        disabled,
        files,
        loading,
        maxFiles,
        modelId,
        models,
        onCancel,
        onSubmit,
        onValueChange,
        selectedCommandId,
        speech,
        value,
      ]
    )

    const handleSubmit = (event: FormEvent) => {
      event.preventDefault()
      void submit()
    }
    const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (commandPaletteOpen) {
        if (event.key === 'Escape') {
          event.preventDefault()
          setCommandPaletteDismissed(true)
          return
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          setActiveCommandIndex((current) =>
            nextEnabledCommandIndex(
              visibleCommands,
              current,
              event.key === 'ArrowDown' ? 1 : -1
            )
          )
          return
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          const command =
            visibleCommands[activeCommandIndex] ??
            visibleCommands.find((item) => !item.disabled)
          if (command) {
            event.preventDefault()
            selectCommand(command)
            return
          }
        }
      }
      if (event.key !== 'Enter' || event.shiftKey) return
      event.preventDefault()
      void submit()
    }

    const selectCommand = (command: AiComposerCommand) => {
      if (command.disabled) return
      setSelectedCommandId(command.id)
      setActiveCommandIndex(-1)
      setCommandPaletteDismissed(true)
      if (trigger) onValueChange(value.slice(0, trigger.start).trimEnd())
      textareaRef.current?.focus()
    }

    const disabledReason =
      fileError ||
      (checking
        ? '正在检查附件'
        : disabled
          ? '输入框已禁用'
          : loading || submitting
            ? '正在发送消息'
            : !canUseSelection
              ? '请选择可用模型'
              : maxFiles === 0
                ? '请输入消息，当前仅支持文本'
                : '请输入消息')
    const sendButton = (
      <Button
        type="submit"
        size="icon"
        variant="ghost"
        className={`sw-ai-composer__primary-action sw-ai-composer__primary-action--${primaryActionState}`}
        aria-label="发送消息"
        disabled={!canSubmit}
      >
        <SunIcon name="send" size="sm" />
      </Button>
    )
    const speechNotice =
      speechNoticeVisible && speech.status === 'denied'
        ? '请在浏览器设置中允许麦克风权限。'
        : speechNoticeVisible && speech.status === 'unsupported'
          ? '当前浏览器不支持语音输入。'
          : undefined
    const hasFeedback =
      Boolean(rejected) ||
      attachments.restricted ||
      Boolean(speechNotice) ||
      speech.status === 'error' ||
      Boolean(submissionError)

    const compact =
      variant === 'chat' &&
      layout === 'auto' &&
      !value &&
      !selectedCommand &&
      !files.length &&
      !hasFeedback &&
      !speech.interimTranscript &&
      !duplicates.length

    return (
      <form
        className={`sw-ai-composer sw-ai-composer--${variant}${compact ? ' sw-ai-composer--compact' : ''}`}
        onSubmit={handleSubmit}
        {...attachments.events}
      >
        {commandPaletteOpen ? (
          <CommandPalette
            commands={visibleCommands}
            activeIndex={activeCommandIndex}
            onSelect={selectCommand}
          />
        ) : null}
        <AttachmentList
          files={files}
          disabled={disabled || submitting || loading}
          onRemove={attachments.remove}
        />
        {duplicates.length ? (
          <div className="sw-ai-composer__duplicate-notice" role="status">
            重复文件：{duplicates.join('、')}
          </div>
        ) : null}
        <div className="sw-ai-composer__body">
          <Textarea
            ref={textareaRef}
            aria-label={placeholder}
            aria-describedby={
              !canSubmit ? 'sw-ai-composer-disabled-reason' : undefined
            }
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            rows={1}
            onChange={(event) => {
              setCommandPaletteDismissed(false)
              setActiveCommandIndex(-1)
              setSubmissionError(undefined)
              onValueChange(event.target.value)
            }}
            onInput={resize}
            onKeyDown={handleKeyDown}
          />
          {speech.interimTranscript ? (
            <div className="sw-ai-composer__speech-interim" role="status">
              {speech.interimTranscript}
            </div>
          ) : null}
          {hasFeedback ? (
            <div className="sw-ai-composer__feedback">
              {attachments.restricted && !fileError && (
                <ComposerNotice role="status">
                  {checking ? (
                    '正在检查附件…'
                  ) : (
                    <>
                      {!value.trim() && '请填写文字问题。'}
                      附件随问题发给所选模型并保存。同模型追问会引用最近 40
                      条消息中的最后一批附件。换模型后仅传历史文字，其中可能含附件内容。
                    </>
                  )}
                </ComposerNotice>
              )}
              {fileError && (
                <ComposerNotice tone="error" role="alert">
                  {fileError}
                </ComposerNotice>
              )}
              {rejected && (
                <ComposerNotice tone="warning" role="status">
                  {rejected}
                </ComposerNotice>
              )}
              {speechNotice ? (
                <ComposerNotice tone="warning" role="status">
                  {speechNotice}
                </ComposerNotice>
              ) : null}
              {speech.status === 'error' ? (
                <ComposerNotice tone="error" role="alert">
                  语音识别失败，请重试。
                </ComposerNotice>
              ) : null}
              {submissionError ? (
                <ComposerNotice tone="error" role="alert">
                  {submissionError}
                </ComposerNotice>
              ) : null}
            </div>
          ) : null}
          <div className="sw-ai-composer__toolbar">
            <div className="sw-ai-composer__tools sw-ai-composer__tools--start">
              {attachments.picker && <AiFilePicker {...attachments.picker} />}
              {selectedCommand ? (
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={`移除命令 ${selectedCommand.label}`}
                  onClick={() => setSelectedCommandId(undefined)}
                >
                  <SunIcon name="square" size="xs" />
                  <span>{selectedCommand.label}</span>
                  <SunIcon name="x" size="xs" />
                </Button>
              ) : null}
            </div>
            <div className="sw-ai-composer__tools sw-ai-composer__tools--end">
              {modelControl ?? (
                <ModelSelector
                  models={models}
                  modelId={modelId}
                  onModelChange={onModelChange}
                />
              )}
              <SwTooltip content={speechLabel}>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={speechLabel}
                  disabled={disabled || loading || speech.status === 'checking'}
                  onClick={() => {
                    setSpeechNoticeVisible(true)
                    void speech.toggle()
                  }}
                >
                  <SunIcon name="mic" />
                </Button>
              </SwTooltip>
              {primaryActionState === 'generating' ? (
                <SwTooltip content="停止生成">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="sw-ai-composer__primary-action sw-ai-composer__primary-action--generating"
                    aria-label="停止生成"
                    onClick={cancel}
                  >
                    <SunIcon name="square" size="xs" />
                  </Button>
                </SwTooltip>
              ) : canSubmit ? (
                <SwTooltip content="发送消息">{sendButton}</SwTooltip>
              ) : (
                <SwTooltip content={disabledReason}>
                  <span className="sw-ai-composer__disabled-send">
                    {sendButton}
                  </span>
                </SwTooltip>
              )}
            </div>
          </div>
        </div>
        {!canSubmit ? (
          <span id="sw-ai-composer-disabled-reason" className="sr-only">
            {disabledReason}
          </span>
        ) : null}
      </form>
    )
  }
)

function appendTranscript(current: string, transcript: string) {
  const value = transcript.trim()
  if (!value) return current
  if (!current || /\s$/.test(current)) return `${current}${value}`
  return `${current} ${value}`
}
