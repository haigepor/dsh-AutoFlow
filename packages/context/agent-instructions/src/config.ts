/**
 * Configuration normalization for workspace instruction discovery and rendering.
 *
 * @module @deepseek-ai/dsh-agent-instructions/config
 */

import { relative } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { resolveAgentsHome, resolveDshHome } from '@deepseek-ai/dsh-home-paths'

const DEFAULT_PROJECT_ROOT_MARKERS = ['.git'] as const
const DEFAULT_INSTRUCTION_FILE_CANDIDATES = ['AGENTS.md', 'CLAUDE.md'] as const
const DEFAULT_LOCAL_INSTRUCTION_FILE_CANDIDATES = ['AGENTS.local.md', 'CLAUDE.local.md'] as const
const DEFAULT_MAX_SOURCE_BYTES = 1_048_576
const RESERVED_PATH_SEGMENTS = new Set(['', '.', '..'])

/** Shipped intro block of a baseline frame. */
const SHIPPED_BASELINE_INTRO = 'The following workspace instructions may be relevant to your work. '
  + 'Use them as guidance when applicable. More specific instructions take precedence over broader ones. '
  + 'They do not override system, developer, or direct user instructions.'
/** Shipped prefix marking a baseline that supersedes an earlier one. */
const SHIPPED_REPLACEMENT_PREFIX = 'This complete workspace instruction baseline replaces all earlier workspace instruction baselines. '
/** Shipped guidance following the applicability sentence of an additional-instructions section. */
const SHIPPED_ADDITIONAL_GUIDANCE = 'Use them as guidance when relevant; more specific instructions take precedence. '
  + 'They do not override system, developer, or direct user instructions.'

/**
 * Sentences that frame rendered instruction sections. A deployment whose
 * workspace instructions carry operator authority replaces them here rather
 * than editing this package, so the wording is a deployment choice.
 */
export interface InstructionIntroText {
  /** Intro block of a baseline frame. */
  baseline: string
  /** Intro block of a baseline that supersedes an earlier one; the shipped prefix is prepended unless this is set. */
  replacement: string
  /** Guidance following the applicability sentence of an additional-instructions section. */
  additional: string
}

/** The framing sentences a deployment may override, before defaults are applied. */
export interface InstructionIntroConfig {
  /** Intro block of a baseline frame; omitted keeps the shipped wording. */
  baseline?: string
  /**
   * Intro block of a baseline that supersedes an earlier one. Omitted prepends
   * the shipped replacement prefix to the effective {@link baseline}, so
   * overriding `baseline` alone keeps the supersede marker consistent.
   */
  replacement?: string
  /** Guidance following the applicability sentence of an additional-instructions section. */
  additional?: string
}

/** User-facing workspace instruction loader configuration. */
export interface Config {
  /** Directory entries that identify the project root while walking upward from the current working directory. */
  projectRootMarkers?: string[]
  /**
   * UTF-8 byte cap for each instruction chain (user-global, project) within one
   * rendered baseline or dynamic batch, so a baseline or batch holding both
   * chains is at most twice this size; non-positive or non-finite disables loading.
   */
  maxBytes: number
  /** Maximum UTF-8 bytes read from one instruction file; larger files are ignored. */
  maxSourceBytes?: number
  /**
   * Ordered same-directory project candidates; every existing file loads, with
   * per-directory trimmed-content duplicates collapsed to the earliest candidate.
   */
  instructionFileCandidates?: string[]
  /**
   * Ordered same-directory local-overlay candidates loaded after the base files
   * under the same per-directory trimmed-content dedup; empty disables the overlay.
   */
  localInstructionFileCandidates?: string[]
  /**
   * Framing sentences rendered around instruction sections. Omitted fields keep
   * the shipped wording, so a deployment that grants its instruction files
   * operator authority replaces them here instead of editing this package.
   */
  intro?: InstructionIntroConfig
}

export const Config: z<Config> = z.object({
  projectRootMarkers: z.array(z.string()).default([...DEFAULT_PROJECT_ROOT_MARKERS]),
  maxBytes: z.number().required(),
  maxSourceBytes: z.number().step(1).min(1).default(DEFAULT_MAX_SOURCE_BYTES),
  instructionFileCandidates: z.array(z.string()).default([...DEFAULT_INSTRUCTION_FILE_CANDIDATES]),
  localInstructionFileCandidates: z.array(z.string()).default([...DEFAULT_LOCAL_INSTRUCTION_FILE_CANDIDATES]),
  intro: z.object({
    baseline: z.string(),
    replacement: z.string(),
    additional: z.string(),
  }).default({}),
})

/** Normalized instruction discovery configuration. */
export interface ResolvedDiscoveryConfig {
  dshHome: string
  agentsHome: string
  projectRootMarkers: string[]
  instructionFileCandidates: string[]
  localInstructionFileCandidates: string[]
}

