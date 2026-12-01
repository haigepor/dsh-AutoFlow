/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** Three-layer stacked card deck wrapper for high-fan-out workflow branches. */
import type { Node, NodeProps } from '@xyflow/react'
import type { WorkbenchText } from './workbench-locale.ts'

export interface StackedDeckMeta {
  readonly total: number
  readonly hidden: number
  readonly actionLabel?: string | undefined
  onExpand(): void
}

/**
 * Wrap the base workflow node in a 3-layer offset deck card when a stage's branches exceed the threshold.
 * Clicking the stack indicator badge expands the stage into staggered sibling branch nodes.
 * @param React Host React runtime.
 * @param ui Native accessible UI primitives.
 * @param WorkflowNode Base workflow card renderer.
 * @returns Stacked node component compatible with ReactFlow `nodeTypes`.
 */
export function createWorkflowStackedNode<TData extends { stacked?: StackedDeckMeta | undefined; phase: string; t: WorkbenchText }>(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives'),
  WorkflowNode: React.ComponentType<NodeProps<Node<TData>>>,
) {
  return function WorkflowStackedNode(props: NodeProps<Node<TData>>) {
    const stacked = props.data.stacked
    if (!stacked || stacked.hidden <= 0) return <WorkflowNode {...props} />
    const moreLabel = props.data.t('workflowStackedMore').replace('{count}', String(stacked.hidden))
    return <div className="vc-stacked-deck" data-phase={props.data.phase} data-stacked-count={stacked.total}>
      <div className="vc-stacked-cards">
        <span className="vc-stacked-layer vc-stacked-layer-back" aria-hidden="true" />
        <span className="vc-stacked-layer vc-stacked-layer-mid" aria-hidden="true" />
        <div className="vc-stacked-lead">
          <WorkflowNode {...props} />
        </div>
      </div>
      <div className="vc-stacked-deck-footer nodrag nopan nowheel">
        <ui.Button
          size="sm"
          variant="outline"
          className="vc-stacked-expand-btn"
          aria-label={`${props.data.t('workflowExpandBranches')} (${stacked.total})`}
          onClick={event => { event.stopPropagation(); stacked.onExpand() }}
        >
          <span>{moreLabel}</span>
          <span>·</span>
          <span>{stacked.actionLabel ?? props.data.t('workflowExpandBranches')}</span>
        </ui.Button>
      </div>
    </div>
  }
}
