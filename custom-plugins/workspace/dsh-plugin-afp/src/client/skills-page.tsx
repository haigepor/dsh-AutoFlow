/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** AFP Curation Skills roster and detail editor with bespoke skill glyphs and HeroUI card hierarchy. */
import { AFP_CURATION_SKILLS, getAfpCurationSkill } from '../shared/afp-curation-skills.js'
import type { AfpSkillId, AfpState, AfpStore, AfpText } from './contract.ts'

function countQueryPhrases(queryGroups: Record<string, readonly string[]>): number {
  let total = 0
  for (const terms of Object.values(queryGroups)) total += terms.length
  return total
}

function renderSkillGlyph(React: typeof import('react'), skillId: string, size: number) {
  const shared = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.65,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': 'true' as const,
  }
  switch (skillId) {
    case 'movie-poster':
      return <svg {...shared}>
        <rect x="4.5" y="2.75" width="15" height="18.5" rx="2.5" />
        <path d="M8 2.75v18.5M16 2.75v18.5M4.5 7.5H8M16 7.5h3.5M4.5 16.5H8M16 16.5h3.5" />
        <path d="M10.8 10.2l3 1.8-3 1.8v-3.6z" fill="currentColor" stroke="none" />
      </svg>
    case 'animals':
      return <svg {...shared}>
        <ellipse cx="7.2" cy="9.2" rx="1.65" ry="2.2" />
        <ellipse cx="12" cy="7.2" rx="1.75" ry="2.35" />
        <ellipse cx="16.8" cy="9.2" rx="1.65" ry="2.2" />
        <path d="M12 12.2c-2.8 0-4.9 2.25-4.9 4.55 0 1.4 1.05 2.45 2.45 2.45 1 0 1.65-.45 2.45-.45s1.45.45 2.45.45c1.4 0 2.45-1.05 2.45-2.45 0-2.3-2.1-4.55-4.9-4.55z" />
      </svg>
    case 'landscape':
      return <svg {...shared}>
        <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
        <circle cx="8.5" cy="9.2" r="1.4" />
        <path d="M4.2 16.8l4.4-4.5 3.1 3.1 2.9-3.5 5.2 4.9" />
      </svg>
    case 'celestial-body-wallpaper':
      return <svg {...shared}>
        <circle cx="12" cy="12" r="5" />
        <path d="M4.2 15.8c-1.1-1.4 1.7-4.5 6.3-6.7 4.6-2.2 9.1-2.8 10.2-1.4 1.1 1.4-1.7 4.5-6.3 6.7-4.6 2.2-9.1 2.8-10.2 1.4z" />
        <circle cx="18.2" cy="5.6" r="0.9" fill="currentColor" stroke="none" />
      </svg>
    case 'food':
      return <svg {...shared}>
        <path d="M12 6.2a1.3 1.3 0 1 0 0-2.6 1.3 1.3 0 0 0 0 2.6z" />
        <path d="M4.5 16.2a7.5 7.5 0 0 1 15 0" />
        <path d="M3 16.2h18M5.2 19.2h13.6" />
      </svg>
    default:
      return <svg {...shared}>
        <circle cx="11" cy="11" r="6.8" />
        <path d="M4.5 11h13M11 4.2c1.8 1.9 2.7 4.2 2.7 6.8S12.8 15.9 11 17.8C9.2 15.9 8.3 13.6 8.3 11S9.2 6.1 11 4.2z" />
        <path d="M16.2 16.2l4 4" />
      </svg>
  }
}

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @returns Curation Skills page component. */
export function createSkillsPage(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
) {
  const { Button, Input, SegmentedTabs, Tag } = ui

  return function SkillsPage({
    state,
    onOpenPolicy,
  }: {
    state: AfpState
    onOpenPolicy: (scope: 'movie-poster' | 'global') => void
  }) {
    const [detailTab, setDetailTab] = React.useState<'criteria' | 'binding'>('criteria')
    const [editing, setEditing] = React.useState(false)
    const [queryDraft, setQueryDraft] = React.useState('')
    const [thresholdDraft, setThresholdDraft] = React.useState('')
    const [notesDraft, setNotesDraft] = React.useState('')
    const detailTabsId = React.useId()
    const detailPanelId = `${detailTabsId}-panel`

    const activeDetailId = state.activeSkillDetailId
    const bindings = state.regions.collections.data?.bindings ?? []

    const openDetail = (skillId: AfpSkillId) => {
      const skill = getAfpCurationSkill(skillId)
      setDetailTab('criteria')
      setEditing(false)
      store.set({ activeSkillDetailId: skill.id })
    }

    const resolveTargetName = (skillId: AfpSkillId) => {
      const skill = getAfpCurationSkill(skillId)
      if (!skill.category) return t('skillManualCollection')
      const bound = bindings.find(item => item.category === skill.category)
      return bound?.name || skill.defaultCollection
    }

    if (!activeDetailId) {
      return <div className="afp-doc-view">
        <div className="afp-doc-page afp-skills-page">
          <header className="afp-topbar afp-skills-topbar">
            <div className="afp-skills-heading">
              <div className="afp-topbar-title">
                <h2>{t('tab_skills')}</h2>
                <span className="afp-skills-count">{AFP_CURATION_SKILLS.length}</span>
              </div>
              <p className="afp-skills-subtitle">{t('skillsPageSubtitle')}</p>
            </div>
            <div className="afp-topbar-actions">
              <Button variant="outline" size="sm" className="afp-pill-btn" onClick={() => onOpenPolicy('movie-poster')}>
                {t('tab_policy')}
              </Button>
            </div>
          </header>

          <section className="afp-roster-group">
            <div className="afp-skills-section-head">
              <h3>{t('skillsBuiltInGroup')}</h3>
              <span className="afp-skills-active-summary">
                {`${t('skillActiveBadge')} · ${t(`skillName_${state.activeSkillId || 'movie-poster'}`)}`}
              </span>
            </div>
            <ul className="afp-skill-grid">
              {AFP_CURATION_SKILLS.map(skill => {
                const skillId = skill.id as AfpSkillId
                const draft = state.skillDrafts?.[skill.id]
                const threshold = draft?.threshold ?? skill.defaultThreshold
                const isSelected = state.activeSkillId === skill.id
                const phraseCount = countQueryPhrases(skill.queryGroups)
                const subParts = [
                  t(skill.supportsVisualTriage ? 'skillModeVisual' : 'skillModeDirect'),
                  t('skillPhrasesCount', { count: phraseCount }),
                  ...(skill.portraitCards ? [t('skillPortraitTag')] : []),
                ]
                return <li
                  key={skill.id}
                  className="afp-skill-card"
                  data-active={isSelected ? 'true' : undefined}>
                  <div className="afp-skill-card-top">
                    <span className={`afp-skill-icon${isSelected ? ' is-active' : ''}`}>
                      {renderSkillGlyph(React, skill.id, 19)}
                    </span>
                    <div className="afp-skill-card-head">
                      <div className="afp-skill-title-row">
                        <button
                          type="button"
                          className="afp-skill-open"
                          data-skill-id={skill.id}
                          onClick={() => openDetail(skillId)}>
                          {t(`skillName_${skill.id}`)}
                        </button>
                        {isSelected ? <span className="afp-skill-active-pill">
                          <span className="afp-skill-active-dot" aria-hidden="true" />
                          {t('skillActiveBadge')}
                        </span> : null}
                        {skill.id === 'movie-poster' && Tag ? <Tag tone="info">{t('skillRecommendedBadge')}</Tag> : null}
                        {draft && Tag ? <Tag tone="neutral">{t('skillCustomBadge')}</Tag> : null}
                      </div>
                      <span className="afp-skill-subtitle">{subParts.join(' · ')}</span>
                    </div>
                    <div className="afp-skill-card-actions">
                      <Button
                        type="button"
                        size="sm"
                        variant={isSelected ? 'ghost' : 'outline'}
                        className="afp-skill-use-btn"
                        onClick={() => store.selectSkill(skillId, { syncQuery: true, switchToSearch: true })}>
                        {t('skillQuickUse')}
                      </Button>
                    </div>
                  </div>

                  <p className="afp-skill-summary">{t(`skillSummary_${skill.id}`)}</p>

                  <div className="afp-skill-card-foot">
                    <div className="afp-skill-telemetry">
                      <span className="afp-skill-threshold">
                        {`${t('threshold')} ${threshold.toFixed(2)}`}
                      </span>
                      <span className="afp-skill-dot" aria-hidden="true">·</span>
                      <span className="afp-skill-target" title={resolveTargetName(skillId)}>
                        {resolveTargetName(skillId)}
                      </span>
                    </div>
                    <span className="afp-skill-cue" aria-hidden="true">
                      <span>{t('skillConfigureCue')}</span>
                      {ui.IconChevronRightOutlineRegular ? <ui.IconChevronRightOutlineRegular size={13} /> : '›'}
                    </span>
                  </div>
                </li>
              })}
            </ul>
          </section>
        </div>
      </div>
    }

    const skill = getAfpCurationSkill(activeDetailId)
    const skillId = skill.id as AfpSkillId
    const saved = state.skillDrafts?.[skill.id]
    const effectiveThreshold = saved?.threshold ?? skill.defaultThreshold
    const parsedThreshold = Number(thresholdDraft)
    const thresholdValid = Number.isFinite(parsedThreshold) && parsedThreshold >= 0.8 && parsedThreshold <= 1
    const isSelected = state.activeSkillId === skill.id

    const saveDraft = () => {
      if (!thresholdValid) return
      store.updateSkillDraft(skillId, {
        defaultQuery: queryDraft.trim(),
        threshold: parsedThreshold,
        notes: notesDraft.trim(),
      })
      setEditing(false)
      store.set({ toast: 'skillDraftSaved' })
    }

    const query = saved?.defaultQuery ?? skill.defaultSearchQuery
    const notes = saved?.notes ?? t(`skillCriteriaNotes_${skill.id}`)
    const target = resolveTargetName(skillId)
    const startEditing = () => {
      setDetailTab('criteria')
      setQueryDraft(query)
      setThresholdDraft(String(effectiveThreshold))
      setNotesDraft(notes)
      setEditing(true)
    }

    return <div className="afp-doc-view">
      <div className="afp-doc-page afp-reference-page">
        <header className="afp-topbar">
          <Button size="sm" variant="ghost" className="afp-detail-crumb" onClick={() => store.set({ activeSkillDetailId: '' })}>
            {ui.IconChevronLeftOutlineRegular ? <ui.IconChevronLeftOutlineRegular size={16} /> : '‹'}
            {t('tab_skills')}
          </Button>
          <div className="afp-topbar-actions">
            {editing ? <>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>{t('cancel')}</Button>
              <Button size="sm" variant="primary" disabled={!thresholdValid} onClick={saveDraft}>{t('save')}</Button>
            </> : <>
              <Button size="sm" variant="outline" onClick={startEditing}>
                {ui.IconEditOutlineRegular ? <ui.IconEditOutlineRegular size={14} /> : null}
                {t('editSkill')}
              </Button>
              <Button size="sm" variant="primary" onClick={() => store.selectSkill(skillId, { syncQuery: true, switchToSearch: true })}>
                {ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={14} /> : null}
                {t('useSkillInSearch')}
              </Button>
            </>}
          </div>
        </header>

        <section className="afp-skill-detail-hero">
          <span className="afp-skill-hero-avatar">{renderSkillGlyph(React, skill.id, 26)}</span>
          <div className="afp-skill-hero-copy">
            <div className="afp-skill-title-row">
              <h2>{t(`skillName_${skill.id}`)}</h2>
              {isSelected ? <span className="afp-skill-active-pill">
                <span className="afp-skill-active-dot" aria-hidden="true" />
                {t('skillActiveBadge')}
              </span> : null}
              {Tag ? <Tag tone="neutral">{t(saved ? 'skillCustomBadge' : 'skillBuiltInTag')}</Tag> : null}
            </div>
            <p>{t(`skillSummary_${skill.id}`)}</p>
          </div>
        </section>

        <div className="afp-skill-detail-nav">
          {SegmentedTabs ? <SegmentedTabs
            size="sm"
            label={t('tab_skills')}
            value={detailTab}
            onChange={setDetailTab}
            items={[
              { value: 'criteria', id: `${detailTabsId}-criteria`, panelId: detailPanelId, label: t('skillTabCriteria') },
              { value: 'binding', id: `${detailTabsId}-binding`, panelId: detailPanelId, label: t('skillTabBinding') },
            ]}
          /> : null}
          {detailTab === 'criteria' ? <div className="afp-skill-meta">
            <span>
              {ui.IconFolderOpenOutlineRegular ? <ui.IconFolderOpenOutlineRegular size={15} /> : null}
              {target}
            </span>
            <span>{t('skillPolicyVersionLabel')} · {skill.policyVersion}</span>
          </div> : null}
        </div>

        <div id={detailPanelId} role="tabpanel" aria-labelledby={`${detailTabsId}-${detailTab}`}>
          {detailTab === 'criteria' ? <div className="afp-criteria-grid">
            <section className="afp-reference-card">
              <h3>
                {ui.IconSearchOutlineRegular ? <ui.IconSearchOutlineRegular size={17} /> : null}
                {t('skillQueryMatrixHeading')}
                <span className="afp-skill-total">{t('skillPhrasesCount', { count: countQueryPhrases(skill.queryGroups) })}</span>
              </h3>
              <dl className="afp-skill-query-matrix">
                {Object.entries(skill.queryGroups).map(([group, terms]) => <div key={group}>
                  <dt>{t(`posterLang_${group}`)}</dt>
                  <dd>
                    {(terms as readonly string[]).map(term => <span key={term} className="afp-skill-term"
                      data-default={term === (editing ? queryDraft.trim() : query) || undefined}>
                      {term}
                    </span>)}
                  </dd>
                </div>)}
              </dl>
            </section>
            <section className="afp-reference-card">
              <h3>
                {ui.IconSlidersTwoOutlineRegular ? <ui.IconSlidersTwoOutlineRegular size={17} /> : null}
                {t(skill.supportsVisualTriage ? 'skillVisualContractHeading' : 'skillModeDirect')}
              </h3>
              <div className="afp-criteria-fields">
                <div className="afp-criteria-values">
                  <div className="afp-field">
                    <span>{t('skillDefaultQueryLabel')}</span>
                    {editing ? <Input className="afp-input" aria-label={t('skillDefaultQueryLabel')}
                      value={queryDraft} onChange={event => setQueryDraft(event.target.value)} />
                      : <strong>{query || '—'}</strong>}
                  </div>
                  <div className="afp-field">
                    <span>{t('threshold')}{editing ? ' (0.80 – 1.00)' : ''}</span>
                    {editing ? <Input className="afp-input" type="number" min="0.8" max="1" step="0.01"
                      aria-label={t('threshold')} aria-invalid={!thresholdValid}
                      value={thresholdDraft} onChange={event => setThresholdDraft(event.target.value)} />
                      : <strong>{effectiveThreshold.toFixed(2)}</strong>}
                  </div>
                </div>
                <div className="afp-field">
                  <span>{t('skillNegativesLabel')}</span>
                  <p>{t(`skillNegatives_${skill.id}`)}</p>
                </div>
                <div className="afp-field">
                  <span>{t('skillCriteriaNotesLabel')}{editing ? ' (Markdown)' : ''}</span>
                  {editing ? <textarea className="afp-skill-notes" rows={5} aria-label={t('skillCriteriaNotesLabel')}
                    value={notesDraft} onChange={event => setNotesDraft(event.target.value)} />
                    : <p className="afp-notes-copy">{notes || '—'}</p>}
                </div>
              </div>
            </section>
          </div> : <section className="afp-reference-card afp-binding-card">
            <h3>
              {ui.IconFolderOpenOutlineRegular ? <ui.IconFolderOpenOutlineRegular size={17} /> : null}
              {t(skill.category ? 'skillTargetBindingHeading' : 'skillManualCollection')}
            </h3>
            <dl className="afp-binding-values">
              <div><dt>{t('targetCollection')}</dt><dd>{target}</dd></div>
              <div><dt>{t('threshold')}</dt><dd>{effectiveThreshold.toFixed(2)}</dd></div>
              <div><dt>{t('skillPolicyVersionLabel')}</dt><dd>{skill.policyVersion}</dd></div>
            </dl>
            {skill.category ? <p>{t('bindingHint')}</p> : null}
            <div className="afp-row">
              {skill.category ? <Button size="sm" variant="outline" disabled={state.busy}
                onClick={() => { if (skill.category) void store.openBinding(skill.category) }}>
                {t('manageCategoryBinding')}
              </Button> : null}
              <Button variant="ghost" size="sm" onClick={() => onOpenPolicy(skill.id === 'movie-poster' ? 'movie-poster' : 'global')}>
                {t('viewAdmissionPolicy')}
                {ui.IconChevronRightOutlineRegular ? <ui.IconChevronRightOutlineRegular size={14} /> : null}
              </Button>
            </div>
          </section>}
        </div>
      </div>
    </div>
  }
}
