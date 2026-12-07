/** Session-owned agent plans require a fresh, audited human decision before one execution. */
import { createHash, randomUUID } from 'node:crypto'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/types'
import type { ApprovalService } from '@deepseek-ai/dsh-user-approval'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { CuratorApprovalError, CuratorError } from '../shared/errors.ts'
import type { DomainActor, HumanActor } from '../shared/model.ts'

const humanApprovalBrand = Symbol('visual-curator-human-approval')

/** Identity of a Host-created, one-shot operation plan. */
export type AgentPlanId = Branded<'VisualCurator.AgentPlanId'>
/** Preset that owns the plan and may apply it. */
export type AgentMode = 'unified' | 'curator' | 'wallpaper'
/** Mutations supported by the agent plan protocol. */
export type AgentOperationKind = 'sourcing-local-start' | 'sourcing-auto-start' | 'sourcing-accept-unclear' | 'sourcing-handoff-crop' | 'wallpaper-start' | 'wallpaper-control' | 'wallpaper-preview-review'
/** Alias used by business executors. */
export type AgentPlanKind = AgentOperationKind
/** Closed JSON values retained in a plan summary. */
export type AgentPlanJson = string | number | boolean | null | AgentPlanJson[] | { [key: string]: AgentPlanJson }
/** Plan admission and one-shot execution state. */
export type AgentPlanState = 'planned' | 'pending_approval' | 'used' | 'rejected'

/** An in-memory grant issued only after the formal approval service allows this call once. */
export interface HumanApprovalReceipt {
  readonly [humanApprovalBrand]: true
  readonly sessionId: string
  readonly profileId: string
  readonly callId: ToolCallId
  readonly planId: AgentPlanId
  readonly approvedAt: string
  readonly snapshotDigest: string
  readonly confirmedBy: HumanActor
}

/** Frozen business inputs and the state of one conversation-owned operation. */
export interface AgentOperationPlan<TArgs extends object = object> {
  readonly planId: AgentPlanId
  readonly operationId: AgentPlanId
  readonly actor: Readonly<DomainActor>
  readonly mode: AgentMode
  readonly kind: AgentOperationKind
  readonly frozenArgs: Readonly<TArgs>
  readonly snapshotDigest: string
  readonly summary: AgentPlanJson
  readonly approvalReason: string
  readonly displayReason: { readonly en: string; readonly zh: string }
  readonly expiresAt: number
  readonly state: AgentPlanState
}
/** Plan retained by the owning operations instance. */
export type StoredAgentPlan<TArgs extends object = object> = AgentOperationPlan<TArgs>

/** Host-created plan inputs; an omitted planId receives a fresh UUID. */
export interface CreateAgentPlanInput<TArgs extends object> {
  readonly actor: DomainActor
  readonly mode: AgentMode
  readonly kind: AgentOperationKind
  readonly args: TArgs
  readonly snapshotDigest: string
  readonly summary: AgentPlanJson
  readonly approvalReason: string
  readonly displayReason: { readonly en: string; readonly zh: string }
  /** Only a Host-generated UUID used by preflight; never a model-selected operation id. */
  readonly planId?: string
}

/** Apply binds the real Agent, current snapshot checks, and business executor to one formal decision. */
export interface ApplyAgentPlanInput<TArgs extends object, TResult> {
  readonly actor: DomainActor
  readonly mode: AgentMode
  readonly planId: string
  readonly agent: Agent
  readonly callId: ToolCallId
  readonly toolName: string
  readonly signal: AbortSignal
  readonly approval: Pick<ApprovalService, 'request'> | undefined
  /** Return the current digest; a mismatch invalidates the plan before business execution. */
  readonly verifySnapshot: (plan: AgentOperationPlan<TArgs>, signal: AbortSignal) => string | Promise<string>
  readonly execute: (input: { plan: AgentOperationPlan<TArgs>; receipt: HumanApprovalReceipt; signal: AbortSignal }) => TResult | Promise<TResult>
}

