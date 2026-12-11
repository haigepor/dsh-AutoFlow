/** Provider setup reuses the Models page heading and underline navigation. */
import type { ReactNode } from 'react'
import { SegmentedTabs, type SegmentedTab } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ModelsKey } from './locales.ts'
import { FieldHelp } from './FieldHelp.tsx'
import styles from './ProviderConnect.module.css'
import modelsStyles from './ModelsSection.module.css'
import directoryStyles from './ModelsDirectory.module.css'

type AddMode = 'catalog' | 'custom'

/**
 * Render the sticky page heading with commit actions, connection method tabs, and compact guide.
 * @param props - available methods, current selection and localized copy.
 * @returns the provider setup navigation and guide.
 */
export function ProviderAddNavigation({ id, mode, catalogOffered, customOffered, catalogEnabled, customEnabled,
  disabled, onChange, onActionsTarget, t }: {
  id: string
  mode: AddMode
  catalogOffered: boolean
  customOffered: boolean
  catalogEnabled: boolean
  customEnabled: boolean
  disabled: boolean
  onChange: (mode: AddMode) => void
  onActionsTarget: (target: HTMLDivElement | null) => void
  t: (key: ModelsKey) => string
}): ReactNode {
  const item = (value: AddMode, enabled: boolean): SegmentedTab<AddMode> => ({
    value, id: `${id}-${value}`, panelId: `${id}-${value}-panel`,
    label: t(value === 'catalog' ? 'providerBuiltinTab' : 'providerCustomTab'),
    ariaLabel: t(value === 'catalog' ? 'addCatalog' : 'addCustom'),
    disabled: disabled || !enabled,
    title: enabled ? undefined : t(value === 'catalog' ? 'addCatalogExhausted' : 'addCustomUnavailable'),
  })
  return <>
    <header className={styles['pageHeader']} data-settings-page-header>
      <div className={styles['pageTitleGroup']}>
        <h1 className={modelsStyles['title']} tabIndex={-1} data-provider-heading>{t('add')}</h1>
        <span className={styles['pageSubtitle']}>{t('providerSetupSubtitle')}</span>
      </div>
      <div ref={onActionsTarget} className={styles['actionsHost']} data-provider-actions />
    </header>
    <div className={styles['navigation']}>
      {catalogOffered && customOffered
        ? <SegmentedTabs items={[item('catalog', catalogEnabled), item('custom', customEnabled)]}
          value={mode} onChange={onChange} label={t('addMode')} variant="segmented" size="sm" className={directoryStyles['tabs']} />
        : <div className={styles['singleMethod']}>{t(mode === 'catalog' ? 'providerBuiltinTab' : 'providerCustomTab')}</div>}
      <div className={styles['introduction']}>
        <div className={styles['introTitle']}>
          <h3>{t(mode === 'catalog' ? 'providerCatalogTitle' : 'providerCustomTitle')}</h3>
          <FieldHelp key={mode} title={t(mode === 'catalog' ? 'addCatalog' : 'addCustom')}
            text={t(mode === 'catalog' ? 'addCatalogHint' : 'addCustomHint')} t={t} />
        </div>
        <p>{t(mode === 'catalog' ? 'providerCatalogLead' : 'providerCustomLead')}</p>
      </div>
    </div>
  </>
}
