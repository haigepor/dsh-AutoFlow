/** Reference analysis reuses the native direct-crop task scheduler and Run budget. */
import { z } from 'zod'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { contentDigest } from '../domain/repository.ts'
import { analysisAgentStateSchema, type AnalysisAgentState } from '../shared/analysis-agent.ts'
import { CuratorError } from '../shared/errors.ts'
import { jsonSchema } from '../shared/model.ts'
import { wallpaperBatchAgentBindingSchema, type WallpaperBatchAgents, type WallpaperBatchModelRequest } from './native-wallpaper-batch-agent.ts'
import { dataOf, toJson, type Worker } from './runtime.ts'
import { visualEvidenceToolSchema } from './wallpaper-inspection-tool-schema.ts'

const policySchema = z.strictObject({ version: z.literal('analysis-agent-batch-v1'), digest: z.string(), skills: z.array(z.strictObject({ name: z.string(), content: z.string() })), nativeEvidenceFormatRetries: z.number().int().min(0).max(2).optional(), sharedBinding: wallpaperBatchAgentBindingSchema.optional() })
const receiptSchema = z.object({ taskId: z.string(), phase: z.enum(['reserved', 'running', 'settled', 'failed']), childSessionId: z.string().optional(), failure: z.object({ code: z.string() }).optional() })

/** @param getAgents Native scheduler owned by the profile. @param work Existing observation and dataset persistence owner. @param styleName Optional style-name lookup for concise session titles. @returns Executor for marked analyses only. */
export function createAnalysisAgentBatch(getAgents: () => WallpaperBatchAgents | undefined, work: Worker, styleName?: (styleId: string) => string | undefined): Worker {
  return async original => {
    const policy = policySchema.parse(original.spec.fixed.analysisAgentBatch), agents = getAgents()
    if (!agents) throw new CuratorError('capability-unavailable', 'analysis-agents', 'Native analysis agents are unavailable in this Host.')
    if (contentDigest(policy.skills) !== policy.digest) throw new CuratorError('reference-unavailable', 'analysis-agents', 'The frozen analysis Skills differ from their saved digest.')
    const checkpoint = dataOf(original.current()).checkpoint, config = original.spec.config
    const { workspaceId, styleId } = z.object({ workspaceId: z.string().optional(), styleId: z.string().optional() }).parse(original.spec.input)
    const shared = policy.sharedBinding !== undefined
    const binding = policy.sharedBinding
      ?? (checkpoint.analysisAgentBinding !== undefined
        ? wallpaperBatchAgentBindingSchema.parse(checkpoint.analysisAgentBinding)
        : { ...await agents.preflight(config.vision, Math.min(config.limits.maxConcurrentRequests, config.limits.maxBatchSubagents), original.signal, undefined, undefined, workspaceId), protocol: 'visual-analysis-v1' as const, skills: policy.skills })
    let state: AnalysisAgentState = checkpoint.analysisAgents === undefined ? { version: 'analysis-agent-batch-v1', mainSessionId: binding.sessionId, tasks: {} } : analysisAgentStateSchema.parse(checkpoint.analysisAgents)
    const save = () => {
      const snapshot = toJson(state)
      return original.save(original.current().stage ?? 'planning', current => ({ checkpoint: { ...current.checkpoint, analysisAgentBinding: toJson(binding), analysisAgents: snapshot } }))
    }
    const charge = async (request: WallpaperBatchModelRequest) => { await original.ledger.reserve('vision', 0, request.role); await save() }
    await save()
    const resolvedStyleName = styleId ? styleName?.(styleId)?.trim() : undefined
    const sessionTitle = (resolvedStyleName ? `[分析] ${resolvedStyleName}` : '[分析] 参考图片风格分析').slice(0, 100)
    if (!shared) {
      await agents.ensure(binding, sessionTitle, original.signal, charge, {
        runId: original.runId, resumePausedTasks: dataOf(original.current()).attempts > 1,
        modelBudget() { const value = original.ledger.snapshot(); return { used: value.vision, limit: original.ledger.visionLimit(), ...(value.visionByRole ?? { main: 0, child: 0, other: value.vision }) } },
        stopDisposition() { const status = original.current().status; return status === 'paused' || status === 'pausing' ? 'paused' : status === 'cancelled' || status === 'cancelling' ? 'cancelled' : 'interrupted' },
      })
    }
    let releasing = false
    try {
      const stylePrefix = shared && resolvedStyleName ? `${resolvedStyleName} · ` : ''
      const outcome = await work({ ...original,
        request(kind, bundle, execute, summarize, options) {
          const delegated = kind === 'vision' && bundle !== null && typeof bundle === 'object' && !Array.isArray(bundle) && (bundle.operation === 'analyze' || bundle.operation === 'summarize')
          return original.request(kind, bundle, execute, summarize, delegated ? { ...options, reservedVision: true, delegatedVision: true } : options)
        },
        async visionSession(descriptor, images, onMetadata, validateOutput, outputSchema) {
          const stage = descriptor.operation === 'analyze' ? 'observing' as const : 'organizing' as const
          const skill = policy.skills.find(item => item.name === (stage === 'observing' ? 'visual-analysis-observation' : 'visual-analysis-organization'))!
          const schema = visualEvidenceToolSchema(outputSchema ?? z.object({ outputSchema: jsonSchema }).parse(JSON.parse(descriptor.inputText)).outputSchema)
          assertObjectJsonSchema(schema)
          const prior = state.tasks[descriptor.requestId]
          state.tasks[descriptor.requestId] = prior ?? { taskId: descriptor.requestId, stage, label: stage === 'observing' ? `${stylePrefix}参考图观察 · ${Object.values(state.tasks).filter(task => task.stage === 'observing').length + 1} · ${images.length} 张` : `${stylePrefix}风格归纳与数据集整理`, status: 'queued', imageIds: images.map(image => image.imageVersionId) }
          await save()
          const result = await agents.ask(binding, { descriptor: { ...descriptor, instructions: `${skill.content}\n${descriptor.instructions}` }, images, outputSchema: schema, target: { kind: 'candidates', imageVersionIds: images.map(image => image.imageVersionId) }, stage, label: state.tasks[descriptor.requestId]!.label, inputVersion: policy.digest, ...(policy.nativeEvidenceFormatRetries === undefined ? {} : { nativeEvidenceFormatRetries: policy.nativeEvidenceFormatRetries }), ...(validateOutput ? { validateOutput } : {}) }, original.signal, async raw => {
            const receipt = receiptSchema.parse(raw)
            state.tasks[descriptor.requestId] = { ...state.tasks[descriptor.requestId]!, taskId: receipt.taskId, status: receipt.phase === 'settled' ? 'completed' : receipt.phase === 'failed' ? 'failed' : receipt.phase === 'running' ? 'running' : 'queued', ...(receipt.childSessionId ? { childSessionId: receipt.childSessionId } : {}), ...(receipt.failure ? { errorCode: receipt.failure.code } : {}) }
            await save(); await onMetadata?.(raw)
          }, undefined, charge)
          return JSON.stringify(result)
        },
      })
      if (!shared) {
        releasing = true
        await agents.release(binding, original.signal)
      }
      return outcome
    } catch (error) {
      if (!shared && !releasing) await agents.release(binding, original.signal, { summarize: false })
      throw error
    }
  }
}