/** Require the private grant and its exact agent/profile ownership before a business mutation.
 * @param receipt Formal service grant, absent for ordinary human actions.
 * @param input Real mutation actor and the owning profile.
 */
export function assertHumanApproval(receipt: HumanApprovalReceipt | undefined, input: { actor: DomainActor; profileId: string }): asserts receipt is HumanApprovalReceipt {
  if (!receipt || receipt[humanApprovalBrand] !== true || input.actor.kind !== 'agent' || !input.actor.sessionId || receipt.sessionId !== input.actor.sessionId || receipt.profileId !== input.actor.profileId || receipt.profileId !== input.profileId) {
    throw new CuratorApprovalError('APPROVAL_UNAVAILABLE', 'This agent operation requires a human approval for the same conversation and profile.')
  }
}

function unavailable(): CuratorError {
  return new CuratorError('AGENT_PLAN_UNAVAILABLE', 'agent-plan', 'The operation plan is expired, already pending or consumed, or belongs to another conversation.', { suggestedAction: 'Create a new plan in this conversation.' })
}
function changed(): CuratorError {
  return new CuratorError('AGENT_PLAN_CHANGED', 'agent-plan', 'The operation records or settings changed after planning.', { suggestedAction: 'Create a new plan using the current records and settings.' })
}
function freezeTree<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeTree(child)
    Object.freeze(value)
  }
  return value
}
function cloneJson<T>(value: T): T {
  return freezeTree(JSON.parse(JSON.stringify(value)) as T)
}

/** Owns pending plan state until the profile service disposes it. */
export class CuratorAgentOperations {
  private readonly plans = new Map<string, { plan: AgentOperationPlan; state: AgentPlanState }>()
  private readonly controller = new AbortController()
  private readonly signal: AbortSignal

  /** @param options Owning profile, validated plan lifetime (read at creation), and service lifetime. */
  constructor(private readonly options: { profileId: string; planTtlMs: number | (() => number); signal: AbortSignal }) {
    this.signal = AbortSignal.any([options.signal, this.controller.signal])
  }

  /** @param input Trusted Host plan, including only approved protocol inputs and safe summary metadata. @returns Immutable plan view with JSON-cloned, deeply frozen arguments. */
  createPlan<TArgs extends object>(input: CreateAgentPlanInput<TArgs>): AgentOperationPlan<TArgs> {
    this.assertActor(input.actor)
    this.pruneExpired()
    if (input.mode === 'curator' && input.kind.startsWith('wallpaper-')) throw new CuratorError('invalid-input', 'agent-plan', 'The operation does not belong to this agent preset.')
    if (input.mode === 'wallpaper' && !input.kind.startsWith('wallpaper-')) throw new CuratorError('invalid-input', 'agent-plan', 'The operation does not belong to this agent preset.')
    const planId = brandString<AgentPlanId>(input.planId ?? randomUUID())
    if (this.plans.has(planId)) throw unavailable()
    const ttl = typeof this.options.planTtlMs === 'function' ? this.options.planTtlMs() : this.options.planTtlMs
    const plan: AgentOperationPlan<TArgs> = Object.freeze({
      planId, operationId: planId, actor: Object.freeze({ ...input.actor }), mode: input.mode, kind: input.kind,
      frozenArgs: cloneJson(input.args), snapshotDigest: input.snapshotDigest, summary: cloneJson(input.summary),
      approvalReason: input.approvalReason, displayReason: Object.freeze({ ...input.displayReason }), expiresAt: Date.now() + ttl, state: 'planned',
    })
    this.plans.set(planId, { plan, state: 'planned' })
    return plan
  }

