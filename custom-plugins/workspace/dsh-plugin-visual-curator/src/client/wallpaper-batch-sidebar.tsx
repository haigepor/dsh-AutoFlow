/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Batch Conversations use the official Session-bound Sidebar and native composer. */
import type { ConversationViewsProps, WorkspaceSelectedHandler } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-subagent/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { WallpaperWorkerSession } from './wallpaper-stage-reasoning.tsx'

/** Native Sidebar operations shared by both production canvases. */
export interface WallpaperBatchSidebar {
  /** @param sessionId Persistent batch root. @returns Releases the current panel's binding. */
  bind(sessionId: string): () => void
  /** @param sessionId Bound root. @param signal Opening lifetime. @param open Navigation after adoption. @returns Opening completion. */
  withReadySession(sessionId: string, signal: AbortSignal, open: () => void): Promise<void>
  /** Open the native batch Conversation without leaving the canvas. */
  open(): void
  /** Open the complete batch's native subagent catalog. */
  openCatalog(): void
  /** @param worker Real child and its direct parent. */
  openWorker(worker: WallpaperWorkerSession): void
}

/** Page kind registered with the official right Sidebar. */
export const wallpaperBatchSidebarKind = 'visual-curator-batch-conversation'

/** @param React Shared runtime. @returns Official Sidebar tab body with native content. */
export function createWallpaperBatchSidebar(React: typeof import('react')) {
  function FixedBatchChat({ renderSlot }: ConversationViewsProps) {
    return renderSlot('conversation.session', { view: 'chat' })
  }
  return function BatchConversation({ renderFactorySlot, openWorkspace }: PropsRuntime<'sidebar.right.pane.tab'> & PropsRenderFactories & { openWorkspace: WorkspaceSelectedHandler }) {
    return <div className="vc-batch-conversation" data-wallpaper-batch-conversation>
      <header>{renderFactorySlot('subagent.catalog.control', { childReadOnly: true })}</header>
      {renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false, onWorkspaceSelected: openWorkspace }, { slots: { views: FixedBatchChat } })}
    </div>
  }
}
