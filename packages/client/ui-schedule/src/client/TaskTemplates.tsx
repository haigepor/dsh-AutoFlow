/** Plugin-owned task instructions inside the native timing and management form. */
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ScheduleCatalogEntry } from '@deepseek-ai/dsh-schedule/client'
import css from './TaskManagerPage.module.css'

type TaskCardEntry = Pick<ScheduleCatalogEntry, 'id' | 'prompt' | 'status'>

/** Plain template selection; scheduling and target creation remain native operations. */
export interface TaskTemplateSelection { title: string; prompt: string }
/** Editor facts shared by the factory and its elected instruction editor. */
export interface TaskInstructionsInput {
  value: string
  disabled: boolean
  onChange(value: string): void
  task?: ScheduleCatalogEntry | undefined
}
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** Optional template choices on the native automation page. */
    'schedule.task.templates': { scope: 'root'; props: { onSelect(template: TaskTemplateSelection): void }; children: { 'schedule.task.templates.actions': { kind: 'list'; scope: 'root' } } }
    /** Native instruction field with an optional plugin-owned structured editor. */
    'schedule.task.instructions': { scope: 'root'; props: TaskInstructionsInput; locale: 'schedule.manager'; children: { 'schedule.task.instructions.editor': { kind: 'chain'; scope: 'root' } } }
    /** Optional concise business summary beneath a catalog task name. */
    'schedule.task.summary': { scope: 'root'; props: { task: ScheduleCatalogEntry }; children: { 'schedule.task.summary.content': { kind: 'chain'; scope: 'root' } } }
    /** Plugin-owned actions for the task card context menu. */
    'schedule.task.context-actions': { scope: 'root'; props: { task: ScheduleCatalogEntry; disabled: boolean; onClose(): void }; children: { 'schedule.task.context-actions.content': { kind: 'chain'; scope: 'root' } } }
  }
  interface SlotMap {
    /** Template buttons contribute their own selection forms. */
    'schedule.task.templates.actions': { kind: 'list'; scope: 'root'; owner: { onSelect(template: TaskTemplateSelection): void } }
    /** Only the plugin recognizing a stored instruction claims its editor. */
    'schedule.task.instructions.editor': { kind: 'chain'; scope: 'root'; owner: TaskInstructionsInput }
    /** Plugin-owned metadata for a recognized automation task. */
    'schedule.task.summary.content': { kind: 'chain'; scope: 'root'; owner: { task: TaskCardEntry } }
    /** Only the plugin recognizing this task contributes recovery actions. */
    'schedule.task.context-actions.content': { kind: 'chain'; scope: 'root'; owner: { task: TaskCardEntry; disabled: boolean; onClose(): void } }
  }
}
/** @param props Template selection command and native slot renderer. @returns Available plugin template actions. */
export function TaskTemplates({ onSelect, renderSlot }: FactoryComponentPropsOf<'schedule.task.templates'>) {
  return renderSlot('schedule.task.templates.actions', { onSelect })
}
/** @param props Catalog task and native chain renderer. @returns The recognizing plugin's concise summary. */
export function TaskSummary({ task, renderSlotChain }: FactoryComponentPropsOf<'schedule.task.summary'>) {
  return renderSlotChain('schedule.task.summary.content', { task: { id: task.id, prompt: task.prompt, status: task.status } }, { fallback: null })
}
/** @param props Current task, action availability and menu owner. @returns Recognized plugin actions or no extra menu rows. */
export function TaskContextActions({ task, disabled, onClose, renderSlotChain }: FactoryComponentPropsOf<'schedule.task.context-actions'>) {
  return renderSlotChain('schedule.task.context-actions.content', { task: { id: task.id, prompt: task.prompt, status: task.status }, disabled, onClose }, { fallback: null })
}
/** @param props Saved instruction, edit command, and optional task identity. @returns Elected structured editor or native text field. */
export function TaskInstructions({ value, onChange, disabled, task, renderSlotChain, t }: FactoryComponentPropsOf<'schedule.task.instructions'>) {
  return renderSlotChain('schedule.task.instructions.editor', { value, onChange, disabled, task }, { fallback:
    <label className={css.editorField}>{t('detail.instruction')}<textarea className={css.instruction} aria-required disabled={disabled} placeholder={t('detail.instructionPlaceholder')} value={value} onChange={event => onChange(event.target.value)} /></label>,
  })
}
