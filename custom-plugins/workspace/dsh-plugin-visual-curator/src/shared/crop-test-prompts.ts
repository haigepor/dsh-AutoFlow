/** Versioned stage instructions saved with each source-pixel crop test. */
import * as z from 'zod'

export const cropTestPromptsSchema = z.strictObject({
  version: z.literal('crop-test-source-pixels-v2'),
  observations: z.string().min(1), plan: z.string().min(1),
  edges: z.array(z.string().min(1)).min(1),
})

/** The original instructions keep pre-existing runs and native request identities replayable. */
export const legacyCropTestPrompts = {
  version: 'crop-test-source-pixels-v1',
  observations: [
    '使用 submit_wallpaper_crop 提交结果。只分析当前这张原图和本轮证据。',
    '标注每个独立主体的完整外轮廓框，坐标归一化到附件 1 完整原图，包含头尾、肢体、枝叶、飘带和有动作关联的道具。与主体相关的关键部位另标 critical。',
    '汽车整车必须标为 automobile。两端保险杠、轮胎、后视镜和实际轮廓都要计入。地面阴影、倒影和无关背景可以去除。',
    'summary 只写给用户看的简短依据，指出保留的主体、舍弃位置、触边或无法裁剪的原因。',
  ].join('\n'),
  plan: '先选可保全主体、留白均衡且保留原图最多的窗口。主体在原图已断开、没有安全窗口，或无法判断时，提交 no-crop 并描述依据。此轮不提交 edges。',
  edges: [
    '附件 1 是原图，后续每个附件依次对应下列 ID 和原图像素范围。',
    'discard- 开头的条带是将被裁掉的全部像素。发现任何主体或关键部位就标 contains-subject，纯背景才能标 clear。',
    'original- 开头的条带用于检查原图最外侧边界，只有主体轮廓在原始最外边断开才标 contains-subject，靠近边但完整可见标 clear。',
    '不确定标 unknown，给出部位。必须返回每个 ID 恰好一次。确认同一个窗口，或用 no-crop 表示发现冲突。可以更新主体框补足遗漏。',
  ],
} as const

/** Current bundle distinguishes original truncation from an intact subject that needs more background. */
export const cropTestPrompts = {
  version: 'crop-test-source-pixels-v2',
  observations: legacyCropTestPrompts.observations,
  plan: '先选完整保留每个主体、留白均衡且尽量保留原图的窗口。无法提交时用 no-crop，在 summary 分别说明「主体在原图断开」「主体完整但没有安全窗口」或「证据不足」。此轮不提交 edges。',
  edges: [
    ...legacyCropTestPrompts.edges,
    '更新主体框时，每项的四个坐标只放在 subjectRegions[].rect 内，使用 {x,y,width,height}，不要和 name、role 写在同一层。',
    '检查最外侧的已知轮廓时区分两条线：原图外框处断开意味着缺少原始证据，建议更换完整原图；仅在拟裁剪边缘被切到而原图仍完整时，才考虑调整裁剪或补背景。',
  ],
} as const
