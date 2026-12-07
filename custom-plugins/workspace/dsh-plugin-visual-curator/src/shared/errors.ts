import * as z from 'zod'
import { HarnessError } from '@deepseek-ai/dsh-error'

/** Storage diagnostics omit paths, serialized records and upstream messages. */
export const storageFailureSchema = z.strictObject({ operation: z.enum(['record', 'manifest']), code: z.string().max(64), attempts: z.number().int().positive(), disposition: z.enum(['retryable', 'restart-required', 'blocked']) })

/** Safe failure fields preserved between saved Runs, pipeline items and workbench responses. */
export const curatorFailureSchema = z.strictObject({ code: z.string(), stage: z.string(), retryable: z.boolean(), safeMessage: z.string(), suggestedAction: z.string(), storage: storageFailureSchema.optional() })

/** Stable business failures; callers localize codes and never parse upstream text. */
export type CuratorErrorCode = 'source-framing-conflict' | 'invalid-input' | 'image-resolution-insufficient' | 'constraint-conflict' | 'revision-conflict' | 'operation-conflict' | 'reference-unavailable' | 'configuration-required' | 'capability-unavailable' | 'source-protocol-error' | 'source-continuation-invalid' | 'vision-invalid-output' | 'budget-exhausted' | 'storage-commit-failed' | 'cancelled' | 'owner-denied' | 'writer-occupied' | 'SOURCING_RUN_LIMIT' | 'RESULT_TOO_LARGE' | 'AGENT_PLAN_UNAVAILABLE' | 'AGENT_PLAN_CHANGED' | 'APPROVAL_REJECTED' | 'APPROVAL_CANCELLED' | 'APPROVAL_UNAVAILABLE'

/** A failure whose safe fields may cross the Host/Client interface. */
export class CuratorError extends HarnessError {
  readonly retryable: boolean
  readonly safeMessage: string
  readonly suggestedAction: string
  /** @param code Stable identity. @param stage Owning operation. @param safeMessage Safe diagnostic. @param options Recovery information and private cause. */
  constructor(override readonly code: CuratorErrorCode, readonly stage: string, safeMessage: string, options: { retryable?: boolean; suggestedAction?: string; cause?: unknown; attemptId?: string; storage?: z.infer<typeof storageFailureSchema> } = {}) {
    super(safeMessage, code, { cause: options.cause })
    this.name = 'CuratorError'
    this.retryable = options.retryable ?? false
    this.safeMessage = safeMessage
    this.suggestedAction = options.suggestedAction ?? 'Review the operation and retry with current records.'
    this.attemptId = options.attemptId
    this.storage = options.storage
  }
  readonly attemptId: string | undefined
  readonly storage: z.infer<typeof storageFailureSchema> | undefined
}

/** Approval outcomes retain the tool registry's machine-readable approval classification. */
export class CuratorApprovalError extends CuratorError {
  /** @param code Closed non-grant outcome. @param safeMessage Safe explanation of the withdrawn or denied operation. @param cause Private approval-service failure, when available. */
  constructor(code: 'APPROVAL_REJECTED' | 'APPROVAL_CANCELLED' | 'APPROVAL_UNAVAILABLE', safeMessage: string, cause?: unknown) {
    super(code, 'agent-approval', safeMessage, { retryable: code !== 'APPROVAL_REJECTED', cause })
    this.name = 'ApprovalError'
  }
}
