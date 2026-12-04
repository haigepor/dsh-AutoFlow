/** Production canvas with explicit native child receipts and a controlled sidebar. */
import React from 'react'
import { createRoot } from 'react-dom/client'
import * as UI from '../../../../../packages/client/ui-primitives/src/index.ts'
import { installIconSprite } from '../../../../../packages/client/ui-theme/src/client/icon-sprite.ts'
import { createAutomaticWorkflowCanvas } from '../../src/client/workflow-canvas.tsx'
import { zh } from '../../src/client/workbench-locale.ts'
import pluginCss from '../../src/client/entry.css'
import '../../src/client/workflow-canvas.css'
import '@xyflow/react/dist/style.css'
import '../../../../../packages/client/ui-theme/src/styles/base.css'
import '../../../../../packages/client/ui-theme/src/styles/corner-shape.css'
import '../../../../../packages/client/ui-theme/src/styles/design-platform.css'
import '../../../../../packages/client/ui-theme/src/styles/personalization.css'

const h = React.createElement, Canvas = createAutomaticWorkflowCanvas(React, UI)
installIconSprite({ effect: work => work(), on: () => () => {} }, undefined)
const css = document.createElement('style'); css.textContent = pluginCss; document.head.append(css)
const state = { empty: false, revision: 0, opened: [], status: 'running' }
const tasks = {
  plan: { taskId: 'plan', requestId: 'plan', stage: 'planning', label: '检索方向规划', status: 'completed', childSessionId: 'planner', commitCallId: 'commit-plan' },
  direction1: { taskId: 'direction1', requestId: 'direction1', stage: 'retrieving', label: '方向 1 · 户外自然光人物', status: 'running', childSessionId: 'retriever-one' },
  direction2: { taskId: 'direction2', requestId: 'direction2', stage: 'retrieving', label: '方向 2 · 服装纹理与浅景深', status: 'running', childSessionId: 'retriever-two' },
  screen: { taskId: 'screen', requestId: 'screen', stage: 'screening', label: '候选粗筛 · 6 张', status: 'completed', childSessionId: 'screener', commitCallId: 'commit-screen' },
  review: { taskId: 'review', requestId: 'review', stage: 'reviewing', label: '候选逐图复核', status: 'running', childSessionId: 'reviewer' },
}
const batches = { deleting: [], styleId: 'agent-style', batchId: '', loading: false, error: false }
const datasets = { entries: [], submissions: [], loading: false, error: false, watched: [], dismissed: [], pageIds: [], total: 0 }
const launches = { entries: [], loading: false, error: '' }
const actions = { watch: () => () => {}, select: () => {}, refresh: () => {}, more: async () => {}, moreImages: async () => {}, remove: async () => {}, removeWorkflow: async () => {} }
const noop = () => {}
const context = {
  style: { styleId: 'agent-style', name: '户外自然光', referenceIds: [], modelProfile: null }, referenceImages: [], busy: false, canSearch: true,
  useDatasets: select => select(datasets), useLaunches: select => select(launches), launches: { retry: async () => {}, forget: noop },
  onReferences: noop, onAnalyze: noop, onAnalysis: noop, onDatasets: noop, onRefreshDatasets: noop, onGenerateDataset: noop, onOrganize: noop, onSearch: noop, onCrop: async () => {}, onProfile: noop,
  profileActions: { execute: async () => {}, reconcileProfile: noop },
  batchSidebar: { async withReadySession(_id, signal, open) { signal.throwIfAborted(); open() }, bind: () => () => {}, open: () => state.opened.push('main'), openCatalog: noop, openWorker: worker => state.opened.push(worker.sessionId) },
}
const root = createRoot(document.getElementById('root'))
function render() {
  const batch = { runId: 'agent-run', sessionId: 'main', kind: 'search', status: state.status, createdAt: '2026-11-24T00:00:00Z', taskBrief: '按照冻结数据集寻找户外自然光、服装质感与浅景深的图片', matched: 0, targetCount: 10, unavailable: false, images: [], agents: { version: 'search-agent-batch-v1', mainSessionId: 'main', tasks }, progress: { stage: 'reviewing', counts: { candidates: 48, screeningReviewed: 12, deepReviewed: 3 }, requests: 8 } }
  batches.page = { styleId: 'agent-style', batches: state.empty ? [] : [batch], totalBatches: state.empty ? 0 : 1, totalMatches: 0 }
  root.render(h(Canvas, { styleId: 'agent-style', t: key => zh[key], workflow: context, useBatches: select => select(batches), actions, onOpen: async () => state.opened.push('main'), key: state.empty ? 'empty' : 'batch' }))
}
window.searchAgentFixture = { state, update() { state.revision++; render() }, hostDirect() { delete tasks.direction1.childSessionId; delete tasks.direction2.childSessionId; render() }, empty() { state.empty = true; render() }, theme(dark) { document.body.toggleAttribute('data-ds-dark-theme', dark) }, pause() { state.status = 'paused'; render() } }
render()
