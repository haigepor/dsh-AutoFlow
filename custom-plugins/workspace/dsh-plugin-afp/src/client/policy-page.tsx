/** @jsxRuntime classic */
/** @jsx React.createElement */
/** @jsxFrag React.Fragment */
/** AFP Admission Policy reference page aligned with Visual Curator sourcing-policy.tsx. */
import { AFP_CURATION_SKILLS } from '../shared/afp-curation-skills.js'
import type { AfpState, AfpStore, AfpText } from './contract.ts'

/** @param React Shared React runtime. @param ui Shared primitives. @param t Locale lookup. @param store Shared AFP store. @returns Policy page component. */
export function createPolicyPage(
  React: typeof import('react'),
  ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client'),
  t: AfpText,
  store: AfpStore,
) {
  const { SegmentedTabs, Tag } = ui
  const rules = [
    ['P1', ui.IconSearchOutlineRegular],
    ['P2', ui.IconClockOutlineRegular],
    ['P3', ui.IconCopyOutlineRegular],
    ['P4', ui.IconGlobeOutlineRegular],
  ] as const

  return function PolicyPage({ state }: { state: AfpState }) {
    const scope = state.policyScope ?? 'movie-poster'
    const tabsId = React.useId()
    const panelId = `${tabsId}-panel`

    return <div className="afp-doc-view">
      <article className="afp-doc-page afp-reference-page afp-policy-page">
        <header className="afp-topbar">
          <div className="afp-topbar-title">
            <h2>{t('tab_policy')}</h2>
          </div>
          <div className="afp-topbar-actions">
            {SegmentedTabs ? <SegmentedTabs
              size="sm"
              label={t('tab_policy')}
              value={scope}
              onChange={next => store.set({ policyScope: next })}
              items={[
                { value: 'movie-poster', id: `${tabsId}-mp`, panelId, label: t('skillName_movie-poster') },
                { value: 'global', id: `${tabsId}-global`, panelId, label: t('policyScopeGlobal') },
              ]}
            /> : null}
          </div>
        </header>

        <div id={panelId} role="tabpanel" aria-labelledby={`${tabsId}-${scope === 'global' ? 'global' : 'mp'}`} className="afp-policy-body">
          {scope === 'movie-poster' ? <>
            <div className="afp-scope-bar">
              <span className="afp-scope-icon" aria-hidden="true">
                {ui.IconShieldOutlineRegular ? <ui.IconShieldOutlineRegular size={16} /> : null}
              </span>
              <p>{t('policyMoviePosterScope')}</p>
            </div>

            <section className="afp-policy-section afp-policy-rules">
              <div className="afp-policy-section-head">
                <h3>{t('policyRulesHeading')}</h3>
              </div>
              <div className="afp-policy-sheet">
                {rules.map(([code, Icon]) => <div key={code} className="afp-policy-cell">
                  <span className="afp-rule-icon" aria-hidden="true">{Icon ? <Icon size={18} /> : code}</span>
                  <div>
                    <strong>{t(`policyRuleTitle_${code}`)}</strong>
                    <p>{t(`policyRuleDesc_${code}`)}</p>
                  </div>
                </div>)}
              </div>
            </section>

            <section className="afp-policy-section">
              <div className="afp-policy-section-head">
                <h3>{t('policyPipelineHeading')}</h3>
              </div>
              <div className="afp-pipeline-track">
                {(['01', '02', '03'] as const).map(step => <div key={step} className="afp-pipeline-node">
                  <span className="afp-step-badge">{step}</span>
                  <strong>{t(`policyStepTitle_${step}`)}</strong>
                  <p className="afp-muted">{t(`policyStepDesc_${step}`)}</p>
                </div>)}
              </div>
            </section>

            <section className="afp-policy-section">
              <div className="afp-policy-section-head">
                <h3>{t('policyOutcomesHeading')}</h3>
              </div>
              <div className="afp-outcome-grid">
                <div className="afp-outcome-card">
                  {Tag ? <Tag tone="success">{t('filter_kept')}</Tag> : <strong>{t('filter_kept')}</strong>}
                  <p>{t('policyOutcomeKept')}</p>
                </div>
                <div className="afp-outcome-card">
                  {Tag ? <Tag tone="neutral">{t('filter_rejected')}</Tag> : <strong>{t('filter_rejected')}</strong>}
                  <p>{t('policyOutcomeRejected')}</p>
                </div>
                <div className="afp-outcome-card">
                  {Tag ? <Tag tone="warning">{t('filter_failed')}</Tag> : <strong>{t('filter_failed')}</strong>}
                  <p>{t('policyOutcomeFailed')}</p>
                </div>
              </div>
            </section>
          </> : <>
            <div className="afp-scope-bar">
              <span className="afp-scope-icon" aria-hidden="true">
                {ui.IconShieldOutlineRegular ? <ui.IconShieldOutlineRegular size={16} /> : null}
              </span>
              <p>{t('policyGlobalScope')}</p>
            </div>
            <div className="afp-table-tray">
              <div className="afp-table-scroll">
                <table className="afp-data-table">
                  <thead>
                    <tr>
                      <th scope="col">{t('tab_skills')}</th>
                      <th scope="col">{t('targetCollection')}</th>
                      <th scope="col" className="afp-num">{t('threshold')}</th>
                      <th scope="col">{t('policyCoreGates')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {AFP_CURATION_SKILLS.filter(skill => skill.category !== null).map(skill => <tr key={skill.id}>
                      <td><strong>{t(`skillName_${skill.id}`)}</strong></td>
                      <td data-label={t('targetCollection')}>{skill.defaultCollection}</td>
                      <td className="afp-num" data-label={t('threshold')}>{skill.defaultThreshold.toFixed(2)}</td>
                      <td className="afp-muted">{t(`skillSummary_${skill.id}`)}</td>
                    </tr>)}
                  </tbody>
                </table>
              </div>
            </div>
          </>}
        </div>
      </article>
    </div>
  }
}
