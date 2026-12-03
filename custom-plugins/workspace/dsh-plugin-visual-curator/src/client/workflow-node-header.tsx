/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Shared card geometry, state and controls for search and direct-crop canvases. */
import type { WorkbenchText } from './workbench-locale.ts'
import type { WorkflowPhase } from './workflow-node-state.ts'

/** @param React Shared renderer. @param ui Existing design primitives. @returns The common draggable workflow header. */
export function createWorkflowNodeHeader(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  return function WorkflowNodeHeader({ phase, title, subtitle, ordinal, collapsed, onToggle, onReset, contentId, t }: {
    phase: WorkflowPhase; title: string; subtitle: string; ordinal: number; collapsed: boolean; onToggle(): void; onReset?: (() => void) | undefined; contentId?: string | undefined; t: WorkbenchText
  }) {
    const state = phase === 'running' ? 'ongoing' : phase === 'completed' ? 'done' : phase === 'failed' ? 'error' : phase === 'attention' || phase === 'paused' ? 'warning' : 'idle'
    return <header className="vc-flow-node-titlebar"><ui.StateDot state={state} /><div><strong>{title}</strong><small>{subtitle}</small></div><span className="vc-flow-step-number">{String(ordinal).padStart(2, '0')}</span>
      {onReset && <ui.Tooltip portal label={t('workflowResetSize')}><ui.Button className="nodrag nopan vc-flow-reset" size="sm" variant="ghost" aria-label={t('workflowResetSize')} onPointerDown={event => event.stopPropagation()} onClick={onReset}><ui.IconRefreshOutlineRegular size={13} /></ui.Button></ui.Tooltip>}
      <ui.Tooltip portal label={t(collapsed ? 'taskExpand' : 'taskCollapse')}><ui.Button className="nodrag nopan vc-flow-collapse" size="sm" variant="ghost" aria-expanded={!collapsed} aria-controls={contentId} aria-label={t(collapsed ? 'taskExpand' : 'taskCollapse')} onPointerDown={event => event.stopPropagation()} onClick={onToggle}><ui.IconChevronDownOutlineRegular size={14} /></ui.Button></ui.Tooltip>
    </header>
  }
}
