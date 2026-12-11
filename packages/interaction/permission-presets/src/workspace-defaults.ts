/**
 * Durable permission defaults keyed by Workspace. The record survives Host
 * restarts and never carries a current-session-only value such as `auto`.
 */

import type { Context } from '@deepseek-ai/cordis'
import {
  defineDomain, domainTable, type Domain, type DomainFacility, type KvTable,
} from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-workspace'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { z } from 'zod'

/** Stored permission default of one Workspace. */
const workspaceDefaultRecord = z.object({
  /** A configured preset key; `auto` and `custom` are never stored. */
  preset: z.string().min(1),
}).strict()

type WorkspaceDefaultRecord = z.infer<typeof workspaceDefaultRecord>

/**
 * One durable default per Workspace. The table key is the Workspace identity,
 * not its path, so deleting and recreating a Workspace starts a new record.
 */
export const permissionPresetsDomain = defineDomain({
  name: 'permission_presets',
  version: 1,
  tables: {
    workspace_defaults: domainTable<WorkspaceId, WorkspaceDefaultRecord>(workspaceDefaultRecord),
  },
})

/**
 * In-memory authority over the durable Workspace defaults. Reads stay
 * synchronous for Agent creation; writes update memory first and persist in
 * the background so a permission switch is not delayed by storage.
 */
export class WorkspacePermissionDefaults {
  private readonly presets = new Map<WorkspaceId, string>()
  private table: KvTable<WorkspaceId, WorkspaceDefaultRecord> | undefined
  private opening: Promise<void> | undefined
  private awaitingWorkspace = false
  private disposed = false

  /** @param ctx - Host context whose optional `storageDomain` owns persistence. */
  constructor(private readonly ctx: Context) {}

  /**
   * Load the durable records. Without a composed storage domain the instance
   * keeps process-local values, which keeps custom compositions working.
   * @returns resolution after the table is available for synchronous reads.
   */
  async open(): Promise<void> {
    if (this.table !== undefined || this.disposed) return
    const storage = this.ctx.get('storageDomain')
    if (storage === undefined) {
      // The Web composition mounts Workspace after this base package; its
      // arrival proves storage is active even when this activation ran first.
      if (this.awaitingWorkspace) return
      this.awaitingWorkspace = true
      this.ctx.inject(['workspaceRegistry'], () => {
        void this.open().catch((error: unknown) => {
          this.ctx.logger.warn(
            `permission: workspace defaults storage became available but could not open: ${error instanceof Error ? error.message : String(error)}`,
          )
        })
      })
      return
    }
    await this.openFrom(storage)
  }

  /**
   * Ensure an open table when storage is available at a later Session
   * publication. Agent creation may wait here; a composition without storage
   * resolves immediately and keeps the process-local map.
   * @returns resolution after an available table is loaded.
   */
  async ensureOpen(): Promise<void> {
    if (this.table !== undefined || this.disposed) return
    const storage = this.ctx.get('storageDomain')
    if (storage !== undefined) await this.openFrom(storage)
  }

  /** De-duplicate concurrent open attempts across activation and late arrival. */
  private async openFrom(storage: DomainFacility): Promise<void> {
    this.opening ??= this.load(storage)
    try {
      await this.opening
    } finally {
      this.opening = undefined
    }
  }

  /** Open and load one storage domain into the synchronous view. */
  private async load(storage: DomainFacility): Promise<void> {
    const domain: Domain<typeof permissionPresetsDomain> = await storage.open(permissionPresetsDomain)
    try {
      const table = domain.table('workspace_defaults')
      for (const [workspaceId, record] of table.entries()) {
        this.presets.set(workspaceId, record.preset)
      }
      this.table = table
      this.ctx.effect(() => () => domain.close(), 'permissionPresets: workspace defaults domain')
    } catch (error: unknown) {
      this.table = undefined
      await domain.close()
      throw error
    }
  }

  /**
   * Read one Workspace's recorded default.
   * @param workspaceId - Workspace identity.
   * @returns The stored preset key, or undefined when none is recorded.
   */
  get(workspaceId: WorkspaceId): string | undefined {
    return this.presets.get(workspaceId)
  }

  /**
   * Record one Workspace default. Memory changes synchronously; a storage
   * failure rolls the value back only while no later write has replaced it.
   * @param workspaceId - Workspace identity.
   * @param preset - Configured preset key selected by the user.
   */
  set(workspaceId: WorkspaceId, preset: string): void {
    if (this.disposed || this.presets.get(workspaceId) === preset) return
    const previous = this.presets.get(workspaceId)
    this.presets.set(workspaceId, preset)
    const table = this.table
    if (table === undefined) return
    void table.put(workspaceId, { preset }).catch((error: unknown) => {
      if (this.disposed || this.presets.get(workspaceId) !== preset) return
      if (previous === undefined) this.presets.delete(workspaceId)
      else this.presets.set(workspaceId, previous)
      this.ctx.logger.warn(
        `permission: workspace default "${preset}" was not saved; the in-memory value was rolled back: ${error instanceof Error ? error.message : String(error)}`,
      )
    })
  }

  /** Stop accepting writes and drop the process-local view. */
  dispose(): void {
    this.disposed = true
    this.presets.clear()
    this.table = undefined
  }
}
