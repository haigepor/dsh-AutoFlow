/** Frozen source replies preserve measured coordinates while requiring pixel-backed intent corrections. */
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFile,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import sharp from 'sharp'
import {z} from 'zod'
import {wallpaperFramingObservationSchema} from '../src/shared/wallpaper.ts'
import {wallpaperFramingInspectionSchema,applyWallpaperFramingInspection} from '../src/shared/wallpaper-framing.ts'
import {applyWallpaperSourceOutline,wallpaperSourceEdgeEvidence} from '../src/host/wallpaper-source-edges.ts'
import {wallpaperStateSchema} from '../src/shared/wallpaper.ts'
import {resolveWallpaperProcessing,wallpaperRepairPolicySchema} from '../src/shared/wallpaper-policy.ts'
import {dataOf} from '../src/host/runtime.ts'
import {serviceFixture} from './helpers/service-fixture.ts'
import {wallpaperFixtureResponse} from './helpers/wallpaper-response.ts'
import {wallpaperSourceCoordinateInstructions} from '../src/host/wallpaper-vision.ts'

const rect=z.object({x:z.number(),y:z.number(),width:z.number(),height:z.number()})
const target=z.object({entityId:z.string(),name:z.string(),edge:z.enum(['left','right','top','bottom'])})
const frozen=z.object({a08:z.unknown(),b03:z.object({plan:wallpaperFramingObservationSchema,targets:z.array(target),bindings:z.array(target.extend({rect,cropImageVersionId:z.string()})),output:z.unknown()})}).parse(JSON.parse(await readFile(new URL('./fixtures/source-visibility-20261130.json',import.meta.url),'utf8')))

test('archived request schemas and coordinate instructions retain their pre-change receipt identities',async()=>{
  const expected=z.object({endpoint:z.json(),framing:z.json(),local:z.string(),grid:z.string()}).parse(JSON.parse(await readFile(new URL('./fixtures/source-receipt-legacy-schema.json',import.meta.url),'utf8')))
  const box={x:0,y:0,width:1,height:1},source='legacy-source',detail='legacy-detail'
  const evidence=wallpaperSourceEdgeEvidence({requestId:'legacy',taskBrief:'Inspect source.',rules:[],images:[{imageVersionId:source,role:'wallpaper-original',mime:'image/png',digest:'source',bytes:new Uint8Array()},{imageVersionId:detail,role:'wallpaper-original-detail-only',mime:'image/png',digest:'detail',bytes:new Uint8Array()}],usage:{imageRepresentations:[{imageVersionId:detail,sourceImageVersionId:source,sourceRect:box}]}},[{entityId:'mother',name:'Mother',edge:'bottom',rect:box}],[0])
  assert.deepEqual(z.toJSONSchema(evidence.archivedSchema,{io:'input'}),expected.endpoint)
  const framing=wallpaperFramingInspectionSchema({...frozen.b03.plan,imageVersionId:source},[detail],undefined,[{imageVersionId:detail,sourceRect:box}],['mother'],undefined,'archived')
  assert.deepEqual(z.toJSONSchema(framing,{io:'input'}),expected.framing)
  assert.equal(wallpaperSourceCoordinateInstructions('crop-local-v1',true),expected.local)
  assert.equal(wallpaperSourceCoordinateInstructions('crop-local-grid-v2',true),expected.grid)
})

