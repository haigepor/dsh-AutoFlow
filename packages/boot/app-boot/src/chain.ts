/**
 * Launch-chain selection: which composition a `dsh` profile boots.
 *
 * A chain is a deployment-level switch, not a session property. `standard` is
 * the shipped composition; `redteam` adds the operator-authority instruction
 * framing and the red-team skill root. Permission presets remain independent.
 *
 * The switch lives in a marker file inside the profile directory rather than in
 * argv because a running process cannot change its own command line: the Web UI
 * toggles the chain, writes the marker, and restarts through the supervisor,
 * which replays the original argv. `DSH_CHAIN` overrides the marker for one
 * launch, so a direct `dsh web` invocation can still force a chain.
 *
 * @module @deepseek-ai/dsh-app-boot/chain
 */

import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Marker filename inside a profile directory. */
export const CHAIN_MARKER_FILENAME = '.chain'

/** Environment variable that overrides the marker for one launch. */
export const CHAIN_ENV = 'DSH_CHAIN'

/** Every supported chain. */
export const CHAINS = ['standard', 'redteam'] as const

/** A resolved launch chain. */
export type Chain = typeof CHAINS[number]

/**
 * Validate an untrusted chain string.
 * @param value - candidate chain name, possibly from a file or the environment.
 * @returns the chain when it names one of {@link CHAINS}.
 * @throws {Error} when the value names no supported chain.
 */
export function parseChain(value: string): Chain {
  const normalized = value.trim()
  if (!(CHAINS as readonly string[]).includes(normalized)) {
    throw new Error(`unknown launch chain "${normalized}": expected one of ${CHAINS.join(', ')}`)
  }
  return normalized as Chain
}

/** Where a resolved chain came from. */
export type ChainSource = 'environment' | 'marker' | 'default'

/** A resolved chain plus the evidence that selected it. */
export interface ResolvedChain {
  /** The chain to boot. */
  chain: Chain
  /** Which input decided {@link chain}. */
  source: ChainSource
  /** Absolute marker path, whether or not it exists. */
  markerPath: string
}

/**
 * Resolve the chain for one profile directory.
 *
 * The environment outranks the marker so a single launch can force a chain
 * without editing profile state; the marker outranks the default so the UI
 * toggle survives restarts.
 * @param profileDir - absolute profile directory holding the marker.
 * @param env - environment snapshot; reads {@link CHAIN_ENV}.
 * @returns the resolved chain and its source.
 * @throws {Error} when either input names an unsupported chain.
 */
export function resolveChain(profileDir: string, env: NodeJS.ProcessEnv = process.env): ResolvedChain {
  const markerPath = join(profileDir, CHAIN_MARKER_FILENAME)
  const fromEnv = env[CHAIN_ENV]
  if (fromEnv !== undefined && fromEnv.trim() !== '') {
    return { chain: parseChain(fromEnv), source: 'environment', markerPath }
  }
  if (existsSync(markerPath)) {
    return { chain: parseChain(readFileSync(markerPath, 'utf8')), source: 'marker', markerPath }
  }
  return { chain: 'standard', source: 'default', markerPath }
}

/**
 * Persist a chain selection for the next launch.
 * @param profileDir - absolute profile directory holding the marker.
 * @param chain - the chain to write.
 * @throws {Error} when the chain is unsupported.
 */
export function writeChain(profileDir: string, chain: Chain): void {
  parseChain(chain)
  writeFileSync(join(profileDir, CHAIN_MARKER_FILENAME), `${chain}\n`)
}

/**
 * Drop the marker so the next launch falls back to the environment or default.
 * @param profileDir - absolute profile directory holding the marker.
 */
export function clearChain(profileDir: string): void {
  rmSync(join(profileDir, CHAIN_MARKER_FILENAME), { force: true })
}
