/** Curated MCP server directory presets and Official MCP Registry client for the Marketplace MCP tab. */
import type { McpServerDraft } from '../types.ts'
import type { McpLocaleKey } from './locales.ts'

/** High-level category used to filter curated MCP servers in the Marketplace tab. */
export type McpCatalogCategory = 'dev' | 'productivity' | 'design' | 'data'

/** Authentication requirement presented as a concise card badge. */
export type McpAuthMode = 'none' | 'oauth' | 'key'

/** One curated MCP server entry displayed in the Marketplace MCP catalog. */
export interface McpCatalogEntry {
  /** Default server name written to MCP configuration when installed. */
  readonly id: string
  /** Display title rendered on the card. */
  readonly title: string
  /** Maintainer or upstream provider label shown next to the MCP tag. */
  readonly vendor: string
  /** Compact monogram fallback. */
  readonly badge: string
  /** Accent hex color for the icon container tint. */
  readonly accent: string
  /** Category filter bucket. */
  readonly category: McpCatalogCategory
  /** Authentication model shown on the card. */
  readonly authMode: McpAuthMode
  /** Locale key describing what tools this MCP server provides. */
  readonly descriptionKey: McpLocaleKey
  /** True when the server needs no secret token or manual argument before first launch. */
  readonly quickInstall: boolean
  /** Transport mode used by the preset. */
  readonly transport: 'stdio' | 'streamable-http'
  /** Command for stdio presets. */
  readonly command?: string
  /** Arguments for stdio presets. */
  readonly args?: readonly string[]
  /** Endpoint URL for streamable-http presets. */
  readonly url?: string
  /** Pre-populated environment variable keys for user configuration. */
  readonly envKeys?: readonly string[]
}

/** Curated official and community MCP server presets. */
export const MCP_MARKET_CATALOG: readonly McpCatalogEntry[] = [
  {
    id: 'github',
    title: 'GitHub',
    vendor: 'github',
    badge: 'GH',
    accent: '#64748b',
    category: 'dev',
    authMode: 'key',
    descriptionKey: 'catalog.github',
    quickInstall: false,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    envKeys: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
  },
  {
    id: 'playwright',
    title: 'Playwright',
    vendor: 'microsoft',
    badge: 'PW',
    accent: '#2ead33',
    category: 'dev',
    authMode: 'none',
    descriptionKey: 'catalog.playwright',
    quickInstall: true,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
  },
  {
    id: 'context7',
    title: 'Context7',
    vendor: 'upstash',
    badge: 'C7',
    accent: '#10b981',
    category: 'dev',
    authMode: 'none',
    descriptionKey: 'catalog.context7',
    quickInstall: true,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp@latest'],
  },
  {
    id: 'figma',
    title: 'Figma MCP',
    vendor: 'figma',
    badge: 'FG',
    accent: '#a259ff',
    category: 'design',
    authMode: 'oauth',
    descriptionKey: 'catalog.figma',
    quickInstall: false,
    transport: 'streamable-http',
    url: 'https://mcp.figma.com/mcp',
  },
  {
    id: 'notion',
    title: 'Notion',
    vendor: 'notion.com',
    badge: 'N',
    accent: '#64748b',
    category: 'productivity',
    authMode: 'oauth',
    descriptionKey: 'catalog.notion',
    quickInstall: false,
    transport: 'streamable-http',
    url: 'https://mcp.notion.com/mcp',
  },
  {
    id: 'linear',
    title: 'Linear',
    vendor: 'linear.app',
    badge: 'LN',
    accent: '#5e6ad2',
    category: 'productivity',
    authMode: 'oauth',
    descriptionKey: 'catalog.linear',
    quickInstall: false,
    transport: 'streamable-http',
    url: 'https://mcp.linear.app/mcp',
  },
  {
    id: 'sentry',
    title: 'Sentry',
    vendor: 'getsentry',
    badge: 'SN',
    accent: '#7c69ef',
    category: 'dev',
    authMode: 'oauth',
    descriptionKey: 'catalog.sentry',
    quickInstall: false,
    transport: 'streamable-http',
    url: 'https://mcp.sentry.dev/mcp',
  },
  {
    id: 'stripe',
    title: 'Stripe',
    vendor: 'stripe',
    badge: 'ST',
    accent: '#635bff',
    category: 'dev',
    authMode: 'key',
    descriptionKey: 'catalog.stripe',
    quickInstall: false,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@stripe/mcp'],
    envKeys: ['STRIPE_SECRET_KEY'],
  },
  {
    id: 'supabase',
    title: 'Supabase',
    vendor: 'supabase',
    badge: 'SB',
    accent: '#3ecf8e',
    category: 'data',
    authMode: 'key',
    descriptionKey: 'catalog.supabase',
    quickInstall: false,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@supabase/mcp-server-supabase@latest'],
    envKeys: ['SUPABASE_ACCESS_TOKEN'],
  },
  {
    id: 'postgres',
    title: 'PostgreSQL',
    vendor: 'modelcontextprotocol',
    badge: 'PG',
    accent: '#38bdf8',
    category: 'data',
    authMode: 'key',
    descriptionKey: 'catalog.postgres',
    quickInstall: false,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-postgres', 'postgresql://localhost/mydb'],
  },
  {
    id: 'brave-search',
    title: 'Brave Search',
    vendor: 'brave',
    badge: 'BS',
    accent: '#fb542b',
    category: 'productivity',
    authMode: 'key',
    descriptionKey: 'catalog.braveSearch',
    quickInstall: false,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-brave-search'],
    envKeys: ['BRAVE_API_KEY'],
  },
  {
    id: 'memory',
    title: 'Knowledge Memory',
    vendor: 'modelcontextprotocol',
    badge: 'KM',
    accent: '#8b5cf6',
    category: 'data',
    authMode: 'none',
    descriptionKey: 'catalog.memory',
    quickInstall: true,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
  },
  {
    id: 'sequential-thinking',
    title: 'Sequential Thinking',
    vendor: 'modelcontextprotocol',
    badge: 'ST',
    accent: '#0ea5e9',
    category: 'productivity',
    authMode: 'none',
    descriptionKey: 'catalog.sequentialThinking',
    quickInstall: true,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sequential-thinking'],
  },
  {
    id: 'filesystem',
    title: 'Filesystem',
    vendor: 'modelcontextprotocol',
    badge: 'FS',
    accent: '#f59e0b',
    category: 'dev',
    authMode: 'none',
    descriptionKey: 'catalog.filesystem',
    quickInstall: false,
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
  },
]

