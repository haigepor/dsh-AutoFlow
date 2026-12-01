/** Offline replay regressions for planning union enum diagnostics and layoutFocus overflow reporting. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { wallpaperInspectionToolSchema } from '../src/host/wallpaper-inspection-tool-schema.ts'
import { wallpaperRoleObservationOutputSchema } from '../src/shared/wallpaper.ts'
import { formatEvidenceZodIssues, formatLayoutFocusContainmentError, layoutFocusOverflows } from '../src/shared/wallpaper-validation-diagnostics.ts'

const sourceGeometry = { width: 1845, height: 3280 }

test('one planning rejection reports an invalid critical role and a critical part included in the focal subject together', () => {
  const owner = z.strictObject({ proposal: wallpaperRoleObservationOutputSchema(undefined, true, true, true, undefined, true, true, true, true, false, true, sourceGeometry) })
  const proposal = makeRecordedSubmission('critical', 0.255)
  proposal.focalSubject.entityIds.push('critical-award-01')
  const input = { proposal }, parsed = owner.safeParse(input)
  assert.equal(parsed.success, false)
  const diagnostics = formatEvidenceZodIssues(parsed.error, input).join('\n')
  assert.match(diagnostics, /objectRoles\[1\]\.role: received "critical"/)
  assert.match(diagnostics, /focalSubject\.entityIds: .*exclude all supporting or critical-part entities/)
  assert.equal(proposal.objectRoles[1]?.role, 'critical')
  for (const object of proposal.objectRoles) if (object.entityId === 'critical-award-01') object.role = 'critical-part'
  assert.equal(owner.safeParse(input).success, false)
  proposal.focalSubject.entityIds = ['subject-man-01']
  assert.equal(owner.safeParse(input).success, true)
})

function makeRecordedSubmission(awardRole: string, focusY: number) {
  return {
    version: 1,
    imageVersionId: 'fe661589-ce48-4c6b-b7c7-a3a795ed4d1b',
    mode: 'single',
    subject: '银白发老年男性手持金色人像奖杯站在讲台后',
    evidence: '竖幅现场照片，人物头顶约在 26% 高度处，下半身被讲台遮挡。',
    priorities: ['保留人物面部表情与礼服层次', '保留左手托握奖杯的接触关系'],
    anchors: ['左侧暖金色幕布', '前景白色亚克力讲台'],
    truncations: [],
    uncertainties: [],
    regions: [
      { name: '银白发老年男性', entityId: 'subject-man-01', role: 'subject', rect: { x: 0.2, y: 0.255, width: 0.64, height: 0.55 }, safetyClass: 'general' },
      { name: '金色人像奖杯', entityId: 'critical-award-01', role: 'critical', rect: { x: 0.592, y: 0.648, width: 0.115, height: 0.105 }, safetyClass: 'general' },
    ],
    objectRoles: [
      {
        entityId: 'subject-man-01',
        name: '银白发老年男性',
        role: 'primary',
        evidence: '画面唯一人物主体。',
        rect: { x: 0.2, y: 0.255, width: 0.64, height: 0.55 },
        sourceEdges: [],
        safetyClass: 'general',
        sourceIntent: {
          visibility: 'occluded',
          framing: 'partial',
          preserve: ['保持面部笑容、银白发与黑色礼服'],
          relationships: ['站在亚克力讲台后方', '左手托握金色奖杯'],
          layoutFocus: { x: 0.3, y: focusY, width: 0.42, height: 0.55 },
        },
      },
      {
        entityId: 'critical-award-01',
        name: '金色人像奖杯',
        role: awardRole,
        evidence: '人物左手托握的必需叙事物件。',
        rect: { x: 0.592, y: 0.648, width: 0.115, height: 0.105 },
        sourceEdges: [],
        safetyClass: 'general',
        sourceIntent: {
          visibility: 'occluded',
          framing: 'whole',
          preserve: ['金色奖杯轮廓与握持关系'],
          relationships: ['奖杯底部由人物左手掌包握'],
        },
      },
      {
        entityId: 'support-podium-01',
        name: '亚克力讲台与立式麦克风',
        role: 'supporting',
        evidence: '前景承托与遮挡物。',
        rect: { x: 0, y: 0.795, width: 1, height: 0.205 },
        sourceEdges: ['left', 'right', 'bottom'],
        safetyClass: 'general',
        sourceIntent: {
          visibility: 'frame-cropped',
          framing: 'whole',
          preserve: ['白色亚克力台面与立式麦克风'],
          relationships: ['位于人物身前遮挡腰腹以下'],
        },
      },
    ],
    actionPartIds: ['critical-award-01'],
    sourceAssessment: { classification: 'ready', reason: '原图清晰，正常讲台遮挡无需修复。' },
    composition: { fillRatio: 0.8, reason: '半身像下移避开顶部时间区。' },
    backgroundBrief: { version: 'background-only-v1', setting: '舞台幕布', light: '暖色舞台光', palette: '黑金对比', texture: '丝绒与亚克力', perspective: '正面平视' },
    sourceMedium: 'photograph',
    reason: '人物为主体，奖杯为关键部件，讲台为陪衬。',
    editPrompt: '保留人物与奖杯原貌，仅自然延续幕布背景。',
    handAssessments: [{ entityId: 'subject-man-01', kind: 'person', left: { kind: 'ordinary' }, right: { kind: 'not-visible' } }],
    presentationAssessments: [{ entityId: 'subject-man-01', kind: 'independent', evidence: '人物为唯一叙事主体。' }],
    focalSubject: { name: '手持奖杯的老年男性', entityIds: ['subject-man-01'], reason: '唯一核心主体。' },
  }
}

test('submission 1 reports both the invalid objectRoles role enum and the simultaneous layoutFocus top overflow in one pass', () => {
  const owner = z.strictObject({
    proposal: wallpaperRoleObservationOutputSchema(undefined, true, true, true, undefined, true, true, true, true, false, true, sourceGeometry),
  })
  const wire = wallpaperInspectionToolSchema(owner)
  const submission1 = { proposal: makeRecordedSubmission('critical', 0.25) }

  // Structural wire schema still rejects the invalid enum without relaxation.
  const wireViolations = validateJsonSchemaValue(wire, submission1)
  assert.ok(wireViolations.length > 0)

  // Owner Zod schema reports BOTH the invalid role enum on objectRoles[1] AND the layoutFocus overflow on objectRoles[0].
  const parsed = owner.safeParse(submission1)
  assert.equal(parsed.success, false)
  const diagnostics = formatEvidenceZodIssues(parsed.error, submission1)
  const joined = diagnostics.join('\n')

  assert.match(joined, /proposal\.objectRoles\[1\]\.role: received "critical"; allowed values are \["primary","critical-part","supporting"\]/)
  assert.match(joined, /regions\[\]\.role/)
  assert.match(joined, /proposal\.objectRoles\[0\]\.sourceIntent\.layoutFocus: The layout focus must remain inside the full visible source entity\./)
  assert.match(joined, /entityId="subject-man-01"/)
  assert.match(joined, /top by 0\.005 \(~16\.4px at source height 3280\)/)
})

test('submission 2 passes structural wire validation and reports exact rects and pixel overflow without clamping layoutFocus', () => {
  const owner = z.strictObject({
    proposal: wallpaperRoleObservationOutputSchema(undefined, true, true, true, undefined, true, true, true, true, false, true, sourceGeometry),
  })
  const wire = wallpaperInspectionToolSchema(owner)
  const submission2 = { proposal: makeRecordedSubmission('critical-part', 0.25) }

  assert.deepEqual(validateJsonSchemaValue(wire, submission2), [])

  const parsed = owner.safeParse(submission2)
  assert.equal(parsed.success, false)
  const diagnostics = formatEvidenceZodIssues(parsed.error, submission2)
  assert.equal(diagnostics.length, 1)
  assert.match(diagnostics[0]!, /entityId="subject-man-01"/)
  assert.match(diagnostics[0]!, /entity rect=\{x:0\.2, y:0\.255, width:0\.64, height:0\.55, right:0\.84, bottom:0\.805\}/)
  assert.match(diagnostics[0]!, /layoutFocus=\{x:0\.3, y:0\.25, width:0\.42, height:0\.55, right:0\.72, bottom:0\.8\}/)
  assert.match(diagnostics[0]!, /top by 0\.005 \(~16\.4px at source height 3280\)/)
})

test('a contained layoutFocus passes both wire and owner validation while multi-edge overflow reports all offending sides', () => {
  const owner = z.strictObject({
    proposal: wallpaperRoleObservationOutputSchema(undefined, true, true, true, undefined, true, true, true, true, false, true, sourceGeometry),
  })
  const wire = wallpaperInspectionToolSchema(owner)
  const validSubmission = { proposal: makeRecordedSubmission('critical-part', 0.255) }
  assert.deepEqual(validateJsonSchemaValue(wire, validSubmission), [])
  assert.equal(owner.safeParse(validSubmission).success, true)

  const overflows = layoutFocusOverflows(
    { x: 0.2, y: 0.255, width: 0.64, height: 0.55 },
    { x: 0.19, y: 0.25, width: 0.7, height: 0.6 },
    sourceGeometry,
  )
  assert.deepEqual(overflows.map(item => item.edge), ['left', 'top', 'right', 'bottom'])
  const message = formatLayoutFocusContainmentError(
    'subject-man-01',
    { x: 0.2, y: 0.255, width: 0.64, height: 0.55 },
    { x: 0.19, y: 0.25, width: 0.7, height: 0.6 },
    sourceGeometry,
  )
  assert.match(message, /left by 0\.01/)
  assert.match(message, /top by 0\.005/)
  assert.match(message, /right by 0\.05/)
  assert.match(message, /bottom by 0\.045/)
})
