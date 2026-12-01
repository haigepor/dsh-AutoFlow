/** Workspace presentation for Sessions managed by other application surfaces. */
import type { SessionSummary } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-agent-preset-registry/types'

/**
 * Read the durable preset identity of a Visual Curator crop-test Session.
 * @param session - Session list row with the Host's persisted preset projection.
 * @returns Whether the Session belongs to the read-only crop-test canvas.
 */
export function sessionEmbeddedOnly(session: SessionSummary): boolean {
  const preset = session.projectionValues?.agentPreset
  return preset === 'visual-curator-crop-test' || preset === 'visual-curator-expansion-test'
}

/**
 * Identify Visual Curator batch-agent Sessions grouped under a collapsible task bucket in the sidebar.
 * @param session - Session list row with the Host's persisted preset projection.
 * @returns Whether the Session belongs to the Visual Curator batch task group.
 */
export function sessionCuratorBatch(session: SessionSummary): boolean {
  return session.projectionValues?.agentPreset === 'visual-curator-batch-main-v1'
}
