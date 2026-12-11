/** In-page preset detail view consolidating default selection, mode details, usage examples, and read-only YAML. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Button, CodeBlock, IconCheckOutlineRegular, IconChevronLeftOutlineRegular, IconCopyOutlineRegular,
  IconInfoOutlineRegular, IconListPenOutlineRegular, MarkdownText, SegmentedTabs, Tag, useClipboardCopy,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AgentPresetRow } from '@deepseek-ai/dsh-agent-preset-registry/types'
import type { AgentPresetSettingsKey } from './locales.ts'
import { presetDisplayText } from './locales.ts'
import type { PresetView } from './section-store.ts'
import { PresetIllustration } from './PresetIllustration.tsx'
import css from './AgentPresetSection.module.css'

export type PresetDetailTab = 'explanation' | 'usage' | 'yaml'

/** Locale references for one known, shipped preset. */
export interface PresetGuide {
  id: string
  name: AgentPresetSettingsKey
  intro: AgentPresetSettingsKey
  explanation: AgentPresetSettingsKey
  usage: AgentPresetSettingsKey
}

const guides = new Map<string, PresetGuide>([
  ['standard', { id: 'standard', name: 'presetStandardName', intro: 'guideStandardIntro', explanation: 'guideStandardExplanation', usage: 'guideStandardUsage' }],
  ['ptc', { id: 'ptc', name: 'presetPtcName', intro: 'guidePtcIntro', explanation: 'guidePtcExplanation', usage: 'guidePtcUsage' }],
  ['minimal', { id: 'minimal', name: 'presetMinimalName', intro: 'guideMinimalIntro', explanation: 'guideMinimalExplanation', usage: 'guideMinimalUsage' }],
  ['cordis', { id: 'cordis', name: 'presetCordisName', intro: 'guideCordisIntro', explanation: 'guideCordisExplanation', usage: 'guideCordisUsage' }],
  ['vc-curator', { id: 'vc-curator', name: 'presetVcCuratorName', intro: 'guideVcCuratorIntro', explanation: 'guideVcCuratorExplanation', usage: 'guideVcCuratorUsage' }],
  ['vc-wallpaper', { id: 'vc-wallpaper', name: 'presetVcWallpaperName', intro: 'guideVcWallpaperIntro', explanation: 'guideVcWallpaperExplanation', usage: 'guideVcWallpaperUsage' }],
  ['afp-curator', { id: 'afp-curator', name: 'presetAfpName', intro: 'guideAfpIntro', explanation: 'guideAfpExplanation', usage: 'guideAfpUsage' }],
])

/**
 * Look up help only for known, shipped presets.
 * @param id - preset identifier from the roster.
 * @param trust - roster source; custom presets own their capability claims.
 * @returns the shipped guide, or undefined for unknown and custom presets.
 */
export function presetGuide(id: string, trust: string): PresetGuide | undefined {
  return trust === 'system' ? guides.get(id) : undefined
}

function splitGuideSections(text: string): readonly { title: string; body: string }[] {
  return text.split(/(?=^### )/m).map((section) => {
    const headingEnd = section.indexOf('\n')
    return {
      title: section.slice(4, headingEnd),
      body: section.slice(headingEnd + 1),
    }
  })
}

function guideMarkdownLabels(t: TranslateNS<'settings.agentPreset'>): MarkdownLabels {
  return {
    code: {
      copyLabel: t('guideCopy'),
      copiedLabel: t('guideCopied'),
      toolbarLabels: {
        codeLabel: t('codeBlock.title'),
        wrapLabel: t('codeBlock.wrap'),
        unwrapLabel: t('codeBlock.unwrap'),
      },
    },
    footnotes: t('guideFootnotes'),
  }
}

