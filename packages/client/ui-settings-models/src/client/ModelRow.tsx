/**
 * One model of either adapter catalog editor. A folded row is a line of text
 * that names the model and is the drag source for reordering, marked by six
 * dots at its start while the pointer is on it; unfolding it replaces the
 * text with the fields, and an unfolded row is not dragged. A field the card's
 * last save refused is marked invalid with the reason under it.
 */

import type { DragEvent, InputHTMLAttributes, ReactNode } from 'react'
import { applyModelInference } from './model-icons.ts'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconEditOutlineRegular,
  IconCodeOutlineRegular, IconContextInjectionOutlineRegular, IconSendOutlineRegular, Input,
  IconTrashOutlineRegular, Menu, Tag, Tooltip, useRowDragPreview,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DeepSeekModelDraft, ModelFailureField } from './DeepSeekModelsEditor.tsx'
import type { ModelsKey } from './locales.ts'
import { ModelInputTypes } from './ModelInputTypes.tsx'
import { ModelCapabilities } from './ModelCapabilities.tsx'
import { ModelBrandIcon } from './ModelBrandIcon.tsx'
import { ModelIconPicker } from './ModelIconPicker.tsx'
import { AnimatedDisclosure } from './AnimatedDisclosure.tsx'
import { ModelReasoningCapabilities, ModelReasoningDefault } from './ModelReasoningCapabilities.tsx'
import { ModelReasoningEfforts } from './ModelReasoningEfforts.tsx'
import { modelReasoningLevels, type ModelReasoningOptions } from './model-reasoning.ts'
import type { LlmModelReasoningInfo } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelRowOrder } from './useModelRows.ts'
import styles from './ModelsSection.module.css'
import connectStyles from './ProviderConnect.module.css'
import directoryStyles from './ModelsDirectory.module.css'
import { ModelEditorDialog } from './ModelEditorDialog.tsx'
import { EditorIntroduction } from './EditorIntroduction.tsx'
import { ProviderFieldIcon } from './ProviderFieldIcon.tsx'
import { FieldHelp } from './FieldHelp.tsx'

/** A capacity's editable text and adapter-specific inherited hint. */
interface CapacityInput {
  value: string
  placeholder: string
  onChange: (value: string) => void
  onPreset?: (value: string) => void
  onBlur?: () => void
}

/** Common context capacities; the text input remains available for custom values. */
const CONTEXT_WINDOW_PRESETS = ['128K', '256K', '512K', '1M', '2M', '4M'] as const

/** Adapter-owned data and actions for one model row. */
interface ModelRowProps {
  /** Summary row whose model fields open in a separate draft dialog. */
  compact?: boolean
  single?: boolean
  row: { model: DeepSeekModelDraft; key: number; order: ModelRowOrder }
  position: number
  total: number
  inputField: 'inputModalities' | 'input'
  inputFallback?: readonly string[] | undefined
  inputLoading?: boolean
  /** Selected wire protocol and server-reported native-search capability. */
  nativeSearchApi?: string | undefined
  nativeSearchReported?: boolean | undefined
  reasoningOptions?: ModelReasoningOptions | undefined
  reasoningInherited?: LlmModelReasoningInfo | undefined
  /** Levels the row's `reasoningEfforts` may declare; absent or empty shows no reasoning control. */
  reasoningLevels?: readonly string[] | undefined
  /** Whether the route's protocol accepts only {@link reasoningLevels}, each sent under its own name. */
  reasoningLevelsOnly?: boolean | undefined
  expanded: boolean
  /** Refused save that focuses this row, or zero when another row owns focus. */
  refusalAttempt?: number
  /** The fields the card's last save refused that still fail, each with its message key. */
  failures: ReadonlyMap<ModelFailureField, ModelsKey>
  disabled: boolean
  t: (key: ModelsKey) => string
  contextWindow: CapacityInput
  maxTokens: CapacityInput
  onFieldChange: (index: number, field: 'id' | 'name', value: string | undefined) => void
  onChange: (index: number, model: DeepSeekModelDraft) => void
  onToggle: (index: number) => void
  onRemove: (index: number) => void
}

function rowHalf(event: DragEvent<HTMLElement>): 'before' | 'after' {
  const rect = event.currentTarget.getBoundingClientRect()
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
}

/**
 * Render one model row, folded or unfolded.
 * @param props - drafted fields and their owning editor's actions.
 * @returns one model entry in its owning editor.
 */
