import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ImageAttachmentRef } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session'
import {
  WALLPAPER_PREPARATION_PRESET, wallpaperPreparationRequestPrefix, wallpaperRequestMarker, wallpaperSpecialistPresets,
} from '../src/shared/wallpaper-preparation-session.ts'
import { selectOwnedWallpaperChatRequest, selectWallpaperBatchStartup, selectWallpaperChatRequest, wallpaperEvidenceImageLabel, wallpaperImagePresentation, wallpaperStagePresentation } from '../src/client/wallpaper-conversation.tsx'
import { zh } from '../src/client/workbench-locale.ts'
import { wallpaperPreparationChatViewSchema } from '../src/shared/wallpaper.ts'

const lead = brandString<SessionId>('lead')
const requestImage = { runId: 'run', sourceImageVersionId: 'image', revision: 1, imageKey: 'visual-curator:run:image:1' }

test('only the real root batch binding suppresses its initial compacted startup notices', () => {
  const message = input('startup', { kind: 'visual-curator-batch', update: { kind: 'binding' } })
  const owner = { input: message, agentPreset: 'visual-curator-batch-main-v1', parentSessionId: undefined }
  assert.deepEqual(selectWallpaperBatchStartup(owner), { kind: 'batch-startup' })
  assert.equal(selectWallpaperBatchStartup({ ...owner, parentSessionId: lead }), null)
  for (const source of [{ kind: 'user' }, { kind: 'subagent-settled', stopReason: 'error' },
    { kind: 'visual-curator-batch', update: { kind: 'failed', error: 'Original failure.' } },
    { kind: 'visual-curator-batch', update: { kind: 'queued' } }]) {
    assert.equal(selectWallpaperBatchStartup({ ...owner, input: { ...message, source } }), null)
  }
})

function input(id: string, source: object) {
  return {
    kind: 'user' as const, seq: 3, time: 1000, source,
    content: [
      { type: 'text' as const, text: 'Retain the task text.' },
      { type: 'text' as const, text: wallpaperRequestMarker + id },
    ] as const,
  }
}

test('a durable batch dispatch displays its exact wallpaper stage and keeps unrelated inputs native', () => {
  const id = 'vc-prepare:run:image:1:critical-safety-edges:2'
  const message = input(id, { kind: 'user', rpcId: `${wallpaperPreparationRequestPrefix}${id}:transport` })
  const owner = { input: message, agentPreset: WALLPAPER_PREPARATION_PRESET, parentSessionId: undefined }
  assert.deepEqual(selectWallpaperChatRequest(owner), { ...requestImage, id, stage: 'critical-safety-edges', role: 'crop', direction: 'lead' })
  assert.deepEqual(selectOwnedWallpaperChatRequest(owner), selectWallpaperChatRequest(owner))
  assert.equal(selectWallpaperChatRequest({ ...owner, agentPreset: 'standard' }), null)
  assert.equal(selectWallpaperChatRequest({ ...owner, input: input(id, { kind: 'user', rpcId: 'manual' }) }), null)
})

test('a specialist displays its starting input and native continuations from the batch parent', () => {
  const id = 'vc-prepare:run:image:1:expansion:1'
  const owner = { agentPreset: wallpaperSpecialistPresets.expansion, parentSessionId: lead }
  const result = { ...requestImage, id, stage: 'expansion', role: 'expansion', direction: 'specialist' }
  assert.deepEqual(selectWallpaperChatRequest({ ...owner, input: input(id, { kind: 'user' }) }), result)
  assert.deepEqual(selectWallpaperChatRequest({ ...owner, input: input(id, { kind: 'agent-message', senderSessionId: lead }) }), { ...result, relayed: true })
  assert.equal(selectWallpaperChatRequest({ ...owner, input: input(id, { kind: 'agent-message', senderSessionId: 'another' }) }), null)
  assert.equal(selectWallpaperChatRequest({ ...owner, agentPreset: wallpaperSpecialistPresets.crop, input: input(id, { kind: 'user' }) }), null)
  assert.equal(selectOwnedWallpaperChatRequest({ ...owner, input: input(id, { kind: 'user' }) }), null)
})

test('the combined agent displays both stage types from its matching batch parent', () => {
  const owner = { agentPreset: WALLPAPER_PREPARATION_PRESET, parentSessionId: lead }
  for (const stage of ['observation', 'expansion']) {
    const id = `vc-prepare:run:image:1:${stage}:1`
    const match = selectWallpaperChatRequest({ ...owner, input: input(id, { kind: 'agent-message', senderSessionId: lead }) })
    assert.equal(match?.stage, stage)
    assert.equal(match?.direction, 'specialist')
    assert.equal(selectWallpaperChatRequest({ ...owner, input: input(id, { kind: 'agent-message', senderSessionId: 'another' }) }), null)
    assert.equal(selectWallpaperChatRequest({ ...owner, input: input(id, { kind: 'user', rpcId: `${wallpaperPreparationRequestPrefix}${id}:transport` }) }), null)
  }
})

