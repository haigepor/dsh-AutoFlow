/** Production canvas projection and editor routing; ReactFlow geometry is tested separately and in Desktop. */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import Module,{createRequire} from 'node:module'
import {readFile} from 'node:fs/promises'
import {resolve,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {setImmediate} from 'node:timers/promises'
import {build} from 'esbuild'
import {JSDOM} from 'jsdom'
import {wallpaperPlanSchema,wallpaperSettingsSchema,wallpaperViewSchema} from '../src/shared/wallpaper.ts'
import {zh} from '../src/client/workbench-locale.ts'
import {wallpaperGenerationBriefSchema} from '../src/shared/wallpaper-generation-brief.ts'
import {imageWorkflowGallery} from '../src/client/workflow-image-branches.ts'

const root=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url),React=require('react'),{act}=React
const graphModule=`import React from 'react';
const viewport={x:0,y:0,zoom:1};const flow={getViewport:()=>viewport,fitView:async()=>{},zoomTo:async()=>{}};
export function ReactFlow(props){globalThis.__vcPlanningProjection=props;globalThis.__vcPlanningViewport=viewport;React.useEffect(()=>{props.onInit(flow);props.onNodesChange(props.nodes.map(node=>({type:'dimensions',id:node.id,dimensions:{width:node.style.width,height:node.data.collapsed?62:420}})))},[props.onInit]);return React.createElement('div',null,props.nodes.map(node=>React.createElement(props.nodeTypes[node.type],{key:node.id,data:node.data,selected:node.selected})),props.children)}
export const Background=()=>null,MiniMap=()=>null,NodeResizer=()=>null,Handle=()=>null,BaseEdge=()=>null;
export const getBezierPath=()=>['M0,0',0,0];
export function Panel({children}){return React.createElement('div',null,children)}
export const Position={Left:'left',Right:'right',Top:'top',Bottom:'bottom'},MarkerType={ArrowClosed:'arrow'},SelectionMode={Partial:'partial'};
export const useViewport=()=>({zoom:1}),useReactFlow=()=>flow,useUpdateNodeInternals=()=>()=>{};`
const compiled=await build({stdin:{contents:"export {createDirectCropCanvas} from './src/client/direct-crop-canvas.tsx'; export {createDirectCropPage} from './src/client/direct-crop.tsx'; export {createWallpaperBatchSidebar} from './src/client/wallpaper-batch-sidebar.tsx'",resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'node',format:'cjs',packages:'external',loader:{'.webp':'dataurl'},logLevel:'silent',plugins:[{name:'projection-only-graph',setup(api){api.onResolve({filter:/^@xyflow\/react$/},()=>({path:'graph',namespace:'fixture'}));api.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:graphModule,loader:'js',resolveDir:root}))}}]})
const capsule=new Module(resolve(root,'tests/workflow-projection-memory.cjs'));capsule.filename=resolve(root,'tests/workflow-projection-memory.cjs');capsule.paths=Module._nodeModulePaths(dirname(capsule.filename));capsule._compile(compiled.outputFiles[0].text,capsule.filename)
const {createDirectCropCanvas,createDirectCropPage,createWallpaperBatchSidebar}=capsule.exports

