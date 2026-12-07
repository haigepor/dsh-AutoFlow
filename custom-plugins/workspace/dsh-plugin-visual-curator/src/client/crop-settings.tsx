/** Vision, gallery account, image generation and storage settings for the crop workbench. */
import { jsonSchema } from '../shared/model.ts'
import { createGallerySettings } from './gallery-settings.tsx'
import { createImageStoragePanel } from './image-storage.tsx'
import { sharedPreviewLoader } from './preview-loader.ts'
import { createSelectField } from './select-field.tsx'
import { defaultImageModel, imageModelsForRoute, imageOptionsSchema, imageRouteReady, type ImageOptions } from './image-sources.ts'
import { managedVision, visionModelKey } from './vision-models.ts'
import type { ConfigurationView, SafeFailure } from './contract.ts'
import type { SettingsPanel, WorkbenchActions, WorkbenchProps } from './workbench.tsx'
import type { WorkbenchText } from './workbench-locale.ts'

interface SettingsProps {
  config: ConfigurationView
  actions: WorkbenchActions
  t: WorkbenchText
  panel: SettingsPanel
  onPanelChange(panel: SettingsPanel): void
  saving: boolean
  saveError: SafeFailure | null
  useVisionModels: WorkbenchProps['useVisionModels']
  onStorageChanged?: () => void
}

