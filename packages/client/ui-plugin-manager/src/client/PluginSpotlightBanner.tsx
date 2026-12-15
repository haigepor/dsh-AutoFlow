/**
 * Compact featured spotlight carousel for the Plugins page.
 *
 * Displays up to five curated packages in a single horizontal strip with a
 * centered bottom slide indicator and edge-integrated previous/next arrows that
 * fade in smoothly on pointer hover or keyboard focus.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Button, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, Tag,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { PackageArtwork } from './PackageArtwork.tsx'
import type { PackageView, PluginManagerFace } from './manager-store.ts'
import { packageText, type Translate } from './presentation.ts'
import css from './PluginManagerPage.module.css'

const MAX_SLIDES = 5
const ROTATE_MS = 5_500
const MAX_FEATURE_CHIPS = 3
const SPOTLIGHT_TONES = ['business', 'brand', 'success', 'warn', 'info'] as const

type ResolveText = PluginManagerFace['resolveText']

/** Props for {@link PluginSpotlightBanner}. */
export interface PluginSpotlightBannerProps {
  /** Curated packages to showcase; an empty list renders nothing. */
  readonly packages: readonly PackageView[]
  /** Localized dictionary accessor. */
  readonly t: Translate
  /** Resolve localized package and feature strings. */
  readonly resolveText: ResolveText
  /** Whether a package has a pending registry or official update. */
  readonly hasUpdate: (pkg: PackageView) => boolean
  /** Open the package detail page. */
  readonly onOpen: (pkg: PackageView) => void
  /** Trigger an available bundle update directly when offered. */
  readonly onUpdate?: (pkg: PackageView) => void
}

/** Whether the user prefers reduced motion; guards automatic slide advancement. */
function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Render the compact horizontal featured spotlight strip with hover-revealed
 * edge navigation arrows and a centered bottom slide indicator.
 * @param props - Spotlight packages, localization helpers, and action callbacks.
 * @returns The spotlight section, or null when there are no packages to feature.
 */