export function ModelRow(props: ModelRowProps): ReactNode {
  const { position, t, disabled, onChange, onToggle, onRemove } = props
  const index = position - 1
  const changeModel = useCallback((next: DeepSeekModelDraft) => { onChange(index, next) }, [index, onChange])
  const toggleModel = useCallback(() => { onToggle(index) }, [index, onToggle])
  const removeModel = useCallback(() => { onRemove(index) }, [index, onRemove])
  const { model, key, order } = props.row
  const commitId = (value: string): void => {
    const id = value.trim()
    const inferred = applyModelInference(model, props.inputField, id, typeof model['name'] === 'string' ? model['name'] : undefined)
    changeModel({ ...inferred, id })
  }
  const preview = useRowDragPreview(styles['modelDragPreview'] as string)
  const entryRef = useRef<HTMLDivElement>(null)
  const formRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (props.compact === true && props.refusalAttempt !== undefined && props.refusalAttempt > 0) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    }
  }, [props.compact, props.refusalAttempt, props.expanded])
  const panelId = useId()
  const [contextMenuOpen, setContextMenuOpen] = useState(false)
  const refusal = (field: ModelFailureField): { input: InputHTMLAttributes<HTMLInputElement> & { 'data-modal-autofocus'?: '' }; reason: ReactNode } => {
    const key = props.failures.get(field)
    if (key === undefined) return { input: {}, reason: null }
    const id = `${panelId}-${field}-failure`
    return { input: { 'aria-invalid': true, 'aria-describedby': id, 'data-modal-autofocus': '' }, reason: <span id={id} className={styles['error']}>{t(key)}</span> }
  }
  const dragProps = {
    'data-row-key': key,
    'data-invalid': props.failures.size > 0 || undefined,
    'data-dragging': order.dragging || undefined,
    'data-drop-target': order.dragging ? undefined : order.target,
    onDragOver: (event: DragEvent<HTMLElement>): void => {
      if (!order.canDrop) return
      event.preventDefault(); event.dataTransfer.dropEffect = 'move'; order.onOver(rowHalf(event))
    },
    onDragLeave: (event: DragEvent<HTMLElement>): void => {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
      order.onLeave()
    },
    onDrop: (event: DragEvent<HTMLElement>): void => {
      if (!order.canDrop) return
      event.preventDefault(); order.onDrop(rowHalf(event))
    },
  }
  const detailed = props.single === true || props.compact === true
  const Field = detailed ? 'div' : 'label'
  const reasoningProps = {
    model, position, t, disabled, onChange: changeModel, direct: props.inputField === 'inputModalities',
    options: props.reasoningOptions ?? { levels: [], formats: [] }, inherited: props.reasoningInherited,
    showHelp: detailed,
  }
  const identityFields = (
    (['id', 'name'] as const).map((field) => {
      const label = t(field === 'id' ? 'modelId' : 'modelName')
      const attributes: InputHTMLAttributes<HTMLInputElement> = {
        type: 'text', value: typeof model[field] === 'string' ? model[field] : '', placeholder: label,
        'aria-label': `${label} ${String(position)}`, disabled, ...refusal(field).input,
        onFocus: !detailed && field === 'name' && !props.expanded ? toggleModel : undefined,
        onChange: (event) => {
          const value = event.target.value
          props.onFieldChange(index, field, field === 'name' && value === '' ? undefined : value)
        },
        onBlur: field === 'id' ? (event) => { commitId(event.target.value) } : undefined,
      }
      return <Field className={styles['modelIdentityField']} key={field}>
        <span className={styles['modelMobileLabel']}>{label}
          {detailed && <FieldHelp title={label} text={t(field === 'id' ? 'modelIdHelp' : 'modelNameHelp')} t={t} />}
        </span>
        {detailed ? <Input {...attributes} className={styles['modelTextInput'] as string}
          icon={field === 'id' ? <IconCodeOutlineRegular size={16} /> : <ProviderFieldIcon kind="name" />} />
          : <input {...attributes} className={styles['input']} />}
        {refusal(field).reason}
      </Field>
    })
  )
  const configureReasoning = useCallback(() => {
    if (!props.expanded) toggleModel()
    requestAnimationFrame(() => {
      const editor = formRef.current?.querySelector<HTMLElement>('[data-reasoning-editor]')
      editor?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
      editor?.focus()
    })
  }, [props.expanded, toggleModel])
  const closeContextMenu = useCallback(() => { setContextMenuOpen(false) }, [])
  const updateCapacity = props.contextWindow.onPreset ?? props.contextWindow.onChange
  const selectCapacity = useCallback((value: string) => {
    setContextMenuOpen(false)
    updateCapacity(value)
  }, [updateCapacity])
  const defaultReasoning = <ModelReasoningDefault {...reasoningProps} onConfigure={configureReasoning} />
  const capacityFields = (
    (['contextWindow', 'maxTokens'] as const).map((field) => {
      const attributes: InputHTMLAttributes<HTMLInputElement> = {
        type: 'text', inputMode: 'numeric', value: props[field].value, placeholder: props[field].placeholder,
        'aria-label': `${t(field)} ${String(position)}`, disabled, ...refusal(field).input,
        onChange: (event) => { props[field].onChange(event.target.value) }, onBlur: props[field].onBlur,
      }
      const input = <input {...attributes} className={styles['input']} />
      return (
        <Field className={styles['modelField']} key={field}>
          <span className={styles['modelFieldLabel']}>{t(field)}
            {detailed && <FieldHelp title={t(field)} text={t(field === 'contextWindow' ? 'modelContextHelp' : 'modelOutputHelp')} t={t} />}
          </span>
          {field === 'contextWindow' ? <div className={styles['capacityControl']}>
            {detailed && <IconContextInjectionOutlineRegular size={16} />}
            {input}
            <Menu open={contextMenuOpen} portal autoFocus selectedId={props[field].value}
              listClassName={styles['reasoningMenu']}
              items={CONTEXT_WINDOW_PRESETS.map(value => ({ id: value, label: value }))}
              onClose={closeContextMenu} onSelect={selectCapacity}
              anchor={<button type="button" className={styles['capacityMenuButton']}
                aria-label={`${t('contextWindowMenu')} ${String(position)}`} aria-haspopup="menu"
                aria-expanded={contextMenuOpen} disabled={disabled}
                onClick={() => { setContextMenuOpen(current => !current) }}>
                <IconChevronDownOutlineRegular size={14} />
              </button>} />
          </div> : detailed ? <Input {...attributes} className={styles['modelTextInput'] as string} icon={<IconSendOutlineRegular size={16} />} /> : input}
          {refusal(field).reason}
        </Field>
      )
    })
  )
  const inputTypes = (
    <ModelInputTypes model={model} field={props.inputField} position={position}
      fallback={props.inputFallback} disabled={disabled || props.inputLoading === true}
      showHelp={detailed} t={t} onChange={changeModel} />
  )
  const capabilityFields = (
    (props.reasoningOptions === undefined || props.reasoningLevelsOnly === true)
      && props.reasoningLevels !== undefined && props.reasoningLevels.length > 0
      ? <ModelReasoningEfforts model={model} levels={props.reasoningLevels} position={position}
        levelsOnly={props.reasoningLevelsOnly === true}
        disabled={disabled} t={t} onChange={changeModel} />
      : <ModelReasoningCapabilities {...reasoningProps} />
  )

  const orderControl = (
    <div className={styles['modelOrder']}>
      <span className={styles['modelOrderNumber']}>{String(position).padStart(2, '0')}</span>
      <button type="button" className={styles['modelDragHandle']} disabled={disabled || props.total < 2}
        draggable={!disabled && props.total > 1} data-model-order-position={position}
        aria-label={`${t('reorderModel')} ${String(position)}`} title={t('reorderModel')}
        aria-keyshortcuts="ArrowUp ArrowDown" aria-description={t('reorderModelHelp')}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('application/x-dsh-model-order', String(position))
          order.onStart()
          preview.start(event, event.currentTarget.closest('[data-row-key]') as HTMLElement)
        }}
        onDragEnd={() => { if (preview.clear()) order.onEnd() }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault(); event.stopPropagation()
          order.onMove(event.key === 'ArrowUp' ? -1 : 1)
        }}>
        <span className={styles['modelGrip']} aria-hidden="true" />
      </button>
    </div>
  )

  const modelForm = <div ref={formRef} className={styles['singleModelForm']}>
    <section className={styles['singleFormSection']} aria-label={t('modelBasicSection')}>
      <h3>{t('modelBasicSection')}</h3>
      <div className={styles['singleFormGrid']}>
        <ModelIconPicker model={model} disabled={disabled} t={t} onChange={changeModel} />
        {identityFields}
      </div>
    </section>
    <section className={styles['singleFormSection']} aria-label={t('modelCapacitySection')}>
      <h3>{t('modelCapacitySection')}</h3>
      <div className={styles['singleFormGrid']}>
        {capacityFields}
        {inputTypes}
      </div>
    </section>
    <section className={styles['singleFormSection']} aria-label={t('modelReasoningSection')}>
      <h3>{t('modelReasoningSection')}</h3>
      <div className={styles['singleFormGrid']}>
        {defaultReasoning}
        {capabilityFields}
      </div>
    </section>
    <ModelCapabilities model={model} api={props.nativeSearchApi ?? (props.inputField === 'inputModalities' ? 'deepseek-messages' : undefined)}
      reported={props.nativeSearchReported} disabled={disabled} t={t} onChange={changeModel} />
  </div>

  if (props.single === true) return <div ref={entryRef}>{modelForm}</div>

  if (props.compact === true) {
    const id = typeof model['id'] === 'string' ? model['id'] : ''
    const name = typeof model['name'] === 'string' && model['name'].length > 0 ? model['name'] : id || t('providerUntitledModel')
    const declaredInput = model[props.inputField]
    const modalities = Array.isArray(declaredInput) && declaredInput.length > 0 ? declaredInput : props.inputFallback ?? ['text']
    const reasoning = modelReasoningLevels(model, props.reasoningOptions ?? { levels: [], formats: [] }, props.reasoningInherited,
      props.inputField === 'inputModalities').some(level => level !== 'off')
    return <tr className={`${order.dragging ? styles['modelDragging'] : ''} ${order.target ? styles['modelDropTarget'] : ''}`}
      {...dragProps}>
      <td><div className={connectStyles['tableIdentity']}>
        {orderControl}<div className={connectStyles['previewIdentity']} id={`${panelId}-identity`}>
          <span className={connectStyles['previewName']}><ModelBrandIcon model={model} size={16} /><span>{name}</span></span>{id !== name && id.length > 0 && <code>{id}</code>}
        </div>
      </div></td>
      <td>
        <div className={`${connectStyles['compactTags']} ${directoryStyles['capabilities']}`}>
          {modalities.includes('image') && <Tag tone="info">{t('modelInputImage')}</Tag>}
          {modalities.includes('text') && <Tag tone="success">{t('modelInputText')}</Tag>}
          {reasoning && <Tag tone="neutral" className={directoryStyles['reasoningTag']}>{t('directoryReasoning')}</Tag>}
        </div></td>
      <td className={connectStyles['tableCapacity']}>{props.contextWindow.value || t('directoryInherited')}</td>
      <td><div className={connectStyles['tableActions']}>
        <Button variant="ghost" size="sm" icon={<IconEditOutlineRegular size={14} />}
          aria-label={`${t('modelAdvanced')} ${String(position)}`} aria-describedby={`${panelId}-identity`}
          aria-haspopup="dialog" aria-expanded={props.expanded} disabled={disabled} onClick={toggleModel}>{t('edit')}</Button>
        <Tooltip label={t('removeModel')} portal><Button variant="ghost" size="sm" className={`${styles['iconButton']} ${connectStyles['tableRemove']}`}
          aria-label={`${t('removeModel')} ${String(position)}`} disabled={disabled} onClick={removeModel}><IconTrashOutlineRegular size={14} /></Button></Tooltip>
      </div>
      <ModelEditorDialog open={props.expanded} onClose={toggleModel} t={t}
        footer={<div className={directoryStyles['modelDraftFooter']}>
          <p>{t('providerModelDraftHint')}</p>
          <Button variant="primary" onClick={toggleModel}>{t('providerModelDone')}</Button>
        </div>}>
        <section className={`${styles['detail']} ${directoryStyles['editorSurface']}`} data-model-editor="true">
          <div className={styles['providerDetail']}>
            <EditorIntroduction kind="model" icon={<ModelBrandIcon model={model} size={22} />} title={id.length === 0 ? t('addModel') : name}
              description={t('modelEditorDraftDescription')} t={t} />
            <div className={directoryStyles['modelDraftBody']}>{modelForm}</div>
          </div>
        </section>
      </ModelEditorDialog></td>
    </tr>
  }

  return (
    <div ref={entryRef} className={`${styles['modelEntry']} ${order.dragging ? styles['modelDragging'] : ''} ${order.target ? styles['modelDropTarget'] : ''}`}
      {...dragProps}>
      <div className={styles['modelRow']} data-expanded={props.expanded || undefined}>
        {orderControl}
        {identityFields}
        {defaultReasoning}
        <button
          type="button"
          className={styles['iconButton']}
          aria-label={`${t('modelAdvanced')} ${String(position)}`}
          aria-expanded={props.expanded}
          aria-controls={panelId}
          title={t('modelAdvanced')}
          onClick={(event) => { event.currentTarget.focus(); toggleModel() }}
        >
          <span className={styles['modelChevron']} data-open={props.expanded}><IconChevronRightOutlineRegular /></span>
        </button>
        <button
          type="button"
          className={`${styles['iconButton']} ${styles['iconButtonDanger']}`}
          aria-label={`${t('removeModel')} ${String(position)}`}
          title={t('removeModel')}
          disabled={disabled}
          onClick={removeModel}
        >
          <IconTrashOutlineRegular size={14} />
        </button>
      </div>
      <AnimatedDisclosure open={props.expanded} id={panelId}>
        <div className={styles['modelAdvanced']}>
          {capacityFields}
          {inputTypes}
          {capabilityFields}
        </div>
      </AnimatedDisclosure>
    </div>
  )
}
