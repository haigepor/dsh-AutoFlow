/** @jsxRuntime classic */
/** @jsx React.createElement */
/** Clothing policy guidance for the search, original, and export review stages. */
import { sourcingRuleIds, sourcingPolicyVersion, type SourcingStage } from '../shared/sourcing.ts'
import type { WorkbenchText } from './workbench-locale.ts'

/** Locale keys for the exact image reviewed in each stage. */
export const sourcingStageLabels = {
  preview: 'sourcingPreviewStage', original: 'sourcingOriginalStage', final: 'sourcingFinalStage',
} as const satisfies Record<SourcingStage, Parameters<WorkbenchText>[0]>

const stageDetails = {
  preview: 'sourcingPreviewDetail', original: 'sourcingOriginalDetail', final: 'sourcingFinalDetail',
} as const

const stages = ['preview', 'original', 'final'] as const

const outcomes = [
  ['pass', 'sourcingPass', 'sourcingPolicyPassDetail', 'IconCheckCircleOutlineRegular'],
  ['fail', 'sourcingFail', 'sourcingPolicyFailDetail', 'IconCloseCircleFillRegular'],
  ['unclear', 'sourcingUnclear', 'sourcingPolicyUnclearDetail', 'IconInfoOutlineRegular'],
] as const

/** @param React Shared React runtime. @param ui Shared controls. @returns The read-only policy page. */
export function createSourcingPolicy(React: typeof import('react'), ui: typeof import('@deepseek-ai/dsh-client-ui-primitives/client')) {
  const { Tag } = ui
  return function SourcingPolicy({ t }: { t: WorkbenchText }) {
    return <article className="vc-sourcing-policy">
      <header className="vc-policy-header">
        <div className="vc-policy-title-row"><h2>{t('sourcingPolicy')}</h2><Tag tone="neutral">{sourcingPolicyVersion}</Tag></div>
        <p>{t('sourcingPolicyIntro')}</p>
      </header>
      <div className="vc-policy-scope-bar"><ui.IconShieldOutlineRegular size={16} aria-hidden="true" /><p>{t('sourcingPolicyScope')}</p></div>
      <section className="vc-policy-section">
        <div className="vc-policy-section-head"><h3>{t('sourcingPolicyRules')}</h3><span className="vc-sourcing-count">{t('sourcingPolicyRuleCount').replace('{count}', String(sourcingRuleIds.length))}</span></div>
        <ol className="vc-policy-rules-sheet">
          {sourcingRuleIds.map(rule => <li key={rule}>
            <span className="vc-policy-rule-code">{rule}</span>
            <div className="vc-policy-rule-copy"><h4>{t(`sourcingRule${rule}`)}</h4><p>{t(`sourcingRule${rule}Detail`)}</p></div>
          </li>)}
        </ol>
      </section>
      <section className="vc-policy-section">
        <h3>{t('sourcingPolicyStages')}</h3>
        <ol className="vc-policy-pipeline">
          {stages.map((stage, index) => <li key={stage}>
            <div className="vc-policy-step-track"><span className="vc-policy-step" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span></div>
            <div className="vc-policy-stage-body"><h4>{t(sourcingStageLabels[stage])}</h4><p>{t(stageDetails[stage])}</p></div>
          </li>)}
        </ol>
      </section>
      <section className="vc-policy-section">
        <h3>{t('sourcingPolicyOutcomes')}</h3>
        <div className="vc-policy-outcomes-grid">
          {outcomes.map(([tone, titleKey, detailKey, iconName]) => {
            const Icon = ui[iconName]
            return <article key={tone} className="vc-policy-outcome-card" data-tone={tone}>
              <div className="vc-policy-outcome-head"><span className="vc-policy-outcome-icon"><Icon size={16} aria-hidden="true" /></span><h4>{t(titleKey)}</h4></div>
              <p>{t(detailKey)}</p>
            </article>
          })}
        </div>
      </section>
    </article>
  }
}