test('recorded A08 pending-inspection reply cannot satisfy a fresh endpoint submission',()=>{
  const crop='wallpaper-detail-f12faa7f56efab649d3ed7cf4212d1e1ce49ea6a937ec27631a33604060a73ee'
  const id='recorded-a08',box={x:0,y:0,width:1,height:1}
  const evidence=wallpaperSourceEdgeEvidence({requestId:id,taskBrief:'Inspect the visible bottom.',rules:[],images:[{imageVersionId:id,role:'wallpaper-original',mime:'image/png',digest:'fixture',bytes:new Uint8Array()},{imageVersionId:crop,role:'wallpaper-original-detail-only',mime:'image/png',digest:'crop',bytes:new Uint8Array()}],usage:{imageRepresentations:[{imageVersionId:crop,sourceImageVersionId:id,sourceRect:box}]}},[{entityId:'woman-main',name:'Woman',edge:'bottom',rect:box}],[0])
  assert.ok(evidence.boundSchema.safeParse(frozen.a08).success)
  const next=evidence.freshSchema.safeParse(frozen.a08)
  assert.equal(next.success,false)
  assert.deepEqual(next.error?.issues[0]?.path,['measurements','m1','obstacle'])
})

test('B03 interior outline requests an intent correction rather than treating the old frame cut as evidence',()=>{
  const f=frozen.b03
  const targets=f.bindings.map(({cropImageVersionId:_id,...target})=>target)
  assert.deepEqual(targets.map(({rect:_rect,...target})=>target),f.targets)
  const input={images:[{imageVersionId:f.plan.imageVersionId,role:'wallpaper-original',digest:'source',mime:'image/png',bytes:new Uint8Array()},...f.bindings.map(b=>({imageVersionId:b.cropImageVersionId,role:'wallpaper-original-detail-only',digest:b.cropImageVersionId,mime:'image/png',bytes:new Uint8Array()}))],rules:[],requestId:'b03',taskBrief:'Measure source pixels.',usage:{imageRepresentations:f.bindings.map(b=>({imageVersionId:b.cropImageVersionId,sourceImageVersionId:f.plan.imageVersionId,sourceRect:b.rect}))}}
  const evidence=wallpaperSourceEdgeEvidence(input,targets,targets.map((_,i)=>i))
  const result=applyWallpaperSourceOutline(f.plan,targets,{...evidence.decodeBound(evidence.boundSchema.parse(f.output)),bindings:evidence.bindings},undefined,'risk-guided-v2')
  assert.deepEqual(result.overreportedFrameEdges,[{entityId:'mother',edge:'bottom'}])
  assert.deepEqual(result.unresolved,[])
  const mother=result.plan.objectRoles.find(x=>x.entityId==='mother');assert.ok(mother)
  assert.ok(Math.abs(mother.rect.y+mother.rect.height-.9415935879302217)<1e-12)
  assert.equal(mother.sourceIntent.visibility,'frame-cropped','Geometry alone cannot decide why the outline stops inside the frame')
  const crops=f.bindings.map(b=>({imageVersionId:b.cropImageVersionId,sourceRect:b.rect}))
  const schema=wallpaperFramingInspectionSchema(result.plan,crops.map(c=>c.imageVersionId),undefined,crops,['mother'],undefined,'fresh')
  const finding={entityId:'mother',rect:mother.rect,sourceEdges:[],sourceVisibility:'occluded',evidenceImageVersionIds:[f.bindings[3]!.cropImageVersionId],reason:'The visible calf terminates in foreground grass inside the original.'}
  const response={version:'wallpaper-source-framing-v1',imageVersionId:f.plan.imageVersionId,result:'corrected',reason:finding.reason,findings:[finding]}
  const parsed=schema.parse(response),corrected=applyWallpaperFramingInspection(result.plan,parsed.findings)
  const next=corrected.objectRoles.find(x=>x.entityId==='mother');assert.ok(next)
  assert.deepEqual(next.sourceEdges,[]);assert.equal(next.sourceIntent.visibility,'occluded')
  assert.equal(next.sourceIntent.framing,'uncertain','Visible occlusion does not authorize reconstructing hidden feet')
  assert.deepEqual(next.sourceIntent.preserve,mother.sourceIntent.preserve)
  assert.deepEqual(corrected.objectRoles.find(x=>x.entityId==='daughter'),f.plan.objectRoles.find(x=>x.entityId==='daughter'))
  assert.equal(schema.safeParse({...response,findings:[{...finding,sourceVisibility:'frame-cropped'}]}).success,false)
  assert.equal(schema.safeParse({...response,findings:[{...finding,evidenceImageVersionIds:['unrelated']}]}).success,false)
  const upper={imageVersionId:'upper-only',sourceRect:{x:0,y:.2,width:1,height:.4}}
  const upperOnly=wallpaperFramingInspectionSchema(result.plan,[upper.imageVersionId],undefined,[upper],['mother'],undefined,'fresh')
  assert.equal(upperOnly.safeParse({...response,findings:[{...finding,evidenceImageVersionIds:[upper.imageVersionId]}]}).success,false,'The top crop cannot clear a reported bottom cut')
  const damaged={...result.plan,objectRoles:result.plan.objectRoles.map(object=>object.entityId==='mother'?{...object,sourceIntent:{...object.sourceIntent,visibility:'damaged' as const}}:object)}
  const damageProtected=wallpaperFramingInspectionSchema(damaged,crops.map(c=>c.imageVersionId),undefined,crops,['mother'],undefined,'fresh')
  assert.equal(damageProtected.safeParse(response).success,false,'Framing cannot discard a saved source-damage classification')
})

