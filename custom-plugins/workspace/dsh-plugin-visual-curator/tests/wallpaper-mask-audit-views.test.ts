/** Independent pixel ownership, original point patches and bounded audit inputs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import sharp from 'sharp'
import { wallpaperMaskAuditPixelContradictions, wallpaperMaskResolveAuditSamples, wallpaperMaskOwnership, wallpaperSegmentationAuditSchema, wallpaperMaskCorrectionBounds, wallpaperMaskFrameGaps, wallpaperMaskMeasuredRoles, wallpaperMaskIdentityDigest, wallpaperMaskFramingEdges } from '../src/host/wallpaper-mask-repair.ts'
import { wallpaperMaskAuditViews } from '../src/host/wallpaper-mask-audit-views.ts'
import { sourceStructureV2Schema, sourceSegmentationPolicySchema } from '../src/shared/segmentation.ts'
import { resolveWallpaperProcessing } from '../src/shared/wallpaper-policy.ts'
const structure = sourceStructureV2Schema.parse({ version: 'entity-structure-v2', parts: [{ partId: 'body-a', entityId: 'a', name: 'Body A' }, { partId: 'body-b', entityId: 'b', name: 'Body B' }], relations: [] })

test('independent confidences assign opaque pixels without claiming ties are resolved', () => {
  const a = Float32Array.from([0.9, 0.6, 0.7, 0.3]), b = Float32Array.from([0.6, 0.9, 0.7, 0.4])
  const owned = wallpaperMaskOwnership([{ entityId: 'a', confidence: a }, { entityId: 'b', confidence: b }], [], structure, 2, 2, 0.5)
  assert.deepEqual([...owned[0]!.pixels], [255, 0, 255, 0]); assert.deepEqual([...owned[1]!.pixels], [0, 255, 255, 0])
  const anchored=wallpaperMaskOwnership([{entityId:'a',confidence:Float32Array.from([1,1,1,1])},{entityId:'b',confidence:Float32Array.from([1,1,1,1])}],[],structure,2,2,0.5,[{entityId:'a',positive:[{x:0,y:0}],negative:[{x:1,y:1}]},{entityId:'b',positive:[{x:1,y:1}],negative:[{x:0,y:0}]}])
  assert.equal(anchored[0]!.pixels[3],0);assert.equal(anchored[1]!.pixels[0],0);assert.equal(anchored[0]!.pixels[0],255);assert.equal(anchored[1]!.pixels[3],255)
  assert.equal(owned[0]!.foregroundPixels, 2); assert.equal(owned[1]!.foregroundPixels, 2)
  const locked = wallpaperMaskOwnership([{ entityId: 'a', confidence: a }], [{ entityId: 'b', pixels: Uint8Array.from([0,255,255,0]) }], structure, 2, 2, 0.5)
  assert.deepEqual([...locked[0]!.pixels], [255,0,0,0])
  const transparent = sourceStructureV2Schema.parse({ ...structure, relations: [{ fromEntityId: 'a', toEntityId: 'b', kind: 'transparent-through', evidence: 'A clear layer shows B.' }] })
  assert.deepEqual([...wallpaperMaskOwnership([{ entityId: 'a', confidence: a }, { entityId: 'b', confidence: b }], [], transparent, 2,2,0.5)[0]!.pixels], [255,255,255,0])
})

test('a positive on the wrong source pixels must be relabeled before semantic acceptance', () => {
  const points = [{ pointId: 'a:P1', entityId: 'a', point: { x: 0.5, y: 0.5 } }]
  const schema = wallpaperSegmentationAuditSchema(['a'], structure, [], points)
  const entity = { entityId: 'a', result: 'accepted', reason: 'Mask contains the point.', correction: null }
  assert.equal(schema.safeParse({ entities:[entity], pointChecks:[{ pointId:'a:P1',result:'outside' }] }).success,false)
  assert.equal(schema.safeParse({ entities:[entity], pointChecks:[{ pointId:'a:P1',result:'uncertain' }] }).success,false)
  assert.equal(schema.safeParse({ entities:[entity], pointChecks:[{ pointId:'a:P1',result:'inside' }] }).success,true)
  const failed={...entity,result:'wrong-entity',correction:{roi:{x:0,y:0,width:1,height:1},positive:[{x:0.6,y:0.6}],negative:[{x:0,y:0}]}}
  assert.equal(schema.safeParse({entities:[failed],pointChecks:[{pointId:'a:P1',result:'outside'}]}).success,false)
  failed.correction.negative.push({x:0.5,y:0.5})
  assert.equal(schema.safeParse({entities:[failed],pointChecks:[{pointId:'a:P1',result:'outside'}]}).success,true)
  const correction={roi:{x:0.6,y:0.6,width:0.1,height:0.1},positive:[{x:0.7,y:0.7}],negative:[{x:0.5,y:0.5}]}
  const bounded=wallpaperMaskCorrectionBounds(correction)
  assert.equal(bounded.roi.x,0.5);assert.equal(bounded.roi.y,0.5);assert.deepEqual(bounded.positive,correction.positive);assert.deepEqual(bounded.negative,correction.negative)
})

test('focused audit preserves source coordinates and exact positive pixels while removing unrelated canvas', async () => {
  const original=await sharp({create:{width:1200,height:2000,channels:3,background:'#964805'}}).composite([{input:await sharp({create:{width:80,height:80,channels:3,background:'#eeeeff'}}).png().toBuffer(),left:560,top:960}]).png().toBuffer()
  const views=await wallpaperMaskAuditViews(original,{width:1200,height:2000},[{entityId:'a',overlay:original,mask:original,rect:{x:0.2,y:0.1,width:0.6,height:0.5},positive:[{x:0.5,y:0.5}]}],{maxDimension:960,pointRadiusPixels:48},[{x:0.1,y:0,width:0.8,height:0.6}])
  assert.equal(views.points[0]?.pointId,'a:P:0.5:0.5');assert.deepEqual(views.points[0]?.point,{x:0.5,y:0.5})
  assert.equal(views.sourceRect.y,0);assert.ok(views.sourceRect.height<0.7)
  const geometry=await sharp(views.context).metadata();assert.equal(geometry.width,960);assert.ok(geometry.height<600)
  assert.ok(views.mappings[0]!.sourceRect.x<0.5 && views.mappings[0]!.sourceRect.x+views.mappings[0]!.sourceRect.width>0.5)
  const patchGeometry=await sharp(views.patches!).metadata();assert.ok(patchGeometry.width!<=194 && patchGeometry.height!<=123)
  const bytes=await sharp(views.patches!).extract({left:40,top:66,width:1,height:1}).removeAlpha().raw().toBuffer()
  assert.deepEqual([...bytes],[238,238,255])
  const reused=await wallpaperMaskAuditViews(original,{width:1200,height:2000},[{entityId:'a',overlay:original,mask:original,rect:{x:0.2,y:0.1,width:0.6,height:0.5},positive:[]}],{maxDimension:960,pointRadiusPixels:48},[])
  assert.equal(reused.patches,undefined);assert.deepEqual(reused.points,[])
  assert.equal(reused.contacts,undefined);assert.deepEqual(reused.contactMappings,[])
})

test('source ownership cannot be inferred from a selected mask or the proposed entity ID', () => {
  const points = [{ pointId: 'a:P:0.5:0.5', entityId: 'a', point: { x: 0.5, y: 0.5 } }]
  const schema = wallpaperSegmentationAuditSchema(['a'], structure, [], points, [], ['a', 'b'])
  const entity = { entityId: 'a', result: 'accepted', reason: 'The candidate selects the pixel.', correction: null, pixelEvidence: [] }
  const input = (owner: { kind: 'entity'; entityId: string } | { kind: 'background' } | { kind: 'uncertain' }, result = 'inside') => ({ entities: [entity], pointChecks: [{ pointId: points[0]!.pointId, result, owner }] })
  assert.equal(schema.safeParse(input({ kind: 'entity', entityId: 'a' })).success, true)
  assert.equal(schema.safeParse(input({ kind: 'entity', entityId: 'b' })).success, false)
  assert.equal(schema.safeParse(input({ kind: 'background' })).success, false)
  assert.equal(schema.safeParse(input({ kind: 'uncertain' })).success, false)
  assert.equal(schema.safeParse(input({ kind: 'entity', entityId: 'unknown' })).success, false)
  assert.equal(schema.safeParse({ entities: [entity], pointChecks: [{ pointId: points[0]!.pointId, result: 'inside' }] }).success, false)
  const outside = input({ kind: 'entity', entityId: 'b' }, 'outside')
  outside.entities[0] = { ...entity, result: 'wrong-entity' }
  const supportedOutside = { ...outside, entities: [{ ...outside.entities[0], pixelEvidence: [{ kind: 'wrong-entity', point: { x: 0.5, y: 0.5 } }] }] }
  assert.equal(schema.safeParse(supportedOutside).success, true)
  assert.equal(schema.safeParse(outside).success, false)
})

test('actual binary pixels reject a missing-part claim on a selected dark part without granting semantic acceptance', () => {
  const evidence = [{ kind: 'missing-part' as const, point: { x: 0, y: 0 } }, { kind: 'leakage' as const, point: { x: 0.5, y: 0 } }, { kind: 'missing-part' as const, point: { x: 0, y: 0.5 } }, { kind: 'wrong-entity' as const, point: { x: 1, y: 1 } }]
  assert.deepEqual(wallpaperMaskAuditPixelContradictions(Uint8Array.from([255, 0, 0, 255]), 2, 2, evidence), [
    { ...evidence[0], sourcePixel: { x: 0, y: 0, selected: true } },
    { ...evidence[1], sourcePixel: { x: 1, y: 0, selected: false } },
  ])
})

test('sample-bound defects use Host source coordinates and reject guessed locations or inconsistent owners', () => {
  const samples = [{ pointId: 'a:edge:bottom:73:40', entityId: 'a', point: { x: 0.735, y: 0.50625 } }]
  const schema = wallpaperSegmentationAuditSchema(['a'], structure, [], [], [], ['a', 'b'], samples)
  const entity = { entityId: 'a', result: 'missing-parts', reason: 'A visible edge is missing.', correction: null }
  const claim = { sampleId: samples[0]!.pointId, kind: 'missing-part', owner: { kind: 'entity', entityId: 'a' } }
  const input = { entities: [{ ...entity, pixelEvidence: [claim] }], pointChecks: [] }
  const parsed = schema.parse(input)
  assert.deepEqual(wallpaperMaskResolveAuditSamples(parsed.entities, samples)[0]!.pixelEvidence, [{ kind: 'missing-part', point: samples[0]!.point, sampleId: claim.sampleId, owner: claim.owner }])
  assert.equal(schema.safeParse({ ...input, entities: [{ ...entity, pixelEvidence: [{ ...claim, sampleId: 'unprovided' }] }] }).success, false)
  assert.equal(schema.safeParse({ ...input, entities: [{ ...entity, pixelEvidence: [{ kind: 'missing-part', point: { x: 0.1, y: 0.1 } }] }] }).success, false)
  assert.equal(schema.safeParse({ ...input, entities: [{ ...entity, pixelEvidence: [{ ...claim, owner: { kind: 'background' } }] }] }).success, false)
  assert.equal(schema.safeParse({ ...input, entities: [{ ...entity, pixelEvidence: [{ ...claim, kind: 'leakage' }] }] }).success, false)
  const leakage = { ...claim, kind: 'leakage', owner: { kind: 'entity', entityId: 'b' } }
  assert.equal(schema.safeParse({ ...input, entities: [{ ...entity, result: 'wrong-entity', pixelEvidence: [leakage] }] }).success, true)
  assert.equal(schema.safeParse({ ...input, entities: [{ ...entity, result: 'accepted', pixelEvidence: [leakage] }] }).success, false)
  const wrongMask = wallpaperSegmentationAuditSchema(['b'], structure, [], [], [], ['a', 'b'], samples)
  assert.equal(wrongMask.safeParse({ ...input, entities: [{ ...entity, entityId: 'b', pixelEvidence: [{ ...claim, owner: { kind: 'entity', entityId: 'b' } }] }] }).success, false)
  const knownBackground = wallpaperSegmentationAuditSchema(['a'], structure, [], [], [], ['a', 'b'], samples.map(sample => ({ ...sample, sourceOwner: { kind: 'background' as const } })))
  assert.equal(knownBackground.safeParse(input).success, false)
  assert.equal(knownBackground.safeParse({ ...input, entities: [{ ...entity, result: 'wrong-entity', pixelEvidence: [{ ...claim, kind: 'leakage', owner: { kind: 'background' } }] }] }).success, true)
  const inspection = wallpaperSegmentationAuditSchema(['a'], undefined, [], [], [], ['a', 'b'], samples)
  assert.equal(inspection.safeParse(input).success, true)
  assert.equal(inspection.safeParse({ ...input, entities: [{ ...input.entities[0], correction: { roi: { x: 0, y: 0, width: 1, height: 1 }, positive: [{ x: 0.7, y: 0.5 }], negative: [] } }] }).success, false)
})

test('aligned raw and binary panels preserve a dark selected pixel and the exact edge coordinate', async () => {
  const original = await sharp({ create: { width: 100, height: 80, channels: 3, background: '#211b19' } }).png().toBuffer()
  const pixels = Buffer.alloc(8000); pixels[40 * 100 + 73] = 255; pixels[7999] = 255
  const mask = await sharp(pixels, { raw: { width: 100, height: 80, channels: 1 } }).png().toBuffer()
  const views = await wallpaperMaskAuditViews(original, { width: 100, height: 80 }, [{ entityId: 'a', overlay: original, mask, rect: { x: 0, y: 0, width: 1, height: 1 }, positive: [{ x: 0.739, y: 0.51 }, { x: 1, y: 1 }] }], { maxDimension: 960, pointRadiusPixels: 8 }, [])
  assert.deepEqual(views.mappings.filter(point => point.purpose === 'positive').map(point => point.sourcePixel), [{ x: 73, y: 40, rgb: [33, 27, 25], maskSelected: true }, { x: 99, y: 79, rgb: [33, 27, 25], maskSelected: true }])
  assert.deepEqual(views.contextPanels.map(panel => panel.role), ['original-color', 'overlay', 'binary-mask'])
  assert.ok(views.contextPanels.every(panel => JSON.stringify(panel.sourceRect) === JSON.stringify(views.sourceRect)))
  assert.ok(views.contextPanels.every(panel => panel.sheetRect.width === views.contextPanels[0]!.sheetRect.width && panel.sheetRect.height === views.contextPanels[0]!.sheetRect.height))
  assert.equal(views.contextPanels[0]!.pointMarkers[0]!.patch, 1)
  assert.equal(views.contextPanels[0]!.pointMarkers[0]!.x, (73.5 * 320 / 100) - 0.5)
  assert.equal(views.contextPanels[0]!.pointMarkers[0]!.y, (40.5 * 256 / 80) - 0.5)
  assert.deepEqual(views.contextPanels[2]!.pointMarkers, [])
  const center = await sharp(views.patches!).extract({ left: 8, top: 34, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  const binary = await sharp(views.patches!).extract({ left: 25, top: 34, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
  assert.deepEqual([...center], [33, 27, 25]); assert.deepEqual([...binary], [255, 255, 255])
  assert.equal(views.points.length, 2)
  const boundary = views.mappings.filter(point => point.purpose === 'boundary')
  assert.equal(boundary.length, 4)
  assert.ok(boundary.every(point => point.sourcePixel.x >= 0 && point.sourcePixel.x < 100 && point.sourcePixel.y >= 0 && point.sourcePixel.y < 80))
  assert.ok(boundary.every(point => point.pointId.endsWith(`:${point.sourcePixel.x}:${point.sourcePixel.y}`)))
})

test('a missing side receives bounded original-color edge strips including a small connected leaf', async () => {
  const original = await sharp({create:{width:1200,height:2000,channels:3,background:'#964805'}}).composite([{input:await sharp({create:{width:24,height:30,channels:3,background:'#008800'}}).png().toBuffer(),left:1176,top:430}]).png().toBuffer()
  const views = await wallpaperMaskAuditViews(original,{width:1200,height:2000},[{entityId:'plant',overlay:original,mask:original,rect:{x:0.1,y:0,width:0.7,height:0.55},positive:[]}],{maxDimension:960,pointRadiusPixels:48},[{x:0.1,y:0,width:0.9,height:0.6}],[{entityId:'plant',edge:'right',gapPixels:240}])
  assert.ok(views.contacts)
  const geometry = await sharp(views.contacts).metadata()
  assert.ok(geometry.width!<=960 && geometry.height!<=960)
  assert.ok(views.contactMappings.length>1)
  assert.ok(views.contactMappings.every(detail=>detail.edge==='right' && Math.abs(detail.sourceRect.x+detail.sourceRect.width-1)<1e-10))
  assert.ok(views.contactMappings.some(detail=>detail.sourceRect.y<=0.215 && detail.sourceRect.y+detail.sourceRect.height>0.23))
  const pixels = await sharp(views.contacts).removeAlpha().raw().toBuffer()
  let green=0
  for(let index=0;index<pixels.length;index+=3) if(pixels[index]!<10 && pixels[index+1]!>120 && pixels[index+2]!<10) green++
  assert.ok(green>200,'The edge leaf must remain visible in original colors, without mask tint or a crosshair.')
})

test('new direct admissions freeze ownership and focused views while historical policies remain unchanged', () => {
  const old=sourceSegmentationPolicySchema.parse({version:'mediapipe-interactive-v3'})
  assert.equal(old.version,'mediapipe-interactive-v3');assert.ok(old.version==='mediapipe-interactive-v3')
  assert.equal(old.ownership,undefined);assert.equal(old.auditView,undefined)
  const current=resolveWallpaperProcessing({sourceSegmentation:{version:'mediapipe-interactive-v3'}},'native','direct-crop-v1').sourceSegmentation
  assert.equal(current?.version,'mediapipe-interactive-v3')
  assert.ok(current?.version==='mediapipe-interactive-v3' && current.ownership==='confidence-seeds-v2' && current.auditView?.version==='focused-v1')
})

test('a mask missing a declared frame contact cannot pass by measuring only its central body', () => {
  const role = { entityId:'a', name:'Plant', evidence:'The independent source fixture touches the top frame.', role:'primary' as const, rect:{x:0.1,y:0,width:0.8,height:0.6}, sourceEdges:['top' as const], safetyClass:'general' as const }
  const gaps=wallpaperMaskFrameGaps([{entityId:'a',rect:{x:0.1,y:0.12,width:0.8,height:0.48}}],[role],1000,2000,1)
  assert.deepEqual(gaps,[{entityId:'a',edge:'top',gapPixels:240}])
  const schema=wallpaperSegmentationAuditSchema(['a'],structure,[],[],gaps)
  assert.equal(schema.safeParse({entities:[{entityId:'a',result:'accepted',reason:'Only the central body is covered.',correction:null}],pointChecks:[]}).success,false)
  assert.equal(schema.safeParse({entities:[{entityId:'a',result:'uncertain',reason:'The original-frame declaration cannot be confirmed on visible source pixels; retain the conflict without extending the mask.',correction:null}],pointChecks:[]}).success,true)
  assert.equal(schema.safeParse({entities:[{entityId:'a',result:'missing-parts',reason:'Visible top stem is missing.',correction:{roi:{x:0.3,y:0,width:0.3,height:0.2},positive:[{x:0.5,y:0}],negative:[]}}],pointChecks:[]}).success,true)
  assert.deepEqual(wallpaperMaskFrameGaps([{entityId:'a',rect:{x:0.1,y:0,width:0.8,height:0.6}}],[role],1000,2000,1),[])
})

test('accepted mask contacts reach planning while framing refinements retain semantic identity and old receipts keep their digest', () => {
  const role = { entityId:'a', name:'Plant', evidence:'One connected plant.', role:'primary' as const, rect:{x:0.1,y:0.1,width:0.8,height:0.5}, sourceEdges:[], safetyClass:'general' as const, sourceIntent:{framing:'whole' as const,visibility:'visible' as const,preserve:['All connected leaves.'],relationships:[]} }
  const measured = wallpaperMaskMeasuredRoles([role],[{entityId:'a',rect:{x:0.1,y:0,width:0.9,height:0.6}}],{width:1000,height:2000},1)
  assert.deepEqual(measured[0]!.sourceEdges,['top','right'])
  assert.deepEqual(measured[0]!.sourceIntent,role.sourceIntent)
  assert.deepEqual(wallpaperMaskFramingEdges(measured,'semantic-parts-v1'),['top','right'])
  assert.deepEqual(wallpaperMaskFramingEdges(measured),[])
  assert.deepEqual(measured[0]!.rect,{x:0.1,y:0,width:0.9,height:0.6})
  const refined = [{...measured[0]!,sourceIntent:{...role.sourceIntent,framing:'close-up' as const,visibility:'frame-cropped' as const,layoutFocus:{x:0.2,y:0.2,width:0.5,height:0.3}}}]
  assert.deepEqual(wallpaperMaskFramingEdges(refined,'semantic-parts-v1'),[])
  assert.equal(wallpaperMaskIdentityDigest([role],structure,'semantic-parts-v1'),wallpaperMaskIdentityDigest(refined,structure,'semantic-parts-v1'))
  assert.notEqual(wallpaperMaskIdentityDigest([role],structure),wallpaperMaskIdentityDigest(refined,structure))
  assert.notEqual(wallpaperMaskIdentityDigest([role],structure,'semantic-parts-v1'),wallpaperMaskIdentityDigest([{...role,role:'supporting'}],structure,'semantic-parts-v1'))
  assert.notEqual(wallpaperMaskIdentityDigest([role],structure,'semantic-parts-v1'),wallpaperMaskIdentityDigest([{...role,sourceIntent:{...role.sourceIntent,preserve:[]}}],structure,'semantic-parts-v1'))
})

test('a measured one-pixel gap stays within its one-pixel tolerance after normalized-coordinate round trips', () => {
  const rect = { x: 151 / 1845, y: 1 / 3280, width: 1693 / 1845, height: 3278 / 3280 }
  const role = { entityId: 'a', name: 'Measured body', evidence: 'Integer source-pixel fixture.', role: 'primary' as const, safetyClass: 'general' as const, rect, sourceEdges: ['right' as const, 'bottom' as const] }
  assert.deepEqual(wallpaperMaskFrameGaps([{ entityId: 'a', rect }], [role], 1845, 3280, 1), [])
  const measured = wallpaperMaskMeasuredRoles([{ ...role, sourceEdges: [] }], [{ entityId: 'a', rect }], { width: 1845, height: 3280 }, 1)
  assert.deepEqual(measured[0]!.sourceEdges, ['top', 'right', 'bottom'])
  assert.deepEqual(wallpaperMaskFrameGaps([{ entityId: 'a', rect: { ...rect, width: 1692 / 1845, height: 3277 / 3280 } }], [role], 1845, 3280, 1), [{ entityId: 'a', edge: 'right', gapPixels: 2 }, { entityId: 'a', edge: 'bottom', gapPixels: 2 }])
})
