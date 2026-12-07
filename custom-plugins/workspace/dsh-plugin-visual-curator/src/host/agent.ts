/** Conversational tools for the two built-in Visual Curator presets. */
import type { Context } from '@deepseek-ai/cordis'
import { randomUUID } from 'node:crypto'
import * as z from 'zod'
import { ToolArgsError, ToolContextUnavailableError, type ToolRunContext, type ToolCallKind } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from './plugin.ts'
import type { AgentMode, AgentOperationKind } from './agent-operations.ts'
import { CuratorError } from '../shared/errors.ts'
import type { DomainActor, Json } from '../shared/model.ts'
import { toJson } from './runtime.ts'
import { sourcingHistoryListInputSchema, sourcingRunSchema, sourcingSearchModeSchema, sourcingOrientationSchema } from '../shared/sourcing.ts'
import { directCropStartSchema, previewQualityReviewStartSchema } from '../shared/direct-crop.ts'

/** Preset-scoped conversational capabilities. */
export const name = 'visual-curator-agent'
/** Required profile provider and preset-scoped tool registry. */
export const inject = ['visualCurator', 'tools']
/** Each built-in preset selects one tool catalog; `unified` registers both. */
export const Config = z.strictObject({ mode: z.enum(['unified', 'curator', 'wallpaper']).default('unified') })

const workflowTools = ['read', 'read_image', 'skill', 'job_output', 'job_list', 'job_kill', 'todo_write', 'ask_user_question']
const empty = z.strictObject({})
const id = z.string().min(1)
const page = z.strictObject({ cursor: id.optional(), limit: z.number().int().positive().optional() })
const offset = z.number().int().nonnegative().optional()
const file = z.strictObject({ path: z.string().min(1).max(32768), name: z.string().trim().min(1).max(160) })
const runKey = z.strictObject({ id })
const candidate = runKey.extend({ candidateId: id })
const start = z.strictObject({
  mode: z.enum(['unsplash-api', 'local']), skillId: id, query: z.string().trim().min(1).max(160),
  orientation: sourcingOrientationSchema.optional(), searchMode: sourcingSearchModeSchema.optional(),
  allowDuplicates: z.boolean().optional(), seedImageId: id.optional(),
  targetPassedCount: sourcingRunSchema.shape.targetPassedCount,
  /** Online sources admit reviewed originals into one streaming crop batch after a single approval. */
  autoCrop: z.boolean().optional(),
  files: z.array(file).min(1).optional(),
}).superRefine((args, ctx) => {
  if (args.mode === 'local' && !args.files?.length) ctx.addIssue({ code: 'custom', path: ['files'], message: 'Local sourcing requires files.' })
  if (args.mode === 'unsplash-api' && args.files !== undefined) ctx.addIssue({ code: 'custom', path: ['files'], message: 'Online sourcing does not accept local files.' })
})
const more = z.strictObject({ kind: z.enum(['more', 'related', 'new-related']), id, candidateId: id.optional() }).superRefine((args, ctx) => {
  if (args.kind === 'more' && args.candidateId !== undefined) ctx.addIssue({ code: 'custom', path: ['candidateId'], message: 'more does not accept candidateId.' })
  if (args.kind !== 'more' && !args.candidateId) ctx.addIssue({ code: 'custom', path: ['candidateId'], message: 'related and new-related require candidateId.' })
})
const localStart = directCropStartSchema.omit({ operationId: true, source: true }).extend({ source: z.strictObject({ kind: z.literal('local'), files: z.array(file).min(1) }) })

/** Register exact-mode tools and restrict inherited tools for this preset.
 * @param ctx Preset-scoped context owning registrations and restrictions.
 * @param config Mode selected by the built-in preset.
 * @returns All contributions are released with the preset context.
 */