test('the production canvas keeps workflow behavior and image selection isolated by batch mode',async context=>{
  const dom=new JSDOM('<div id="root"></div>',{url:'https://owner.example/',pretendToBeVisual:true}),win=dom.window
  const globals={window:win,document:win.document,navigator:win.navigator,HTMLElement:win.HTMLElement,Element:win.Element,getComputedStyle:win.getComputedStyle.bind(win),requestAnimationFrame:win.requestAnimationFrame.bind(win),cancelAnimationFrame:win.cancelAnimationFrame.bind(win),IS_REACT_ACT_ENVIRONMENT:true,ResizeObserver:class{constructor(callback){this.callback=callback}observe(){this.callback([{contentRect:{width:1000,height:700}}])}disconnect(){}}}
  win.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}})
  win.AnimationEvent ??= win.Event
  const previous=Object.fromEntries(Object.keys(globals).map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]))
  for(const[key,value]of Object.entries(globals))Object.defineProperty(globalThis,key,{configurable:true,writable:true,value})
  const {createRoot}=require('react-dom/client'),h=React.createElement,empty=()=>null,pass=({children})=>h('div',null,children)
  const Button=React.forwardRef(({children,onClick,onPointerDown,disabled,className,...props},ref)=>h('button',{ref,onClick,onPointerDown,disabled,className,'data-action':props['data-action'],'data-wallpaper-session-view':props['data-wallpaper-session-view'],'data-wallpaper-worker-session':props['data-wallpaper-worker-session'],'data-wallpaper-execution-view':props['data-wallpaper-execution-view'],'data-task-status':props['data-task-status'],'aria-label':props['aria-label'],'aria-expanded':props['aria-expanded'],'aria-current':props['aria-current'],'aria-pressed':props['aria-pressed']},children))
  const ui=new Proxy({Button,DisclosureRow:({children,collapsedContent,title,headerAccessory})=>h("div",null,title,collapsedContent,headerAccessory,children),Tag:pass,StateDot:empty,Tooltip:pass,SegmentedTabs:({items,value,onChange,label})=>h('div',{role:'tablist','aria-label':label},items.map(item=>h('button',{key:item.value,id:item.id,role:'tab','aria-selected':value===item.value,'aria-controls':item.panelId,onClick:()=>onChange(item.value)},item.label))),ZoomControls:empty,AnimatedCollapse:({open,children})=>open?h('div',null,children):null,Modal:({open,title,children,footer,onClose,closeLabel})=>open?h('section',{role:'dialog','aria-label':title},h('button',{'aria-label':closeLabel,onClick:onClose},closeLabel),children,footer):null,TextArea:props=>h('textarea',{value:props.value,onChange:props.onChange}),Menu:({open,anchor,items=[],onSelect,listClassName})=>h('div',null,anchor,open&&h('div',{role:'menu',className:listClassName},items.filter(item=>!item.type).map(item=>h('button',{key:item.id,role:'menuitem',disabled:item.disabled,onClick:()=>onSelect(item.id)},item.label))))},{get:(target,key)=>target[key]??empty})
  const items=Array.from({length:100},(_,index)=>{
    const imageVersionId=`source-${index}`,plan=wallpaperPlanSchema.parse({version:1,imageVersionId,mode:'single',subject:`汽车 ${index+1}`,evidence:'Actual fixture source',priorities:[],anchors:[],truncations:[],uncertainties:[],regions:['subject','critical'].map(role=>({name:role,role,rect:{x:0.2,y:0.2,width:0.3,height:0.3}})),placement:{scale:1,left:400,top:1100},reason:'Saved valid source geometry'})
    return {imageVersionId,originalId:imageVersionId,familyId:imageVersionId,status:'passed',edits:0,attempts:[{revision:1,plan,checks:[],needsOutpaint:true,canvasId:`canvas-${index}`,layoutAnalysisId:`layout-${index}`,outputId:`output-${index}`,simulationId:`simulation-${index}`,analysisId:`analysis-${index}`,clarity:{status:'not-needed',reason:'Recorded sufficient source resolution'},review:{subject:`Car ${index+1}`,checks:Object.fromEntries(['subject','protection','clock','readability','composition','background','style'].map(key=>[key,{result:'satisfied',reason:'Recorded fixture review'}])),issues:[]}} ]}
  })
  const counts={downloaded:100,planned:100,rendered:100,reviewed:100,passed:100},calls=[],mutations=[],waiting=[];let hold=false,workflowStatus='completed',decisionPolicy,enhancementProgress
  const batch={runId:'fixture-search',kind:'search',createdAt:'2026-11-07T00:00:00.000Z',status:'completed',outcome:'target-met',matched:100,targetCount:100,images:[],wallpaperRequested:true,workflowSource:{modelProfileId:'profile',references:1,positive:1,negative:0,revision:1},wallpaper:{runId:'fixture-wallpaper',status:'completed',total:100,passed:100,planned:100,rendered:100,reviewed:100,attention:0,counts,complete:true}}
  const state={styleId:'fixture-style',page:{batches:[batch]},loading:false,opening:false,deleting:[]},datasets={entries:[],submissions:[]},launches={entries:[],submission:null},noop=()=>{},actions={watch:()=>noop,select:noop,refresh:noop,more:noop,moreImages:noop,remove:noop,removeWorkflow:noop}
  const workflow={style:{styleId:'fixture-style',name:'100 张隔离验证',referenceIds:[]},referenceImages:[],busy:false,canSearch:true,useDatasets:select=>select(datasets),useLaunches:select=>select(launches),launches:{openSession:noop},profileActions:{execute:noop,reconcileProfile:noop},onReferences:noop,onAnalyze:noop,onAnalysis:noop,onDatasets:noop,onRefreshDatasets:noop,onGenerateDataset:noop,onOrganize:noop,onSearch:noop,onCrop:async()=>{},onProfile:noop,wallpaper:async(operation,args)=>{
    if(operation==='wallpaper-continue'||operation==='wallpaper-control'){mutations.push({operation,args});return {runId:'fixture-wallpaper'}}
    assert.equal(operation,'wallpaper-read');calls.push([args.offset,args.limit]);if(args.runId)assert.equal(args.runId,'fixture-wallpaper');if(hold&&args.offset===99)await new Promise(resolve=>waiting.push(resolve))
    const page=items.slice(args.offset,args.offset+args.limit),resources={},previewResources={},sourceImages={}
    for(const item of page){const id=item.attempts[0].analysisId;resources[id]=`/api/visual-curator/resource?imageVersionId=${id}`;previewResources[id]=`/api/visual-curator/resource?imageVersionId=${id}-preview`;sourceImages[item.originalId]={width:1000,height:2000,previewPath:`/api/visual-curator/resource?imageVersionId=${item.originalId}-preview`};if(item.attempts.at(-1)?.generatedImageId)for(const generatedId of [item.attempts.at(-1)?.generatedImageId,item.attempts.at(-1)?.outputId].filter(Boolean)){resources[generatedId]=`/api/visual-curator/resource?imageVersionId=${generatedId}`;previewResources[generatedId]=`/api/visual-curator/resource?imageVersionId=${generatedId}-preview`}}
    for(const item of page)for(const attempt of item.attempts)for(const id of [attempt.nativeReviewCandidate?.nativeId,attempt.outputId,attempt.analysisId,attempt.simulationId].filter(Boolean)){resources[id]=`/api/visual-curator/resource?imageVersionId=${id}`;previewResources[id]=`/api/visual-curator/resource?imageVersionId=${id}-preview`;}
    return {runId:'fixture-wallpaper',sourceRunId:batch.runId,status:workflowStatus,settings:wallpaperSettingsSchema.parse(decisionPolicy?{decision:decisionPolicy}:{}),state:{version:1,sourceRunId:batch.runId,skillVersion:'fixture',items:page,budgetStopped:false},itemIndex:items.map(i=>({imageVersionId:i.imageVersionId,status:i.status,planned:true,previewPath:`/api/visual-curator/resource?imageVersionId=${i.imageVersionId}-preview`})),resources,previewResources,sourceImages,total:100,offset:args.offset,counts,warnings:[],...(enhancementProgress?{enhancements:enhancementProgress}:{})}
  }}
  const DirectCanvas=createDirectCropCanvas(React,ui),rootNode=createRoot(win.document.getElementById('root')),expected=JSON.parse(await readFile(new URL('./fixtures/workflow-image-branches.expected.json',import.meta.url),'utf8'))
  let refreshSource
  function Canvas({ workflow, useBatches, navigation, onLocation }) {
    const [revision, refresh] = React.useState(0)
    refreshSource = () => refresh(value => value + 1)
    const source = useBatches(state => state.page.batches[0])
    return h(DirectCanvas, { batch: { ...source, kind: 'crop', directCrop: true, removable: true, name: source.taskBrief, origin: 'search' }, invoke: workflow.wallpaper, t: key => zh[key], pollMs: 1000000, pageSize: 12, scope: 'source-direct', refreshKey: revision, imageVersionId: navigation?.imageVersionId, onImage: imageVersionId => onLocation?.({ sourceRunId: source.runId, runId: 'fixture-wallpaper', imageVersionId }), onTask: noop, renderFactorySlot: workflow.renderFactorySlot, batchSidebar: workflow.batchSidebar, liveConversation: workflow.liveConversation })
  }
  const flush=async()=>{await setImmediate();await setImmediate()}
  const assertImageFlow=(source)=>{
    const {nodes,edges}=globalThis.__vcPlanningProjection
    assert.equal(nodes.length,expected.imageNodes)
    assert(nodes.every(n=>n.style.width===expected.imageNodeWidth))
    assert.deepEqual(nodes.map(n=>n.data.kind),expected.steps)
    assert(nodes.every(n=>n.data.control.item?.imageVersionId===source))
    assert.equal(edges.length,expected.imageNodes-1+Number(edges.some(edge=>edge.data.rework)))
    for(let index=1;index<nodes.length;index++)assert(edges.some(edge=>edge.source===nodes[index-1].id&&edge.target===nodes[index].id))
    assert(win.document.querySelectorAll('.vc-image-thumbnail').length<=expected.thumbnailLimit)
    assert(win.document.querySelectorAll('.vc-image-thumbnail img, .vc-flow-node[data-image-id] img').length<=expected.thumbnailLimit+expected.imageNodes+2)
    return nodes
  }
  const click=async button=>{assert(button);await act(async()=>{button.click();await flush()})}
  const openConversation=async()=>{
    assert.equal(win.document.querySelector('[data-wallpaper-execution-view="overview"]').getAttribute('aria-pressed'),'true')
    assert.equal(win.document.querySelector('.vc-crop-test-session [data-fixture-native-chat]'),null,'The saved overview precedes the full original conversation')
    await click(win.document.querySelector('[data-wallpaper-execution-view="conversation"]'))
  }
  const jump=async index=>{
    const trigger=[...win.document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===zh.wallpaperJumpImage)
    await click(trigger)
    const options=[...win.document.querySelectorAll('[role=menuitem]')]
    assert.equal(options.length,100)
    await click(options[index])
  }
  try{
    await act(async()=>{rootNode.render(h(Canvas,{styleId:state.styleId,t:key=>zh[key],workflow,useBatches:select=>select(state),actions,onOpen:async()=>{}}));await flush()})
    const readsBeforeMetadataRefresh=calls.length
    state.page={batches:[{...batch,wallpaper:{...batch.wallpaper}}]}
    await act(async()=>{rootNode.render(h(Canvas,{styleId:state.styleId,t:key=>zh[key],workflow,useBatches:select=>select(state),actions,onOpen:async()=>{}}));await flush()})
    assert.equal(calls.length,readsBeforeMetadataRefresh)
    assert.equal(globalThis.__vcPlanningProjection.nodes.length,expected.overviewNodes)
    assert(![...win.document.querySelectorAll('button')].some(button=>button.textContent===zh.wallpaperOpenImageFlow),'The current direct canvas does not route through the retired batch overview')
    assert.deepEqual(assertImageFlow('source-0').map(node=>node.position),expected.initialPositions)
    const first=assertImageFlow('source-0').map(n=>n.id),firstCard=win.document.querySelector('[data-image-stage=original]')
    await jump(99)
    const last=assertImageFlow('source-99')
    assert.deepEqual(last.map(node=>node.id),first);assert.ok(win.document.querySelector('[data-image-stage=original]') === firstCard, 'The original node must stay mounted across image selections')
    await act(async()=>{globalThis.__vcPlanningProjection.onNodesChange([{type:'position',id:last[1].id,position:{x:570,y:60}}]);await flush()})
    await act(async()=>{Object.assign(globalThis.__vcPlanningViewport,{x:10,y:20,zoom:1});globalThis.__vcPlanningProjection.onMoveEnd({}, {x:10,y:20,zoom:1});await flush()})
    await act(async()=>{globalThis.__vcPlanningProjection.nodes[2].data.toggle();await flush()})
    await jump(0);const zero=assertImageFlow('source-0');assert.deepEqual(zero[1].position,{x:570,y:60});assert.equal(zero[2].data.collapsed,true)
    assert.ok(win.document.querySelector('[data-image-stage=original]') === firstCard, 'The original node must stay mounted across image selections')
    await jump(99);const reopened=assertImageFlow('source-99')
    assert.deepEqual(reopened[1].position,{x:570,y:60})
    assert.equal(reopened[2].data.collapsed,true);assert.deepEqual(calls,expected.requests)
    const saved=JSON.parse(win.localStorage.getItem('visual-curator:workflow-canvas:v7:source-direct:direct:fixture-search:progressive-v2'));assert.deepEqual(saved.viewport,{x:10,y:20,zoom:1})
    const card=win.document.querySelector('[data-image-stage="planning"]')
    await click([...card.querySelectorAll('button')].find(button=>(button.getAttribute('aria-label')??button.textContent)===zh.wallpaperEditPlan))
    const dialog=win.document.querySelector('[role=dialog]'),json=dialog?.querySelector('textarea')
    assert(json);assert.equal(JSON.parse(json.value).imageVersionId,expected.editedSource)
    await click([...dialog.querySelectorAll('button')].find(button=>button.textContent===zh.close))
    await jump(0);hold=true;await jump(99)
    assert.equal(win.document.querySelector('.vc-direct-flow').getAttribute('aria-hidden'),'true')
    assert(globalThis.__vcPlanningProjection.nodes.every(node=>!node.data.control.item),'Paging does not expose a stale editable source')
    await jump(0);assertImageFlow('source-0')
    await act(async()=>{for(const finish of waiting)finish();await flush()})
    assertImageFlow('source-0');assert.ok(win.document.querySelector('[data-image-stage=original]') === firstCard, 'The original node must stay mounted across image selections')
    assert(!win.document.querySelector('[data-image-id=\"source-99\"]'))
    hold=false
    const reviewed=items[99],reviewedAttempt=reviewed.attempts[0],reviewChecks=Object.fromEntries(['subject','protection','clock','readability','composition','background','style'].map(key=>[key,{result:'satisfied',reason:'Observed output'}]))
    reviewed.status='needs-review';reviewedAttempt.outputId='output-99';reviewedAttempt.simulationId='simulation-99';reviewedAttempt.review={subject:'Car 100',checks:{...reviewChecks,background:{result:'violated',reason:'Visible seam'}},issues:[{kind:'background',reason:'Visible seam'}]}
    await jump(99)
    assert.equal(globalThis.__vcPlanningProjection.edges.some(edge=>edge.data.rework),false,'A failed review alone does not start image rework')
    const station = JSON.parse(await readFile(new URL('./fixtures/station-boundary-pending.json', import.meta.url), 'utf8'))
    const pending = station.item.attempts[0]
    const reviewPixels = pending.nativeReviewCandidate.nativeId
    reviewedAttempt.nativeReviewCandidate = pending.nativeReviewCandidate
    reviewedAttempt.review = pending.review
    reviewedAttempt.plan.objectRoles = station.item.attempts[0].plan.objectRoles
    reviewedAttempt.outputId = reviewPixels
    reviewedAttempt.generatedImageId = reviewPixels
    const savedPrompt = 'Keep the complete space station, its solar wings and supporting trusses intact. Extend only the background.\n'.repeat(60)
    reviewedAttempt.generationBrief = wallpaperGenerationBriefSchema.parse({status:'saved',requestId:'fixture-brief',reasoningEffort:'max',result:{version:'wallpaper-generation-brief-v1',sourceImageVersionId:items[99].originalId,canvasImageVersionId:reviewPixels,styleAnchors:['Metal surfaces','Natural starlight','Photographic detail'],detailAnchors:['Solar wings','Ring module','Long trusses'],preserveInstructions:'Retain healthy subjects',extensionInstructions:'Extend the background',repairInstructions:'Repair grounded defects',negativeInstructions:['No overlays'],generationPrompt:savedPrompt,clockText:{evidence:'absent',action:'background-only',reason:'No required source text'}}})
    await jump(0);await jump(99)
    const loadReviewPreview = async () => {
      const image = win.document.querySelector('[data-step="reviewing"] img')
      assert(image)
      await act(async () => { image.dispatchEvent(new win.Event('load')); await flush() })
    }
    await loadReviewPreview()
    const overlay = win.document.querySelector('[data-step="reviewing"] .vc-review-overlay')
    assert(overlay)
    assert.equal(overlay.querySelector('[data-review-guide]').getAttribute('x'), String(station.expected.safeLeft))
    assert(overlay.querySelectorAll('[data-review-defect]').length >= 3)
    assert.equal(overlay.querySelectorAll('[data-review-separator]').length,3)
    assert(overlay.querySelectorAll('[data-review-region]').length > 0)
    const reviewCard=win.document.querySelector('[data-step="reviewing"]')
    const detailsAction=reviewCard.querySelector('.vc-node-icon-action[data-action="details"]')
    assert.deepEqual({label:detailsAction.querySelector('.vc-node-action-label').textContent,icon:!!detailsAction.querySelector('.vc-node-action-icon')},expected.presentation.detailsAction)
    await click(reviewCard.querySelector('.vc-select-trigger'))
    const imageChoices=[...win.document.querySelectorAll('[role=menuitem]')]
    assert(imageChoices.some(button=>button.textContent.includes(zh.wallpaperSimulation)),'A failed review retains its saved lock-screen image')
    await click(imageChoices[0])
    await click(reviewCard.querySelector('.vc-image-step-preview'))
    const annotationDialog=win.document.querySelector('[role=dialog]')
    assert(annotationDialog)
    const expandedImage=annotationDialog.querySelector('.vc-image-inspector-stage img')
    await act(async()=>{expandedImage.dispatchEvent(new win.Event('load'));await flush()})
    assert(annotationDialog.querySelector('[data-review-defect]'),'Expanded previews retain the matching review evidence')
    assert.deepEqual({ rulers: [...annotationDialog.querySelectorAll('.vc-inspector-ruler')].map(e=>e.getAttribute('aria-label')), sidebar: !!annotationDialog.querySelector('.vc-inspector-coordinate-panel') },expected.presentation.measurements)
    const annotationLayers=annotationDialog.querySelector('.vc-image-inspector-document').dataset
    assert.deepEqual({safe:annotationLayers.safe,regions:annotationLayers.regions,defects:annotationLayers.defects},expected.presentation.annotatedLayers)
    await click([...annotationDialog.querySelectorAll('button')].find(button=>button.textContent===zh.close))
    await click(win.document.querySelector('[data-step="rendering"] .vc-node-icon-action[data-action="history"]'))
    const historyDialog=win.document.querySelector('[role=dialog]')
    const resizeVersion=historyDialog.querySelector('.vc-history-version-resize')
    assert.equal(resizeVersion.getAttribute('aria-valuenow'),String(expected.presentation.historyRailWidth))
    await act(async()=>{resizeVersion.dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));await flush()})
    assert.equal(resizeVersion.getAttribute('aria-valuenow'),'232')
    assert.equal(win.localStorage.getItem('visual-curator:history-version-width:v1'),'232')
    assert(historyDialog.querySelector('.vc-image-history-source'))
    assert.equal(historyDialog.querySelector('.vc-gallery-evidence'),null,'History shows review reasons once in its inspection panel')
    assert(!historyDialog.querySelector('.vc-image-history-inspection-scroll').contains(historyDialog.querySelector('.vc-image-history-actions')),'Save and version actions remain outside scrolling notes')
    const historyTabs=[...historyDialog.querySelectorAll('[role="tab"]')]
    assert.deepEqual(historyTabs.map(tab=>tab.textContent),expected.presentation.historyTabs)
    assert.equal(historyTabs[0].getAttribute('aria-selected'),'true')
    await click(historyTabs[1])
    assert.equal(historyDialog.querySelector('[role="tabpanel"]:not([hidden])').querySelectorAll('.vc-image-history > li').length,3)
    await click(historyTabs[0])
    assert(historyDialog.querySelector('[role="tabpanel"]:not([hidden]) [data-verdict]'))
    await click([...historyDialog.querySelectorAll('button')].find(button=>button.textContent===zh.close))
    await click(detailsAction)
    const reviewDetails=win.document.querySelector('[role=dialog]')
    assert(reviewDetails.querySelector('.vc-review-overview'))
    assert.deepEqual({checks:reviewDetails.querySelectorAll('.vc-review-report .vc-image-review-detail-checks > section').length,previews:reviewDetails.querySelectorAll('.vc-review-preview .vc-image-step-preview').length,duplicateEvidence:reviewDetails.querySelectorAll('.vc-gallery-evidence').length},expected.presentation.reviewDetails)
    assert(reviewDetails.querySelector('.vc-review-summary').textContent.includes('8'))
    assert(reviewDetails.querySelector('.vc-review-observations'))
    await click([...reviewDetails.querySelectorAll('button')].find(button=>button.textContent===zh.close))
    await click(win.document.querySelector('[data-step="rendering"] .vc-node-icon-action[data-action="details"]'))
    const renderDialog=win.document.querySelector('[role=dialog]')
    assert.equal(renderDialog.querySelectorAll('.vc-detail-context-selection, .vc-detail-context-meta').length,2)
    assert.deepEqual({summary:renderDialog.querySelector('.vc-image-result-summary').getAttribute('aria-label'),caption:renderDialog.querySelector('.vc-image-result-preview figcaption strong').textContent},expected.presentation.renderingWorkspace)
    assert(!renderDialog.querySelector('.vc-image-details-footer').textContent.includes(savedPrompt),'Long prompt content stays out of the action footer')
    await click([...renderDialog.querySelectorAll('button')].find(button=>button.textContent===zh.wallpaperPromptDocument))
    const promptDialog=[...win.document.querySelectorAll('[role=dialog]')].find(dialog=>dialog.getAttribute('aria-label')===zh.wallpaperAuthoredPrompt)
    assert(promptDialog)
    assert.deepEqual([...promptDialog.querySelectorAll('[role=tab]')].map(tab=>tab.textContent),expected.presentation.promptEditor.tabs)
    assert.equal(promptDialog.querySelector('[role=tabpanel]:not([hidden]) pre').textContent,savedPrompt)
    assert.equal(promptDialog.querySelectorAll('textarea,input,[contenteditable="true"]').length,0)
    await click(promptDialog.querySelectorAll('[role=tab]')[1])
    assert.equal(promptDialog.querySelector('[role=tabpanel]:not([hidden]) pre').textContent,'Metal surfaces\n\nNatural starlight\n\nPhotographic detail')
    await click([...promptDialog.querySelectorAll('button')].find(button=>button.textContent===zh.close))
    assert.equal(win.document.querySelectorAll('[role=dialog]').length,1,'Closing the prompt editor retains the source details')
    await click([...renderDialog.querySelectorAll('button')].find(button=>button.textContent===zh.close))
    await click(reviewCard.querySelector('.vc-select-trigger'))
    await click([...win.document.querySelectorAll('[role=menuitem]')].find(button=>button.textContent.includes(zh.wallpaperSimulation)))
    assert(reviewCard.querySelector('img').src.includes('simulation'))
    await act(async()=>{reviewCard.querySelector('.vc-stage-gallery').dispatchEvent(new win.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));await flush()})
    assert(reviewCard.querySelector('img').src.includes(reviewPixels))

    assert(overlay.querySelector('[aria-label="右侧横向细桁架与散热器"]'))
    assert.equal(overlay.querySelector('[aria-label="右侧横向细桁架与散热器"]').getAttribute('x'), String(station.expected.badRightTrussX))
    reviewedAttempt.review = { ...pending.review, actualLayout: { ...pending.review.actualLayout, imageVersionId: 'different-output' } }
    await jump(0);await jump(99);await loadReviewPreview()
    assert.equal(win.document.querySelector('.vc-review-overlay'), null, 'A prior candidate cannot annotate different pixels')
    delete reviewedAttempt.generationBrief
    delete reviewedAttempt.nativeReviewCandidate
    delete reviewedAttempt.generatedImageId
    reviewedAttempt.outputId = 'output-99'
    reviewedAttempt.review = {subject:'Car 100',checks:{...reviewChecks,background:{result:'violated',reason:'Visible seam'}},issues:[{kind:'background',reason:'Visible seam'}]}
    reviewedAttempt.postResolutionReview = { requestId: 'final-review-99', imageVersionId: reviewedAttempt.outputId, digest: 'final-pixels', nativeId: 'native-99', nativeDigest: 'native-pixels', analysisId: 'analysis-99', simulationId: 'simulation-99', review: reviewedAttempt.review }
    reviewedAttempt.review = { subject: 'Car 100', checks: reviewChecks, issues: [] }
    const generation={id:'rework-generation',provider:'fixture',model:'fixture',taskId:'rework-task'}
    const current={...reviewedAttempt,revision:2,retryFrom:'reviewing',retryTarget:'rendering',generation,compositionMode:'generated-canvas-v1'}
    for(const key of ['review','outputId','simulationId','analysisId','clarity','postResolutionReview'])delete current[key]
    reviewed.attempts.push(current);reviewed.status='rendering';workflowStatus='running'
    await jump(0);await jump(99)
    const reviewing=()=>globalThis.__vcPlanningProjection.nodes.find(node=>node.data.stage==='reviewing')
    const returning=()=>globalThis.__vcPlanningProjection.edges.find(edge=>edge.data.rework)
    assert.equal(reviewing().data.control.attempt.revision,2,'The review node must follow the version being repaired instead of the previous rejection')
    assert.equal(returning().data.reworkStage,'rendering')
    assert(win.document.querySelector('[data-step="rendering"] .vc-stage-issue').textContent.includes('Visible seam'), 'The correction card explains the final rejection when its native review passed')
    current.outputId='new-output';current.simulationId='new-simulation';reviewed.status='reviewing'
    await jump(0);await jump(99)
    assert.equal(reviewing().data.phase,'running');assert.equal(reviewing().data.control.attempt.revision,2)
    assert.equal(returning().data.reworkStage,'reviewing')
    assert.equal(returning().data.flowing, false, 'Review progress does not travel backward to production')
    assert.equal(returning().ariaLabel, `返工 v2 · ${zh.wallpaperStageReview} · ${zh.workflowPhaseRunning}`)
    reviewed.status='technical-failed';reviewed.failedStep='reviewing';reviewed.errorCode='vision-invalid-output';reviewed.reason='Old seam feedback';workflowStatus='completed'
    await jump(0);await jump(99)
    assert.equal(reviewing().data.phase,'failed');assert.equal(reviewing().data.control.attempt.review,undefined)
    assert.equal(returning().data.reworkStage,'reviewing')
    delete reviewed.failedStep;delete reviewed.errorCode;delete reviewed.reason
    reviewed.status='passed';current.clarity={status:'not-needed',reason:'Current output has sufficient detail'};current.review={...reviewedAttempt.review,checks:reviewChecks,issues:[]}
    await jump(0);await jump(99)
    assert.equal(returning().data.reworkStage,'passed');assert.equal(returning().data.phase,'completed')
    assert.equal(reviewing().data.control.attempt.revision,2)
    assert.equal(reviewedAttempt.review.checks.background.result,'satisfied','The passed native review remains in immutable history')
    assert.equal(reviewedAttempt.postResolutionReview.review.checks.background.result,'violated','The preceding final rejection remains in immutable history')
    assert(![...win.document.querySelectorAll('button')].some(button=>button.textContent===zh.wallpaperBatchOverview),'The retired source overview is not an entry point')
    const routes=[],locations=[]
    await act(async()=>{rootNode.render(h(Canvas,{styleId:'fixture-style',workflow,t:key=>zh[key],useBatches:select=>select(state),actions,onOpen:async()=>{},navigation:{view:'image',sourceRunId:batch.runId,runId:'fixture-wallpaper',imageVersionId:'source-99',serial:1},onNavigate:value=>routes.push(value),onLocation:value=>locations.push(value)}));await flush()})
    assertImageFlow('source-99');assert.equal(locations.at(-1).imageVersionId,'source-99')
    await act(async()=>{rootNode.render(h(Canvas,{styleId:'fixture-style',workflow,t:key=>zh[key],useBatches:select=>select(state),actions,onOpen:async()=>{},navigation:{view:'image',sourceRunId:batch.runId,runId:'fixture-wallpaper',imageVersionId:'foreign-image',serial:2},onNavigate:value=>routes.push(value),onLocation:value=>locations.push(value)}));await flush()})
    assert(!locations.some(location=>location.imageVersionId==='foreign-image'))
    assert.equal(globalThis.__vcPlanningProjection.nodes[0].data.control.item.imageVersionId,'source-99','An unavailable restored image cannot replace the current source')
    assert(!routes.some(route=>route.imageVersionId==='foreign-image'))
    const directBatch={...batch,directCrop:true,removable:true,name:'Current version repair',origin:'local'}
    const directReview=()=>globalThis.__vcPlanningProjection.nodes.find(node=>node.data.stage==='reviewing')
    const directReturn=()=>globalThis.__vcPlanningProjection.edges.find(edge=>edge.data.rework)
    const directRender=async refreshKey=>{await act(async()=>{rootNode.render(h(DirectCanvas,{batch:directBatch,invoke:workflow.wallpaper,t:key=>zh[key],pollMs:1000000,pageSize:12,scope:'isolated-rework',imageVersionId:'source-99',onImage:noop,onTask:noop,refreshKey}));await flush()})}
    for(const key of ['review','outputId','simulationId','clarity'])delete current[key]
    reviewed.status='rendering';workflowStatus='running'
    await directRender(0)
    assert.equal(directReview().data.control.attempt.revision,2)
    assert.equal(directReturn().data.reworkStage,'rendering');assert.equal(directReturn().markerEnd.color,'var(--dsw-alias-state-error-primary)')
    current.outputId='second-output';current.simulationId='second-simulation';reviewed.status='reviewing'
    await directRender(1)
    assert.equal(directReview().data.phase,'running');assert.equal(directReturn().data.reworkStage,'reviewing')
    assert.equal(directReturn().data.flowing, false)
    assert.equal(directReturn().sourceHandle, 'return-top')
    assert.equal(directReturn().targetHandle, 'rework-top')
    assert.equal(directReturn().markerEnd.color,'var(--dsw-alias-state-warn-primary)')
    reviewed.status='technical-failed';reviewed.failedStep='reviewing';reviewed.errorCode='vision-invalid-output';workflowStatus='completed'
    await directRender(2)
    assert.equal(directReview().data.phase,'failed');assert.equal(directReturn().data.reworkStage,'reviewing')
    assert.equal(directReturn().markerEnd.color,'var(--dsw-alias-state-error-primary)')
    assert.equal(directReturn().ariaLabel, `返工 v2 · ${zh.wallpaperStageReview} · ${zh.workflowPhaseFailed}`)
    delete reviewed.failedStep;delete reviewed.errorCode;current.review={...reviewedAttempt.review,checks:reviewChecks,issues:[]};reviewed.status='passed'
    await directRender(3)
    assert.equal(directReview().data.phase,'completed');assert.equal(directReturn().data.reworkStage,'passed')
    assert.equal(directReturn().markerEnd.color,'var(--dsw-alias-state-success-primary)')
    assert.equal(reviewedAttempt.postResolutionReview.review.checks.background.result,'violated')
    for(const key of ['review','outputId','simulationId','generation'])delete current[key]
    reviewed.status='needs-review';workflowStatus='completed'
    await directRender(4)
    const decisionNode=()=>globalThis.__vcPlanningProjection.nodes.find(node=>node.data.stage==='decision')
    assert.equal(decisionNode(),undefined)
    assert.equal(win.document.querySelector('.vc-decision-card'),null)
    reviewed.decisions=[{id:'previous-manual-decision',version:'wallpaper-decision-v1',inputDigest:'a'.repeat(64),evidenceDigest:'b'.repeat(64),planRevision:2,round:1,status:'manual',reason:'A saved decision requires human confirmation before continuing.'}]
    await directRender('recorded-manual-decision')
    assert(decisionNode());assert.equal(decisionNode().data.kind,'decision');assert.equal(decisionNode().data.phase,'attention')
    const decisionButton=()=>[...win.document.querySelectorAll('.vc-decision-card button')].find(button=>button.textContent===zh.wallpaperDecisionStart)
    assert(decisionButton());await click(decisionButton())
    assert.equal(mutations.length,1);assert.equal(mutations[0].operation,'wallpaper-continue')
    assert.equal(mutations[0].args.runId,'fixture-wallpaper');assert.deepEqual(mutations[0].args.decision,{imageVersionId:'source-99'})
    assert.equal('retryImage' in mutations[0].args,false);assert.equal('review' in mutations[0].args,false)
    workflowStatus='running';await directRender(5)
    assert.equal(decisionButton().disabled,true)
    assert.equal([...win.document.querySelectorAll('.vc-decision-card button')].some(button=>button.textContent===zh.wallpaperPause),false)
    await click([...win.document.querySelectorAll('.vc-direct-task-actions button')].find(button=>button.textContent===zh.wallpaperPause))
    assert.deepEqual(mutations[1],{operation:'wallpaper-control',args:{runId:'fixture-wallpaper',command:'pause'}})
    reviewed.status='planning'
    reviewed.decisions=[{id:'decision-1',version:'wallpaper-decision-v1',inputDigest:'a'.repeat(64),evidenceDigest:'b'.repeat(64),planRevision:2,round:1,status:'running',reason:'Checking the supplied whole source and native evidence.'}]
    await directRender(6)
    assert.deepEqual(globalThis.__vcPlanningProjection.nodes.filter(node=>node.data.phase==='running').map(node=>node.data.stage),['decision'])
    assert.equal(decisionNode().data.phase,'running');assert.equal(win.document.querySelector('.vc-decision-card').getAttribute('aria-busy'),'true')
    assert(win.document.querySelector('.vc-decision-card').textContent.includes(zh.wallpaperDecisionRunning));assert.equal(decisionButton(),undefined)
    const decision=reviewed.decisions[0]
    workflowStatus='completed';decisionPolicy={version:'wallpaper-decision-v1',enabled:true,maxRoundsPerImage:1,maxDetailRequests:1}
    await directRender('interrupted-decision')
    assert.equal(decisionNode().data.phase,'attention')
    const stoppedCard=win.document.querySelector('.vc-decision-card')
    assert.equal(stoppedCard.getAttribute('aria-busy'),'false');assert(stoppedCard.textContent.includes(zh.wallpaperDecisionPaused))
    assert(!stoppedCard.textContent.includes(zh.wallpaperDecisionNext))
    const resumeDecision=[...stoppedCard.querySelectorAll('button')].find(button=>button.textContent===zh.wallpaperDecisionResume)
    assert(resumeDecision);assert.equal(resumeDecision.disabled,false)
    await click(resumeDecision)
    assert.deepEqual(mutations.at(-1).args.decision,{imageVersionId:'source-99'})
    assert.equal(decision.round,1);assert.equal(decision.status,'running')
    const batchMenuButton=()=>[...win.document.querySelectorAll('button')].find(button=>button.textContent.includes(zh.wallpaperMoreActions))
    const batchCancel=()=>[...win.document.querySelectorAll('[role=menuitem]')].find(button=>button.textContent===zh.wallpaperStopBatch)
    await click(batchMenuButton());assert.equal(batchCancel(),undefined,'A settled completed batch hides the stop-batch action')
    await click(batchMenuButton())
    counts.passed=99;counts.attention=1;workflowStatus='running';await directRender('pending-batch-cancel')
    await click(batchMenuButton());assert.equal(batchCancel().disabled,false)
    await click(batchCancel())
    assert.deepEqual(mutations.at(-1),{operation:'wallpaper-control',args:{runId:'fixture-wallpaper',command:'cancel'}})
    workflowStatus='cancelled';await directRender('cancelled-batch')
    assert.equal(win.document.querySelector('.vc-direct-task-status').getAttribute('data-phase'),'cancelled')
    assert.equal(decisionNode().data.phase,'cancelled')
    const cancelledCard=win.document.querySelector('.vc-decision-card')
    assert.equal(cancelledCard.getAttribute('aria-busy'),'false')
    assert(cancelledCard.textContent.includes(zh.wallpaperCancelledHint))
    assert(!cancelledCard.textContent.includes(zh.wallpaperDecisionResume))
    assert(win.document.querySelector('.vc-direct-task-status').textContent.includes(zh.wallpaperBatchUnfinished.replace('{count}','1')))
    assert(!win.document.querySelector('.vc-direct-task-status').textContent.includes(zh.wallpaperBatchAttention.replace('{count}','1')))
    assert.equal(win.document.querySelector('[data-image-index="99"]').getAttribute('data-status'),'cancelled')
    await click(batchMenuButton());assert.equal(batchCancel(),undefined)
    await click(batchMenuButton())
    workflowStatus='running';decisionPolicy=undefined
    decision.status='applied';decision.targetStage='rendering';decision.targetRevision=2
    decision.response={version:'wallpaper-decision-v1',imageVersionId:'source-99',planRevision:2,sourceExtent:{extent:'complete',reason:'The source frame is complete.'},action:{kind:'continue_current_plan'},reason:'Continue processing the existing evidence.',findings:[{concernId:'occlusion',scope:'subject',classification:'normal-occlusion',blocking:false,reason:'Preserve the observed self-occlusion without inventing hidden structure.',evidenceImageVersionIds:['source-99']}]}
    reviewed.status='rendering';await directRender(7)
    assert.equal(decisionNode().data.phase,'completed')
    const routed=globalThis.__vcPlanningProjection.edges.find(edge=>edge.source===decisionNode().id&&edge.target.endsWith(':image-step:rendering:rendering'))
    assert(routed);assert.equal(routed.source,decisionNode().id);assert(routed.target.endsWith(':image-step:rendering:rendering'))
    const directStages=globalThis.__vcPlanningProjection.nodes
    assert(directStages.every(node=>node.style.width===expected.imageNodeWidth))
    for(let index=1;index<directStages.length;index++)assert(directStages[index].position.x>=directStages[index-1].position.x+directStages[index-1].style.width+100,'direct steps keep clear columns in displayed order')
    assert.equal(globalThis.__vcPlanningProjection.edges.some(edge=>edge.source.endsWith(':image-step:geometry:planning')&&edge.target.endsWith(':image-step:rendering:rendering')),false)
    assert.equal(current.review,undefined);assert(!win.document.querySelector('.vc-decision-card').textContent.includes(zh.wallpaperPassed))
    await click([...win.document.querySelectorAll('.vc-decision-card button')].find(button=>(button.getAttribute('aria-label')??button.textContent)===zh.wallpaperStepDetails))
    assert(win.document.querySelector('[role=dialog]').textContent.includes(decision.response.findings[0].reason))
    await click([...win.document.querySelectorAll('[role=dialog] button')].find(button=>button.textContent===zh.close))
    decisionPolicy={version:'wallpaper-decision-v1',enabled:true,maxRoundsPerImage:1,maxDetailRequests:1}
    reviewed.status='needs-review';workflowStatus='completed';decision.status='manual'
    await directRender(8)
    assert.equal(decisionButton().disabled,true);assert(win.document.querySelector('.vc-decision-card').textContent.includes(zh.wallpaperDecisionLimit))
    const mutationCount=mutations.length;await click(decisionButton());assert.equal(mutations.length,mutationCount)
    decision.status='applied';reviewed.reason='decision-round-limit'
    await directRender(9)
    assert.equal(decisionNode().data.phase,'attention');assert.equal(decision.status,'applied')
    assert.equal(globalThis.__vcPlanningProjection.edges.some(edge=>edge.id==='direct-decision-output'),false)
    assert(win.document.querySelector('.vc-decision-card').textContent.includes(zh.wallpaperDecisionLimitHint))
    delete reviewed.reason;reviewed.status='rendering';workflowStatus='running'
    await act(async()=>{rootNode.render(h(Canvas,{styleId:'fixture-style',workflow,t:key=>zh[key],useBatches:select=>select(state),actions,onOpen:async()=>{},navigation:{view:'image',sourceRunId:batch.runId,runId:'fixture-wallpaper',imageVersionId:'source-99',serial:3}}));await flush()})
    const automaticDecision=globalThis.__vcPlanningProjection.nodes.find(node=>node.data.kind==='decision')
    assert(automaticDecision);assert.equal(automaticDecision.data.phase,'completed')
    assert(globalThis.__vcPlanningProjection.edges.some(edge=>edge.source===automaticDecision.id&&edge.target.endsWith(':image-step:rendering:rendering')))
    await click([...win.document.querySelectorAll('button')].find(button=>button.textContent===zh.workflowArrange))
    const automaticStages=globalThis.__vcPlanningProjection.nodes
    await context.test('explicit arrangement retains the measured connection clearance',()=>{
    for(let index=1;index<automaticStages.length;index++)assert(automaticStages[index].position.x>=automaticStages[index-1].position.x+automaticStages[index-1].style.width+100,'automatic steps keep clear columns in displayed order: '+JSON.stringify(automaticStages.map(node=>({stage:node.data.stage,x:node.position.x,width:node.style.width}))))
    })
    assert.equal(globalThis.__vcPlanningProjection.edges.some(edge=>edge.source.endsWith(':image-step:geometry:planning')&&edge.target.endsWith(':image-step:rendering:rendering')),false)
    const retainedUnknown='被遮挡的叶瓣数量保持未知，不补造背面'
    reviewed.detailInspection={origin:'manual',status:'ready-for-edit',planRevision:2,requestId:'native-ready',decisionRoundAtStart:1,reason:'左缘修复位置已确认，成品尚未复审'}
    current.detailAnalysis={version:'wallpaper-plan-detail-v5',requestId:'native-ready',outcome:'ready-for-edit',protectedSubjectExtent:'cut-off',retainedUncertainties:[{concernId:'occluded',text:retainedUnknown}]}
    await directRender(10)
    let readyDetail=globalThis.__vcPlanningProjection.nodes.find(node=>node.data.stage==='detail')
    assert(readyDetail);assert.equal(readyDetail.data.phase,'completed')
    assert(win.document.body.textContent.includes(zh.directCropDetailReady));assert(win.document.body.textContent.includes(retainedUnknown))
    assert(!win.document.body.textContent.includes(zh.directCropDetailUnresolved))
    await act(async()=>{rootNode.render(h(Canvas,{styleId:'fixture-style',workflow,t:key=>zh[key],useBatches:select=>select(state),actions,onOpen:async()=>{},navigation:{view:'image',sourceRunId:batch.runId,runId:'fixture-wallpaper',imageVersionId:'source-99',serial:11}}));await flush()})
    readyDetail=globalThis.__vcPlanningProjection.nodes.find(node=>node.data.stage==='detail')
    assert(readyDetail);assert.equal(readyDetail.data.phase,'completed')
    assert(win.document.body.textContent.includes(retainedUnknown));assert.equal(current.review,undefined)
    reviewed.status='rendering';workflowStatus='running';current.generatedImageId='raw-99';delete current.outputId;delete current.review
    assert.equal(imageWorkflowGallery('rendering',reviewed,current)[0].label,expected.presentation.pendingGeneratedImageLabel)
    current.backgroundResolution={status:'enhancing',reason:'',originalId:'raw-99',input:{width:941,height:1672,digest:'raw'}}
    enhancementProgress={'source-99':{revision:current.revision,step:'background',progress:{completed:3700,total:10000,unit:'percent'}}}
    await directRender(20)
    assert(win.document.querySelector('.vc-image-step-preview[data-enhancing] img[src*="raw-99"]'),'Saved generator pixels remain visible during enhancement')
    assert(win.document.querySelector('.vc-resolution-overlay[data-moving] .vc-resolution-scan'))
    assert(win.document.body.textContent.includes('37%'))
    workflowStatus='paused';await directRender(21)
    assert.equal(win.document.querySelector('.vc-resolution-overlay[data-moving]'),null,'Paused work stops scanning')
    assert(win.document.querySelector('.vc-direct-task-actions').textContent.includes(expected.presentation.knownNativeAction))
    assert(!win.document.querySelector('.vc-direct-task-actions').textContent.includes(zh.wallpaperRecoveryReceipt))
    await click([...win.document.querySelectorAll('button')].find(button=>button.textContent.includes(zh.wallpaperMoreActions)))
    const retryUnresolved=[...win.document.querySelectorAll('[role=menuitem]')].find(button=>button.textContent===zh.wallpaperRetryUnresolvedImages)
    assert(retryUnresolved);assert.equal(retryUnresolved.disabled,false,'Saved pending images remain retryable when paused activity counters are zero')
    const beforeContinue=mutations.length;await click(retryUnresolved)
    assert.equal(mutations.length,beforeContinue+1);assert.equal(mutations.at(-1).operation,'wallpaper-continue')
    assert.equal(mutations.at(-1).args.runId,'fixture-wallpaper');assert.deepEqual(mutations.at(-1).args.replanCurrent,{scope:'unresolved'})
    workflowStatus='completed';current.backgroundResolution.status='reviewing';current.outputId='enhanced-99';enhancementProgress=undefined
    await directRender(22)
    assert.equal(win.document.querySelector('.vc-resolution-overlay'),null,'Finished inference removes its processing overlay')

    await context.test('expansion tests connect the four stages and label the native candidate as a preview', async () => {
      const expansionBatch={...directBatch,runId:'expansion-test-batch',matched:1,expansionTest:true}
      const {imageVersionId,familyId,originalId}=items[0]
      const {plan}=items[0].attempts[0]
      const previewId='expansion-native-preview'
      const reviewSources=[]
      const resourcePath=id=>`/api/visual-curator/resource?imageVersionId=${id}`
      const item={imageVersionId,familyId,originalId,status:'expansion-ready',edits:1,
        attempts:[{revision:1,plan,checks:[],needsOutpaint:true,expansionPreview:{imageVersionId:previewId,kind:'expansion'}}]}
      const value=wallpaperViewSchema.parse({
        runId:'expansion-test-flow',sourceRunId:expansionBatch.runId,status:'completed',settings:wallpaperSettingsSchema.parse({}),
        timing:{startedAt:'2026-11-22T11:39:51.411Z',savedAt:'2026-11-22T11:53:00.392Z'},
        expansionTest:true,state:{version:2,sourceRunId:expansionBatch.runId,skillVersion:'expansion-test-fixture',items:[item]},
        resources:{[previewId]:resourcePath(previewId)},artifactDimensions:{[previewId]:{width:918,height:1632}},
        sourceImages:{[originalId]:{width:1000,height:2000,previewPath:resourcePath(originalId)}},total:1,offset:0,counts:{'expansion-ready':1,attention:0},warnings:[],
      })
      await act(async()=>{
        rootNode.render(h(DirectCanvas,{key:'expansion-test-canvas',batch:expansionBatch,t:key=>zh[key],pollMs:1000000,pageSize:12,scope:'expansion-test',onImage:noop,onTask:noop,
          reviewPreviews:runId=>reviewSources.push(runId),invoke:async(operation)=>{assert.equal(operation,'wallpaper-read');return value}}));await flush()
      })
      const {nodes,edges}=globalThis.__vcPlanningProjection
      assert.equal(win.document.querySelector('.vc-task-elapsed time').dateTime,'PT788S','The dedicated expansion-preview status bar shares frozen elapsed time')
      assert.deepEqual(nodes.map(node=>node.data.stage),['original','planning','geometry','rendering'])
      assert.deepEqual(edges.map(edge=>[edge.source,edge.target]),nodes.slice(1).map((node,index)=>[nodes[index].id,node.id]))
      assert.equal(nodes.at(-1).data.phase,'completed')
      const output=win.document.querySelector('[data-step="rendering"]')
      assert(output.textContent.includes(zh.expansionTestUnreviewed))
      assert(output.textContent.includes('918 × 1632 px'))
      assert(output.textContent.includes('1845 × 3280 px'))
      assert.equal(output.querySelector('img').getAttribute('src'),new URL(resourcePath(previewId),win.location.href).href)
      await click(output.querySelector('.vc-image-step-preview'))
      assert(win.document.querySelector('[role="dialog"] .vc-image-inspector-document[data-safe="true"] [data-review-guide="safe"]'))
      await click(win.document.querySelector(`[role="dialog"] button[aria-label="${zh.close}"]`))
      await click([...win.document.querySelectorAll('.vc-direct-task-actions button')].find(button=>button.textContent===zh.previewQualityReviewStart))
      assert.deepEqual(reviewSources,[value.runId],'The review starts from the saved preview run')
      assert(![...win.document.querySelectorAll('button')].some(button=>button.textContent===zh.wallpaperEditPlan))
    })

    await context.test('crop tests stop after the preview and retarget the same batch conversation', async () => {
      const cropBinding={sessionId:'a9085cc1-67c1-413c-96a3-353f44329717',workspaceId:'dsh',provider:'configured',model:'vision'}
      const cropBatch={...directBatch,runId:'crop-test-batch',matched:2,cropTest:true}
      const cropRect={left:15,top:30,width:1845,height:3280}
      const cropSummary='Retain the entire dog including its tail.'
      const cropEvidence={kind:'crop',left:cropRect.left,top:cropRect.top,width:cropRect.width,summary:cropSummary,subjectRegions:[{name:'Dog including its tail',role:'subject',safetyClass:'general',rect:{x:0.2,y:0.3,width:0.4,height:0.3}}]}
      const cropItems=[
        {imageVersionId:'crop-input-1',originalId:'crop-original-1',familyId:'crop-family-1',status:'crop-ready',edits:0,attempts:[],cropTest:{revision:1,phase:'ready',requestId:'crop-request-1',turn:0,summary:cropSummary,crop:cropRect,previewId:'crop-preview-1',evidence:cropEvidence}},
        {imageVersionId:'crop-input-2',originalId:'crop-original-2',familyId:'crop-family-2',status:'needs-review',edits:0,attempts:[],cropTest:{revision:2,phase:'needs-evidence',requestId:'crop-request-2',turn:2,summary:'Cannot confirm that the branch is complete.'}},
      ]
      const resourcePath=id=>`/api/visual-curator/resource?imageVersionId=${id}`
      const focused=[]
      const cropPages=cropItems.map((item,offset)=>wallpaperViewSchema.parse({
        runId:'crop-test-flow',sourceRunId:cropBatch.runId,status:'completed',settings:wallpaperSettingsSchema.parse({}),
        cropTest:cropBinding,state:{version:2,sourceRunId:cropBatch.runId,skillVersion:'crop-test-fixture',items:[item]},
        itemIndex:cropItems.map(row=>({imageVersionId:row.imageVersionId,status:row.status,planned:true,previewPath:resourcePath(row.originalId)})),
        resources:{'crop-preview-1':resourcePath('crop-preview-1')},sourceImages:Object.fromEntries(cropItems.map(row=>[row.originalId,{width:2200,height:3900,previewPath:resourcePath(row.originalId)}])),
        total:2,offset,counts:{'crop-ready':1,attention:1},warnings:[],
      }))
      await act(async()=>{
        rootNode.render(h(DirectCanvas,{key:'crop-test-canvas',batch:cropBatch,t:key=>zh[key],pollMs:1000000,pageSize:12,scope:'crop-test',onImage:noop,onTask:noop,
          renderFactorySlot:(name,props)=>{focused.push({name,props});return h('div',{'data-fixture-native-chat':true},'Native transcript')},
          invoke:async(operation,args)=>{
            if(operation!=='wallpaper-read'){mutations.push({operation,args});return null}
            return cropPages[args.offset]
          }}));await flush()
      })
      const cropNodes=()=>globalThis.__vcPlanningProjection.nodes
      assert.deepEqual(cropNodes().map(node=>[node.data.title,node.data.phase]),[[zh.cropTestOriginal,'completed'],[zh.cropTestDecision,'completed'],[zh.cropTestResult,'completed']])
      assert.equal(globalThis.__vcPlanningProjection.edges.length,2)
      assert(win.document.body.textContent.includes(zh.cropTestCroppedCount.replace('{count}','1').replace('{total}','2')))
      assert(win.document.body.textContent.includes(cropSummary))
      assert(win.document.querySelector('.vc-crop-test-preview [data-safe]'))
      assert(win.document.querySelector('.vc-crop-test-preview [data-subject]'))
      const [fromOriginal, fromPlan, fromResult] = win.document.querySelectorAll('button.vc-crop-test-preview')
      const closePreview=()=>click(win.document.querySelector(`[role="dialog"] button[aria-label="${zh.close}"]`))
      await click(fromOriginal)
      assert.equal(win.document.querySelector('[role="dialog"] .vc-image-inspector-document img')?.src,new URL(resourcePath('crop-original-1'),win.location.href).href)
      assert.equal(win.document.querySelector('[role="dialog"] [data-review-guide]'),null)
      await closePreview()
      await click(fromPlan)
      const planOverlay=win.document.querySelector('[role="dialog"] .vc-image-inspector-document[data-safe="true"]')
      assert.equal(planOverlay.querySelector('[data-review-region="crop"]').getAttribute('x'),String(cropRect.left))
      assert(planOverlay.querySelector('[data-review-region="crop-subject"]'))
      await closePreview()
      await click(fromResult)
      assert.equal(win.document.querySelector('[role="dialog"] .vc-image-inspector-document img')?.src,new URL(resourcePath('crop-preview-1'),win.location.href).href)
      assert(win.document.querySelector('[role="dialog"] .vc-image-inspector-document[data-safe="true"] [data-review-guide="safe"]'))
      await closePreview()
      assert.equal(focused.length,0,'The batch chat stays unmounted until opened')
      await click([...win.document.querySelectorAll('.vc-crop-test-card button')].find(button=>button.textContent===zh.cropTestOpenSession))
      await openConversation()
      assert(win.document.querySelector('.vc-crop-test-session [data-fixture-native-chat]'))
      assert.deepEqual(focused.at(-1),{name:'conversation.embedded-session',props:{targetSessionId:cropBinding.sessionId,interactive:false}})
      await click(win.document.querySelector('[data-image-index="1"]'))
      assert.deepEqual(cropNodes().map(node=>node.data.phase),['completed','attention','blocked'])
      assert.deepEqual(focused.at(-1).props,{targetSessionId:cropBinding.sessionId,interactive:false})
      assert.equal(win.document.querySelector('.vc-crop-test-preview [data-safe]'),null)
      const cropActions=[...win.document.querySelectorAll('.vc-direct-task-actions button')]
      assert(!cropActions.some(button=>button.textContent===zh.wallpaperReplaceImage))
      await click(cropActions.find(button=>button.textContent===zh.cropTestRetryImage))
      assert.equal(mutations.at(-1).operation,'wallpaper-continue')
      assert.deepEqual(mutations.at(-1).args.retryImage,{imageVersionId:'crop-input-2',revision:2,step:'planning'})
    })

    await context.test('the preparation breadcrumb follows live worker requests without freezing on a completed receipt', async (breadcrumb) => {
      const preparationBatch = { ...directBatch, runId: 'preparation-breadcrumb-batch', matched: 2, preparationPreview: true }
      const rootId = '648f7af1-bbbd-45f7-8b16-b6d63b21f82c'
      const workerId = '465b0877-8985-4e68-8abf-7c39a8b1072c'
      const staleId = '8d1feb09-a1f5-4927-af8f-8108f146fe7d'
      const binding = { sessionId: rootId, cropSessionId: workerId, expansionSessionId: workerId }
      const receipt = (requestId, turn, stage, childSessionId = workerId) => ({ requestId, childSessionId, callId: requestId, turn, stage })
      const crop = receipt('image-1-crop', 3, 'edges')
      const expansion = receipt('image-1-expansion', 4, 'expansion')
      const nextCrop = receipt('image-2-crop', 7, 'edges')
      const pages = [[crop, expansion], [nextCrop, receipt('old-image-expansion', 5, 'expansion', staleId)]]
        .map((receipts, index) => ({
          imageVersionId: `preparation-image-${index}`, originalId: `preparation-original-${index}`,
          familyId: `preparation-family-${index}`, status: 'needs-review', edits: 0, attempts: [],
          preparation: {
            version: 'wallpaper-preparation-v1', revision: 1, sourceImageVersionId: `preparation-image-${index}`,
            sourceDigest: 'fixture', phase: 'needs-evidence', originalEdges: [], cropChecks: [], receipts,
            observation: { mode: 'scene', sourceMedium: 'photograph', subject: '山峰与湖面', evidence: '原图边缘证据', objectRoles: [], uncertainties: [] },
            ...(index === 0 ? { expansion: { backgroundBrief: { version: 'background-only-v1', setting: '延展湖岸', light: '日光', palette: '蓝绿色', texture: '平静水面', perspective: '远景' }, summary: '保留山峰并补全湖岸' }, summary: '保留山峰并补全湖岸' } : {}),
          },
        }))
      const history = []
      const pendingImage = Promise.withResolvers()
      breadcrumb.after(() => { delete win.HTMLElement.prototype.clientWidth })
      Object.defineProperty(win.HTMLElement.prototype, 'clientWidth', {
        configurable: true, get() { return this.classList.contains('vc-workflow-surface') ? 500 : 0 },
      })
      await act(async () => {
        rootNode.render(h(DirectCanvas, {
          key: 'preparation-breadcrumb', batch: preparationBatch, t: key => zh[key],
          pollMs: 1000000, pageSize: 12, scope: 'preparation-breadcrumb', onImage: noop, onTask: noop,
          renderFactorySlot: (name, props) => {
            if (name === 'conversation.embedded-session') history.push(props)
            return h('div', { 'data-fixture-native-chat': true })
          },
          invoke: async (operation, args) => {
            assert.equal(operation, 'wallpaper-read')
            if (args.offset === 1) await pendingImage.promise
            return wallpaperViewSchema.parse({
              runId: 'saved-wallpaper-task', sourceRunId: preparationBatch.runId, status: 'completed',
              settings: wallpaperSettingsSchema.parse({}), preparationPreview: true, preparationSession: binding,
              state: { version: 2, sourceRunId: preparationBatch.runId, skillVersion: 'fixture', items: [pages[args.offset]] },
              itemIndex: pages.map(row => ({ imageVersionId: row.imageVersionId, status: row.status, planned: true })),
              resources: {}, sourceImages: {}, total: pages.length, offset: args.offset, counts: { attention: 2 }, warnings: [],
            })
          },
        }))
        await flush()
      })
      const selector = role => win.document.querySelector(`[data-wallpaper-session-view="${role}"]`)
      const conclusions = [...win.document.querySelectorAll('.vc-crop-test-card .vc-node-model-conclusion')]
      assert.deepEqual(conclusions.map(card => card.querySelector(':scope > p').textContent), ['山峰与湖面', '延展湖岸'])
      assert.equal(conclusions[0].querySelector('details').open, false)
      assert.match(conclusions[0].querySelector('details').textContent, /原图边缘证据/)
      assert(!conclusions[0].textContent.includes('保留山峰并补全湖岸'))
      assert.match(conclusions[1].querySelector('details').textContent, /保留山峰并补全湖岸/)
      assert([...win.document.querySelectorAll('.vc-crop-test-card button')].some(button => button.textContent === zh.preparationPreviewExpansionProcess))
      const opener = [...win.document.querySelectorAll('.vc-direct-task-actions button')]
        .find(button => button.textContent === zh.preparationPreviewRoot)
      opener.focus()
      await click(opener)
      assert.equal(selector('root').getAttribute('aria-current'), 'page')
      await openConversation()
      assert.deepEqual(history.at(-1), { targetSessionId: rootId, interactive: false })

      const cropButton = selector('crop')
      cropButton.focus()
      await click(cropButton)
      assert.equal(win.document.activeElement, cropButton)
      assert.equal(selector('crop').getAttribute('aria-current'), 'page')
      await openConversation()
      const assertReceipt = ({ childSessionId, requestId, turn }) => assert.deepEqual(history.at(-1), {
        targetSessionId: childSessionId, interactive: false, parent: { sessionId: rootId, mode: 'continuable' }, requestId, turn,
      })
      assertReceipt(crop)
      await click(selector('expansion'))
      await openConversation()
      assertReceipt(expansion)
      assert.equal(selector('expansion').getAttribute('aria-current'), 'page')
      await click(selector('root'))
      await openConversation()
      assert.equal(history.at(-1).targetSessionId, rootId)
      await click(selector('expansion'))

      await click(win.document.querySelector('[data-image-index="1"]'))
      assert.equal(selector('root').getAttribute('aria-current'), 'page', 'The main conversation stays open while the image loads')
      assert.equal(selector('expansion'), null)
      await act(async () => { pendingImage.resolve(); await flush() })
      assert.equal(selector('expansion'), null, 'A receipt from another worker cannot become the expansion breadcrumb')
      assert(![...win.document.querySelectorAll('.vc-crop-test-card button')].some(button => button.textContent === zh.preparationPreviewExpansionProcess))
      await click(selector('crop'))
      await openConversation()
      assertReceipt(nextCrop)
      await act(async () => {
        win.document.querySelector('.vc-crop-test-session').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await flush()
      })
      assert.equal(win.document.activeElement, opener)
      const finishClosing = () => act(async () => {
        win.document.querySelector('.vc-crop-test-session-shell').dispatchEvent(new win.Event('animationend', { bubbles: true }))
        await flush()
      })
      await finishClosing()
      const canvas = win.document.querySelector('.vc-direct-flow')
      const cropOpener = [...canvas.querySelectorAll('button')].find(button => button.textContent === zh.preparationPreviewCropProcess)
      cropOpener.focus()
      await click(cropOpener)
      assert.equal(canvas.hasAttribute('inert'), false, 'The uncovered canvas remains interactive')
      const resize = win.document.querySelector('[data-wallpaper-session-resize]')
      resize.focus()
      const press = (node, key) => act(async () => {
        node.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true }))
        await flush()
      })
      await press(resize, 'End')
      assert.equal(canvas.hasAttribute('inert'), true, 'The fully covered canvas cannot receive focus')
      await press(resize, 'Escape')
      assert.equal(canvas.hasAttribute('inert'), true, 'The canvas stays inert until the closing animation finishes')
      assert.equal(win.document.activeElement, opener)
      await finishClosing()
      assert.equal(canvas.hasAttribute('inert'), false)
      assert.equal(win.document.activeElement, cropOpener)
    })

    await context.test('the production canvas exposes one batch control and follows a worker before its first receipt', async () => {
      const rootId = '648f7af1-bbbd-45f7-8b16-b6d63b21f82c', cropId = '465b0877-8985-4e68-8abf-7c39a8b1072c'
      const expansionId = '8d1feb09-a1f5-4927-af8f-8108f146fe7d', history = [], commands = []
      const item = { ...items[0], status: 'planning', attempts: [], preparation: {
        version: 'wallpaper-preparation-v1', revision: 1, sourceImageVersionId: items[0].imageVersionId, sourceDigest: 'fixture',
        phase: 'checking', requestId: 'vc-prepare:fixture-wallpaper:source-0:1:edges:2', originalEdges: [], cropChecks: [], receipts: [],
      } }
      const value = wallpaperViewSchema.parse({ runId: 'fixture-wallpaper', sourceRunId: batch.runId, status: 'running',
        timing: { startedAt: new Date(Date.now() - 65000).toISOString() },
        settings: wallpaperSettingsSchema.parse({}), preparationPreview: true,
        preparationSession: { sessionId: rootId, cropSessionId: cropId, expansionSessionId: expansionId },
        state: { version: 2, sourceRunId: batch.runId, skillVersion: 'fixture', items: [item] },
        itemIndex: [{ imageVersionId: item.imageVersionId, status: 'planning', planned: false }],
        resources: {}, sourceImages: {}, total: 1, offset: 0, counts: { planning: 1 }, warnings: [],
      })
      const liveWorkflow = { ...workflow, launches: { ...workflow.launches, refresh: async () => {} }, renderFactorySlot: (name, props) => {
        if (name === 'conversation.embedded-session') history.push(props)
        return h('div', { 'data-fixture-native-chat': true })
      }, wallpaper: async (operation, args) => {
        if (operation === 'wallpaper-control') { commands.push(args); return { runId: value.runId } }
        assert.equal(operation, 'wallpaper-read')
        return value
      } }
      await act(async () => { rootNode.render(h(Canvas, { key: 'production-execution', styleId: state.styleId, t: key => zh[key],
        workflow: liveWorkflow, useBatches: select => select(state), actions, onOpen: async () => {} })); await flush() })
      const buttons = text => [...win.document.querySelectorAll('button')].filter(button => button.textContent === text)
      assert.equal(buttons(zh.wallpaperPause).length, 1, 'Batch control belongs to the status bar')
      assert.equal(buttons(zh.wallpaperExperience).length, 0, 'Secondary actions stay in the batch menu')
      const more = buttons(zh.wallpaperMoreActions)[0]
      await click(more)
      const menu = [...win.document.querySelectorAll('[role="menuitem"]')].map(button => button.textContent)
      assert(!menu.includes(zh.wallpaperContinue))
      assert(!menu.includes(zh.wallpaperReplaceImage))
      await click([...win.document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.wallpaperOpenMainSession))
      await openConversation()
      assert.deepEqual(history.at(-1), { targetSessionId: rootId, interactive: false })
      await click(win.document.querySelector('[data-wallpaper-session-view="crop"]'))
      await openConversation()
      const child = { targetSessionId: cropId, interactive: false, parent: { sessionId: rootId, mode: 'continuable' } }
      assert.deepEqual(history.at(-1), child, 'A live child is available before it has a receipt')
      assert.equal([...win.document.querySelectorAll('.vc-direct-task-actions button')].filter(button => button.textContent === zh.preparationPreviewRoot).length, 0, 'Main conversation entry moved into the overflow menu')
      assert.equal(buttons(zh.preparationPreviewCropProcess)[0].textContent, expected.presentation.executionControls.cropProcess)
      assert.equal(buttons(zh.wallpaperPause).length, expected.presentation.executionControls.batchPauseButtons)
      assert.equal('requestId' in history.at(-1) || 'turn' in history.at(-1), expected.presentation.executionControls.liveRequestPinned)
      value.state.items[0].preparation.receipts.push({ requestId: item.preparation.requestId, childSessionId: cropId, callId: 'recorded-call', turn: 3, stage: 'edges' })
      value.state.items[0].preparation.requestId = 'vc-prepare:fixture-wallpaper:source-0:1:calibrate-observation:3'
      await act(async()=>{refreshSource();await flush()})
      assert.deepEqual(history.at(-1), child, 'The next request is not hidden by the completed turn')
      await click(win.document.querySelector('button[aria-label="' + zh.cropTestCloseSession + '"]'))
      assert.equal(win.document.querySelector('[role="dialog"]'), null)
      await click(buttons(zh.preparationPreviewCropProcess)[0])
      await openConversation()
      assert.deepEqual(history.at(-1), child)
      await click(win.document.querySelector('button[aria-label="' + zh.cropTestCloseSession + '"]'))
      await click(buttons(zh.wallpaperPause)[0])
      assert.deepEqual(commands, [{ runId: value.runId, command: 'pause' }])
      await act(async () => { rootNode.render(h(DirectCanvas, { key: 'production-direct-execution', batch: { ...directBatch, runId: batch.runId, matched: 1 },
        invoke: liveWorkflow.wallpaper, t: key => zh[key], pollMs: 1000000, pageSize: 12, scope: 'production-direct-execution',
        onImage: noop, onTask: noop, renderFactorySlot: liveWorkflow.renderFactorySlot })); await flush() })
      assert.equal(buttons(zh.wallpaperPause).length, 1)
      assert(Number(win.document.querySelector('.vc-task-elapsed time').dateTime.slice(2, -1)) >= 65)
      assert.equal(buttons(zh.preparationPreviewRoot).length, 0)
      assert.equal(buttons(zh.preparationPreviewCropProcess).length, 1, 'The geometry card does not repeat the planning action')
      await click(buttons(zh.preparationPreviewCropProcess)[0])
      await openConversation()
      assert.deepEqual(history.at(-1), child)
      assert(win.document.querySelector('[data-wallpaper-session-view="root"]'))
      const regular = wallpaperViewSchema.parse({ ...value, status: 'completed', timing: { startedAt: '2026-11-22T10:45:47.824Z', savedAt: '2026-11-22T10:59:15.208Z' }, preparationPreview: undefined, preparationSession: undefined,
        state: { ...value.state, items: [{ ...value.state.items[0], preparation: undefined }] },
        executionRecords: [{ id: 'normal-request', imageVersionId: item.imageVersionId, createdAt: '2026-11-22T09:00:00.000Z', stage: 'planning', state: 'committed', model: 'workbuddy/deepseek-v4.1-flash', promptVersion: 'wallpaper-plan-v13', output: { subject: 'Saved model output' } }],
      })
      const normalWorkflow = { ...liveWorkflow, renderFactorySlot: (name, props) => name === 'conversation.chat.reasoning.content' ? h('span', null, props.text) : liveWorkflow.renderFactorySlot(name, props), wallpaper: async operation => { assert.equal(operation, 'wallpaper-read'); return regular } }
      const nativeBefore = history.length
      await act(async () => { rootNode.render(h(Canvas, { key: 'production-normal-records', styleId: state.styleId, t: key => zh[key],
        workflow: normalWorkflow, useBatches: select => select(state), actions, onOpen: async () => {} })); await flush() })
      await click([...win.document.querySelectorAll('.vc-direct-task-actions button')].find(button => button.textContent.includes(zh.wallpaperMoreActions)))
      await click([...win.document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.wallpaperOpenMainSession))
      assert.equal(win.document.querySelector('[role="dialog"]'), null, 'The automatic canvas uses the same side pane')
      assert(win.document.querySelector('.vc-crop-test-session [data-wallpaper-execution-record="normal-request"]'))
      assert.equal(history.length, nativeBefore, 'Saved request records do not invent a native Session')
      assert.equal(win.document.querySelector('.vc-task-elapsed time').dateTime, 'PT807S')
      assert.match(win.document.querySelector('.vc-task-elapsed').textContent, /00:13:27/)
      await act(async()=>{refreshSource();await flush()})
      assert.equal(win.document.querySelector('.vc-task-elapsed time').dateTime, 'PT807S', 'A completed task does not accrue time when refreshed')
      regular.executionRecords[0].reusedFromRunId = 'confirmed-source-task'
      await act(async()=>{refreshSource();await flush()})
      assert(win.document.querySelector('.vc-execution-records').textContent.includes(zh.wallpaperExecutionReused))
      assert(win.document.querySelector('.vc-execution-records').textContent.includes(zh.wallpaperExecutionReusedHint))
      assert.deepEqual({ sidebar: !!win.document.querySelector('.vc-crop-test-session'), modal: !!win.document.querySelector('[role="dialog"]'),
        savedRequests: win.document.querySelectorAll('[data-wallpaper-execution-record]').length, nativeSessionCreated: history.length !== nativeBefore }, expected.presentation.normalExecution)
      regular.inspectionSession = { sessionId: 'model-free-inspection-parent' }
      regular.executionRecords.push({ id: 'failed-native-request', imageVersionId: item.imageVersionId, createdAt: '2026-11-23T06:00:00.000Z', stage: 'planning', state: 'outcome-unknown', model: 'workbuddy/deepseek-v4.1-flash', promptVersion: 'wallpaper-source-outline-visible-v4', requestId: 'native-request',
        error: { code: 'vision-invalid-output', safeMessage: 'Native endpoint evidence needs attention.' }, metadata: { transport: 'native-subagent', parentSessionId: 'model-free-inspection-parent', childSessionId: 'native-child', elapsedMs: 2700, modelRequests: 1 } })
      regular.status = 'running'
      regular.liveModel = { [item.imageVersionId]: { stage: 'planning', requestId: 'native-aggregate', startedAt: Date.now() - 2000, progress: { phase: 'source-outline', current: 1, total: 2 }, source: { kind: 'vision', reasoning: '' },
        workers: [{ requestId: 'native-current-worker', group: 1, startedAt: Date.now() - 2000, status: 'running', sessionId: 'live-native-child', reasoning: 'Checking the actual source endpoints.' }] } }
      await act(async()=>{refreshSource();await flush()})
      await click(win.document.querySelector('[data-wallpaper-session-view="crop"]'))
      const failed = win.document.querySelector('.vc-crop-test-session [data-wallpaper-execution-record="failed-native-request"]')
      assert(failed, 'The inspection crop page retains the failed real request instead of opening an empty coordinator transcript')
      const rawDetails = failed.querySelector('[data-wallpaper-execution-raw]')
      assert.equal(rawDetails.open, false, 'The initial sidebar keeps raw JSON folded')
      await click(rawDetails.querySelector('summary'))
      const errorDetails = failed.querySelector('[data-wallpaper-execution-error]'), metadataDetails = failed.querySelector('[data-wallpaper-execution-metadata]')
      assert.equal(errorDetails.open, false)
      await click(errorDetails.querySelector('summary'))
      assert.equal(errorDetails.open, true)
      assert(errorDetails.textContent.includes('vision-invalid-output'))
      assert(errorDetails.textContent.includes('Native endpoint evidence needs attention.'))
      await click(metadataDetails.querySelector('summary'))
      assert.equal(metadataDetails.open, true)
      assert(metadataDetails.textContent.includes('native-subagent'))
      assert(metadataDetails.textContent.includes('native-child'))
      assert(metadataDetails.textContent.includes('2700'))
      const taskList = win.document.querySelector('.vc-execution-task-list')
      assert.equal(taskList.querySelectorAll('[data-wallpaper-worker-session]').length, 2, 'Each real child has one task row')
      assert(taskList.textContent.includes(zh.canvasWorkerRunning))
      assert(taskList.textContent.includes(zh.canvasWorkerFailed))
      assert(taskList.textContent.includes('00:02'))
      assert.equal(win.document.querySelector('.vc-crop-test-session').textContent.includes('Checking the actual source endpoints.'), false, 'A reasoning snapshot is not displayed as the conversation body')
      assert.equal(win.document.querySelector('.vc-crop-session-breadcrumb').textContent.includes(zh.preparationPreviewExpansionBreadcrumb), false)
      assert.equal(win.document.querySelector('.vc-execution-steps').querySelectorAll('button').length, 2, 'Crop and expansion are sibling processing steps')
      assert.equal(win.document.querySelector('.vc-crop-test-session').textContent.includes('原生会话'), false)
      assert.equal(history.length, nativeBefore, 'A model-free inspection coordinator does not replace readable request records with a blank native session')
      await click(win.document.querySelector('.vc-crop-test-session [data-wallpaper-worker-session="live-native-child"]'))
      assert.deepEqual(history.at(-1), { targetSessionId: 'live-native-child', interactive: false, parent: { sessionId: 'model-free-inspection-parent', mode: 'unknown' } })
      assert(win.document.querySelector('.vc-execution-worker-breadcrumb').textContent.includes('1'))
      assert.equal(win.document.querySelector('.vc-crop-test-session [data-wallpaper-execution-record]'), null)
      await click(win.document.querySelector('.vc-crop-test-session [data-wallpaper-worker-session="native-child"]'))
      assert.deepEqual(history.at(-1), { targetSessionId: 'native-child', interactive: false, parent: { sessionId: 'model-free-inspection-parent', mode: 'unknown' } })
      assert(win.document.querySelector('.vc-execution-task-list [data-wallpaper-worker-session="live-native-child"]'), 'Other children remain selectable while reading a conversation')
      await click(win.document.querySelector('.vc-crop-session-breadcrumb [data-wallpaper-session-view="crop"]'))
      assert(win.document.querySelector('.vc-crop-test-session [data-wallpaper-execution-record="failed-native-request"]'), 'The step breadcrumb returns to saved evidence')
      await click(win.document.querySelector('[data-wallpaper-session-view="root"]'))
      assert(win.document.querySelector('.vc-crop-test-session').textContent.includes(zh.wallpaperExecutionNoRootSession))
      assert(win.document.querySelector('.vc-crop-test-session [data-wallpaper-execution-record="failed-native-request"]'))
      const nativeBinding = { sessionId: rootId, workspaceId: 'fixture-workspace', provider: 'fixture', model: 'fixture' }
      for (const entry of ['import', 'expansion-test', 'crop-test']) {
        const current = wallpaperViewSchema.parse({ ...regular, ...(entry === 'expansion-test' ? { expansionTest: true, expansionSession: nativeBinding } : entry === 'crop-test' ? { cropTest: nativeBinding } : {}) })
        await act(async () => { rootNode.render(h(DirectCanvas, { key: `native-entry-${entry}`, batch: { ...directBatch, runId: current.sourceRunId, matched: 1, ...(entry === 'expansion-test' ? { expansionTest: true } : {}) }, t: key => zh[key],
          pollMs: 1000000, pageSize: 12, scope: `native-entry-${entry}`, onImage: noop, onTask: noop, renderFactorySlot: normalWorkflow.renderFactorySlot,
          invoke: async operation => { assert.equal(operation, 'wallpaper-read'); return current } })); await flush() })
        const openExecution = [...win.document.querySelectorAll('button')].find(button => button.textContent === zh.preparationPreviewRoot)
        const priorNativeCount = history.length
        if (openExecution) {
          await click(openExecution)
        } else {
          await click([...win.document.querySelectorAll('button')].find(button => button.textContent.includes(zh.wallpaperMoreActions)))
          const menuMain = [...win.document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.wallpaperOpenMainSession)
          assert.ok(menuMain, `The ${entry} entry must expose the shared execution panel in the menu`)
          await click(menuMain)
        }
        assert.equal(history.length, priorNativeCount, 'Opening the execution panel does not unfold a full model transcript')
        if (entry === 'import') assert(win.document.querySelector('.vc-crop-test-session').textContent.includes(zh.wallpaperExecutionNoRootSession))
        else {
          assert(win.document.querySelector('.vc-crop-test-session').textContent.includes(zh.wallpaperExecutionOverviewHint))
          const initialRaw = win.document.querySelector('[data-wallpaper-execution-raw]')
          assert.equal(initialRaw.open, false)
          await openConversation()
          assert.deepEqual(history.at(-1), { targetSessionId: rootId, interactive: false })
          await click(win.document.querySelector('[data-wallpaper-execution-view="overview"]'))
          assert(win.document.querySelector('[data-wallpaper-execution-record="failed-native-request"]'))
          assert.equal(win.document.querySelector('.vc-crop-test-session [data-fixture-native-chat]'), null)
        }
        await click(win.document.querySelector('[data-wallpaper-session-view="crop"]'))
        assert(win.document.querySelector('.vc-crop-test-session [data-wallpaper-execution-record="failed-native-request"]'), entry)
        await click(win.document.querySelector('.vc-crop-test-session [data-wallpaper-worker-session="live-native-child"]'))
        assert.deepEqual(history.at(-1), { targetSessionId: 'live-native-child', interactive: false, parent: { sessionId: 'model-free-inspection-parent', mode: 'unknown' } }, entry)
        assert.equal(win.document.querySelector('[role="dialog"]'), null, entry)
        await click(win.document.querySelector('[data-wallpaper-session-view="crop"]'))
        await click(win.document.querySelector('.vc-crop-test-session [data-wallpaper-worker-session="native-child"]'))
        assert.deepEqual(history.at(-1), { targetSessionId: 'native-child', interactive: false, parent: { sessionId: 'model-free-inspection-parent', mode: 'unknown' } }, entry)
        await click(win.document.querySelector('[data-wallpaper-session-view="root"]'))
      }
      const nativeCalls = []
      const batchSidebar = { async withReadySession(_id, signal, open) { signal.throwIfAborted(); open() }, bind: sessionId => { nativeCalls.push(['bind', sessionId]); return () => nativeCalls.push(['release', sessionId]) },
        open: () => nativeCalls.push(['conversation']), openCatalog: () => nativeCalls.push(['catalog']), openWorker: worker => nativeCalls.push(['child', worker.sessionId, worker.parentSessionId]) }
      const batchSession = { version: 'native-batch-agent-v1', sessionId: rootId, workspaceId: 'fixture-workspace', provider: 'workbuddy', model: 'deepseek-v4.1-flash', maxActiveSubagents: 6 }
      const nativeItems = [regular.state.items[0], { ...regular.state.items[0], imageVersionId: 'second-native-image', originalId: 'second-native-original' }]
      const nativeView = wallpaperViewSchema.parse({ ...regular, batchSession, total: 2, itemIndex: nativeItems.map(item => ({ imageVersionId: item.imageVersionId, status: item.status, planned: false })) })
      const nativeWorkflow = { ...normalWorkflow, batchSidebar, wallpaper: async (operation, args) => { assert.equal(operation, 'wallpaper-read'); return { ...nativeView, offset: args.offset, state: { ...nativeView.state, items: [nativeItems[args.offset]] } } } }
      for (const entry of ['import', 'search']) {
        await act(async () => {
          rootNode.render(entry === 'import' ? h(DirectCanvas, { key: 'native-batch-import', batch: { ...directBatch, runId: nativeView.sourceRunId, matched: 2 }, t: key => zh[key],
            pollMs: 1000000, pageSize: 12, scope: 'native-batch-import', onImage: noop, onTask: noop, renderFactorySlot: normalWorkflow.renderFactorySlot, batchSidebar, invoke: nativeWorkflow.wallpaper })
            : h(Canvas, { key: 'native-batch-search', styleId: state.styleId, t: key => zh[key], workflow: nativeWorkflow, useBatches: select => select(state), actions, onOpen: async () => {} }))
          await flush()
        })
        assert.equal(nativeCalls.filter(call => call[0] === 'bind').length, entry === 'import' ? 0 : 1, 'A batch binds its native Conversation only when opened')
        const toolbarMain = [...win.document.querySelectorAll('.vc-direct-task-actions button')].find(button => button.textContent === zh.preparationPreviewRoot)
        if (toolbarMain) await click(toolbarMain)
        else {
          await click([...win.document.querySelectorAll('.vc-direct-task-actions button')].find(button => button.textContent.includes(zh.wallpaperMoreActions)))
          await click([...win.document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.wallpaperOpenMainSession))
        }
        assert.deepEqual(nativeCalls.filter(call => call[0] === 'bind').at(-1), ['bind', rootId], entry)
        assert.deepEqual(nativeCalls.at(-1), ['conversation'], entry)
        assert.equal(win.document.querySelector('.vc-crop-test-session'), null, 'A native batch does not substitute the legacy records pane for its Conversation')
        if (entry === 'import') {
          await click(win.document.querySelector('[data-image-index="1"]'))
          assert.equal(nativeCalls.filter(call => call[0] === 'bind').length, 1, 'Changing images keeps the same batch Conversation')
          await click(win.document.querySelector('[data-image-index="0"]'))
        }
        const imageFlow = [...win.document.querySelectorAll('button')].find(button => button.textContent === zh.wallpaperOpenImageFlow)
        if (imageFlow) await click(imageFlow)
        const expandPlanning = win.document.querySelector('[data-kind="planning"] button[aria-label="' + zh.taskExpand + '"]')
        if (expandPlanning) await click(expandPlanning)
        const childButton = win.document.querySelector('[data-wallpaper-worker-session="live-native-child"]')
        assert(childButton, entry)
        await click(childButton)
        assert.deepEqual(nativeCalls.at(-1), ['child', 'live-native-child', 'model-free-inspection-parent'], entry)
        assert.deepEqual({ legacyPane: !!win.document.querySelector('.vc-crop-test-session'), mainAction: nativeCalls.find(call => call[0] === 'conversation')?.[0],
          childSession: nativeCalls.at(-1)[1], directParent: nativeCalls.at(-1)[2] }, expected.presentation.nativeBatchExecution)
        assert.equal(nativeCalls.filter(call => call[0] === 'bind').length, entry === 'import' ? 1 : 2, 'Conversation navigation does not create or rebind a batch root')
      }
      delete nativeView.batchSession
      nativeView.runId = 'historical-wallpaper-run'
      await act(async()=>{refreshSource();await flush()})
      assert.deepEqual(nativeCalls.at(-1), ['release', rootId], 'A loaded historical run cannot keep the newer interactive root for the same source')
      const beforeHistoryOpen = nativeCalls.length
      await click([...win.document.querySelectorAll('.vc-direct-task-actions button')].find(button => button.textContent.includes(zh.wallpaperMoreActions)))
      await click([...win.document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.wallpaperOpenMainSession))
      assert.equal(nativeCalls.length, beforeHistoryOpen)
      assert(win.document.querySelector('.vc-crop-test-session [data-wallpaper-execution-record="failed-native-request"]'), 'Historical runs retain their original read-only evidence')
    })

    await context.test('the shared batch Sidebar keeps native controls and composer without duplicate copy', async () => {
      const BatchConversation = createWallpaperBatchSidebar(React), factories = []
      await act(async () => { rootNode.render(h(BatchConversation, { renderFactorySlot(name, props, options) {
        factories.push({ name, props, options })
        return h('div', { 'data-native-factory': name })
      } })); await flush() })
      const pane = win.document.querySelector('[data-wallpaper-batch-conversation]')
      assert(pane)
      assert(pane.querySelector('header [data-native-factory="subagent.catalog.control"]'))
      assert.equal(pane.querySelector('header strong'), null)
      assert.equal(pane.querySelector('p'), null)
      assert.equal(pane.textContent, '')
      assert.deepEqual(factories.map(({ name, props }) => ({ name, props })), [
        { name: 'subagent.catalog.control', props: { childReadOnly: true } },
        { name: 'conversation.content', props: { variant: 'embedded', phase: 'active', hero: false, onWorkspaceSelected: undefined } },
      ])
      assert.equal(typeof factories[1].options.slots.views, 'function')
    })

    await context.test('the recorded zero-edit batch reports its rendering limit instead of a pending decision', async () => {
      const value = wallpaperViewSchema.parse(JSON.parse(await readFile(new URL('./fixtures/wallpaper-edit-limit-recorded.json', import.meta.url), 'utf8')))
      await act(async () => { rootNode.render(h(DirectCanvas, { key: 'recorded-edit-limit', batch: { ...directBatch, runId: value.runId, matched: 1 }, t: key => zh[key],
        pollMs: 1000000, pageSize: 12, scope: 'recorded-edit-limit', onImage: noop, onTask: noop,
        invoke: async operation => { assert.equal(operation, 'wallpaper-read'); return value } })); await flush() })
      const rendering = win.document.querySelector('[data-step="rendering"]')
      assert(rendering)
      assert.deepEqual({ decisionNodes: globalThis.__vcPlanningProjection.nodes.filter(node => node.data.stage === 'decision').length,
        renderingPhase: globalThis.__vcPlanningProjection.nodes.find(node => node.data.stage === 'rendering').data.phase,
        reasonVisible: rendering.textContent.includes(zh.wallpaperLimitsStopped) && rendering.textContent.includes(zh.wallpaperEditLimit),
        decisionActions: [...win.document.querySelectorAll('button')].filter(button => button.textContent === zh.wallpaperDecisionStart).length,
        zeroBudgetVisible: /0\s*\/\s*0/.test(rendering.textContent) }, expected.presentation.budgetStop)
    })

    await context.test('a running plan displays reasoning above the details footer and uses the batch geometry', async () => {
      const planningBatch = { ...directBatch, runId: 'standard-planning', matched: 1 }
      const { imageVersionId, familyId, originalId } = items[0]
      const originalPath = `/api/visual-curator/resource?imageVersionId=${originalId}`
      const value = wallpaperViewSchema.parse({
        runId: planningBatch.runId, sourceRunId: planningBatch.runId, status: 'running',
        settings: wallpaperSettingsSchema.parse({}),
        state: { version: 2, sourceRunId: planningBatch.runId, skillVersion: 'planning-fixture', items: [{ imageVersionId, familyId, originalId, status: 'planning', edits: 0, attempts: [] }] },
        resources: { [originalId]: originalPath }, sourceImages: { [originalId]: { width: 1000, height: 2000, previewPath: originalPath } },
        total: 1, offset: 0, counts: { planning: 1, downloaded: 1 }, warnings: [],
        liveModel: { [imageVersionId]: { stage: 'planning', requestId: 'planning-request', source: { kind: 'vision', reasoning: '主体与安全区的流式内容' } } },
        executionRecords: [{ id: 'saved-plan-request', imageVersionId, createdAt: '2026-11-22T09:00:00.000Z', stage: 'planning', state: 'committed', model: 'workbuddy/deepseek-v4.1-flash', promptVersion: 'wallpaper-plan-v13', summary: '已保存的真实执行结果', output: { subject: '完整主体' } }],
      })
      const renderPlanning = async refreshKey => act(async () => {
        rootNode.render(h(DirectCanvas, { key: planningBatch.runId, refreshKey, batch: planningBatch, t: key => zh[key], pollMs: 1000000, pageSize: 12, scope: 'standard-planning', onImage: noop, onTask: noop,
          renderFactorySlot: (_slot, { text }) => h('p', null, text), invoke: async operation => { assert.equal(operation, 'wallpaper-read'); return value } }))
        await flush()
      })
      await renderPlanning(0)
      const card = win.document.querySelector('[data-step="planning"]')
      assert.equal(win.document.querySelector('.vc-flow-stage-group'), null)
      const reasoning = card.querySelector('.vc-image-step-content [data-workflow-model-reasoning]')
      assert.match(reasoning.textContent, /主体与安全区的流式内容/)
      assert.equal(reasoning.parentElement.nextElementSibling, card.querySelector('.vc-flow-node-actions'))
      assert(!card.textContent.includes(zh.wallpaperIdle))
      assert.equal(win.document.querySelector('[data-step="original"]').textContent.match(/1000 × 2000/g)?.length, 1)
      assert.match(win.document.querySelector('.vc-upcoming-step').textContent, /1845 × 3280.*1329 × 1686/)
      const mainBtn = [...win.document.querySelectorAll('.vc-direct-task-actions button')].find(button => button.textContent === zh.preparationPreviewRoot)
      if (mainBtn) await click(mainBtn)
      else {
        await click([...win.document.querySelectorAll('.vc-direct-task-actions button')].find(button => button.textContent.includes(zh.wallpaperMoreActions)))
        const mainMenu = [...win.document.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === zh.wallpaperOpenMainSession)
        assert(mainMenu, 'Default imports expose the main execution pane in the overflow menu without a native Session binding')
        await click(mainMenu)
      }
      assert(win.document.querySelector('.vc-crop-test-session [data-wallpaper-execution-record="saved-plan-request"]'))
      assert.equal(win.document.querySelector('[role="dialog"]'), null)
      await click([...card.querySelectorAll('button')].find(button => button.textContent === zh.preparationPreviewCropProcess))
      assert.equal(win.document.querySelector('[role="dialog"]'), null)
      assert.match(win.document.querySelector('.vc-crop-test-session [data-workflow-model-reasoning]').textContent, /主体与安全区的流式内容/)
      value.liveModel[imageVersionId].source.reasoning = '继续核对脚掌与安全线'
      await renderPlanning(1)
      assert.match(win.document.querySelector('.vc-crop-test-session [data-workflow-model-reasoning]').textContent, /继续核对脚掌与安全线/)
      value.liveModel[imageVersionId] = { stage: 'planning', requestId: 'run:image:plan:1:source-outline:measure:2', source: { kind: 'vision', reasoning: '' } }
      await renderPlanning(2)
      const pending = win.document.querySelector('[data-step="planning"] [data-workflow-model-reasoning]')
      assert(pending.textContent.includes(zh.canvasOutlineMeasure.replace('{batch}', '2')))
      const waiting = pending.querySelector('.vc-workflow-model-waiting')
      assert.deepEqual({ phaseTitle: pending.textContent.replace(/\d{2}:\d{2}$/, '').trim(), waitingLabel: waiting?.getAttribute('aria-label'), visibleText: waiting?.textContent,
        outputPanels: pending.querySelectorAll('[role="region"]').length, priorTextRetained: /继续核对脚掌与安全线/.test(pending.textContent) }, expected.presentation.reasoningWait)
      value.liveModel[imageVersionId] = { stage: 'planning', requestId: 'run:image:plan:1:source-extrema', source: { kind: 'vision', reasoning: '' } }
      await renderPlanning(3)
      assert(win.document.querySelector('[data-step="planning"] [data-workflow-model-reasoning]').textContent.includes(expected.presentation.sourceExtremaPhase))
      value.liveModel = {}
      await renderPlanning(4)
      assert.equal(!!win.document.querySelector('[data-step="planning"] [data-workflow-model-reasoning]'), false)
      value.status = 'completed'
      value.state.items[0].status = 'needs-review'
      value.state.items[0].failedStep = 'planning'
      for (const [prefix, label] of [
        ['source-supporting-structure-unconfirmed:', zh.wallpaperSupportingStructureHold],
        ['source-supporting-completion-not-authorized:', zh.wallpaperSupportingCompletionUnauthorized],
      ]) {
        const sourceCuts = '左侧花束 · bottom / 透明杯底 · right'
        value.state.items[0].reason = prefix + sourceCuts
        await renderPlanning(prefix)
        const issue = win.document.querySelector('[data-step="planning"] .vc-stage-issue')
        assert(issue.textContent.includes(label.replace('{items}', sourceCuts)))
        assert.equal(issue.textContent.includes(prefix), false, 'Only the localized hold and Host-provided names and edges are shown')
      }
    })

    await context.test('preview quality review shows measured failures on the existing candidate only', async () => {
      const reviewBatch={...directBatch,runId:'quality-review-batch',matched:1,previewQualityReview:true}
      const {imageVersionId,familyId,originalId}=items[0]
      const candidateId='review-candidate'
      const resourcePath=`/api/visual-curator/resource?imageVersionId=${candidateId}`
      const item={imageVersionId,familyId,originalId,status:'rejected',edits:0,attempts:[],previewReview:{sourceRunId:'expansion-test-flow',candidateId,kind:'expansion',result:{verdict:'reject',checks:[
        {kind:'subject',name:'黑柴',status:'pass',reason:'主体保留率达到门槛',coverage:0.9944},
        {kind:'critical',name:'右后脚',status:'fail',reason:'脚尖超出安全区',coverage:0.5,rect:{x:0.8,y:0.6,width:0.08,height:0.08}},
      ]}}}
      const value=wallpaperViewSchema.parse({
        runId:reviewBatch.runId,sourceRunId:reviewBatch.runId,status:'completed',settings:wallpaperSettingsSchema.parse({}),previewQualityReview:true,
        state:{version:2,sourceRunId:reviewBatch.runId,skillVersion:'preview-quality-fixture',items:[item]},
        resources:{[candidateId]:resourcePath},artifactDimensions:{[candidateId]:{width:1845,height:3280}},
        sourceImages:{[originalId]:{width:1000,height:2000,previewPath:resourcePath}},total:1,offset:0,counts:{reviewed:1,attention:1},warnings:[],
      })
      const renderReview = async view => act(async () => {
        rootNode.render(h(DirectCanvas,{key:view.state.items[0].status,batch:reviewBatch,t:key=>zh[key],pollMs:1000000,pageSize:12,scope:'preview-quality',onImage:noop,onTask:noop,
          invoke:async(operation)=>{assert.equal(operation,'wallpaper-read');return view}}));await flush()
      })
      await renderReview(wallpaperViewSchema.parse({
        ...value, status: 'running',
        state: { ...value.state, items: [{ ...item, status: 'reviewing', previewReview: { ...item.previewReview, result: undefined } }] },
        liveModel: { [imageVersionId]: { stage: 'reviewing', requestId: 'first-review', source: { kind: 'vision', reasoning: '' } } },
      }))
      const runningCard = win.document.querySelector('[data-preview-quality-card]')
      const runningNode = runningCard.closest('.vc-flow-node')
      assert.equal(runningNode.querySelector('header small').textContent, zh.workflowPhaseRunning)
      assert.equal(runningCard.querySelector('[role="status"]')?.getAttribute('aria-label'), zh.modelWaiting)
      assert.equal(runningNode.querySelector('.vc-workflow-model-waiting')?.textContent, '')
      assert.equal(runningNode.querySelector('.vc-workflow-model-waiting')?.getAttribute('aria-label'), zh.modelWaiting)

      await renderReview(wallpaperViewSchema.parse({
        ...value, state: { ...value.state, items: [{ ...item, status: 'technical-failed', failedStep: 'reviewing', errorCode: 'vision-invalid-output', reason: 'Returned a plain-text answer', previewReview: { ...item.previewReview, result: undefined } }] },
      }))
      const technical = win.document.querySelector('[data-preview-quality-card] [data-review-result="technical"]')
      assert.match(technical.querySelector('[role="status"]').textContent, new RegExp(zh.wallpaperReviewTechnical))
      assert.equal(technical.querySelector('details').open, false)
      assert.match(technical.querySelector('details').textContent, /vision-invalid-output.*Returned a plain-text answer/)
      assert.equal(win.document.querySelector('[data-preview-quality-card] [data-review-result="reject"]'), null)

      await renderReview(value)
      const {nodes,edges}=globalThis.__vcPlanningProjection
      assert.deepEqual(nodes.map(node=>[node.data.stage,node.data.title,node.data.phase]),[['reviewing',zh.previewQualityReview,'attention']])
      assert.equal(edges.length,0)
      const card=win.document.querySelector('[data-preview-quality-card]')
      assert.match(card.querySelector('[data-review-result="reject"]').textContent, /右后脚.*50%.*脚尖超出安全区/)
      assert(card.querySelector('[data-review-result="reject"]').textContent.includes(zh.previewQualityReviewRejected))
      assert.equal(card.querySelector('details').open, false)
      assert.match(card.querySelector('details').textContent, /99\.44%/)
      assert.equal(card.textContent.match(/脚尖超出安全区/g)?.length, 1)
      assert(!win.document.body.textContent.includes(zh.wallpaperReplaceImage))
      await click(card.querySelector('button.vc-crop-test-preview'))
      const inspector=win.document.querySelector('[role="dialog"] .vc-image-inspector-document')
      assert.equal(inspector.querySelector('img').src,new URL(resourcePath,win.location.href).href)
      assert(inspector.querySelector('[data-review-guide="safe"]'))
      assert.equal(inspector.querySelector('[data-review-defect]').getAttribute('aria-label'),'右后脚')

      const sourceBatch={...directBatch,runId:'saved-preview-batch',name:'Saved preview source',matched:1,expansionTest:true}
      const source=wallpaperViewSchema.parse({
        ...value,runId:'saved-preview-current',sourceRunId:sourceBatch.runId,previewQualityReview:undefined,expansionTest:true,
        state:{...value.state,sourceRunId:sourceBatch.runId,items:[{ imageVersionId,familyId,originalId,status:'expansion-ready',edits:0,
          attempts:[{revision:1,plan:items[0].attempts[0].plan,checks:[],needsOutpaint:false,expansionPreview:{imageVersionId:candidateId,kind:'crop'}}] }]},
        counts:{'expansion-ready':1,attention:0},
      })
      const options={settings:value.settings,models:[],providers:[]},submitted=[]
      const listed = row => ({ ...row, kind:'crop', taskBrief:row.name, unavailable:false, workflowSource:undefined, wallpaper:undefined })
      const configuration={ownerScopeId:'preview-quality-test',revision:'review-fixture',visionConfigured:true,wallpaperImage:{imageProvider:'autoflow-codex',imageSourceId:'',imageModel:''},
        limits:{pageSize:20,maxImportFiles:30,maxImportBytes:1048576,pollIntervalMs:1000000},source:{unsplash:{accounts:[]}},imageSources:{apiKeys:[]}}
      const actions={directScope:()=> 'preview-quality-test',directCrop:async(operation,args)=>{
        if(operation==='direct-crop-list')return {batches:(submitted.length===2?[sourceBatch,reviewBatch]:[sourceBatch]).map(listed),total:submitted.length===2?2:1}
        if(operation==='wallpaper-options')return options
        if(operation==='wallpaper-read')return args.sourceRunId===sourceBatch.runId?source:value
        assert.equal(operation,'wallpaper-preview-review')
        submitted.push(args)
        if(submitted.length===1)throw Error('Admission response was interrupted')
        return {runId:reviewBatch.runId}
      }}
      const Page=createDirectCropPage(React,ui)
      window.localStorage.setItem('visual-curator:direct-route:preview-quality-test',JSON.stringify({runId:sourceBatch.runId}))
      await act(async()=>{rootNode.render(h(Page,{configuration,actions,t:key=>zh[key],refreshKey:0,visible:true,onManageAccounts:noop}));await flush()})
      const admit=()=>click([...win.document.querySelectorAll('button')].find(button=>button.textContent===zh.previewQualityReviewStart))
      await admit()
      assert(win.document.querySelector('.vc-direct-pagebar').textContent.includes(sourceBatch.name))
      assert(win.document.body.textContent.includes(zh.previewQualityReviewStartError))
      await admit()
      assert.deepEqual(submitted,[{operationId:submitted[0].operationId,sources:[{runId:source.runId}]},{operationId:submitted[0].operationId,sources:[{runId:source.runId}]}])
      assert.equal(JSON.parse(window.localStorage.getItem('visual-curator:direct-route:preview-quality-test')).runId,reviewBatch.runId)
      assert(win.document.querySelector('[data-preview-quality-card]'))
      assert(![...win.document.querySelectorAll('button')].some(button=>button.textContent===zh.directCropExport))
    })
  }finally{await act(async()=>rootNode.unmount());dom.window.close();delete globalThis.__vcPlanningProjection;delete globalThis.__vcPlanningViewport;for(const[key,descriptor]of Object.entries(previous)){if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]}}
})