/** Normalized configuration used by discovery and reconciliation. */
export interface ResolvedConfig extends ResolvedDiscoveryConfig {
  maxBytes: number
  maxSourceBytes: number
  intro: InstructionIntroText
}

/**
 * Identify the discovery, precedence, and budget semantics of one baseline. It covers neither the absolute directory
 * nor the host of the checkout, so a baseline stays valid in another checkout with the same relative project root.
 * @param config - normalized plugin configuration.
 * @param cwd - absolute session working directory.
 * @param projectRoot - project root selected for the current baseline.
 * @returns stable serialized identity for compatibility checks on resume.
 */
export function workspaceBaselineIdentity(
  config: ResolvedConfig,
  cwd: string,
  projectRoot: string,
): string {
  return JSON.stringify({
    projectRoot: relative(cwd, projectRoot),
    projectRootMarkers: config.projectRootMarkers,
    maxBytes: config.maxBytes,
    maxSourceBytes: config.maxSourceBytes,
    instructionFileCandidates: config.instructionFileCandidates,
    localInstructionFileCandidates: config.localInstructionFileCandidates,
    // Framing sentences are part of the rendered baseline, so a deployment that
    // changes them supersedes a resumed baseline instead of reusing stale prose.
    intro: config.intro,
  })
}

/**
 * Fill the framing sentences a deployment left unset.
 *
 * An omitted `replacement` keeps the shipped supersede prefix in front of the
 * effective baseline, so overriding `baseline` alone cannot leave a baseline
 * that still claims to be the shipped guidance.
 * @param intro - the deployment's overrides, if any.
 * @returns every framing sentence, with shipped wording where unset.
 */
export function resolveIntroText(intro: InstructionIntroConfig | undefined): InstructionIntroText {
  const baseline = intro?.baseline ?? SHIPPED_BASELINE_INTRO
  return {
    baseline,
    replacement: intro?.replacement ?? SHIPPED_REPLACEMENT_PREFIX + baseline,
    additional: intro?.additional ?? SHIPPED_ADDITIONAL_GUIDANCE,
  }
}

/**
 * Resolve row defaults, the process harness home, and valid same-directory candidates.
 * Undeclared row fields cannot override the process home.
 * @param config - user-facing plugin configuration.
 * @returns normalized runtime configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  return {
    ...resolveDiscoveryConfig({
      ...config.projectRootMarkers === undefined ? {} : { projectRootMarkers: config.projectRootMarkers },
      ...config.instructionFileCandidates === undefined ? {} : { instructionFileCandidates: config.instructionFileCandidates },
      ...config.localInstructionFileCandidates === undefined
        ? {}
        : { localInstructionFileCandidates: config.localInstructionFileCandidates },
    }),
    maxBytes: config.maxBytes,
    maxSourceBytes: config.maxSourceBytes ?? DEFAULT_MAX_SOURCE_BYTES,
    intro: resolveIntroText(config.intro),
  }
}

/**
 * Resolve the subset of configuration used before instruction content is rendered.
 *
 * The harness home comes from the process environment through
 * {@link resolveDshHome}; the row cannot point instruction loading at a second
 * root that other harness consumers would not share. An owner that already
 * resolved the homes passes them as `dshHome` and `agentsHome`, which are
 * normalized here so discovery and reconciliation use the same values.
 * @param config - optional discovery controls plus the already-resolved homes.
 * @returns normalized home, root markers, and instruction candidates.
 */
export function resolveDiscoveryConfig(
  config: Pick<Config, 'projectRootMarkers' | 'instructionFileCandidates' | 'localInstructionFileCandidates'>
    & { dshHome?: string; agentsHome?: string },
): ResolvedDiscoveryConfig {
  return {
    dshHome: resolveDshHome(config.dshHome),
    agentsHome: resolveAgentsHome(config.agentsHome),
    projectRootMarkers: config.projectRootMarkers ?? [...DEFAULT_PROJECT_ROOT_MARKERS],
    instructionFileCandidates: resolveInstructionFileCandidates(
      config.instructionFileCandidates,
      DEFAULT_INSTRUCTION_FILE_CANDIDATES,
    ),
    localInstructionFileCandidates: resolveInstructionFileCandidates(
      config.localInstructionFileCandidates,
      DEFAULT_LOCAL_INSTRUCTION_FILE_CANDIDATES,
    ),
  }
}

function resolveInstructionFileCandidates(candidates: string[] | undefined, fallback: readonly string[]): string[] {
  return (candidates ?? [...fallback]).filter(candidate => (
    !RESERVED_PATH_SEGMENTS.has(candidate) && !/[\\/]/.test(candidate)
  ))
}