function GuideExplanation({ intro, text, labels }: {
  intro: string
  text: string
  labels: MarkdownLabels
}): ReactNode {
  return (
    <div className={css.guideFlow}>
      <div className={css.guideIntro}>
        <IconInfoOutlineRegular size={16} className={css.guideIntroIcon} />
        <p className={css.guideIntroText}>{intro}</p>
      </div>
      <div className={css.guideSections}>
        {splitGuideSections(text).map(({ title, body }) => (
          <section key={title} className={css.guideSection}>
            <h3 className={css.guideSectionHeading}>{title}</h3>
            <div className={css.guideSectionBody}>
              <MarkdownText text={body} labels={labels} />
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}

function extractQuoteText(markdown: string): string {
  return markdown
    .split('\n')
    .filter(line => line.startsWith('> '))
    .map(line => line.slice(2))
    .join('\n')
}

function UsageExample({ title, body, labels, t }: {
  title: string
  body: string
  labels: MarkdownLabels
  t: TranslateNS<'settings.agentPreset'>
}): ReactNode {
  const { copied, onCopy } = useClipboardCopy(extractQuoteText(body))
  return (
    <section className={css.guideExample}>
      <div className={css.guideExampleHeader}>
        <div className={css.guideExampleTitleGroup}>
          <h3>{title}</h3>
          <Tag tone="neutral" className={css.guideExampleTag}>
            <IconListPenOutlineRegular size={12} />
            {t('guideExampleTask')}
          </Tag>
        </div>
        <Button variant="ghost" size="sm" className={css.guideExampleCopy} onClick={onCopy}>
          {copied ? <IconCheckOutlineRegular size={13} /> : <IconCopyOutlineRegular size={13} />}
          {t(copied ? 'guideCopied' : 'guideCopy')}
        </Button>
      </div>
      <div className={css.guideExampleBody}>
        <MarkdownText text={body} labels={labels} />
      </div>
    </section>
  )
}

function GuideUsage({ text, labels, t }: {
  text: string
  labels: MarkdownLabels
  t: TranslateNS<'settings.agentPreset'>
}): ReactNode {
  return (
    <div className={css.guideExamples}>
      {splitGuideSections(text).map(({ title, body }) => (
        <UsageExample key={title} title={title} body={body} labels={labels} t={t} />
      ))}
    </div>
  )
}

function YamlConfigPanel({ rowId, viewed, error, onRetry, t }: {
  rowId: string
  viewed: PresetView | null
  error: string | null
  onRetry: () => void
  t: TranslateNS<'settings.agentPreset'>
}): ReactNode {
  if (viewed?.id !== rowId) {
    if (error !== null) {
      return (
        <div className={css.loadError}>
          <p className={css.error} role="alert">{error}</p>
          <Button variant="outline" size="sm" onClick={onRetry}>{t('retryLoad')}</Button>
        </div>
      )
    }
    return <p className={css.detailLoading} role="status">{t('loadingConfig')}</p>
  }

  return (
    <CodeBlock
      className={css.yamlCodeBlock}
      code={viewed.content}
      lang="yaml"
      lineNumbers
      copyLabel={t('guideCopy')}
      copiedLabel={t('guideCopied')}
      toolbarLabels={{
        codeLabel: t('codeBlock.title'),
        wrapLabel: t('codeBlock.wrap'),
        unwrapLabel: t('codeBlock.unwrap'),
      }}
    />
  )
}

/**
 * Render the in-page detail view for one preset, consolidating default selection,
 * mode explanation, usage examples, and read-only YAML configuration.
 * @param props - selected preset row, state flags, actions, and localized copy.
 * @returns the detail view anchored by a back breadcrumb to the preset list.
 */
export function PresetDetailView({
  row, builtIn, saving, pending, viewed, error, onBack, onMakeDefault, onViewYaml, onEnterCreator, t,
}: {
  row: AgentPresetRow
  builtIn: boolean
  saving: boolean
  pending: boolean
  viewed: PresetView | null
  error: string | null
  onBack: () => void
  onMakeDefault: () => void
  onViewYaml: (id: string) => Promise<void>
  onEnterCreator?: () => void
  t: TranslateNS<'settings.agentPreset'>
}): ReactNode {
  const display = presetDisplayText(row, t)
  const help = presetGuide(row.id, builtIn ? 'system' : 'user')
  const initialTab: PresetDetailTab = row.broken === undefined && help !== undefined ? 'explanation' : 'yaml'
  const [tab, setTab] = useState<PresetDetailTab>(initialTab)
  const [visited, setVisited] = useState<readonly PresetDetailTab[]>([initialTab])
  const detailId = useId()
  const backRef = useRef<HTMLButtonElement | null>(null)

  useLayoutEffect(() => {
    backRef.current?.focus({ preventScroll: true })
  }, [row.id])

  useEffect(() => {
    if (tab === 'yaml' && viewed?.id !== row.id) {
      void onViewYaml(row.id)
    }
  }, [tab, row.id, viewed?.id, onViewYaml])

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onBack()
    }
  }

  const markdownLabels = guideMarkdownLabels(t)

  const retryYaml = () => { void onViewYaml(row.id) }

  return (
    <div className={css.detail} data-agent-preset-detail={row.id} onKeyDownCapture={handleKeyDown}>
      <button ref={backRef} type="button" className={css.detailCrumb} onClick={onBack}>
        <IconChevronLeftOutlineRegular size={16} />
        {t('nav')}
      </button>

      <div className={css.detailHero}>
        <div className={css.detailHeroMain}>
          <span className={css.detailAvatar}>
            <PresetIllustration id={row.id} size={44} />
          </span>
          <div className={css.detailMeta}>
            <div className={css.detailTitleRow}>
              <h2 className={css.detailTitle}>{display.name}</h2>
              {row.isDefault && row.broken === undefined ? (
                <span className={css.defaultDonePill} aria-live="polite">
                  <IconCheckOutlineRegular size={14} />
                  {t('inUse')}
                </span>
              ) : null}
              <div className={css.detailActions}>
                {row.id === 'cordis' && onEnterCreator !== undefined ? (
                  <Button variant="outline" size="sm" disabled={saving} onClick={onEnterCreator}>
                    {t('enterCreatorMode')}
                  </Button>
                ) : null}
                {row.broken !== undefined ? (
                  <Button variant="primary" size="sm" disabled aria-disabled="true">
                    {t('brokenBadge')}
                  </Button>
                ) : row.isDefault ? null : (
                  <Button variant="primary" size="sm" disabled={saving} onClick={onMakeDefault}>
                    {pending ? t('switching') : t('setDefault')}
                  </Button>
                )}
              </div>
            </div>
            <div className={css.detailMetadata}>
              <code className={css.detailId} title={row.id}>{row.id}</code>
              <Tag tone="neutral" className={css.detailTag}>{t(builtIn ? 'builtInGroup' : 'customGroup')}</Tag>
              {row.broken === undefined ? null : <Tag tone="danger" className={css.detailTag}>{t('brokenBadge')}</Tag>}
            </div>
          </div>
        </div>
        <p className={css.detailDesc}>{display.description ?? t('noDescription')}</p>
      </div>

      {row.broken === undefined ? null : (
        <div className={css.detailBrokenBanner} role="alert">
          <span className={css.detailBrokenTitle}>{t('brokenBadge')}</span>
          <span className={css.detailBrokenReason}>{row.broken}</span>
        </div>
      )}

      {error === null || (tab === 'yaml' && viewed?.id !== row.id) ? null : (
        <p className={css.error} role="alert">{error}</p>
      )}

      {help === undefined ? (
        <div className={`${css.detailPanel} ${css.detailPanelStandalone}`}>
          <YamlConfigPanel rowId={row.id} viewed={viewed} error={error} onRetry={retryYaml} t={t} />
        </div>
      ) : (
        <>
          <div className={css.detailTabBar}>
            <SegmentedTabs<PresetDetailTab>
              variant="segmented"
              size="sm"
              className={css.detailTabs}
              label={t('detailTabs')}
              value={tab}
              onChange={(next) => {
                setTab(next)
                setVisited(current => current.includes(next) ? current : [...current, next])
              }}
              items={[
                { value: 'explanation', label: t('modeExplanation'), id: `${detailId}-explanation-tab`, panelId: `${detailId}-explanation-panel` },
                { value: 'usage', label: t('howToUse'), id: `${detailId}-usage-tab`, panelId: `${detailId}-usage-panel` },
                { value: 'yaml', label: t('view'), id: `${detailId}-yaml-tab`, panelId: `${detailId}-yaml-panel` },
              ]}
            />
          </div>
          {(['explanation', 'usage', 'yaml'] as const).map(section => (
            <div
              key={section}
              id={`${detailId}-${section}-panel`}
              role="tabpanel"
              aria-labelledby={`${detailId}-${section}-tab`}
              className={css.detailPanel}
              data-guide-page={section}
              hidden={tab !== section}
              tabIndex={0}
            >
              {!visited.includes(section) ? null : section === 'yaml' ? (
                <YamlConfigPanel rowId={row.id} viewed={viewed} error={error} onRetry={retryYaml} t={t} />
              ) : section === 'usage' ? (
                <GuideUsage text={t(help.usage)} labels={markdownLabels} t={t} />
              ) : (
                <GuideExplanation intro={t(help.intro)} text={t(help.explanation)} labels={markdownLabels} />
              )}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
