/** New search batches use the same native scheduler as direct crop and one Run-owned budget. */
import { z } from 'zod'
import { assertObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import { contentDigest } from '../domain/repository.ts'
import type { CuratorDomain } from '../domain/curator.ts'
import { visionSearchPlanSchema, type StructuredVisionProvider, type VisionInput } from '../media/vision.ts'
import { decodeContactSheetCalibration, decodeContactSheetStyleGate } from '../media/contact-sheet-calibration.ts'
import { searchAgentStateSchema, type SearchAgentState } from '../shared/search-agent.ts'
import { CuratorError } from '../shared/errors.ts'
import { jsonSchema, styleStandardSchema, type Json } from '../shared/model.ts'
import type { AssetFiles } from '../media/assets.ts'
import { wallpaperBatchAgentBindingSchema, type WallpaperBatchAgents, type WallpaperBatchModelRequest } from './native-wallpaper-batch-agent.ts'
import { runAggregateId, dataOf, toJson, type Worker, type WorkContext } from './runtime.ts'
import { visionBounds } from './providers.ts'
import { searchQueryPlanningGuidance, searchQueryPlanningGuidanceV6, searchQueryPlanningGuidanceV8, searchSubjectGuidance } from './search-guidance.ts'
import { referenceImages, runActor } from './review.ts'
import { executionStandard } from './style-execution.ts'
import { visualEvidenceToolSchema } from './wallpaper-inspection-tool-schema.ts'
import { searchQualityPolicySchema } from './search-quality.ts'

/** Frozen plugin-local Skills; old Runs have no such marker. */
export const searchAgentPolicySchema = z.strictObject({ version: z.literal('search-agent-batch-v1'), digest: z.string(), skills: z.array(z.strictObject({ name: z.string(), content: z.string() })), nativeEvidenceFormatRetries: z.number().int().min(0).max(2).optional() })
const plansSchema = z.array(z.strictObject({ requestDigest: z.string(), input: z.string(), output: visionSearchPlanSchema }))
const conversationSchema = z.strictObject({ provider: z.string(), model: z.string(), reasoningEffort: z.string().optional() })
const receiptSchema = z.object({ taskId: z.string(), phase: z.enum(['reserved', 'running', 'settled', 'failed']), childSessionId: z.string().optional(), commitCallId: z.string().optional(), failure: z.object({ code: z.string() }).optional() })

/** @param deps Run records, native task tree and selected vision route. @param work Existing screening/selection owner. @returns Executor for explicitly marked new batches only. */
export function createSearchAgentBatch(deps: { domain: CuratorDomain; files: AssetFiles; agents(): WallpaperBatchAgents | undefined; vision(config: WorkContext['spec']['config']): Promise<StructuredVisionProvider> }, work: Worker): Worker {
  return async original => {
    const policy = searchAgentPolicySchema.parse(original.spec.fixed.searchAgentBatch), agents = deps.agents()
    if (!agents) throw new CuratorError('capability-unavailable', 'search-agent-batch', 'Native batch agents are unavailable. Enable the native subagent services before starting.')
    if (policy.digest !== contentDigest(policy.skills)) throw new CuratorError('reference-unavailable', 'search-agent-batch', 'The frozen search Skills differ from their saved digest.')
    const actor = original.current().owner
    if (actor.kind !== 'session') throw new CuratorError('owner-denied', 'search-agent-batch', 'A native search batch requires its owning conversation.')
    const config = original.spec.config, checkpoint = dataOf(original.current()).checkpoint
    const route = conversationSchema.parse(original.spec.fixed.searchConversationModel)
    const binding = await (async () => {
      if (checkpoint.searchAgentBinding !== undefined) return wallpaperBatchAgentBindingSchema.parse(checkpoint.searchAgentBinding)
      const { reasoningEffort: _visionEffort, ...admission } = await agents.preflight(config.vision, config.limits.maxBatchSubagents, original.signal, actor.sessionId, undefined, undefined, 'host-direct-v1')
      return { ...admission, ...route, protocol: 'visual-search-v1' as const, skills: policy.skills }
    })()
    let state: SearchAgentState = checkpoint.searchAgents === undefined ? { version: 'search-agent-batch-v1', mainSessionId: binding.sessionId, tasks: {} } : searchAgentStateSchema.parse(checkpoint.searchAgents)
    const save = async () => {
      const snapshot = toJson(state)
      await original.save(original.current().stage ?? 'planning', current => ({ checkpoint: { ...current.checkpoint, searchAgentBinding: toJson(binding), searchAgents: snapshot } }))
    }
    const charge = async (request: WallpaperBatchModelRequest) => { await original.ledger.reserve('vision', 0, request.role); await save() }
    const metadata = (requestId: string) => async (raw: Json) => {
      const receipt = receiptSchema.parse(raw), prior = state.tasks[requestId]!
      state = { ...state, tasks: { ...state.tasks, [requestId]: { ...prior, taskId: receipt.taskId, status: receipt.phase === 'settled' ? 'completed' : receipt.phase === 'failed' ? 'failed' : receipt.phase === 'running' ? 'running' : 'queued', ...(receipt.childSessionId ? { childSessionId: receipt.childSessionId } : {}), ...(receipt.commitCallId ? { commitCallId: receipt.commitCallId } : {}), ...(receipt.failure ? { errorCode: receipt.failure.code } : {}) } } }
      await save()
    }
    await save()
    const parsedRelease = styleStandardSchema.safeParse(original.spec.fixed.release)
    const styleName = parsedRelease.success ? deps.domain.repository.get('style', parsedRelease.data.styleId)?.name?.trim() : undefined
    const searchTitle = (styleName ? `[找图] ${styleName}` : `[找图] ${String(original.spec.input.taskBrief)}`).slice(0, 100)
    await agents.ensure(binding, searchTitle, original.signal, charge, {
      runId: original.runId, resumePausedTasks: dataOf(original.current()).attempts > 1,
      modelBudget() { const value = original.ledger.snapshot(); return { used: value.vision, limit: original.ledger.visionLimit(), ...(value.visionByRole ?? { main: 0, child: 0, other: value.vision }) } },
      stopDisposition() { const status = original.current().status; return status === 'paused' || status === 'pausing' ? 'paused' : status === 'cancelled' || status === 'cancelling' ? 'cancelled' : 'interrupted' },
    })
    const quality = original.spec.fixed.searchQuality === undefined ? undefined : searchQualityPolicySchema.parse(original.spec.fixed.searchQuality)
    const finalBatchPolicy = quality?.version === 6 || quality?.version === 7 || quality?.version === 8 ? quality : undefined
    const validateQueryLength = (queries: readonly string[]) => {
      if (finalBatchPolicy && queries.some(query => query.trim().split(/\s+/u).length > 4)) {
        throw new CuratorError('vision-invalid-output', 'search-planning', 'Use at most four words per search query.', { retryable: true })
      }
    }
    const ctx: WorkContext = {
      ...original,
      request(kind, bundle, execute, summarize, options) {
        return original.request(kind, bundle, execute, summarize, kind === 'vision' ? { ...options, reservedVision: true, delegatedVision: true } : options)
      },
      async visionSession(descriptor, images, onMetadata, validateOutput, outputSchema) {
        const stage = descriptor.operation === 'plan-search' ? 'planning' : descriptor.operation === 'screen' ? 'screening' : 'reviewing'
        const slots = descriptor.operation === 'calibrate-search' ? descriptor.contactSheetSlots : undefined
        const isStyleGateV2 = descriptor.operation === 'calibrate-search' && descriptor.contactSheetProtocol === 'style-gate-v2'
        if (descriptor.operation === 'calibrate-search' && !slots?.length) throw new CuratorError('reference-unavailable', 'search-calibration', 'The contact sheet candidate slots are missing.')
        const review = descriptor.operation === 'review'
          ? z.object({ input: z.object({ searchReview: z.object({ phase: z.enum(['initial', 'challenge']), evidenceVersion: z.number().optional() }).optional() }) }).parse(JSON.parse(descriptor.inputText)).input.searchReview
          : undefined
        const skillName = slots && policy.skills.some(skill => skill.name === 'visual-search-calibrate') ? 'visual-search-calibrate' : stage === 'planning' ? 'visual-search-planning' : stage === 'screening' ? 'visual-search-screening' : 'visual-search-review'
        const schema = visualEvidenceToolSchema(outputSchema ?? z.object({ outputSchema: jsonSchema }).parse(JSON.parse(descriptor.inputText)).outputSchema)
        assertObjectJsonSchema(schema)
        const candidateImages = stage === 'screening' && images.some(image => image.role === 'screening-candidate') ? images.filter(image => image.role === 'screening-candidate') : images
        const subject = slots ? { kind: 'candidates' as const, imageVersionIds: slots.map(slot => slot.imageVersionId) } : stage === 'planning' ? { kind: 'batch' as const, runId: ctx.runId } : stage === 'reviewing' ? { kind: 'image' as const, imageVersionId: images[0]!.imageVersionId } : { kind: 'candidates' as const, imageVersionIds: candidateImages.map(image => image.imageVersionId) }
        const label = slots ? `灯箱横向审美校准 · ${slots.length} 张` : stage === 'planning' ? '检索方向规划' : stage === 'screening' ? `候选粗筛 · ${candidateImages.length} 张` : review?.phase === 'challenge' ? '候选独立证据复核' : '候选逐图复核'
        state.tasks[descriptor.requestId] = { taskId: descriptor.requestId, requestId: descriptor.requestId, stage, label, status: 'queued', ...(subject.kind === 'image' ? { imageVersionId: subject.imageVersionId } : {}) }
        await save()
        const schemaDiscipline = slots
          ? isStyleGateV2
            ? '\nFor this absolute reference comparison, submit only summary and items. Each item contains exactly slot, imageVersionId, candidateVisualSummary, axes, hasBlockingDefect, blockingDefectNote, verdict, styleCoherence, wallpaperCraft and reason. axes contains exactly viewpointAndMedium, subjectScaleAndVisibility, spatialAndSceneStructure and lightingPaletteAndCraft, each a flat match|partial|mismatch|unknown enum. verdict is fit|compromise|mismatch|unknown. Never submit tier or nested axis observations. blockingDefectNote is concrete text when hasBlockingDefect=true and null otherwise. Zero fit results is valid; only fit enters formal delivery.'
            : '\nFor this calibration, apply only the contact sheet instructions and submission schema, including when the available Skill is for single-image review. Submit summary and items with slot, imageVersionId, tier, styleCoherence, wallpaperCraft and reason for each supplied pair.'
          : stage === 'reviewing'
          ? '\n只提交当前工具 Schema 声明的字段、必填项和枚举，不附加说明键（如 observationNote）。preferenceScores[*].score 用[0,1]小数。referenceComparisons、ruleAudits、imageConcerns 只放在 searchEvidence 内；referenceComparisons[*] 仅含 imageVersionId、observation。ruleResults[*].evidenceImageVersionIds 非空并引用当前候选。region 满足 x+width<=1、y+height<=1。Schema 要求的数组无对应项时传 []；无 subject 规则时 subjectFocus=[]。先核对字段层级，再一次提交完整像素证据。'
          : stage === 'screening' ? `\nitems 必须与本批候选 imageVersionId 一一对应，不得遗漏、重复或加入参考图及其他批次ID。本批候选：${JSON.stringify(candidateImages.map(image => image.imageVersionId))}。禁止输出 Schema 未声明的额外键名。` : ''
        const screeningPolicy = stage === 'screening' && finalBatchPolicy ? z.object({ input: z.object({ screeningPolicy: z.object({ referenceSubjectIds: z.array(z.string()).optional() }).optional() }) }).parse(JSON.parse(descriptor.inputText)).input.screeningPolicy : undefined
        const subjectSchemaDiscipline = review?.evidenceVersion === 4 ? ' Put referenceSubjectMatch inside searchEvidence.' : screeningPolicy?.referenceSubjectIds?.length ? ' Include referenceSubjectMismatch on every item, using null when no clear mismatch can be demonstrated.' : ''
        const result = await agents.ask(binding, { descriptor: { ...descriptor, instructions: `${policy.skills.find(skill => skill.name === skillName)!.content}\n${descriptor.instructions}${schemaDiscipline}${subjectSchemaDiscipline}` }, images, outputSchema: schema, target: subject, ...(review ? { workerGroup: `search-review-${review.phase}` } : {}), ...(subject.kind === 'image' ? { imageVersionId: subject.imageVersionId } : {}), stage, label, inputVersion: policy.digest, ...(policy.nativeEvidenceFormatRetries === undefined ? {} : { nativeEvidenceFormatRetries: policy.nativeEvidenceFormatRetries }),
          validateOutput(value: unknown) {
            if (slots) {
              if (isStyleGateV2) decodeContactSheetStyleGate(value, slots)
              else decodeContactSheetCalibration(value, slots)
            }
            validateOutput?.(value)
            if (stage !== 'planning') return
            const plan = visionSearchPlanSchema.parse(value)
            validateQueryLength(plan.queries)
            const prompt = z.object({ input: z.object({ taskBrief: z.string() }) }).parse(JSON.parse(descriptor.inputText))
            const limits = z.object({ maxQueries: z.number(), previousQueries: z.array(z.string()) }).parse(JSON.parse(prompt.input.taskBrief))
            if (plan.queries.length > limits.maxQueries || new Set(plan.queries.map(query => query.toLocaleLowerCase('en'))).size !== plan.queries.length || plan.queries.some(query => limits.previousQueries.some(prior => prior.toLocaleLowerCase('en') === query.toLocaleLowerCase('en')))) throw new CuratorError('vision-invalid-output', 'search-planning', 'Use unique new queries within maxQueries; retain the frozen task and budget.')
          },
        }, ctx.signal, async receipt => { await metadata(descriptor.requestId)(receipt); await onMetadata?.(receipt) }, undefined, charge)
        return JSON.stringify(result)
      },
      async visualOperation(request, execute) {
        state.tasks[request.requestId] = { taskId: request.requestId, requestId: request.requestId, stage: 'retrieving', label: request.label, status: 'queued' }; await save()
        await agents.perform(binding, { ...request, summary: `${policy.skills.find(skill => skill.name === 'visual-search-retrieval')!.content}\n${request.summary}`, inputVersion: policy.digest }, ctx.signal, async signal => { await execute(signal); return { committed: true } }, metadata(request.requestId), charge)
      },
    }
    const vision = await deps.vision(config)
    const plans = plansSchema.parse(checkpoint.searchAgentPlans ?? [])
    const plan = async (feedback: Json): Promise<string[]> => {
      if ((ctx.ledger.visionLimit() !== null && plans.length >= config.limits.maxSearchPlanningRounds) || ctx.ledger.snapshot().search >= config.limits.maxSearchPages || ctx.ledger.remainingVision() <= 0) return []
      const previous = plans.flatMap(plan => plan.output.queries)
      const remainingPages = config.limits.maxSearchPages - ctx.ledger.snapshot().search
      const v4Quality = quality !== undefined && quality.version >= 4
      const roundLimit = plans.length === 0 && config.limits.maxSearchPlanningRounds > 1 && remainingPages > 3
        ? Math.min(v4Quality ? 4 : remainingPages, Math.max(3, Math.ceil(remainingPages / 2)))
        : remainingPages
      const maxQueries = Math.min(roundLimit, config.limits.maxCandidates)
      const references = quality === undefined ? [] : await referenceImages(deps.domain, deps.files, executionStandard(styleStandardSchema.parse(ctx.spec.fixed.release), ctx.spec.fixed.executionRecipe), runActor(ctx), ctx.signal, quality.version >= 2)
      const cropReadiness = quality?.version === 5 ? quality.cropReadiness : finalBatchPolicy?.cropReadiness
      const planningGuidance = finalBatchPolicy?.version === 8 ? searchQueryPlanningGuidanceV8(finalBatchPolicy.preserveReferenceSubject) : finalBatchPolicy ? searchQueryPlanningGuidanceV6(finalBatchPolicy.preserveReferenceSubject) : searchQueryPlanningGuidance
      const input: VisionInput = { requestId: `search-plan:${ctx.runId}:${plans.length}`, images: references, rules: [], ...(cropReadiness ? { cropReadiness } : {}), taskBrief: JSON.stringify({ task: ctx.spec.input.taskBrief, style: ctx.spec.fixed.executionInstructions ?? ctx.spec.fixed.release, seedQueries: ctx.spec.input.queries, previousQueries: previous, feedback, maxQueries, targetCount: ctx.spec.input.targetCount, output: ctx.spec.fixed.output, requirement: planningGuidance + searchSubjectGuidance(ctx.spec.fixed.release === undefined ? undefined : styleStandardSchema.parse(ctx.spec.fixed.release)) + ' Propose distinct short directions, at most maxQueries. Interleave complementary scene, composition and lighting directions within the enabled subject priorities; without selected subjects, explore distinct themes rather than synonyms of one incidental subject. Explain their visual hypotheses in rationale. Use per-query evidence and violated rules in feedback to correct low-yield directions. Never repeat previousQueries or change rules, dataset, source, quotas or output.' }) }
      const bundle = toJson(vision.describeRequest(input, 'plan-search')), digest = contentDigest(bundle)
      const committed = deps.domain.repository.findIn(runAggregateId(deps.domain.repository, ctx.runId), 'request', row => row.runId === ctx.runId && row.state === 'committed' && row.requestDigest === digest)
      const output = committed ? z.object({ output: visionSearchPlanSchema }).parse(committed.data).output : await ctx.request('vision', bundle, (signal, onMetadata, previous) => {
        const attemptInput = previous && ctx.visionSession ? { ...input, requestId: `${input.requestId}:retry:${previous.requestId}` } : input
        return vision.planSearch(attemptInput, visionBounds(config, ctx, signal, onMetadata))
      })
      validateQueryLength(output.queries)
      if (output.queries.length > maxQueries || output.queries.some(query => previous.some(prior => prior.toLocaleLowerCase('en') === query.toLocaleLowerCase('en')))) throw new CuratorError('vision-invalid-output', 'search-planning', 'The revised query plan repeats a direction or exceeds the remaining page budget.')
      plans.push({ requestDigest: digest, input: input.taskBrief, output })
      await ctx.save('planning', current => ({ checkpoint: { ...current.checkpoint, searchAgentPlans: toJson(plans) } }))
      return output.queries
    }
    ctx.refineSearch = plan
    let releasing = false
    try {
      if (!plans.length) await plan({ kind: 'initial' })
      const queries = plans.flatMap(plan => plan.output.queries)
      if (!queries.length) throw new CuratorError('budget-exhausted', 'search-planning', 'No search direction could be admitted within this batch budget.')
      const outcome = await work({ ...ctx, spec: { ...ctx.spec, input: { ...ctx.spec.input, queries } } })
      releasing = true
      await agents.release(binding, ctx.signal, { summarize: true })
      return outcome
    } catch (error) {
      if (!releasing) await agents.release(binding, ctx.signal, { summarize: false }).catch(() => {})
      throw error
    }
  }
}