test('a continued specialist request exposes the saved image evidence after its native relay header', () => {
  const id = 'vc-prepare:run:image:1:critical-safety-edges:2'
  const message = input(id, { kind: 'agent-message', form: 'relay', senderSessionId: lead })
  const attachment: ImageAttachmentRef = {
    attachmentId: brandString<ImageAttachmentRef['attachmentId']>('evidence'), mediaType: 'image/png',
    name: 'safe-top.png', bytes: 90, width: 6, height: 9,
  }
  const relay = {
    ...message,
    content: [
      { type: 'text' as const, text: 'Agent Visual Curator sent a message: ' },
      message.content[1], message.content[0], { type: 'image' as const, attachment },
    ],
  }
  const owner = { agentPreset: WALLPAPER_PREPARATION_PRESET, parentSessionId: lead }
  assert.equal(selectOwnedWallpaperChatRequest({ ...owner, input: relay })?.stage, 'critical-safety-edges')
  assert.equal(selectOwnedWallpaperChatRequest({ ...owner, input: { ...relay, content: relay.content.slice(0, 3) } }), null)
})

test('a stage summary distinguishes clear, crossing, and uncertain evidence from recorded findings', () => {
  const id = 'vc-prepare:run:image:1:critical-safety-edges:2'
  const request = { stage: 'critical-safety-edges' } as const
  const receipt = { kind: 'wallpaper-preparation-receipt-v1', requestId: id, childSessionId: 'child', callId: 'call', turn: 2 } as const
  const t = (key: keyof typeof zh) => zh[key]
  const clean = wallpaperStagePresentation({
    request, receipt: { ...receipt, proposal: { findings: [{ id: 'left', result: 'clear' }], summary: '左侧核对通过' } },
  }, t)
  assert.equal(clean.summary, '我核对了 1 处区域，本轮检查均通过。')
  const mixed = wallpaperStagePresentation({
    request, receipt: { ...receipt, proposal: { findings: [
      { id: 'left', result: 'clear' },
      { id: 'bottom', result: 'contains-subject', entityId: 'glass', part: '杯脚越界' },
      { id: 'right', result: 'unknown', part: '主体边缘待确认' },
    ], summary: '杯脚超出下边界' } },
  }, t)
  assert.equal(mixed.summary, '我核对了 3 处区域，发现 1 处主体越界，另有 1 处仍需确认。')
  assert.equal(mixed.headline, '杯脚越界')
  assert.equal(wallpaperStagePresentation({ request, receipt: { ...receipt, proposal: {} } }, t).summary,
    '这一阶段的证据已保存，可以展开查看。')
})

test('persisted image names distinguish source pixels from crop and safe-area evidence', () => {
  const t = (key: keyof typeof zh) => zh[key]
  assert.equal(wallpaperEvidenceImageLabel('original', t), '原图')
  assert.equal(wallpaperEvidenceImageLabel('original-left.png', t), '原图边缘局部 · 左侧')
  assert.equal(wallpaperEvidenceImageLabel('discard-bottom.png', t), '拟裁除局部 · 下侧')
  assert.equal(wallpaperEvidenceImageLabel('safe-top.png', t), '安全区外侧局部 · 上侧')
  assert.equal(wallpaperEvidenceImageLabel('unknown.png', t), 'unknown.png')
})

test('an expansion receipt keeps distinct evidence without repeating the same paragraph', () => {
  const request = { stage: 'expansion' } as const
  const headline = '继续窗外背景，保留窗沿。'
  const setting = `${headline}\n右侧填补浅色窗帘。`
  const receipt = {
    kind: 'wallpaper-preparation-receipt-v1', requestId: 'vc-prepare:run:image:1:expansion:1',
    childSessionId: 'child', callId: 'call', turn: 2,
  } as const
  const backgroundBrief = { version: 'background-only-v1', setting, light: '柔光', palette: '浅色', texture: '织物', perspective: '平视' }
  const t = (key: keyof typeof zh) => zh[key]
  const repeated = wallpaperStagePresentation({ request, receipt: { ...receipt, proposal: { summary: headline, backgroundBrief } } }, t)
  assert.deepEqual(repeated.paragraphs, [setting])
  assert.equal(repeated.summary, '背景扩图方案已记录。')
  const distinct = wallpaperStagePresentation({ request, receipt: { ...receipt, proposal: { summary: '延续墙面光影。', backgroundBrief } } }, t)
  assert.deepEqual(distinct.paragraphs, ['延续墙面光影。', setting])
})

test('per-image summaries follow saved previews and holds even while another image is running', () => {
  const view = wallpaperPreparationChatViewSchema.parse({ status: 'running', items: [
    { sourceImageVersionId: 'cropped', revision: 1, number: 1, phase: 'crop-ready', status: 'crop-ready', previewId: 'pixels', reused: false, generationPending: false, subjects: [] },
    { sourceImageVersionId: 'active', revision: 1, number: 2, phase: 'planning-expansion', status: 'planning', requestId: 'vc-prepare:run:active:1:placement-edges:4', reused: false, generationPending: false, subjects: [] },
    { sourceImageVersionId: 'clipped', revision: 1, number: 3, phase: 'source-clipped', status: 'needs-review', reused: false, generationPending: false, subjects: [] },
    { sourceImageVersionId: 'waiting', revision: 1, number: 4, phase: 'waiting-generation', status: 'needs-review', reason: 'preparation-generation-route-required', reused: false, generationPending: false, subjects: [] },
  ] })
  const t = (key: keyof typeof zh) => zh[key]
  const presented = view.items.map(item => wallpaperImagePresentation(view, item, t))
  assert.deepEqual(presented.map(item => item.outcome), [
    '裁剪预览已保存。', undefined, '原图已截断部分主体，处理到此停止。', '扩图规划已保存，选择生图路线后可生成预览。',
  ])
  assert.match(presented[1]?.activity ?? '', /进行中 · 核对扩图位置/u)
  assert.match(wallpaperImagePresentation({ ...view, status: 'interrupted' }, view.items[1]!, t).activity, /已中断/u)
})