export function apply(ctx: Context, config: z.infer<typeof Config>): void {
  const { mode } = Config.parse(config)
  const service = ctx.visualCurator
  const names = new Set(workflowTools)
  function actor(exec: ToolRunContext): DomainActor {
    if (!exec.agent) throw new ToolContextUnavailableError('Visual Curator tools require a live calling Agent Session.')
    return { kind: 'agent', id: exec.agent.id, sessionId: exec.agent.id, profileId: service.profileId }
  }
  function tool<S extends z.ZodType>(name: string, description: string, schema: S, kind: ToolCallKind,
    run: (args: z.output<S>, exec: ToolRunContext) => Promise<Json>): void {
    names.add(name)
    const parameters = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' })
    delete parameters.$schema
    ctx.effect(() => ctx.tools.register({ name, description, parameters,
      output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] },
      presentCall: () => ({ card: 'generic', title: name, kind }),
      async execute(raw, exec) {
        exec.signal.throwIfAborted()
        actor(exec)
        const parsed = schema.safeParse(raw)
        if (!parsed.success) throw new ToolArgsError(parsed.error.issues.map(issue => `${issue.path.join('.') || '$'}: ${issue.code}`))
        const result = await run(parsed.data, exec)
        exec.signal.throwIfAborted()
        const text = JSON.stringify(result)
        if (Buffer.byteLength(text, 'utf8') > service.config.limits.agentResultMaxBytes) throw new CuratorError('RESULT_TOO_LARGE', 'agent-output', 'The result exceeds the configured tool output limit. Request a smaller page or a specific task.', { suggestedAction: 'Reduce limit or select one task, then retry.' })
        return text
      },
    }), `Visual Curator tool ${name}`)
  }
  const jsonArgs = (args: object): Record<string, Json> => {
    const value = toJson(args)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ToolArgsError(['$: expected object'])
    return value
  }
  const plan = (kind: AgentOperationKind, args: object, exec: ToolRunContext) => service.planAgentOperation(mode, kind, jsonArgs(args), actor(exec), exec.signal)
  tool('vc_status', 'Read Visual Curator readiness, model names and limits. Setup and native exports are available in the workbench; no credentials or endpoints are returned.', empty, 'read', (_args, exec) => service.getAgentStatus(actor(exec), exec.signal))
  tool('vc_local_files_list', 'List image metadata at an explicit local file or folder path. Does not import bytes. Continue with nextOffset; choose files before proposing an import.', z.strictObject({ path: id, kind: z.enum(['file', 'folder']), offset, limit: z.number().int().positive().optional() }), 'read', (args, exec) => service.listAgentLocalFiles(args, actor(exec), exec.signal))
  tool('vc_operation_apply', 'Apply a plan returned by this preset in this Session. Requests DSH human approval, rechecks current files and task revisions, and consumes the plan once. Never claim execution before this succeeds; recreate expired or changed plans.', z.strictObject({ planId: z.uuid() }), 'execute', (args, exec) => service.applyAgentPlan(mode, args.planId, exec, ctx.get('approval')))
  if (mode === 'curator' || mode === 'unified') {
    tool('vc_sourcing_skills', 'Read saved sourcing Skills and their exact criteria. Select a returned skillId; use its criteria for search and pixel review.', page, 'read', (args, exec) => service.readAgentSourcing('skills', jsonArgs(args), actor(exec), exec.signal))
    tool('vc_sourcing_runs', 'List sourcing tasks or read a candidate page for id. Copy returned cursors and IDs. Distinguish pixel-review failures from request errors; do not call pending images accepted.', page.extend({ id: id.optional() }), 'read', (args, exec) => service.readAgentSourcing('runs', jsonArgs(args), actor(exec), exec.signal))
    tool('vc_sourcing_history', 'Read a bounded page of saved candidate review history. No changes to deduplication or stored images.', sourcingHistoryListInputSchema, 'read', (args, exec) => service.readAgentSourcing('history', jsonArgs(args), actor(exec), exec.signal))
    tool('vc_sourcing_start', 'Start online sourcing with mode unsplash-api, or propose a local import with mode local. Local imports return an approval plan. With autoCrop true, online sourcing returns an approval plan that admits every original its review confirms into one streaming crop batch owned by the Host. A launch receipt is not a successful image review.', start, 'search', (args, exec) => args.mode === 'local' || args.autoCrop === true ? plan(args.mode === 'local' ? 'sourcing-local-start' : 'sourcing-auto-start', args, exec) : service.runAgentSourcing('start', jsonArgs({ ...args, operationId: randomUUID() }), actor(exec), exec.signal))
    tool('vc_sourcing_more', 'Continue one sourcing task: more fetches another page, related uses a returned candidate, new-related starts a distinct related task. Never invent candidate IDs or restart an unchanged completed search automatically.', more, 'search', (args, exec) => service.runAgentSourcing('more', jsonArgs({ ...args, ...(args.kind === 'new-related' ? { operationId: randomUUID() } : {}) }), actor(exec), exec.signal))
    tool('vc_sourcing_stop', 'Stop one sourcing task by its returned id. Preserves saved candidates and reports.', runKey, 'execute', (args, exec) => service.runAgentSourcing('stop', args, actor(exec), exec.signal))
    tool('vc_sourcing_accept_unclear', 'Propose accepting an unclear style review for one candidate. Policy failures remain blocked. Present the plan and use vc_operation_apply for human confirmation.', candidate, 'read', (args, exec) => plan('sourcing-accept-unclear', args, exec))
    tool('vc_sourcing_handoff_crop', 'Propose acquiring reviewed originals and handing selected candidate IDs to a named crop batch. Requires human approval; original-image review still applies before crop work.', runKey.extend({ name: z.string().trim().min(1).max(160), candidateIds: z.array(id).min(1).max(200) }), 'read', (args, exec) => plan('sourcing-handoff-crop', args, exec))
  }
  if (mode === 'wallpaper' || mode === 'unified') {
    tool('vc_wallpaper_batches', 'Read a page of visible wallpaper source batches. Specify runId for a particular batch; continue with returned pagination information.', z.strictObject({ offset, runId: id.optional() }), 'read', (args, exec) => service.readAgentWallpaper('batches', args, actor(exec), exec.signal))
    tool('vc_wallpaper_read', 'Read composition, crop, expansion and review results for a sourceRunId and optional execution runId. Saved status, not a launch receipt, establishes completion.', z.strictObject({ sourceRunId: id, runId: id.optional(), offset, limit: z.number().int().positive().optional() }), 'read', (args, exec) => service.readAgentWallpaper('read', args, actor(exec), exec.signal))
    tool('vc_wallpaper_start', 'Propose a named wallpaper batch from explicit local original files. Returns a plan with route and processing details; use vc_operation_apply after presenting it for human approval.', localStart, 'read', (args, exec) => plan('wallpaper-start', args, exec))
    tool('vc_wallpaper_control', 'Propose pause, resume or cancel for a visible current batch. Human approval is required. Does not delete history or export images.', z.strictObject({ runId: id, command: z.enum(['pause', 'resume', 'cancel']) }), 'read', (args, exec) => plan('wallpaper-control', args, exec))
    tool('vc_wallpaper_preview_review', 'Propose review of saved previews or explicit completion of them in a new task. Does not regenerate images during planning. Present the plan before vc_operation_apply.', previewQualityReviewStartSchema.omit({ operationId: true }), 'read', (args, exec) => plan('wallpaper-preview-review', args, exec))
    tool('vc_wallpaper_experience', 'Read a bounded page of saved composition experience visible to this Session. Does not edit, promote or delete experience.', z.strictObject({ offset, limit: z.number().int().positive().optional() }), 'read', (args, exec) => service.readAgentWallpaper('experience', args, actor(exec), exec.signal))
  }
  ctx.on('tools/pre-execute', async (exec, next) => names.has(exec.name) ? next() : { kind: 'deny', reason: 'This tool is unavailable in the selected Visual Curator preset.', info: { name: 'CuratorError', code: 'owner-denied' } })
  let release: (() => void) | undefined
  let lastNames: string | undefined
  let changing = false
  const sync = () => {
    if (changing) return
    const denied = ctx.tools.getAll().map(tool => tool.name).filter(name => name !== 'run_code' && !names.has(name)).sort()
    const key = JSON.stringify(denied)
    if (key === lastNames) return
    changing = true
    try {
      const next = denied.length ? ctx.tools.restrict({ deny: denied }) : undefined
      const previous = release
      release = next
      lastNames = key
      previous?.()
    } finally { changing = false }
  }
  ctx.effect(() => {
    const stop = ctx.on('tools/change', sync)
    sync()
    return () => { stop(); release?.() }
  }, 'Visual Curator Agent tool visibility')
}