/**
 * Format a compact command or URL preview shown in the MCP card footer.
 * @param entry - curated catalog entry.
 * @returns single-line monospace preview string.
 */
export function catalogEndpointPreview(entry: McpCatalogEntry): string {
  if (entry.transport === 'streamable-http' && entry.url) return entry.url
  const parts = [entry.command, ...(entry.args ?? []).filter(arg => arg !== '-y')].filter(Boolean)
  return parts.join(' ')
}

/**
 * Build a complete {@link McpServerDraft} from a curated catalog entry and host defaults.
 * @param entry - curated catalog entry selected by the user.
 * @param defaults - host-provided default timeout and reconnect values.
 * @returns a draft ready for direct creation or pre-filled editing.
 */
export function buildCatalogDraft(entry: McpCatalogEntry, defaults: McpServerDraft): McpServerDraft {
  const env: Record<string, string | null> = {}
  for (const key of entry.envKeys ?? []) env[key] = ''
  return {
    ...defaults,
    serverName: entry.id,
    transport: entry.transport,
    command: entry.command ?? '',
    args: entry.args ? [...entry.args] : [],
    cwd: '',
    url: entry.url ?? '',
    env,
    headers: {},
  }
}

/** One normalized server entry returned from the Official MCP Registry (`registry.modelcontextprotocol.io`). */
export interface OfficialRegistryServer {
  readonly id: string
  readonly title: string
  readonly namespace: string
  readonly description: string
  readonly version: string
  readonly transport: 'stdio' | 'streamable-http'
  readonly command?: string
  readonly args?: readonly string[]
  readonly url?: string
  readonly envKeys: readonly string[]
  readonly preview: string
}

const OFFICIAL_MCP_REGISTRY_API = 'https://registry.modelcontextprotocol.io/v0.1/servers'

