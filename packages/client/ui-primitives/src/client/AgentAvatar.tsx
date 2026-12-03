import { useId, useMemo, type CSSProperties } from 'react'
import clsx from 'clsx'
import { agentAvatarArtwork, scopedAvatarSvg, type AgentAvatarRecipe } from './agent-avatar.ts'
import css from './AgentAvatar.module.css'

/** Shared decorative agent portrait; the caller supplies its real running state and nearby label. */
export interface AgentAvatarProps {
  seed: string
  size?: number
  busy?: boolean
  className?: string
  /** Optional fixed part selections, palette, and badge frame (used by Agent presets). */
  recipe?: AgentAvatarRecipe
}

type AvatarStyle = CSSProperties & {
  '--hm-hair': string
  '--hm-skin': string
  '--hm-clothes': string
  '--hm-bottom'?: string
  '--hm-stroke'?: string
  '--avatar-rest': string
  '--avatar-burst': string
}

/**
 * Render stable official Humation artwork with a morphing plate only while its agent runs.
 * @param props - immutable identity, display size, actual running state, optional fixed recipe, and layout class.
 * @returns an aria-hidden SVG portrait; reduced-motion preference leaves the busy plate static.
 */
export function AgentAvatar({ seed, size = 32, busy = false, className, recipe }: AgentAvatarProps) {
  const id = useId().replaceAll(':', '')
  const artwork = useMemo(() => agentAvatarArtwork(seed, recipe), [seed, recipe])
  const plate = busy ? artwork.burst : artwork.plate
  const boundedBadge = artwork.plateKind === 'rounded-square'
  const innerTransform = boundedBadge ? 'translate(1 0) scale(1.225)' : 'scale(1.3888889) translate(-4 -12)'
  const style: AvatarStyle = {
    width: size,
    height: size,
    '--hm-hair': `#${artwork.colors.hair}`,
    '--hm-skin': `#${artwork.colors.skin}`,
    '--hm-clothes': `#${artwork.colors.clothes}`,
    ...artwork.colors.bottom === undefined ? {} : { '--hm-bottom': `#${artwork.colors.bottom}` },
    ...artwork.colors.stroke === undefined ? {} : { '--hm-stroke': `#${artwork.colors.stroke}` },
    '--avatar-rest': `path("${artwork.plate}")`,
    '--avatar-burst': `path("${artwork.burst}")`,
  }
  return (
    <span className={clsx(css.avatar, className)} style={style} aria-hidden="true"
      data-agent-avatar={seed} data-busy={busy || undefined} data-avatar-parts={artwork.selections.join(' ')}>
      <svg viewBox="0 0 100 100" width={size} height={size} focusable="false">
        <defs>
          <clipPath id={`${id}-body`}><path className={css.plate} d={plate} /></clipPath>
          <clipPath id={`${id}-head`}>
            <path className={css.plate} d={plate} />
            {!boundedBadge && <rect x="-80" y="-100" width="260" height="150" />}
          </clipPath>
        </defs>
        <path className={css.plate} d={plate} fill={`#${artwork.background}`} />
        <g clipPath={`url(#${id}-body)`}>
          <g transform={innerTransform} dangerouslySetInnerHTML={{ __html: scopedAvatarSvg(artwork.body, `${id}-b`) }} />
        </g>
        <g clipPath={`url(#${id}-head)`}>
          <g transform={innerTransform} dangerouslySetInnerHTML={{ __html: scopedAvatarSvg(artwork.head, `${id}-h`) }} />
        </g>
      </svg>
    </span>
  )
}