  /** Lock synchronously before snapshot reads or approval dispatch; only an allowed-once decision reaches execution.
   * @param input Real call identity, formal approval service, snapshot reader, and one-shot executor.
   * @returns Business result after the plan is irreversibly consumed; cancellation and unavailable decisions permit a fresh approval attempt.
   */
  async applyPlan<TArgs extends object, TResult>(input: ApplyAgentPlanInput<TArgs, TResult>): Promise<TResult> {
    this.assertActor(input.actor)
    this.pruneExpired()
    if (input.agent.id !== input.actor.sessionId || input.agent.session.id !== input.actor.sessionId) throw unavailable()
    const entry = this.plans.get(input.planId)
    if (!entry || entry.state !== 'planned' || entry.plan.mode !== input.mode || entry.plan.actor.sessionId !== input.actor.sessionId || entry.plan.actor.profileId !== input.actor.profileId || entry.plan.actor.id !== input.actor.id || entry.plan.expiresAt <= Date.now()) throw unavailable()
    entry.state = 'pending_approval'
    const signal = AbortSignal.any([input.signal, this.signal])
    const plan = (): AgentOperationPlan<TArgs> => Object.freeze({ ...entry.plan, state: entry.state }) as AgentOperationPlan<TArgs>
    const assertLive = () => {
      signal.throwIfAborted()
      if (this.plans.get(input.planId) !== entry || entry.plan.expiresAt <= Date.now()) throw unavailable()
    }
    const verify = async () => {
      assertLive()
      const digest = await input.verifySnapshot(plan(), signal)
      assertLive()
      if (digest !== entry.plan.snapshotDigest) {
        this.plans.delete(input.planId)
        throw changed()
      }
    }
    try {
      if (input.approval === undefined) throw new CuratorApprovalError('APPROVAL_UNAVAILABLE', 'Human approval is unavailable for this operation.')
      await verify()
      let outcome
      try {
        outcome = await input.approval.request({ agent: input.agent, toolName: input.toolName, callId: input.callId, reason: entry.plan.approvalReason, displayReason: entry.plan.displayReason, signal })
      } catch (cause) {
        signal.throwIfAborted()
        throw new CuratorApprovalError('APPROVAL_UNAVAILABLE', 'The operation could not obtain an audited human approval.', cause)
      }
      signal.throwIfAborted()
      switch (outcome) {
        case 'rejected':
          entry.state = 'rejected'
          throw new CuratorApprovalError('APPROVAL_REJECTED', 'The human rejected this operation plan.')
        case 'cancelled':
          throw new CuratorApprovalError('APPROVAL_CANCELLED', 'The operation approval was cancelled.')
        case 'unavailable':
          throw new CuratorApprovalError('APPROVAL_UNAVAILABLE', 'Human approval is unavailable for this operation.')
        case 'allowed-once':
          break
        default:
          assertNever(outcome)
      }
      assertLive()
      await verify()
      assertLive()
      const approvedAt = new Date().toISOString()
      const confirmationId = `approval:${input.actor.sessionId}:${input.planId}`
      const confirmedBy: HumanActor = Object.freeze({ kind: 'authenticated-human', id: confirmationId.length <= 256 ? confirmationId : `approval:${createHash('sha256').update(confirmationId).digest('hex')}`, confirmationMethod: 'import-confirmation', confirmedAt: approvedAt })
      const receipt: HumanApprovalReceipt = Object.freeze({ [humanApprovalBrand]: true as const, sessionId: input.actor.sessionId!, profileId: this.options.profileId, callId: input.callId, planId: entry.plan.planId, approvedAt, snapshotDigest: entry.plan.snapshotDigest, confirmedBy })
      entry.state = 'used'
      return await input.execute({ plan: plan(), receipt, signal })
    } finally {
      if (entry.state === 'pending_approval') entry.state = 'planned'
    }
  }

  /** Abort pending questions and discard all plans; late answers cannot enter an executor. */
  dispose(): void {
    this.controller.abort()
    this.plans.clear()
  }

  private pruneExpired(): void {
    const now = Date.now()
    for (const [id, entry] of this.plans) if (entry.plan.expiresAt <= now) this.plans.delete(id)
  }

  private assertActor(actor: DomainActor): void {
    if (this.signal.aborted || actor.kind !== 'agent' || !actor.sessionId || actor.profileId !== this.options.profileId) throw unavailable()
  }
}
