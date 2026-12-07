/** Profile image storage accounting excludes task and credential metadata from the public view. */
import * as z from 'zod'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'

/** A cleanup preview identifies the exact filesystem inventory and retained image references. */
export const imageStorageUsageSchema = z.strictObject({
  revision: z.string(), usedBytes: z.number().int().nonnegative(), limitBytes: z.number().int().positive(),
  retainedBytes: z.number().int().nonnegative(), reclaimableBytes: z.number().int().nonnegative(), reclaimableFiles: z.number().int().nonnegative(),
  cleanupAllowed: z.boolean(), freedBytes: z.number().int().nonnegative().optional(), freedFiles: z.number().int().nonnegative().optional(),
})
/** Profile-local identity of a human-authorized directory migration. */
export type ImageStorageMigrationId = Branded<'VisualCurator.StorageMigrationId'>
/** Parser for authenticated migration identities. */
export const imageStorageMigrationIdSchema = z.string().uuid().transform(value => brandString<ImageStorageMigrationId>(value))
/** Background progress contains no image records or credentials. */
export const imageStorageMigrationSchema = z.strictObject({
  id: imageStorageMigrationIdSchema,
  status: z.enum(['running', 'completed', 'interrupted', 'failed', 'blocked']),
  phase: z.enum(['preparing', 'copying', 'verifying', 'removing-source']),
  sourceDirectory: z.string(), targetDirectory: z.string(),
  totalBytes: z.number().int().nonnegative(), totalFiles: z.number().int().nonnegative(),
  missingFiles: z.number().int().nonnegative().optional(),
  copiedBytes: z.number().int().nonnegative(), copiedFiles: z.number().int().nonnegative(),
  verifiedBytes: z.number().int().nonnegative(), verifiedFiles: z.number().int().nonnegative(),
  removedBytes: z.number().int().nonnegative(), removedFiles: z.number().int().nonnegative(),
  errorCode: z.string().optional(),
})
/** Image location and migration state are independent of frozen task settings. */
export const imageStorageViewSchema = imageStorageUsageSchema.extend({ directory: z.string(), migration: imageStorageMigrationSchema.optional() })
/** Safe, aggregate-only storage accounting for the management dialog. */
export type ImageStorageView = z.infer<typeof imageStorageViewSchema>
/** A completed cleanup always acknowledges the exact removed file count and byte total. */
export const imageStorageCleanedSchema = imageStorageViewSchema.required({ freedBytes: true, freedFiles: true })

/** Profile-owned image file identity; callers never supply filesystem paths. */
export const imageStorageFileIdSchema = z.string().regex(/^[a-f0-9]{64}$/).transform(value => brandString<Branded<'VisualCurator.ImageStorageFileId'>>(value))
/** Validated profile-local saved-image identity. */
export type ImageStorageFileId = z.infer<typeof imageStorageFileIdSchema>
/** Explicit image removal requires a fresh inventory and a second confirmation. */
export const imageStorageDeleteSchema = z.strictObject({ revision: z.string().min(1), confirm: z.literal(true), confirmation: z.literal('DELETE'), ids: z.array(imageStorageFileIdSchema).min(1).optional(), all: z.literal(true).optional(), excludeIds: z.array(imageStorageFileIdSchema).optional() }).refine(value => (value.all === true) !== (value.ids !== undefined) && (value.excludeIds === undefined || value.all === true), 'Choose selected files or all files; exclusions require all files.')
/** A human-visible image-file inventory and the effects of clearing it. */
export const imageStorageCatalogSchema = z.strictObject({
  revision: z.string(), total: z.number().int().nonnegative(), offset: z.number().int().nonnegative(),
  totals: z.object({ bytes: z.number().nonnegative(), originals: z.number().int().nonnegative(), passed: z.number().int().nonnegative(), tasks: z.number().int().nonnegative() }),
  items: z.array(z.object({ id: imageStorageFileIdSchema, bytes: z.number().int().positive(), name: z.string(), kind: z.string(), imageVersionId: z.string().optional(), original: z.boolean(), passed: z.boolean(), tasks: z.number().int().nonnegative() })),
})
export type ImageStorageCatalog = z.infer<typeof imageStorageCatalogSchema>
