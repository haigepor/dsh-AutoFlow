/** Settled execution must expose the image's unresolved evidence without approving or rerunning it. */
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import Module from 'node:module'
import {dirname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {JSDOM} from 'jsdom'
const root=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url),React=require('react'),{act}=React,{createRoot}=require('react-dom/client')
const contents="export {imageWorkflowWindow} from './src/client/workflow-image-branches.ts';export {createWallpaperCanvas} from './src/client/wallpaper-canvas.tsx';export {createWallpaperStageReasoning,wallpaperStageModelActivity} from './src/client/wallpaper-stage-reasoning.tsx';export {wallpaperPlanSchema,wallpaperSettingsSchema} from './src/shared/wallpaper.ts';export {zh} from './src/client/workbench-locale.ts';export {EmbeddedConversation,EmbeddedConversationBody} from '../../../packages/client/ui-conversation/src/client/skeleton/EmbeddedConversation.tsx';"+['Button','Tag','StateDot','Menu','Tooltip','Modal','DisclosureRow'].map(name=>"export {"+name+"} from '../../../packages/client/ui-primitives/src/client/"+name+".tsx';").join('')
const compiled=await build({stdin:{contents,resolveDir:root,loader:'ts'},outfile:resolve(root,'tests/direct-crop-status-memory.cjs'),bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',external:['react','react/*','react-dom','react-dom/*'],loader:{'.css':'empty','.webp':'empty'},logLevel:'silent'})
const filename=resolve(root,'tests/direct-crop-status-memory.cjs'),capsule=new Module(filename);capsule.filename=filename;capsule.paths=Module._nodeModulePaths(dirname(filename));capsule._compile(compiled.outputFiles.find(file=>file.path.endsWith('.cjs')).text,filename)
const {createWallpaperCanvas,wallpaperPlanSchema,wallpaperSettingsSchema,zh,Button,Tag,StateDot,Menu,Tooltip,Modal}=capsule.exports,icon=()=>null,ui={Button,Tag,StateDot,Menu,Tooltip,Modal,IconBrowseOutlineRegular:icon,IconChevronDownOutlineRegular:icon,IconInfoOutlineRegular:icon,IconClockOutlineRegular:icon,IconEditOutlineRegular:icon,IconDownloadOutlineRegular:icon,IconPauseOutlineRegular:icon,IconFullscreenOutlineRegular:icon,IconRefreshOutlineRegular:icon}
const expected=JSON.parse(await readFile(new URL('./fixtures/direct-crop-status.expected.json',import.meta.url),'utf8'))
async function fixture(work){const keys=['window','document','HTMLElement','HTMLButtonElement','MutationObserver','Element','Node','getComputedStyle','IS_REACT_ACT_ENVIRONMENT'],previous=new Map(keys.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)])),dom=new JSDOM('<div id="root"></div>',{url:'https://isolated.example/',pretendToBeVisual:true});Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,HTMLButtonElement:dom.window.HTMLButtonElement,MutationObserver:dom.window.MutationObserver,Element:dom.window.Element,Node:dom.window.Node,getComputedStyle:dom.window.getComputedStyle.bind(dom.window),IS_REACT_ACT_ENVIRONMENT:true});const rendered=createRoot(document.getElementById('root'));try{await work(rendered)}finally{await act(async()=>rendered.unmount());dom.window.close();for(const key of keys){const descriptor=previous.get(key);if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]}}}
const modelFrame = work => act(async () => { work(); await new Promise(resolve => window.requestAnimationFrame(resolve)) })
function controller(){const plan=wallpaperPlanSchema.parse({version:1,imageVersionId:'source',mode:'scene',subject:'林间道路上的轿车',evidence:'暗部车轮轮廓仍不清晰',priorities:[],anchors:[],truncations:[],uncertainties:[expected.reason],regions:[{name:'轿车',role:'subject',rect:{x:0.39,y:0.44,width:0.24,height:0.17}}],placement:{scale:0.656,left:-170,top:0},reason:'保留主体'}),attempt={revision:1,plan,checks:['uncertain-subject'],needsOutpaint:false},item={imageVersionId:'source',originalId:'source',familyId:'family',status:'needs-review',edits:0,attempts:[attempt],reason:expected.reason},events=[];return {events,attempt,item,downloads:{},busy:false,value:{runId:'run',sourceRunId:'source-run',status:'completed',settings:wallpaperSettingsSchema.parse({}),total:1,offset:0,state:{version:2,sourceRunId:'source-run',skillVersion:'fixture',items:[item],budgetStopped:false},counts:{passed:0,'needs-review':1},resources:{},previewResources:{},sourceImages:{},warnings:[]},setDetails:step=>events.push({details:step}),editPlan:()=>events.push({edit:true}),reinspect:()=>events.push({detail:true}),control:command=>events.push({command}),continue:()=>events.push({continue:true})}}
test('the planning card shows the unresolved evidence instead of only a generic pending label',async()=>fixture(async rendered=>{const control=controller(),components=createWallpaperCanvas(React,ui);await act(async()=>rendered.render(React.createElement(components.ImageStepCard,{kind:'planning',stage:'planning',control,t:key=>zh[key]})));assert(document.querySelector('[role="alert"]')?.textContent.includes(expected.reason),'The card must expose the reason that stopped this image');assert.equal(control.events.length,0)}))

test('a canvas model disclosure follows only the current image step and clears on selecting another image', async () => fixture(async rendered => {
  const { createWallpaperStageReasoning, wallpaperStageModelActivity, DisclosureRow } = capsule.exports
  const { item, value } = controller()
  value.status = 'running'
  const StageReasoning = createWallpaperStageReasoning(React, { ...ui, DisclosureRow, IconThinkOutlineRegular: icon })
  value.preparationSession = { sessionId: 'lead', cropSessionId: 'crop', expansionSessionId: 'expand' }
  item.preparation = { sourceImageVersionId: 'source', revision: 1, requestId: 'vc-prepare:run:source:1:placement-edges:2', receipts: [] }
  assert.equal(wallpaperStageModelActivity(value, item, 'planning'), undefined)
  const active = wallpaperStageModelActivity(value, item, 'rendering')
  assert.equal(active.source.request.sessionId, 'crop')
  let deliver, released = false
  const liveConversation = { watch(request, callback) {
    assert.equal(request.requestId, item.preparation.requestId)
    deliver = callback
    return () => { released = true }
  } }
  let isStreaming
  const renderFactorySlot = (name, props) => {
    assert.equal(name, 'conversation.chat.reasoning.content')
    isStreaming = props.running
    return props.text
  }
  await act(async () => rendered.render(React.createElement(StageReasoning, { activity: active, liveConversation, renderFactorySlot, t: key => zh[key] })))
  assert.equal(document.querySelector('.vc-workflow-model-waiting').textContent, '')
  assert.equal(document.querySelector('.vc-workflow-model-waiting').getAttribute('aria-label'), zh.modelWaiting)
  assert.ok(document.querySelector('[role="timer"]'))
  assert.equal(document.querySelectorAll('.vc-workflow-model-waiting-dots[aria-hidden="true"] > i').length, 3)
  await modelFrame(() => deliver({ text: '检查原图边缘。', streaming: true }))
  assert.equal(document.querySelector('.vc-workflow-model-output').textContent, '检查原图边缘。')
  assert.equal(document.querySelector('.vc-workflow-model-waiting-dots'), null)
  assert.equal(isStreaming, true)
  await modelFrame(() => deliver({ text: '检查原图边缘。确认裁片只含背景。', streaming: true }))
  assert.equal(document.querySelector('.vc-workflow-model-output').textContent, '检查原图边缘。确认裁片只含背景。')
  await act(async () => deliver({ text: '检查原图边缘。确认裁片只含背景。', streaming: false }))
  assert.equal(isStreaming, false)
  assert.equal(document.querySelector('.vc-workflow-model-output').textContent, '检查原图边缘。确认裁片只含背景。')
  const other = { ...item, imageVersionId: 'second', preparation: { ...item.preparation, sourceImageVersionId: 'second' } }
  assert.equal(wallpaperStageModelActivity(value, other, 'rendering'), undefined)
  value.workImageVersionId = 'second'
  assert.equal(wallpaperStageModelActivity(value, item, 'rendering'), undefined)
  delete value.workImageVersionId
  value.status = 'paused'
  assert.equal(wallpaperStageModelActivity(value, item, 'rendering'), undefined)
  await act(async () => rendered.render(null))
  assert.equal(released, true)
  assert.equal(document.querySelector('[data-workflow-model-reasoning]'), null)
}))

test('the active canvas uses live vision frames without moving a reader away from earlier text', async () => fixture(async rendered => {
  const { createWallpaperStageReasoning, wallpaperStageModelActivity, DisclosureRow } = capsule.exports
  const { item, value } = controller()
  value.status = 'running'
  value.liveModel = { source: { stage: 'planning', requestId: 'vision-1', source: { kind: 'vision', reasoning: '已读取的批次快照' } } }
  const StageReasoning = createWallpaperStageReasoning(React, { ...ui, DisclosureRow, IconThinkOutlineRegular: icon })
  const subscriptions = []
  const liveConversation = { watchVision(request, receive) {
    const binding = { request, receive, closed: false }
    subscriptions.push(binding)
    return () => { binding.closed = true }
  } }
  let renderedFrames = 0
  const renderFactorySlot = (_name, { text }) => { renderedFrames++; return text }
  const paint = image => act(async () => rendered.render(React.createElement(StageReasoning, {
    key: image.imageVersionId, activity: wallpaperStageModelActivity(value, image, 'planning'), liveConversation, renderFactorySlot, t: key => zh[key],
  })))
  const viewport = () => document.querySelector('.vc-workflow-model-output')
  await paint(item)
  assert.equal(viewport().textContent, '已读取的批次快照')
  assert.deepEqual(subscriptions[0].request, { runId: 'run', imageVersionId: 'source', requestId: 'vision-1' })

  const initialFrames = renderedFrames
  await modelFrame(() => {
    subscriptions[0].receive({ text: '实时第一段', streaming: true })
    subscriptions[0].receive({ text: '实时第一段，接续第二段', streaming: true })
  })
  assert.equal(renderedFrames - initialFrames, 1)
  assert.equal(viewport().textContent, '实时第一段，接续第二段')
  let documentHeight = 180
  Object.defineProperties(viewport(), { clientHeight: { value: 100 }, scrollHeight: { get: () => documentHeight } })
  await modelFrame(() => subscriptions[0].receive({ text: '长内容，尾部继续增长', streaming: true }))
  assert.equal(viewport().scrollTop, 80)
  viewport().scrollTop = 20
  viewport().dispatchEvent(new window.Event('scroll'))
  documentHeight = 260
  await modelFrame(() => subscriptions[0].receive({ text: '长内容，尾部继续增长，保留已读位置', streaming: true }))
  assert.equal(viewport().scrollTop, 20)

  const other = { ...item, imageVersionId: 'other' }
  value.liveModel = { other: { stage: 'planning', requestId: 'vision-1', source: { kind: 'vision', reasoning: '第二张图的批次快照' } } }
  await paint(other)
  assert.equal(subscriptions[0].closed, true)
  await modelFrame(() => subscriptions[0].receive({ text: '旧请求残留', streaming: true }))
  assert.equal(viewport().textContent, '第二张图的批次快照')
  await modelFrame(() => subscriptions[1].receive({ text: '第二张图流式正文', streaming: true }))
  assert.equal(viewport().textContent, '第二张图流式正文')
  await act(async () => subscriptions[1].receive(undefined))
  assert.equal(viewport().textContent, '第二张图流式正文')
  value.liveModel.other.source.reasoning = '断开后的较新批次快照'
  await paint(other)
  assert.equal(viewport().textContent, '断开后的较新批次快照')
}))

test('source inspection progress shows the actual current and total groups for both phases', async () => fixture(async rendered => {
  const { createWallpaperStageReasoning, wallpaperStageModelActivity, DisclosureRow } = capsule.exports
  const { item, value } = controller(); value.status = 'running'
  const StageReasoning = createWallpaperStageReasoning(React, { ...ui, DisclosureRow, IconThinkOutlineRegular: icon })
  const paint = progress => act(async () => {
    value.liveModel = { source: { stage: 'planning', requestId: 'run:source:plan:1:source-outline:measure:2', startedAt: Date.now(), progress, source: { kind: 'vision', reasoning: '' } } }
    rendered.render(React.createElement(StageReasoning, { activity: wallpaperStageModelActivity(value, item, 'planning'), t: key => zh[key], renderFactorySlot: () => null }))
  })
  await paint({ phase: 'source-outline', current: 2, total: 4 })
  assert.ok(document.querySelector('.vc-workflow-model-heading').textContent.includes(expected.outlineProgress))
  assert.equal(document.querySelector('[data-parallel-workers]'), null)
  await paint({ phase: 'source-outline-confirm', current: 1, total: 2 })
  assert.ok(document.querySelector('.vc-workflow-model-heading').textContent.includes(expected.outlineConfirmProgress))
}))

test('native parallel workers show their own status, frozen receipt time and polled reasoning without watching the aggregate as vision', async context => fixture(async rendered => {
  const { createWallpaperStageReasoning, wallpaperStageModelActivity, DisclosureRow } = capsule.exports
  const { item, value } = controller(); value.status = 'running'
  let now = 1_780_000_012_000, nextInterval = 0
  const intervals = new Map(), watched = [], reasoningFrames = []
  context.mock.method(Date, 'now', () => now)
  context.mock.method(window, 'setInterval', callback => { const id = ++nextInterval; intervals.set(id, callback); return id })
  context.mock.method(window, 'clearInterval', id => { intervals.delete(id) })
  const StageReasoning = createWallpaperStageReasoning(React, { ...ui, DisclosureRow, IconThinkOutlineRegular: icon })
  const live = { stage: 'planning', requestId: 'outline-aggregate', startedAt: now - 12000, progress: { phase: 'source-outline', current: 2, total: 4 },
    source: { kind: 'vision', reasoning: 'aggregate placeholder must not replace worker output' },
    workers: [
      { requestId: 'worker-1', group: 1, startedAt: now - 12000, status: 'running', sessionId: 'child-1', reasoning: '' },
      { requestId: 'worker-2', group: 2, startedAt: now - 8000, status: 'completed', sessionId: 'child-2', reasoning: '第二组已核实杯底轮廓。', elapsedMs: 2400 },
    ],
  }
  value.liveModel = { source: live }
  const liveConversation = { watchVision(request) { watched.push(request); return () => {} }, watch() { assert.fail('Worker snapshots must not attach an unrelated conversation subscription') } }
  const paint = () => act(async () => rendered.render(React.createElement(StageReasoning, {
    activity: wallpaperStageModelActivity(value, item, 'planning'), liveConversation,
    renderFactorySlot: (_name, props) => { reasoningFrames.push(props); return props.text }, t: key => zh[key],
  })))
  const worker = id => document.querySelector(`[data-worker-request-id="${id}"]`)
  const time = id => worker(id).querySelector('[role="timer"]')?.textContent
  const state = id => worker(id).querySelector('.vc-workflow-model-worker-status').textContent
  await paint()
  assert.ok(document.querySelector('[data-parallel-workers]').textContent.includes(expected.parallelProgress))
  assert.equal(document.querySelectorAll('[data-worker-request-id]').length, 2)
  assert.equal(state('worker-1'), expected.parallelWorker.running)
  assert.equal(state('worker-2'), expected.parallelWorker.completed)
  assert.equal(time('worker-1'), '00:12')
  assert.equal(time('worker-2'), '00:02')
  assert.equal(intervals.size, 1)
  assert.equal(worker('worker-1').querySelector('[role="region"]'), null)
  assert.equal(document.body.textContent.includes(live.source.reasoning), false)
  assert.deepEqual(watched, [])

  await act(async () => worker('worker-2').querySelector('.vc-workflow-model-heading').click())
  assert.equal(worker('worker-2').querySelector('[role="region"]').textContent, '第二组已核实杯底轮廓。')
  assert.ok(reasoningFrames.some(frame => frame.text === '第二组已核实杯底轮廓。' && frame.running === false))
  live.workers[0].reasoning = '第一组继续核对耳尖像素。'
  live.workers.push(
    { requestId: 'worker-3', group: 3, startedAt: now - 5000, status: 'cancelled', sessionId: 'child-3', reasoning: '', elapsedMs: 5000 },
    { requestId: 'worker-4', group: 4, startedAt: now - 7000, status: 'failed', sessionId: 'child-4', reasoning: '' },
  )
  live.progress.current = 4
  await paint()
  assert.ok(document.querySelector('[data-parallel-workers]').textContent.includes(expected.parallelAllStarted))
  assert.equal(state('worker-3'), expected.parallelWorker.cancelled)
  assert.equal(state('worker-4'), expected.parallelWorker.failed)
  assert.equal(time('worker-3'), '00:05')
  assert.equal(time('worker-4'), undefined)
  assert.ok(worker('worker-4').textContent.includes(expected.parallelElapsedUnavailable))
  assert.equal(worker('worker-3').querySelector('[role="region"]'), null)
  await act(async () => worker('worker-1').querySelector('.vc-workflow-model-heading').click())
  assert.equal(worker('worker-1').querySelector('[role="region"]').textContent, '第一组继续核对耳尖像素。')
  assert.ok(reasoningFrames.some(frame => frame.text === '第一组继续核对耳尖像素。' && frame.running === true))

  now += 60000
  await act(async () => { for (const tick of intervals.values()) tick() })
  assert.equal(time('worker-1'), '01:12')
  assert.equal(time('worker-2'), '00:02')
  assert.equal(time('worker-3'), '00:05')
  live.workers[0] = { ...live.workers[0], status: 'completed', elapsedMs: 17000 }
  await paint()
  assert.equal(time('worker-1'), '00:17')
  assert.equal(state('worker-1'), expected.parallelWorker.completed)
  assert.equal(intervals.size, 0)
  now += 60000
  await paint()
  assert.equal(time('worker-1'), '00:17')
  assert.equal(time('worker-2'), '00:02')
  assert.deepEqual(watched, [])

  live.progress = { phase: 'source-outline-confirm', current: 1, total: 2 }
  live.workers = [{ ...live.workers[1], requestId: 'confirm-worker-1', group: 1 }]
  await paint()
  assert.ok(document.querySelector('[data-parallel-workers]').textContent.includes(expected.parallelConfirmProgress))
  assert.equal(worker('worker-1'), null)
  delete live.workers
  live.requestId = 'ordinary-vision-request'; live.source.reasoning = '普通视觉请求仍按原界面显示。'
  await paint()
  assert.equal(document.querySelector('[data-parallel-workers]'), null)
  assert.equal(document.querySelectorAll('[data-worker-request-id]').length, 0)
  assert.equal(document.body.textContent.includes('子代理'), false)
  assert.deepEqual(watched, [{ runId: 'run', imageVersionId: 'source', requestId: 'ordinary-vision-request' }])
}))

test('a worker opens the unified execution sidebar without mounting a conversation inside the canvas', async () => fixture(async rendered => {
  const { createWallpaperStageReasoning, wallpaperStageModelActivity, DisclosureRow } = capsule.exports
  const { item, value } = controller(); value.status = 'running'
  value.inspectionSession = { sessionId: 'actual-native-parent' }
  value.liveModel = { source: { stage: 'planning', requestId: 'aggregate', startedAt: Date.now(), progress: { phase: 'source-outline', current: 1, total: 2 }, source: { kind: 'vision', reasoning: '' },
    workers: [{ requestId: 'worker-request', group: 1, startedAt: Date.now(), status: 'running', sessionId: 'actual-native-child', reasoning: 'Only the provider snapshot.' }] } }
  const StageReasoning = createWallpaperStageReasoning(React, { ...ui, DisclosureRow, IconThinkOutlineRegular: icon })
  const opened = []
  const renderFactorySlot = (name, props) => {
    assert.equal(name, 'conversation.chat.reasoning.content', 'Canvas cards must not mount another embedded conversation.')
    return props.text
  }
  const paint = onOpenWorker => act(async () => rendered.render(React.createElement(StageReasoning, {
    activity: wallpaperStageModelActivity(value, item, 'planning'), renderFactorySlot, t: key => zh[key], onOpenWorker,
  })))
  const button = () => document.querySelector('[data-wallpaper-worker-session="actual-native-child"]')
  await paint(undefined)
  assert.equal(button(), null, 'An unavailable sidebar action must not open an inline fallback.')
  await paint(worker => opened.push(worker))
  assert.equal(button().textContent, zh.wallpaperExecutionOpenSession)
  await act(async () => button().click())
  assert.equal(opened.length, 1)
  assert.equal(opened[0].sessionId, 'actual-native-child')
  assert.equal(opened[0].parentSessionId, 'actual-native-parent')
  assert.match(opened[0].label, /1/u)
  assert.equal(document.querySelector('[data-wallpaper-native-worker]'), null)
  assert.equal(document.body.textContent.includes('原生会话'), false)
}))

test('a new model request resets its clock and clears the previous preview while keeping settled text between requests', async context => fixture(async rendered => {
  const { createWallpaperStageReasoning, wallpaperStageModelActivity, DisclosureRow } = capsule.exports
  const { item, value } = controller()
  let now = 1_780_000_012_000, tick, cleared
  context.mock.method(Date, 'now', () => now)
  context.mock.method(window, 'setInterval', update => { tick = update; return 12 })
  context.mock.method(window, 'clearInterval', interval => { cleared = interval })
  const StageReasoning = createWallpaperStageReasoning(React, { ...ui, DisclosureRow, IconThinkOutlineRegular: icon })
  value.status = 'running'
  const live = { stage: 'planning', requestId: 'first', startedAt: now - 12000, source: { kind: 'vision', reasoning: '' } }
  value.liveModel = { source: live }
  const streams = []
  const liveConversation = { watchVision(_request, receive) { streams.push(receive); return () => {} } }
  const renderFactorySlot = (_name, { text }) => text
  const paint = () => act(async () => rendered.render(React.createElement(StageReasoning, {
    activity: wallpaperStageModelActivity(value, item, 'planning'), liveConversation, renderFactorySlot, t: key => zh[key],
  })))
  const time = () => document.querySelector('[role="timer"]').textContent
  const preview = () => document.querySelector('.vc-workflow-model-preview')?.textContent
  const heading = () => document.querySelector('.vc-workflow-model-heading')

  await paint()
  assert.equal(time(), '00:12')
  await modelFrame(() => streams[0]({ text: '正在分析构图。\n准备核对主体边缘。', streaming: true }))
  await act(async () => heading().click())
  assert.equal(heading().getAttribute('aria-expanded'), 'false')
  assert.equal(preview(), '准备核对主体边缘。')

  delete value.liveModel
  await paint()
  now += 1000
  await act(async () => tick())
  assert.equal(time(), '00:13')
  assert.equal(preview(), '准备核对主体边缘。')

  value.liveModel = { source: { ...live, requestId: 'second', startedAt: now } }
  await paint()
  assert.equal(time(), '00:00')
  assert.equal(preview(), undefined)
  await modelFrame(() => {
    streams[0]({ text: '已结束请求的过期回调', streaming: true })
    streams[1]({ text: '已经开始边缘核对。', streaming: true })
  })
  assert.equal(preview(), '已经开始边缘核对。')
  await act(async () => heading().click())
  assert.equal(document.querySelector('.vc-workflow-model-output').textContent, '已经开始边缘核对。')
  await act(async () => rendered.render(null))
  assert.equal(cleared, 12)
}))

test('a failed rendering card queues its own retry while another image is running',async()=>fixture(async rendered=>{
 const control=controller(),components=createWallpaperCanvas(React,ui)
 control.item.status='technical-failed';control.item.failedStep='rendering';control.item.errorCode='remote-timeout'
 control.attempt.checks=[];control.attempt.plan.uncertainties=[];control.attempt.plan.truncations=['正常自遮挡，不是主体截断']
 control.attempt.detailAnalysis={version:'wallpaper-plan-detail-v2',requestId:'saved-detail',outcome:'resolved'}
 control.recover=revision=>control.events.push({recover:revision});control.value.status='running'
 const paint=()=>act(async()=>rendered.render(React.createElement(components.ImageStepCard,{kind:'rendering',stage:'rendering',control,t:key=>zh[key]})))
 await paint()
 const buttons=()=>[...document.querySelectorAll('.vc-flow-node-actions button')]
 const retry=buttons().find(button=>button.textContent===expected.recovery.retry)
 assert.ok(retry);assert.equal(retry.disabled,false)
 assert.match(document.querySelector('[role="alert"]').textContent,new RegExp(zh.wallpaperProcessTimeout))
 assert.equal(buttons().some(button=>button.textContent===zh.wallpaperPause),false)
 assert.deepEqual(control.events,[])
 await act(async()=>retry.click())
 assert.deepEqual(control.events,[{recover:1}])
 control.value.imageRetries={ [control.item.imageVersionId]:{status:'queued'} };await paint()
 const queued=buttons().find(button=>button.textContent===zh.wallpaperRetryQueued)
 assert.ok(queued?.disabled)
 assert.equal(buttons().some(button=>button.textContent===expected.recovery.retry),false)
}))

test('a pending planning card exposes detail inspection and plan editing as explicit separate actions',async()=>fixture(async rendered=>{
 const control=controller(),components=createWallpaperCanvas(React,ui)
 control.recover=revision=>control.events.push({recover:revision})
 control.attempt.detailAnalysis={version:'wallpaper-plan-detail-v2',requestId:'saved-detail',outcome:'unresolved'}
 await act(async()=>rendered.render(React.createElement(components.ImageStepCard,{kind:'planning',stage:'planning',control,t:key=>zh[key]})))
 const buttons=[...document.querySelectorAll('.vc-flow-node-actions button')]
 const inspect=buttons.find(button=>button.textContent===expected.recovery.inspect),edit=buttons.find(button=>button.textContent===expected.recovery.edit)
 assert.ok(inspect);assert.ok(edit);assert.equal(inspect.disabled,false);assert.equal(edit.disabled,false);assert.deepEqual(control.events,[])
 await act(async()=>inspect.click());await act(async()=>edit.click())
 assert.deepEqual(control.events,[{recover:1},{edit:true}])
}))

test('an exhausted legacy extent decision offers reinspection of the saved original', async () => fixture(async rendered => {
  const control = controller()
  control.recover = revision => control.events.push({ recover: revision })
  control.attempt.detailAnalysis = { version: 'wallpaper-plan-detail-v2', requestId: 'old-detail', outcome: 'violated' }
  control.item.reason = 'decision-round-limit'
  const { DecisionCard } = createWallpaperCanvas(React, ui)
  await act(async () => rendered.render(React.createElement(DecisionCard, { control, t: key => zh[key] })))
  const inspect = [...document.querySelectorAll('button')].find(button => button.textContent === expected.recovery.inspect)
  assert.ok(inspect)
  assert.equal(inspect.disabled, false)
  assert.deepEqual(control.events, [])
  await act(async () => inspect.click())
  assert.deepEqual(control.events, [{ recover: 1 }])
}))

test('a saved output with a visible background seam offers rework after two planning decisions', async () => fixture(async rendered => {
  const control = controller(), { ImageStepCard } = createWallpaperCanvas(React, ui)
  control.value.settings = wallpaperSettingsSchema.parse({ maxReworks: 2, maxEditsPerImage: 2, decision: { maxRoundsPerImage: 2 } })
  control.item.reason = 'decision-round-limit'
  control.item.failedStep = 'reviewing'
  control.item.edits = 1
  control.item.decisions = [1, 2].map(round => ({ id: 'planning-' + round, planRevision: 1, round, sourceStage: 'planning', status: 'manual' }))
  control.attempt.plan.mode = 'single'
  control.attempt.plan.uncertainties = []
  control.attempt.checks = []
  control.attempt.outputId = 'rendered'
  control.attempt.needsOutpaint = true
  control.attempt.compositionMode = 'generated-canvas-v1'
  const pass = { result: 'satisfied', reason: 'Verified from the supplied pixels.' }
  const background = { result: 'violated', reason: 'A visible seam crosses the extended sky.' }
  control.attempt.review = {
    reviewVersion: 'wallpaper-review-source-v1', subject: 'Vehicle', styleResults: [],
    checks: { subject: pass, protection: pass, clock: pass, readability: pass, composition: pass, background, style: pass, clarity: pass },
    issues: [{ kind: 'background', reason: background.reason }],
    subjectIntegrity: { mode: 'single', source: { extent: 'complete', imageVersionId: 'source', reason: 'All vehicle contours are in frame.' }, output: { extent: 'complete', imageVersionId: 'rendered', reason: 'All vehicle contours were preserved.' }, task: pass },
  }
  control.reviewCurrent = () => control.events.push({ review: true })
  control.recover = revision => control.events.push({ recover: revision })
  await act(async () => rendered.render(React.createElement(ImageStepCard, { kind: 'reviewing', stage: 'reviewing', control, t: key => zh[key] })))
  assert.ok(document.querySelector('.vc-review-card-feedback[role="status"]').textContent.includes(background.reason))
  const buttons = [...document.querySelectorAll('button')]
  const rework = buttons.find(button => button.textContent === expected.recovery.regenerate)
  assert.ok(rework && !rework.disabled)
  assert.equal(buttons.some(button => button.textContent === zh.wallpaperReviewCurrent), false)
  assert.deepEqual(control.events, [])
  await act(async () => rework.click())
  assert.deepEqual(control.events, [{ recover: 1 }])
}))

test('the failed manual inspection displays its own result and accepts another inspection after decision round two', async () => fixture(async rendered => {
  const control = controller(), components = createWallpaperCanvas(React, ui), t = key => zh[key]
  control.recover = revision => control.events.push({ recover: revision })
  control.item.status = 'technical-failed'
  control.item.failedStep = 'planning'
  control.item.errorCode = 'vision-invalid-output'
  control.item.decisions = [{ id: 'old-decision', round: 2, planRevision: 1, status: 'failed', reason: 'old decision error' }]
  control.item.detailInspection = { origin: 'manual', requestId: 'new-inspection', planRevision: 1, decisionRoundAtStart: 2, status: 'failed', errorCode: 'vision-invalid-output' }
  const steps = capsule.exports.imageWorkflowWindow(control.item, control.attempt)
  await act(async () => rendered.render(React.createElement(React.Fragment, null, steps.map(({ stage, kind }) =>
    stage === 'decision' ? React.createElement(components.DecisionCard, { key: stage, control, t }) : React.createElement(components.ImageStepCard, { key: stage, stage, kind, control, t })
  ))))
  assert.ok(document.body.textContent.includes(zh.directCropDetailManual))
  assert.ok(document.body.textContent.includes(zh.directCropDetailInvalidOutput))
  assert.equal(document.body.textContent.includes(zh.wallpaperDecisionLimit), false)
  assert.equal(document.body.textContent.includes('old decision error'), false)
  const card = [...document.querySelectorAll('section')].find(element => element.textContent.includes(zh.directCropDetailFailed))
  const buttons = [...card.querySelectorAll('button')]
  const details = buttons.find(button => button.textContent === zh.wallpaperStepDetails)
  const retry = buttons.find(button => button.textContent === expected.recovery.inspect)
  assert.ok(retry && !retry.disabled)
  await act(async () => details.click())
  await act(async () => retry.click())
  assert.deepEqual(control.events, [{ details: 'detail' }, { recover: 1 }])
}))

test('the task bar keeps image retry visible and moves secondary actions into the 3-group menu',async()=>fixture(async rendered=>{
 const control=controller(),components=createWallpaperCanvas(React,ui)
 control.replaceImage=()=>control.events.push({replace:control.item.imageVersionId})
 control.cancelImage=()=>control.events.push({cancel:control.item.imageVersionId})
 control.replanCurrentImage=()=>control.events.push({replanImage:control.item.imageVersionId})
 control.replanUnresolvedImages=()=>control.events.push({replanUnresolved:true})
 control.item.status='technical-failed';control.item.failedStep='rendering';control.attempt.checks=[];control.attempt.plan.uncertainties=[]
 control.recover=revision=>control.events.push({recover:revision})
 const paint=()=>act(async()=>rendered.render(React.createElement(components.TaskStatus,{control,t:key=>zh[key],debugActions:[{id:'main-session',label:zh.wallpaperOpenMainSession,onSelect:()=>control.events.push({mainSession:true})}]})))
 await paint()
 const buttons=()=>[...document.querySelectorAll('.vc-direct-task-actions button')]
 const button=label=>buttons().find(node=>node.textContent===label)
 const entry=label=>[...document.querySelectorAll('[role="menuitem"]')].find(node=>node.textContent===label)
 const openMenu=()=>act(async()=>button(zh.wallpaperMoreActions).click())
 assert.deepEqual(buttons().map(node=>node.textContent),[expected.recovery.retry,zh.wallpaperMoreActions])
 assert.deepEqual(control.events,[])
 await act(async()=>button(expected.recovery.retry).click())
 await openMenu()
 assert.equal(entry(zh.directCropInspect),undefined,'Redundant inspect reason item is removed from the menu')
 assert.equal(entry(zh.wallpaperStopBatch),undefined,'Settled batches hide the stop-batch action')
 assert.deepEqual([...document.querySelectorAll('[role="menuitem"]')].map(node=>node.textContent),[
  zh.wallpaperRetryCurrentImage,zh.wallpaperReplaceImage,zh.wallpaperSkipImage,
  zh.wallpaperRetryUnresolvedImages,
  zh.wallpaperOpenMainSession,zh.wallpaperExperience,
 ])
 await openMenu()
 for(const label of [zh.wallpaperRetryCurrentImage,zh.wallpaperReplaceImage,zh.wallpaperSkipImage,zh.wallpaperRetryUnresolvedImages,zh.wallpaperOpenMainSession]){
  await openMenu()
  await act(async()=>entry(label).click())
 }
 assert.deepEqual(control.events,[{recover:1},{replanImage:'source'},{replace:'source'},{cancel:'source'},{replanUnresolved:true},{mainSession:true}])

 control.value.status='running';await paint()
 assert.deepEqual(buttons().map(node=>node.textContent),[expected.recovery.retry,zh.wallpaperPause,zh.wallpaperMoreActions])
 assert.equal(button(expected.recovery.retry).disabled,false)
 await openMenu()
 assert.equal(entry(zh.wallpaperRetryCurrentImage),undefined)
 assert.equal(entry(zh.wallpaperReplaceImage),undefined)
 assert.equal(entry(zh.wallpaperSkipImage),undefined)
 assert.equal(entry(zh.wallpaperRetryUnresolvedImages),undefined)
 assert.ok(entry(zh.wallpaperStopBatch),'Running batches expose stop-batch in the menu')
 await act(async()=>entry(zh.wallpaperStopBatch).click())
 assert.deepEqual(control.events.at(-1),{command:'cancel'})

 control.item.status='planning';delete control.item.failedStep;await paint()
 assert.deepEqual(buttons().map(node=>node.textContent),[zh.wallpaperPause,zh.wallpaperMoreActions])
 control.value.status='paused';await paint()
 assert.equal(button(zh.wallpaperPause),undefined)
 await act(async()=>button(zh.wallpaperResume).click())
 assert.deepEqual(control.events.at(-1),{command:'resume'})
}))

test('a framing-conflict needs-review image exposes primary retry-current-image action directly in the toolbar',async()=>fixture(async rendered=>{
 const control=controller(),{TaskStatus}=createWallpaperCanvas(React,ui)
 control.replanCurrentImage=()=>control.events.push({replanImage:control.item.imageVersionId})
 control.value.status='completed'
 control.item.status='needs-review'
 control.item.failedStep='planning'
 control.item.attempts=[]
 control.attempt=undefined
 control.item.framingConflict={version:'source-framing-review-v1',observation:{version:1,imageVersionId:'source',mode:'single',subject:'Portrait',evidence:'Tight',priorities:[],anchors:[],truncations:[],uncertainties:[],regions:[],objectRoles:[],sourceMedium:'photograph',reason:'Tight'},diagnostics:{version:'source-framing-conflict-v1',edges:['left','right','bottom'],minimumScale:0.46,maximumScale:0.41,limits:[]},resolution:'blocked',inspection:{requestId:'r:framing:1',status:'resolved',detailIds:['d1'],reason:'Confirmed'}}
 await act(async()=>rendered.render(React.createElement(TaskStatus,{control,t:key=>zh[key]})))
 const buttons=[...document.querySelectorAll('.vc-direct-task-actions button')]
 assert.deepEqual(buttons.map(node=>node.textContent),[zh.wallpaperRetryCurrentImage,zh.wallpaperMoreActions])
 await act(async()=>buttons[0].click())
 assert.deepEqual(control.events,[{replanImage:'source'}])
}))

test('the compact image bar keeps quality and controls while batch metrics open without starting work',async()=>fixture(async rendered=>{
 const control=controller(),{TaskStatus}=createWallpaperCanvas(React,ui)
 control.item.status='technical-failed';control.item.failedStep='rendering';control.attempt.checks=[];control.attempt.plan.uncertainties=[]
 control.recover=revision=>control.events.push({recover:revision})
 control.value.timing={startedAt:'2026-11-30T00:00:00Z',savedAt:'2026-11-30T00:00:17Z'}
 control.downloads.source={phase:'saved'}
 await act(async()=>rendered.render(React.createElement(TaskStatus,{control,t:key=>zh[key],compact:true,matched:10,target:10,menuActions:[{id:'fit',label:zh.workflowFit,onSelect:()=>control.events.push({fit:true})}]})))
 const bar=document.querySelector('[data-compact="true"]')
 assert.ok(bar.textContent.includes(expected.approved))
 assert.equal(bar.textContent.includes(expected.recovery.retry),false)
 assert.equal(bar.textContent.includes(expected.compact.elapsed),false)
 assert.equal(bar.textContent.includes(expected.compact.search),false)
 const open=()=>act(async()=>[...bar.querySelectorAll('button')].find(x=>x.textContent===zh.wallpaperMoreActions).click())
 const choose=label=>act(async()=>[...document.querySelectorAll('[role="menuitem"]')].find(x=>x.textContent===label).click())
 await open();await choose(expected.compact.details)
 const dialog=document.querySelector('[role="dialog"]')
 assert.ok(dialog.textContent.includes(expected.compact.elapsed))
 assert.ok(dialog.textContent.includes(expected.compact.search))
 assert.ok(dialog.textContent.includes(expected.compact.saved))
 assert.deepEqual(control.events,[])
 await act(async()=>dialog.querySelector('button[aria-label]').click())
 assert.equal(document.querySelector('[role="dialog"]'),null)
 assert.equal(document.activeElement,[...bar.querySelectorAll('button')].find(x=>x.textContent===zh.wallpaperMoreActions))
 await open();await choose(zh.workflowFit)
 assert.deepEqual(control.events,[{fit:true}])
}))
test('a settled run with unresolved evidence stays attention and offers diagnostics without automatic work',async()=>fixture(async rendered=>{
 const control=controller(),{TaskStatus}=createWallpaperCanvas(React,ui)
 const paint=()=>act(async()=>rendered.render(React.createElement(TaskStatus,{control,t:key=>zh[key]})))
 await paint()
 const summary=document.querySelector('.vc-direct-task-status')
 const button=label=>[...summary.querySelectorAll('button')].find(node=>node.textContent===label)
 assert.equal(summary.dataset.phase,expected.phase)
 assert(summary.textContent.includes(expected.approved))
 assert(summary.textContent.includes(expected.hint))
 assert(!summary.textContent.includes(zh.workflowPhaseCompleted))
 assert.equal(control.events.length,0)
 control.replanCurrentImage=()=>control.events.push({replanImage:control.item.imageVersionId})
 await paint()
 await act(async()=>button(zh.wallpaperMoreActions).click())
 assert.equal([...document.querySelectorAll('[role="menuitem"]')].find(node=>node.textContent===zh.directCropInspect),undefined)
 await act(async()=>[...document.querySelectorAll('[role="menuitem"]')].find(node=>node.textContent===zh.wallpaperRetryCurrentImage).click())
 assert.deepEqual(control.events,[{replanImage:'source'}])
 control.value.status='running';await paint()
 assert.equal(summary.dataset.phase,'running')
 await act(async()=>button(zh.wallpaperPause).click())
 assert.deepEqual(control.events.at(-1),{command:'pause'})
 control.value.status='completed';control.value.counts={passed:1};control.item.status='passed';await paint()
 assert.equal(summary.dataset.phase,'completed')
 assert.deepEqual([...summary.querySelectorAll('button')].map(node=>node.textContent),[zh.wallpaperMoreActions])
}))
