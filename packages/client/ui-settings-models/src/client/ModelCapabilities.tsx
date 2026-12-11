/** Per-model native search and service-tier selection with automatic catalog matching and explicit overrides. */
import { useId } from 'react'
import { Button, Checkbox, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { nativeWebSearchEnabled, nativeWebSearchMode } from '@deepseek-ai/dsh-llm/native-web-search'
import type { DeepSeekModelDraft } from './DeepSeekModelsEditor.tsx'
import type { ModelsKey } from './locales.ts'
import { FieldHelp } from './FieldHelp.tsx'
import styles from './ModelsSection.module.css'

const SERVICE_TIER_PROTOCOLS = new Set([
  'openai-responses',
  'openai-codex-responses',
  'openai-completions',
  'azure-openai-responses',
])

type ServiceTierValue = 'default' | 'priority' | 'ultrafast'

function configuredTiers(value: unknown): readonly ServiceTierValue[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is ServiceTierValue => item === 'default' || item === 'priority' || item === 'ultrafast')
}

/**
 * Edit native search and optional OpenAI-compatible service tiers without materializing automatic suggestions.
 * @param props Model draft, selected protocol, discovered capability and owner actions.
 * @returns Capability controls and an optional return-to-automatic action.
 */
export function ModelCapabilities({ model, api, reported, allowServiceTiers = true, disabled, t, onChange }: {
  model: DeepSeekModelDraft
  api: string | undefined
  reported?: boolean | undefined
  allowServiceTiers?: boolean
  disabled: boolean
  t: (key: ModelsKey) => string
  onChange: (model: DeepSeekModelDraft) => void
}) {
  const id = useId()
  const configured = typeof model['nativeWebSearch'] === 'boolean' ? model['nativeWebSearch'] : undefined
  const discovered = reported ?? (typeof model['nativeWebSearchDefault'] === 'boolean' ? model['nativeWebSearchDefault'] : undefined)
  const supported = nativeWebSearchMode(api) !== undefined
  const checked = nativeWebSearchEnabled(typeof model['id'] === 'string' ? model['id'] : '', api, configured, discovered)
  const canConfigureTiers = allowServiceTiers && api !== undefined && SERVICE_TIER_PROTOCOLS.has(api)
  const tiers = configuredTiers(model['serviceTiers'])
  const offersFast = tiers.includes('priority') || tiers.includes('ultrafast')
  const offersUltra = tiers.includes('ultrafast')
  const defaultTier: ServiceTierValue = model['defaultServiceTier'] === 'priority' || model['defaultServiceTier'] === 'ultrafast'
    ? model['defaultServiceTier']
    : 'default'

  const updateTiers = (fast: boolean, ultra: boolean): void => {
    const next = { ...model }
    if (!fast && !ultra) {
      Reflect.deleteProperty(next, 'serviceTiers')
      Reflect.deleteProperty(next, 'defaultServiceTier')
      onChange(next)
      return
    }
    const nextTiers: ServiceTierValue[] = ultra ? ['default', 'priority', 'ultrafast'] : ['default', 'priority']
    next['serviceTiers'] = nextTiers
    if (defaultTier === 'ultrafast' && !ultra) next['defaultServiceTier'] = 'priority'
    onChange(next)
  }

  const updateDefaultTier = (tier: ServiceTierValue): void => {
    const next = { ...model }
    if (tier === 'default') Reflect.deleteProperty(next, 'defaultServiceTier')
    else next['defaultServiceTier'] = tier
    onChange(next)
  }

  return <section className={styles['singleFormSection']} aria-label={t('modelCapabilities')}>
    <h3>{t('modelCapabilities')}</h3>
    <div className={styles['modelCapabilityRow']}>
      <div className={styles['modelLabelContent']}>
        <Checkbox className={styles['modelChoice']} label={t('nativeWebSearch')} checked={checked}
          disabled={disabled || !supported} onChange={(value) => { onChange({ ...model, nativeWebSearch: value }) }} />
        <FieldHelp title={t('nativeWebSearch')} text={t(supported ? 'nativeWebSearchHelp' : 'nativeWebSearchUnsupported')} t={t} />
      </div>
      {configured !== undefined && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => {
        const next = { ...model }; Reflect.deleteProperty(next, 'nativeWebSearch'); onChange(next)
      }}>{t('modelCapabilityAuto')}</Button>}
    </div>
    {canConfigureTiers && <div className={styles['modelCapabilityGroup']}>
      <h4 className={styles['modelLabelContent']}>{t('modelServiceTiers')}
        <FieldHelp title={t('modelServiceTiers')} text={t('modelServiceTiersHelp')} t={t} />
      </h4>
      <div className={styles['modelInputChoices']}>
        <Checkbox className={styles['modelChoice']} label={t('modelServiceTierOfferFast')} checked={offersFast}
          disabled={disabled} onChange={(value) => { updateTiers(value, value ? offersUltra : false) }} />
        <Checkbox className={styles['modelChoice']} label={t('modelServiceTierOfferUltra')} checked={offersUltra}
          disabled={disabled} onChange={(value) => { updateTiers(value || offersFast, value) }} />
      </div>
      {offersFast && <div className={styles['modelServiceTierDefault']}>
        <span>{t('modelServiceTierDefault')}</span>
        <SegmentedTabs variant="segmented" size="sm" label={t('modelServiceTierDefault')} value={defaultTier}
          onChange={(value) => { updateDefaultTier(value) }}
          items={[
            { value: 'default' as const, label: t('modelServiceTierStandard'), id: `${id}-tier-default`, panelId: `${id}-tier-panel`, disabled },
            { value: 'priority' as const, label: t('modelServiceTierPriority'), id: `${id}-tier-priority`, panelId: `${id}-tier-panel`, disabled },
            ...(offersUltra ? [{ value: 'ultrafast' as const, label: t('modelServiceTierUltrafast'), id: `${id}-tier-ultra`, panelId: `${id}-tier-panel`, disabled }] : []),
          ]} />
      </div>}
    </div>}
  </section>
}