/** @param React Shared React runtime. @param ui Shared controls. @param loadPreview Profile-owned preview loader. @returns The crop settings view. */
export function createCropSettings(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'), loadPreview: typeof sharedPreviewLoader.load = sharedPreviewLoader.load) {
  const { Button, DisclosureRow, Input, Modal, SegmentedTabs, StateDot, Tag } = ui
  const GallerySettings = createGallerySettings(React, ui), SelectField = createSelectField(React, ui)
  const ImageStoragePanel = createImageStoragePanel(React, ui, loadPreview)
  return function Configuration({ config, actions, t, panel, onPanelChange, saving, saveError, useVisionModels, onStorageChanged }: SettingsProps) {
    const [vision, setVision] = React.useState(config.vision)
    const catalog = useVisionModels(state => state)
    const selectedKey = visionModelKey({ provider: vision.provider ?? '', id: vision.model })
    const selectedModel = catalog.value?.models.find(model => visionModelKey(model) === selectedKey)
    const savedVisionReady = catalog.status === 'ready'
      ? config.vision.backend === 'native' && catalog.value?.models.some(model => model.provider === config.vision.provider && model.id === config.vision.model)
      : config.visionConfigured
    const [source, setSource] = React.useState(config.source)
    const [requestTimeoutMs, setRequestTimeoutMs] = React.useState(config.limits.requestTimeoutMs)
    const [maxRetryAttempts, setMaxRetryAttempts] = React.useState(config.limits.maxRetryAttempts)
    const [deadlineMs, setDeadlineMs] = React.useState(config.limits.deadlineMs)
    const [visionSaveFailed, setVisionSaveFailed] = React.useState(false)
    const [imageRoute, setImageRoute] = React.useState(config.wallpaperImage)
    const [imageOptions, setImageOptions] = React.useState<ImageOptions | null>(null)
    const [imageError, setImageError] = React.useState('')
    const [newKeyLabel, setNewKeyLabel] = React.useState(''), [newKeyValue, setNewKeyValue] = React.useState('')
    const [replaceKeyId, setReplaceKeyId] = React.useState(''), [replaceKeyValue, setReplaceKeyValue] = React.useState('')
    const [keyDialog, setKeyDialog] = React.useState<'add' | 'replace' | null>(null), [keySaving, setKeySaving] = React.useState(false)
    const [connectionOpen, setConnectionOpen] = React.useState(false)
    const settingsId = React.useId()
    React.useEffect(() => { if (panel === 'vision' && catalog.status === 'idle') void actions.loadVisionModels() }, [panel, catalog.status, actions])
    React.useEffect(() => { if (panel !== 'image') return; let active = true; void actions.imageOptions().then(value => { if (active) { setImageOptions(imageOptionsSchema.parse(value)); setImageError('') } }).catch(() => { if (active) setImageError(t('imageGenerationLoadError')) }); return () => { active = false } }, [panel, config.revision, actions, t])
    React.useEffect(() => { setSource(config.source); setImageRoute(config.wallpaperImage) }, [config.revision])
    const saveImageConfig = async (imageSources?: { apiKeys: { id: string; label: string; credentialRef: string }[] }, wallpaperImage = imageRoute, secret?: { ref: string; value: string }): Promise<boolean> => {
      setImageError('')
      setVisionSaveFailed(false)
      try {
        await actions.saveConfiguration({ revision: config.revision, source: {}, vision: {}, limits: {}, ...(imageSources ? { imageSources } : {}), wallpaperImage }, secret ? () => actions.saveCredential(secret.ref, secret.value) : undefined)
        const updated = actions.getConfiguration()
        if (updated) setImageRoute(updated.wallpaperImage)
        try { setImageOptions(imageOptionsSchema.parse(await actions.imageOptions())) }
        catch { setImageError(t('imageGenerationLoadError')) }
        return true
      } catch (error) { setImageError(t('imageGenerationSaveError')); return false }
    }
    const addImageKey = async () => {
      if (!newKeyLabel.trim() || !newKeyValue.trim()) return
      setKeySaving(true)
      const id = crypto.randomUUID(), credentialRef = `VISUAL_CURATOR_IMAGE_${id.replaceAll('-', '_')}`
      if (await saveImageConfig({ apiKeys: [...config.imageSources.apiKeys.map(({ configured: _configured, ...profile }) => profile), { id, label: newKeyLabel.trim(), credentialRef }] }, config.wallpaperImage, { ref: credentialRef, value: newKeyValue.trim() })) {
        setNewKeyLabel(''); setNewKeyValue('')
        setKeyDialog(null)
        try {
          const options = imageOptionsSchema.parse(await actions.imageOptions())
          setImageOptions(options)
          const route = { imageProvider: 'visual-curator-openai', imageSourceId: id }
          setImageRoute({ ...route, imageModel: defaultImageModel(options, route) })
        } catch { setImageError(t('imageGenerationLoadError')) }
      }
      setKeySaving(false)
    }
    const replaceImageKey = async () => {
      const profile = config.imageSources.apiKeys.find(item => item.id === replaceKeyId)
      if (!profile || !replaceKeyValue.trim()) return
      setImageError('')
      setKeySaving(true)
      try { await actions.saveCredential(profile.credentialRef, replaceKeyValue.trim()); await actions.reload(); setImageOptions(imageOptionsSchema.parse(await actions.imageOptions())); setReplaceKeyValue(''); setKeyDialog(null) }
      catch (error) { setImageError(t('imageGenerationSaveError')) }
      finally { setKeySaving(false) }
    }
    const save = async () => {
      if (saving || catalog.status !== 'ready' || !catalog.value || !selectedModel) return
      setVisionSaveFailed(false)
      try {
        await actions.saveConfiguration({ revision: config.revision, vision: { ...managedVision(vision, selectedKey, catalog.value) }, source: {}, limits: { requestTimeoutMs, maxRetryAttempts, deadlineMs } })
        const saved = actions.getConfiguration()
        if (saved) setVision(saved.vision)
      } catch (error) { setVisionSaveFailed(true) }
    }
    const closeKeyDialog = () => { if (!keySaving && !saving) { setKeyDialog(null); setNewKeyValue(''); setReplaceKeyValue(''); setImageError('') } }
    const savedImageReady = config.wallpaperImage.imageProvider === 'autoflow-codex' || config.imageSources.apiKeys.some(item => item.id === config.wallpaperImage.imageSourceId && item.configured)
    function tab(value: SettingsPanel, label: Parameters<WorkbenchText>[0], Icon: typeof ui.IconSparkleRegular, state: 'done' | 'idle') {
      return {
        value, id: `${settingsId}-${value}-tab`, panelId: `${settingsId}-${value}`,
        label: <span className="vc-settings-tab-label"><Icon size={16} />{t(label)}<StateDot state={state} /></span>,
      }
    }
    function tabPanel(value: SettingsPanel) {
      return { id: `${settingsId}-${value}`, role: 'tabpanel', 'aria-labelledby': `${settingsId}-${value}-tab`, hidden: panel !== value }
    }
    return <><div className="vc-settings" data-panel={panel}>
      <SegmentedTabs className="vc-settings-tabs" variant="underline" label={t('settings')} value={panel} onChange={onPanelChange} items={[
        tab('vision', 'vision', ui.IconEyeOutlineRegular, savedVisionReady ? 'done' : 'idle'),
        tab('source', 'gallery', ui.IconFolderOpenOutlineRegular, config.sourceConfigured ? 'done' : 'idle'),
        tab('image', 'imageGenerationSource', ui.IconSparkleRegular, savedImageReady ? 'done' : 'idle'),
        tab('storage', 'imageStorageTitle', ui.IconArchiveCheckOutlineRegular, 'done'),
      ]} />
      <div {...tabPanel('vision')}>{panel === 'vision' && <form onSubmit={event => { event.preventDefault(); void save() }}>
        <fieldset data-panel="vision" className="vc-settings-panel vc-settings-card vc-stack" disabled={saving}>
          <div className="vc-settings-heading"><div><h3>{t('vision')}</h3><p>{t('managedModelsHint')}</p></div><Tag tone={savedVisionReady ? 'success' : 'neutral'}>{t(savedVisionReady ? 'configured' : 'unconfigured')}</Tag></div>
          <div className="vc-settings-select-field"><span>{t('configuredModel')}</span><SelectField matchAnchorWidth label={t('configuredModel')} value={selectedKey} disabled={catalog.status !== 'ready' || !catalog.value?.models.length} options={(catalog.value?.models ?? []).map(model => ({ value: visionModelKey(model), label: `${model.name} · ${model.providerName}` }))} onChange={key => { const model = catalog.value?.models.find(item => visionModelKey(item) === key); if (model) setVision({ ...vision, backend: 'native', provider: model.provider, model: model.id }) }} /></div>
          <div className="vc-model-connection"><small role="status">{catalog.status === 'loading' ? <StateDot state="ongoing" /> : catalog.status === 'error' ? t('modelsLoadError') : !catalog.value?.models.length ? t('modelsEmpty') : vision.model && !selectedModel ? t('modelUnavailable') : catalog.value.unavailable.length > 0 ? t('modelsPartial') : t('managedModelsShared')}</small><div className="vc-dataset-actions"><Button variant="ghost" disabled={catalog.status === 'loading'} onClick={actions.reloadVisionModels}>{t('refresh')}</Button><Button variant="outline" onClick={actions.openModelSettings}>{t('manageModels')}<ui.IconChevronRightOutlineRegular size={12} /></Button></div></div>
          <DisclosureRow className="vc-settings-advanced" icon={<ui.IconChevronDownOutlineRegular size={14} />} title={t('visionOptions')} open={connectionOpen} expandable expandOnRowClick onToggle={() => setConnectionOpen(value => !value)}><div className="vc-settings-fields">
            <label>{t('requestTimeout')}<Input required type="number" min={1} step={1} value={requestTimeoutMs / 1000} onChange={event => setRequestTimeoutMs(Number(event.target.value) * 1000)} /></label>
            <label>{t('maxRetryAttempts')}<Input required type="number" min={0} max={5} step={1} value={maxRetryAttempts} onChange={event => setMaxRetryAttempts(Number(event.target.value))} /></label>
            <label>{t('analysisDeadline')}<Input required type="number" min={1} step={1} value={deadlineMs / 60_000} onChange={event => setDeadlineMs(Number(event.target.value) * 60_000)} /></label>
            <label>{t('modelContextWindow')}<Input readOnly value={selectedModel?.contextWindow?.toLocaleString() ?? t('providerDefault')} /></label>
            <label>{t('modelOutputDefault')}<Input readOnly value={selectedModel?.maxOutputTokens?.toLocaleString() ?? t('providerDefault')} /></label>
            <p>{t('requestLimitsHint')}</p>
          </div></DisclosureRow>
          {visionSaveFailed && saveError && <p className="vc-notice" role="alert">{t('error')} · {saveError.safeMessage || saveError.code}</p>}
          <footer className="vc-settings-footer vc-settings-card-footer"><small>{t('configHint')}</small><Button variant="primary" type="submit" disabled={saving || catalog.status !== 'ready' || !selectedModel} aria-busy={saving}>{saving && <StateDot state="ongoing" />}{t(saving ? 'busy' : 'saveConfig')}</Button></footer>
        </fieldset>
      </form>}</div>
      <div {...tabPanel('source')}>{panel === 'source' && <fieldset className="vc-settings-panel" data-panel="source" disabled={saving}>
        <GallerySettings config={{ ...config, source }} actions={actions} t={t} saveSource={async next => {
          setVisionSaveFailed(false)
          await actions.saveConfiguration({ revision: config.revision, source: { provider: next.provider, unsplash: jsonSchema.parse(next.unsplash) }, vision: {}, limits: {} })
          setSource(actions.getConfiguration()?.source ?? next)
        }} />
      </fieldset>}</div>
      <div {...tabPanel('image')}>{panel === 'image' && <fieldset className="vc-settings-panel" data-panel="image" disabled={saving}>
        <div className="vc-image-settings-grid">
          <form className="vc-settings-card" aria-labelledby={`${settingsId}-image-heading`} onSubmit={event => {
            event.preventDefault()
            if (!saving && imageRouteReady(imageOptions, imageRoute)) void saveImageConfig()
          }}>
            <div className="vc-settings-heading"><div><h3 id={`${settingsId}-image-heading`}>{t('imageGenerationDefaultTitle')}</h3><p>{t('imageGenerationHint')}</p></div></div>
            <div className="vc-image-route-fields">
              <div className="vc-settings-select-field"><span>{t('imageGenerationSource')}</span><SelectField matchAnchorWidth label={t('imageGenerationSource')} value={imageRoute.imageProvider} options={(imageOptions?.providers ?? []).map(provider => ({ value: provider.id, label: provider.name }))} disabled={!imageOptions} onChange={imageProvider => setImageRoute({ imageProvider, imageSourceId: '', imageModel: '' })} /></div>
              <div className="vc-settings-select-field"><span>{t(imageRoute.imageProvider === 'visual-curator-openai' ? 'imageGenerationApiKey' : 'imageGenerationCodexAccount')}</span><SelectField matchAnchorWidth label={t('imageGenerationAccount')} value={imageRoute.imageSourceId} options={[...(imageRoute.imageProvider === 'autoflow-codex' ? [{ value: '', label: t('imageGenerationAutomaticAccount') }] : []), ...(imageOptions?.providers.find(provider => provider.id === imageRoute.imageProvider)?.sources ?? []).map(source => ({ value: source.id, label: `${source.name}${!source.available ? ` · ${t('unconfigured')}` : source.modelError ? ` · ${t('modelsLoadError')}` : ''}` }))]} disabled={!imageOptions} onChange={imageSourceId => { const route = { imageProvider: imageRoute.imageProvider, imageSourceId }; setImageRoute({ ...route, imageModel: defaultImageModel(imageOptions, route) }) }} /></div>
              <div className="vc-settings-select-field vc-image-model-field"><span>{t('wallpaperImageModel')}</span><SelectField matchAnchorWidth label={t('wallpaperImageModel')} value={imageRoute.imageModel} options={[{ value: '', label: t('wallpaperAutomaticModel') }, ...imageModelsForRoute(imageOptions, imageRoute).map(model => ({ value: model.id, label: model.name }))]} disabled={!imageOptions} onChange={imageModel => setImageRoute({ ...imageRoute, imageModel })} /></div>
            </div>
            {imageError && !keyDialog && <p className="vc-notice" role="alert">{imageError}</p>}
            <div className="vc-settings-card-footer"><Button type="submit" variant="primary" disabled={saving || !imageRouteReady(imageOptions, imageRoute)} aria-busy={saving}>{saving && <StateDot state="ongoing" />}{t('imageGenerationSaveDefault')}</Button></div>
          </form>
          <section className="vc-settings-card vc-image-keys" aria-labelledby={`${settingsId}-keys-heading`}>
            <div className="vc-settings-heading"><div><h3 id={`${settingsId}-keys-heading`}>{t('imageGenerationKeys')}</h3><p>{t('imageGenerationKeysHint')}</p></div></div>
            {config.imageSources.apiKeys.length ? <div className="vc-image-key-list">{config.imageSources.apiKeys.map(profile => <div className="vc-image-key-row" key={profile.id}><div><span>{profile.label}</span><Tag tone={profile.configured ? 'success' : 'neutral'}>{t(profile.configured ? 'keySaved' : 'keyMissing')}</Tag></div><Button type="button" size="sm" variant="ghost" onClick={() => { setReplaceKeyId(profile.id); setReplaceKeyValue(''); setImageError(''); setKeyDialog('replace') }}>{t('imageGenerationEditKey')}</Button></div>)}</div> : <p className="vc-image-keys-empty">{t('imageGenerationKeysEmpty')}</p>}
            <div className="vc-settings-card-footer"><Button type="button" variant="outline" onClick={() => { setImageError(''); setKeyDialog('add') }}><ui.IconPlusOutlineRegular size={16} />{t('imageGenerationAddKey')}</Button></div>
          </section>
        </div>
      </fieldset>}</div>
      <div {...tabPanel('storage')}>{panel === 'storage' && <fieldset className="vc-settings-panel" data-panel="storage" disabled={saving}>
        <ImageStoragePanel configuration={config} actions={actions} invoke={actions.directCrop} t={t} onChanged={() => { if (onStorageChanged) onStorageChanged(); else void actions.reload() }} />
      </fieldset>}</div>
    </div>
    <Modal open={keyDialog !== null} onClose={closeKeyDialog} title={t(keyDialog === 'replace' ? 'imageGenerationReplaceKey' : 'imageGenerationAddKey')} closeLabel={t('close')} className="vc-dialog vc-image-key-modal" footer={<div className="vc-direct-dialog-actions"><Button variant="outline" disabled={saving || keySaving} onClick={closeKeyDialog}>{t('cancel')}</Button><Button variant="primary" type="submit" form={`${settingsId}-key-form`} disabled={saving || keySaving || (keyDialog === 'replace' ? !replaceKeyValue.trim() : !newKeyLabel.trim() || !newKeyValue.trim())} aria-busy={keySaving}>{keySaving && <StateDot state="ongoing" />}{t(keyDialog === 'replace' ? 'imageGenerationReplaceKey' : 'imageGenerationAddKey')}</Button></div>}>
      <form id={`${settingsId}-key-form`} onSubmit={event => { event.preventDefault(); if (!keySaving && !saving) void (keyDialog === 'replace' ? replaceImageKey() : addImageKey()) }}>
        <fieldset className="vc-settings-modal-fields vc-image-key-form" disabled={saving || keySaving}>
          <label htmlFor={`${settingsId}-key-name`}>{t('imageGenerationKeyLabel')}<Input id={`${settingsId}-key-name`} required readOnly={keyDialog === 'replace'} value={keyDialog === 'replace' ? config.imageSources.apiKeys.find(profile => profile.id === replaceKeyId)?.label ?? '' : newKeyLabel} maxLength={80} onChange={event => setNewKeyLabel(event.target.value)} /></label>
          <label htmlFor={`${settingsId}-key-value`}>{t('apiKey')}<Input id={`${settingsId}-key-value`} required type="password" autoComplete="new-password" value={keyDialog === 'replace' ? replaceKeyValue : newKeyValue} onChange={event => keyDialog === 'replace' ? setReplaceKeyValue(event.target.value) : setNewKeyValue(event.target.value)} /></label>
          <p className="vc-settings-description">{t('imageGenerationKeysHint')}</p>
          {imageError && <p className="vc-notice" role="alert">{imageError}</p>}
        </fieldset>
      </form>
    </Modal></>
  }
}
