/**
 * The red-team chain patch list.
 *
 * A chain is a launch-level composition: `standard` and `redteam` differ only in
 * whether the red-team agent preset stands above every user-editable layer. The
 * preset itself — its plugin inventory, persona, skill roots, and IG5 data lanes
 * — is declared once, in the Web bundle's `presets/redteam.patch.yml`, which
 * every Web and Desktop profile already carries as a bundle layer.
 *
 * This module therefore owns no inventory. It hands back that file's insertions
 * for the compositions that do not carry it: a `headless`, `sdk`, or `acp`
 * profile whose `.chain` marker names `redteam`, where no bundle layer declares
 * the preset.
 *
 * @module @deepseek-ai/dsh-app-boot/redteam-chain
 */

import { createRequire } from 'node:module'
import type { PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { loadOverlayPatches } from './index.ts'

/** Preset id a session selects to enter the red-team chain. */
export const REDTEAM_PRESET_ID = 'redteam'

/** Export subpath of the one file that declares the red-team preset. */
export const REDTEAM_PRESET_PATCH = '@deepseek-ai/dsh-web-app/presets/redteam.patch.yml'

/**
 * Compose the red-team chain patch list.
 *
 * `includePreset` is false when a bundle layer already declared the preset: the
 * Loader keeps one entry per id, so a second declaration would silently replace
 * the first and the two declarations could then disagree. Reading nothing in
 * that case also keeps a bundled-profile launch from touching the file at all.
 * @param installAnchor - absolute `package.json` path of the owning installation.
 * @param includePreset - Include the shared declaration when no bundle layer declared it.
 * @returns the preset insertions, or an empty list when the preset is already bundled.
 * @throws when no bundle declared the preset and the owning Web bundle cannot supply it.
 */
export function redTeamChainPatch(installAnchor: string, includePreset = true): PatchOptions {
  if (!includePreset) return { insert: [] }
  const file = createRequire(installAnchor).resolve(REDTEAM_PRESET_PATCH)
  return { insert: loadOverlayPatches('dsh', file).flatMap(patch => patch.insert ?? []) }
}