for(const contact of [false,true]) test(contact?'a valid frame endpoint survives independent framing without a duplicate model measurement':'a measured interior endpoint reaches native framing correction before placement without authorizing hidden anatomy',async t=>{
  const f=await serviceFixture();t.after(f.cleanup)
  f.service.config.wallpaper.processing=resolveWallpaperProcessing()
  f.service.config.wallpaper.repairPolicy=wallpaperRepairPolicySchema.parse({})
  f.service.config.wallpaper.decision={version:'wallpaper-decision-v1',enabled:false,maxRoundsPerImage:2,maxDetailRequests:1}
  f.service.config.wallpaper.maxEditsPerImage=0;f.service.config.wallpaper.maxReworks=0
  const path=join(f.root,'grass-occlusion.png')
  await writeFile(path,await sharp({create:{width:2828,height:4242,channels:3,background:'#78864d'}}).png().toBuffer())
  const calls:string[]=[]
  f.http.request=async (_url,request)=>{
    const envelope=z.object({messages:z.array(z.object({role:z.string(),content:z.union([z.string(),z.array(z.object({text:z.string().optional()}).passthrough())])}))}).parse(JSON.parse(Buffer.from(request.body??[]).toString('utf8')))
    const message=envelope.messages.find(row=>row.role==='user')?.content
    assert.ok(Array.isArray(message));const first=message[0];assert.ok(first?.text)
    const descriptor=z.object({outputSchema:z.object({properties:z.record(z.string(),z.unknown()),required:z.array(z.string()).optional()}),input:z.object({images:z.array(z.object({imageVersionId:z.string(),role:z.string()})),usage:z.object({imageRepresentations:z.array(z.object({imageVersionId:z.string(),sourceRect:rect.optional()}))}).passthrough()})}).parse(JSON.parse(first.text))
    const source=descriptor.input.images.find(row=>row.role==='wallpaper-original');assert.ok(source)
    const base={...frozen.b03.plan,imageVersionId:source.imageVersionId}
    const mother=base.objectRoles.find(object=>object.entityId==='mother');assert.ok(mother)
    const plan=contact?wallpaperFramingObservationSchema.parse({...base,mode:'single',focalSubject:{name:mother.name,entityIds:[mother.entityId],reason:mother.evidence},objectRoles:[{...mother,rect:{x:.2,y:.3,width:.3,height:.685},sourceEdges:[],sourceIntent:{...mother.sourceIntent,framing:'whole',visibility:'visible'}}],regions:[{entityId:mother.entityId,name:mother.name,role:'subject',safetyClass:'general',rect:{x:.2,y:.3,width:.3,height:.685}}]}):base
    const measured={...plan,objectRoles:plan.objectRoles.map(object=>object.entityId==='mother'?{...object,rect:{...object.rect,height:(contact?1:.9415935879302217)-object.rect.y}}:object)}
    let output:unknown
    if(descriptor.outputSchema.properties.findings){
      calls.push('framing')
      const ids=z.object({items:z.object({properties:z.object({entityId:z.object({enum:z.array(z.string())})})})}).parse(descriptor.outputSchema.properties.findings).items.properties.entityId.enum
      const crops=descriptor.input.usage.imageRepresentations.filter(row=>row.sourceRect)
      assert.ok(crops.length)
      output={version:'wallpaper-source-framing-v1',imageVersionId:source.imageVersionId,result:'corrected',reason:contact?'The visible shoe reaches the true bottom frame.':'The calf ends in foreground grass inside the original frame.',findings:measured.objectRoles.filter(object=>ids.includes(object.entityId)).map(object=>({entityId:object.entityId,rect:object.rect,sourceEdges:contact?['bottom']:[],sourceVisibility:contact?'frame-cropped':object.entityId==='mother'?'occluded':object.sourceIntent.visibility,evidenceImageVersionIds:crops.map(crop=>crop.imageVersionId),frameEdgeAssessments:contact?[{edge:'bottom',kind:'keep-contact'}]:[],reason:contact?'The visible shoe contacts the actual bottom; do not reconstruct it.':'Visible grass covers the lower calf; no visible body pixels reach the true bottom.'}))}
    }else{
      calls.push(descriptor.outputSchema.properties.measurements?'outline':'plan')
      output=wallpaperFixtureResponse(descriptor,descriptor.outputSchema.properties.measurements?measured:plan,f.repository.list('imageVersion'))
    }
    return{status:200,headers:{'content-type':'application/json'},bytes:Buffer.from(JSON.stringify({choices:[{message:{content:JSON.stringify(output)},finish_reason:'stop'}]}))}
  }
  await f.service.initialize()
  const receipt=z.object({runId:z.string()}).parse(await f.action('direct-crop-start',{operationId:'interior-source-contact',name:'Occlusion regression',source:{kind:'local',files:[{path,name:'grass-occlusion.png'}]}}))
  await f.jobs.drain()
  const checkpoint=dataOf(f.domain.require('run',receipt.runId)).checkpoint
  const state=wallpaperStateSchema.parse(checkpoint.wallpaper),item=state.items[0];assert.ok(item)
  assert.equal(calls.filter(call=>call==='plan').length,1)
  assert.equal(calls.filter(call=>call==='framing').length,1,JSON.stringify({calls,item,failures:f.repository.list('request').filter(row=>row.state!=='committed').map(row=>z.object({diagnostics:z.unknown().optional()}).parse(row.data).diagnostics)}))
  assert.equal(item.framingConflict?.resolution,'cleared',JSON.stringify(item))
  const mother=item.attempts.at(-1)?.plan.objectRoles?.find(object=>object.entityId==='mother');assert.ok(mother)
  assert.equal(mother.sourceIntent?.visibility,contact?'frame-cropped':'occluded');assert.deepEqual(mother.sourceEdges,contact?['bottom']:[])
  assert.equal(mother.sourceIntent?.framing,contact?'whole':'uncertain')
  if(contact){
    assert.equal(calls.filter(call=>call==='outline').length,1,'The independently corroborated bottom must not be measured again')
    const requestId=item.framingConflict?.inspection?.requestId;assert.ok(requestId)
    const reuses=z.record(z.string(),z.array(z.object({entityId:z.string(),edge:z.string(),coordinate:z.number()}))).parse(checkpoint.wallpaperFramingEndpointReuses)
    assert.deepEqual(reuses[requestId]?.map(row=>[row.entityId,row.edge,row.coordinate]),[['mother','bottom',1]])
  }
  assert.deepEqual(mother.sourceIntent?.preserve,frozen.b03.plan.objectRoles.find(object=>object.entityId==='mother')?.sourceIntent.preserve)
  assert.equal(item.edits,0);assert.equal(item.attempts.some(attempt=>attempt.generation),false)
})