export function PluginSpotlightBanner({
  packages, t, resolveText, hasUpdate, onOpen, onUpdate,
}: PluginSpotlightBannerProps): ReactNode {
  const slides = packages.slice(0, MAX_SLIDES)
  const slideCount = slides.length
  const slideKey = slides.map(pkg => pkg.name).join('\0')
  const [active, setActive] = useState(0)
  const [paused, setPaused] = useState(false)
  const [offscreen, setOffscreen] = useState(false)
  const rootRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    setActive(current => (slideCount === 0 ? 0 : current % slideCount))
  }, [slideCount, slideKey])

  useEffect(() => {
    const node = rootRef.current
    let visible = true
    let focused = typeof document === 'undefined' ? true : document.hasFocus() && !document.hidden
    const sync = (): void => { setOffscreen(!visible || !focused) }
    const onState = (): void => {
      focused = document.hasFocus() && !document.hidden
      sync()
    }
    const observer = node !== null && typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? true
        sync()
      })
      : null
    if (node !== null) observer?.observe(node)
    window.addEventListener('focus', onState)
    window.addEventListener('blur', onState)
    document.addEventListener('visibilitychange', onState)
    return () => {
      observer?.disconnect()
      window.removeEventListener('focus', onState)
      window.removeEventListener('blur', onState)
      document.removeEventListener('visibilitychange', onState)
    }
  }, [slideCount])

  useEffect(() => {
    if (slideCount <= 1 || paused || offscreen || prefersReducedMotion()) return
    const timer = window.setInterval(() => {
      setActive(current => (current + 1) % slideCount)
    }, ROTATE_MS)
    return () => { window.clearInterval(timer) }
  }, [slideCount, paused, offscreen, active])

  const featured = slides[active % Math.max(1, slideCount)]
  const update = useCallback(() => { if (featured) onUpdate?.(featured) }, [featured, onUpdate])
  const open = useCallback(() => { if (featured) onOpen(featured) }, [featured, onOpen])
  if (featured === undefined) return null

  const { title, description, beta } = packageText(featured, resolveText)
  const tone = SPOTLIGHT_TONES[active % SPOTLIGHT_TONES.length] ?? 'business'
  const updateVersion = featured.update?.status === 'available' ? featured.update.version : undefined
  const updatable = updateVersion !== undefined || hasUpdate(featured)
  const featureChips = (featured.features ?? []).slice(0, MAX_FEATURE_CHIPS).map(feature => ({
    id: feature.id,
    label: resolveText(feature.title),
  }))

  const step = (delta: number): void => {
    setActive(current => (current + delta + slideCount) % slideCount)
  }

  return (
    <section
      ref={rootRef}
      className={css.spotlight}
      data-plugin-spotlight
      data-spotlight-tone={tone}
      aria-label={t('spotlightLabel')}
      aria-roledescription="carousel"
      onMouseEnter={() => { setPaused(true) }}
      onMouseLeave={() => { setPaused(false) }}
      onFocus={() => { setPaused(true) }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPaused(false)
      }}
    >
      <div className={css.spotlightGlow} aria-hidden="true" />

      {slideCount > 1 ? (
        <button
          type="button"
          className={`${css.spotlightNav} ${css.spotlightNavPrev}`}
          aria-label={t('spotlightPrev')}
          onClick={() => { step(-1) }}
        >
          <span className={css.spotlightNavGlyph} aria-hidden="true">
            <IconChevronLeftOutlineRegular size={16} />
          </span>
        </button>
      ) : null}

      <div key={featured.name} className={css.spotlightBody}>
        <div className={css.spotlightIdentity}>
          <span className={css.spotlightIcon} aria-hidden="true">
            <PackageArtwork key={featured.meta?.icon} src={featured.meta?.icon} size={32} />
          </span>
          <div className={css.spotlightCopy}>
            <div className={css.spotlightTitleRow}>
              <span className={css.spotlightEyebrow}>{t(updatable ? 'spotlightUpdateTag' : 'spotlightTag')}</span>
              <span className={css.spotlightDot} aria-hidden="true">·</span>
              <h2 className={css.spotlightTitle}>{title}</h2>
              {beta ? <Tag className={css.statusTag} tone="info">{t('statusBeta')}</Tag> : null}
              {updateVersion !== undefined
                ? <Tag className={css.statusTag} tone="info">{t('updatesBadge', { version: updateVersion })}</Tag>
                : updatable
                  ? <Tag className={css.statusTag} tone="info">{t('statusUpdateAvailable')}</Tag>
                  : null}
            </div>
            {description === undefined ? null : <p className={css.spotlightDesc}>{description}</p>}
            {featureChips.length > 0 ? (
              <div className={css.spotlightChips} aria-hidden="true">
                {featureChips.map(chip => (
                  <span key={chip.id} className={css.spotlightChip}>{chip.label}</span>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <div className={css.spotlightActions}>
          {updateVersion !== undefined && onUpdate !== undefined ? (
            <Button variant="outline" size="sm" className={css.spotlightUpdateBtn} onClick={update}>
              {t('updatesInstall')}
            </Button>
          ) : null}
          <Button variant="outline" size="sm" className={css.spotlightDetailBtn} onClick={open}>
            {t('spotlightViewDetails')}
          </Button>
        </div>
      </div>

      {slideCount > 1 ? (
        <button
          type="button"
          className={`${css.spotlightNav} ${css.spotlightNavNext}`}
          aria-label={t('spotlightNext')}
          onClick={() => { step(1) }}
        >
          <span className={css.spotlightNavGlyph} aria-hidden="true">
            <IconChevronRightOutlineRegular size={16} />
          </span>
        </button>
      ) : null}

      {slideCount > 1 ? (
        <div className={css.spotlightIndicators} role="group" aria-label={t('spotlightLabel')}>
          {slides.map((pkg, index) => (
            <button
              key={pkg.name}
              type="button"
              className={css.spotlightIndicator}
              data-active={index === active ? 'true' : undefined}
              aria-label={t('spotlightGoTo', { n: String(index + 1) })}
              aria-pressed={index === active}
              onClick={() => { setActive(index) }}
            />
          ))}
        </div>
      ) : null}
    </section>
  )
}
