/** Browser-facing configuration and authenticated operation payloads. */
import * as z from 'zod'
import { galleryAccountSchema } from '../shared/gallery.ts'

/** Serializable data sent through the Visual Curator routes. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
/** Named inputs for an authenticated operation. */
export type ActionArgs = Record<string, Json>

/** Path and readability reported by the desktop picker. */
export interface LocalPathFile { path: string; name: string; size: number; readable: boolean }

const positive = z.number().int().positive()
const duration = z.number().int().nonnegative()
const sourceViewSchema = z.object({
  provider: z.enum(['generic', 'unsplash']),
  unsplash: z.looseObject({
    accounts: z.array(galleryAccountSchema), defaultAccountId: z.string().nullable(),
    readRetryAttempts: duration.optional(), readRetryDelayMs: duration.optional(), previewConcurrency: positive.optional(),
    previewCache: z.object({ ttlMs: duration, maxEntries: positive, maxBytes: positive }).optional(),
    cache: z.object({ ttlMs: duration, maxPages: positive, maxBytes: positive }).optional(),
    login: z.looseObject({ pollIntervalMs: positive }),
  }),
})

/** Configuration reads publish a stable profile identity and never return credentials. */
export const configurationViewSchema = z.object({
  ownerScopeId: z.string().min(1), revision: z.string().min(1),
  sourceConfigured: z.boolean(), visionConfigured: z.boolean(),
  sourceCredentialConfigured: z.boolean(), visionCredentialConfigured: z.boolean(),
  imageSources: z.object({ apiKeys: z.array(z.object({ id: z.string(), label: z.string(), credentialRef: z.string(), configured: z.boolean() })) }),
  wallpaperImage: z.object({ imageProvider: z.string(), imageSourceId: z.string(), imageModel: z.string() }),
  source: sourceViewSchema,
  vision: z.object({
    backend: z.enum(['native', 'compatible']).optional(), useModelDefaults: z.boolean().optional(), provider: z.string().optional(),
    endpoint: z.string(), model: z.string(), credentialRef: z.string(), supportsMultipleImages: z.boolean(), supportsJson: z.boolean(),
    supportsStreaming: z.boolean().optional(), localOrigin: z.string(), vendorVersion: z.string().nullable(),
    reasoningEffort: z.enum(['none', 'low', 'medium', 'high', 'max']).nullable().optional(),
  }),
  limits: z.object({
    maxRetryAttempts: duration, requestTimeoutMs: positive, deadlineMs: positive, pollIntervalMs: positive,
    pageSize: positive, maxImportFiles: positive, maxImportBytes: positive, maxGalleryReferenceFiles: positive, maxClientRequestBytes: positive,
  }),
})

/** Validated workstation settings and visible capability status. */
export type ConfigurationView = z.infer<typeof configurationViewSchema>

/** Failures contain safe user guidance and never raw provider errors. */
export interface SafeFailure { code: string; stage: string; retryable: boolean; safeMessage: string; suggestedAction: string }

/** Runtime-validated operation envelope shared by the Client and Host. */
export interface ClientActionInput { operation: string; args: ActionArgs }
