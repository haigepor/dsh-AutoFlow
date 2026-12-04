/** Fixed Humation character badges for built-in and custom presets, distinct from random-seed Subagent plates. */
import type { ReactNode } from 'react'
import { AgentAvatar, type AgentAvatarRecipe } from '@deepseek-ai/dsh-client-ui-primitives/client'
import css from './AgentPresetSection.module.css'

type PresetArtKind = 'standard' | 'ptc' | 'minimal' | 'cordis' | 'afp-curator' | 'vc-curator' | 'vc-wallpaper' | 'jailbreak' | 'custom'

const PRESET_AVATAR_RECIPES: Readonly<Record<PresetArtKind, AgentAvatarRecipe>> = {
  standard: {
    selections: { head: 'side-swept-lob', body: 'shirt', bottom: 'wide-pants', glasses: 'round', item: 'halo' },
    colors: { hair: '2E344E', skin: 'F8E6D0', clothes: '6B74B8', bottom: '3A4166', stroke: '1E1E1C' },
    background: 'DFE5F5',
    plate: 'rounded-square',
  },
  ptc: {
    selections: { head: 'ponytail', body: 'hoodie', bottom: 'tapered-pants', glasses: 'none', item: 'goggles' },
    colors: { hair: '1F3D36', skin: 'F8E6D0', clothes: '43A882', bottom: '285245', stroke: '1E1E1C' },
    background: 'D4EDE3',
    plate: 'rounded-square',
  },
  minimal: {
    selections: { head: 'short', body: 'tee', bottom: 'cropped-pants', glasses: 'none', item: 'antennae' },
    colors: { hair: '334155', skin: 'F8E6D0', clothes: '94A3B8', bottom: '475569', stroke: '1E1E1C' },
    background: 'E3E8F0',
    plate: 'rounded-square',
  },
  cordis: {
    selections: { head: 'bun', body: 'jacket', bottom: 'culottes', glasses: 'round', item: 'sprout' },
    colors: { hair: '593820', skin: 'F8E6D0', clothes: 'DF9A38', bottom: '6E4D2B', stroke: '1E1E1C' },
    background: 'F5E7CC',
    plate: 'rounded-square',
  },
  'afp-curator': {
    selections: { head: 'wavy-medium', body: 'polo', bottom: 'long-skirt', glasses: 'none', item: 'camera' },
    colors: { hair: '1E3A5F', skin: 'F8E6D0', clothes: '4C84D9', bottom: '2C4C7E', stroke: '1E1E1C' },
    background: 'D6E5FA',
    plate: 'rounded-square',
  },
  'vc-curator': {
    selections: { head: 'fluffy-bob', body: 'jacket', bottom: 'tapered-pants', glasses: 'tiny', item: 'sunglasses' },
    colors: { hair: '4A2520', skin: 'F8E6D0', clothes: 'D96B52', bottom: '6E352B', stroke: '1E1E1C' },
    background: 'FAE2DB',
    plate: 'rounded-square',
  },
  'vc-wallpaper': {
    selections: { head: 'low-side-bun', body: 'drape-tee', bottom: 'flared-skirt', glasses: 'none', item: 'flower' },
    colors: { hair: '1F3A42', skin: 'F8E6D0', clothes: '2E9AA6', bottom: '1E636B', stroke: '1E1E1C' },
    background: 'D6EFF2',
    plate: 'rounded-square',
  },
  jailbreak: {
    selections: { head: 'messy-short', body: 'jacket', bottom: 'wide-pants', glasses: 'none', item: 'halo' },
    colors: { hair: '2B2A33', skin: 'F8E6D0', clothes: '2F6F68', bottom: '21443F', stroke: '1E1E1C' },
    background: 'E6D9C2',
    plate: 'rounded-square',
  },
  custom: {
    selections: { head: 'braids', body: 'drape-tee', bottom: 'midi-skirt', glasses: 'tiny', item: 'calico-cat' },
    colors: { hair: '493264', skin: 'F8E6D0', clothes: '9A82D4', bottom: '4E3D73', stroke: '1E1E1C' },
    background: 'E6DCF5',
    plate: 'rounded-square',
  },
}

function presetArtKind(id: string): PresetArtKind {
  return id === 'standard' || id === 'ptc' || id === 'minimal' || id === 'cordis' || id === 'afp-curator' || id === 'vc-curator' || id === 'vc-wallpaper' || id === 'jailbreak' ? id : 'custom'
}

/**
 * Render a fixed rounded-square Humation character avatar without adding to the card's accessible name.
 * @param props Preset identity and rendered square size in CSS pixels.
 * @returns An aria-hidden fixed Humation SVG portrait.
 */
export function PresetIllustration({ id, size = 48 }: { id: string; size?: number }): ReactNode {
  const kind = presetArtKind(id)
  return (
    <span className={css.illustration} data-preset-art={kind} aria-hidden="true">
      <AgentAvatar seed={id} size={size} recipe={PRESET_AVATAR_RECIPES[kind]} />
    </span>
  )
}