function sanitizeServerName(raw: string): string {
  const leaf = raw.includes('/') ? raw.slice(raw.lastIndexOf('/') + 1) : raw
  const cleaned = leaf.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  return cleaned || 'mcp-server'
}

function asObject(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function parseRegistryEntry(raw: unknown): OfficialRegistryServer | undefined {
  const wrapper = asObject(raw)
  const server = asObject(wrapper?.server)
  if (server === undefined) return undefined
  const name = asString(server.name)
  if (!name) return undefined
  const slash = name.indexOf('/')
  const namespace = slash > 0 ? name.slice(0, slash) : name
  const title = asString(server.title) || (slash > 0 ? name.slice(slash + 1) : name)
  const description = asString(server.description)
  const version = asString(server.version)

  const remotes = Array.isArray(server.remotes) ? server.remotes : []
  for (const item of remotes) {
    const remote = asObject(item)
    const url = asString(remote?.url)
    if (url.startsWith('http://') || url.startsWith('https://')) {
      return {
        id: sanitizeServerName(name),
        title,
        namespace,
        description,
        version,
        transport: 'streamable-http',
        url,
        envKeys: [],
        preview: url,
      }
    }
  }

  const packages = Array.isArray(server.packages) ? server.packages : []
  for (const item of packages) {
    const pkg = asObject(item)
    const registryType = asString(pkg?.registryType || pkg?.registry_type).toLowerCase()
    const identifier = asString(pkg?.identifier || pkg?.name)
    if (!identifier) continue
    const envVars = Array.isArray(pkg?.environmentVariables) ? pkg.environmentVariables : []
    const envKeys = envVars
      .map(entry => asString(asObject(entry)?.name))
      .filter(Boolean)
    if (registryType === 'npm') {
      const args = ['-y', identifier]
      return {
        id: sanitizeServerName(name),
        title,
        namespace,
        description,
        version,
        transport: 'stdio',
        command: 'npx',
        args,
        envKeys,
        preview: `npx ${identifier}`,
      }
    }
    if (registryType === 'pypi') {
      const args = [identifier]
      return {
        id: sanitizeServerName(name),
        title,
        namespace,
        description,
        version,
        transport: 'stdio',
        command: 'uvx',
        args,
        envKeys,
        preview: `uvx ${identifier}`,
      }
    }
  }

  return undefined
}

/**
 * Search or list servers directly from the Official MCP Registry REST API (`CORS: *`).
 * @param query - optional search keyword (official API requires at least 3 characters for `?search=`).
 * @param signal - abort signal for request cancellation.
 * @returns deduplicated list of installable MCP servers.
 */
export async function searchOfficialMcpRegistry(query: string, signal?: AbortSignal): Promise<OfficialRegistryServer[]> {
  const url = new URL(OFFICIAL_MCP_REGISTRY_API)
  url.searchParams.set('limit', '30')
  const trimmed = query.trim()
  if (trimmed.length >= 3) url.searchParams.set('search', trimmed)
  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
    ...signal === undefined ? {} : { signal },
  })
  if (!response.ok) throw new Error(`MCP Registry HTTP ${String(response.status)}`)
  const payload = asObject(await response.json())
  const rows = Array.isArray(payload?.servers) ? payload.servers : []
  const seen = new Set<string>()
  const result: OfficialRegistryServer[] = []
  for (const row of rows) {
    const parsed = parseRegistryEntry(row)
    if (parsed === undefined) continue
    const key = `${parsed.namespace}/${parsed.id}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(parsed)
    if (result.length >= 24) break
  }
  return result
}

/**
 * Build a pre-filled {@link McpServerDraft} from an Official MCP Registry entry.
 * @param item - registry server entry.
 * @param defaults - host-provided default timeouts and reconnect policy.
 * @returns a draft ready to open in {@link McpEditor}.
 */
export function buildRegistryDraft(item: OfficialRegistryServer, defaults: McpServerDraft): McpServerDraft {
  const env: Record<string, string | null> = {}
  for (const key of item.envKeys) env[key] = ''
  return {
    ...defaults,
    serverName: item.id,
    transport: item.transport,
    command: item.command ?? '',
    args: item.args ? [...item.args] : [],
    cwd: '',
    url: item.url ?? '',
    env,
    headers: {},
  }
}
