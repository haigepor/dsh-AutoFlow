/** Keep upstream Sidebar routes inside the Host's browser authentication policy. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-client-connection'

/** Services required before the guard can be registered. */
export const inject = ['webServer', 'connection', 'connection:authentication']

/** Loader identity of the Web-owned Sidebar authentication adapter. */
export const name = 'better-sidebar-access'

/**
 * Guard Sidebar HTTP and WebSocket routes independently of optional plugin activation.
 * @param ctx - Web composition context carrying the shared authentication service.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => ctx.webServer.registerRequestGuard('/sidebar', (request) => {
    const admission = ctx.connection.admit(request)
    if ('rejection' in admission) return admission.rejection
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- other packages merge non-owner kinds into PrincipalMap.
    if (admission.peer.principal.kind !== 'owner') return 403
    return undefined
  }), 'Better Sidebar authentication')
}
