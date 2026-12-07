/** Bundled Skill guidance for the batch lead and its two native specialists. */
import * as z from 'zod'

const roleSkill = z.strictObject({ name: z.string().min(1), description: z.string().min(1), content: z.string().min(1) })
/** Complete role text frozen by new batches; older tasks retain the original registered roles. */
export const wallpaperPreparationRoleSkillsSchema = z.strictObject({ lead: roleSkill, crop: roleSkill, expansion: roleSkill })
/** Stage-specific role definitions retained in a preparation task's instruction snapshot. */
export type WallpaperPreparationRoleSkills = z.infer<typeof wallpaperPreparationRoleSkillsSchema>

/** Original roles remain available to tasks accepted without a frozen role snapshot. */
export const wallpaperPreparationRoleSkills = {
  lead: {
    name: 'visual-wallpaper-preparation-lead-v1',
    description: 'Dispatch the active wallpaper preparation step to its native specialist.',
    content: '只处理当前批次消息中给出的 requestId。调用 dispatch_wallpaper_step，把当前步骤交给项目原生子智能体。该回执保存后，本步骤结束。无需预测裁剪结果，也不要另外创建会话。',
  },
  crop: {
    name: 'visual-wallpaper-preparation-crop-v1',
    description: 'Submit original-image observations and localized wallpaper edge evidence.',
    content: '逐项处理当前给出的原图和裁片。观察轮用 observation，边缘轮用 edges。调用 submit_wallpaper_evidence，把 requestId、stage 与对应结构化 proposal 一起提交。按回执修正字段。',
  },
  expansion: {
    name: 'visual-wallpaper-preparation-expansion-v1',
    description: 'Submit original-background observations for a planned wallpaper expansion.',
    content: '依据同一原图和已确认的证据描述背景。用 submit_wallpaper_evidence 提交 expansion 结果。保留已确认的原图实体与坐标；画布位置、蒙版、成品复用和生成由程序负责。',
  },
} as const

/** Roles for new batches keep original-pixel observation separate from layout and generation decisions. */
export const wallpaperPreparationRoleSkillsV2 = {
  lead: {
    name: 'visual-wallpaper-preparation-lead-v2',
    description: 'Dispatch one saved wallpaper preparation request and finish after its evidence receipt.',
    content: '只分派当前 requestId 的阶段，调用 dispatch_wallpaper_step。收到已保存回执后结束本步，不自行观察图片，不推断裁剪是否可行，也不发起下一阶段、质量复审、超分或导出。',
  },
  crop: {
    name: 'visual-wallpaper-preparation-crop-v2',
    description: 'Measure complete visible source subjects and inspect the exact requested source-pixel strips.',
    content: '本轮只记录真实原图像素。observation 先沿每个主角及关键部位的相连结构查完四边，再提交完整原图坐标；edges 只检查列明裁片的实际像素，每条裁片恰好一个结果，id 原样复制给定裁片 ID，不能按实体拆项或自行拼接 ID。轮廓不由安全线或裁剪可行性决定。保留同一实体 ID；发现漏算的末端就扩展同一实体，不能换身份、降为陪衬或缩框来凑布局。名称正确不等于坐标正确，提交前将四边投回对应图片核对。无法确认连接或外端时保留 uncertain/unknown。解释写进已有 evidence、part 或 summary，不附加新字段；描述只保留影响身份、可见范围、遮挡和相互关系的事实。用 submit_wallpaper_evidence 提交当前 requestId、stage 和 proposal；收到回执后结束本步。',
  },
  expansion: {
    name: 'visual-wallpaper-preparation-expansion-v2',
    description: 'Describe only the background continuation around confirmed source subjects.',
    content: '沿用当前 requestId 给定的原图实体、四边证据和相互关系；本轮不重新识别或修改主体框。只观察背景的环境、光线、色调、材质、透视及跨越原图边界的结构走向。说明写入已有 summary，backgroundBrief 只包含工具列出的环境字段，不追加旁注字段。用 submit_wallpaper_evidence 提交 expansion；裁剪、统一摆位、蒙版、历史成品匹配和订阅生图由程序执行。不得要求改姿势、补造主体部位或添加重复主体；收到回执后结束本步，不继续复审、超分或导出。',
  },
} as const satisfies WallpaperPreparationRoleSkills

/** Category-aware composition guidance is frozen only by newly admitted original-image tasks. */
export const wallpaperCategoryCompositionSkill = {
  name: 'visual-wallpaper-category-composition-v1',
  description: 'Keep vehicles inside the full safe area and compose other subjects at a natural size below the strict top line.',
  content: [
    '先区分原图事实、构图建议和成品检查。原图实体、完整可见轮廓、遮挡、连接物及边缘证据独立记录，不因安全线缩框、换身份或降为陪衬。未确认或原图真实截断继续阻断，不补造部位。',
    '汽车按原图冻结的 automobile 类别执行四边硬安全区：全部可见车身、保险杠、车轮、后视镜等100%位于区内。其他主体及其关键部位只将顶部作为硬安全线；左右与底部安全线是构图参考，可越出，但全部原图可见内容仍须留在真实成品画布中。非车越出参考线不等于裁断，也不以97%安全区覆盖率否决。',
    '非车优先自然大小、清楚可辨和构图平衡，尤其真人的面部、姿态、手势不能因四边留白而缩小到难辨。按原图焦点、原有取景、主体与环境的比例选择大小；保留有意义的呼吸空间，不追求机械填满。背景花束、窗框、桌面和承托物可进入顶部背景区，不随意升级为主角。',
    '有 composition 字段的规划请求，用 fillRatio 表达整组在顶部以下可用画布中的建议线性占用比例，并用 reason 简述本图的视觉理由；这不是保留率、分割分数或验收阈值。不能为制造大框而扩大实体测量。Host按完整轮廓、汽车限制、顶部和画布边界裁定实际统一比例。',
    '共同主角、关键部位与连接物复用同一等比变换，保持原有相对比例、位置、接触点和外观；混合人物与汽车时汽车仍严格入区，不单独拉伸或移动人物、脚掌、杯底等。',
    '扩图复用已确认原图、轮廓证据、变换和目标位置，不重新识别后覆盖范围，不擅自缩小、放大、漂移或重绘主角外观。新增内容限必要背景，核对接缝、重复纹理、重复主体、结构和原有身份。实际像素、规划与原图分别对照；接口成功和框合法均不代表合格。预览任务保存真实回执后停止，不继续复审、超分或导出。',
  ].join('\n'),
} as const

/** Current composition keeps readable subjects above a bounded bottom preference without making it an acceptance edge. */
export const wallpaperBottomBalancedCompositionSkill = {
  ...wallpaperCategoryCompositionSkill,
  name: 'visual-wallpaper-category-composition-v2',
  description: 'Keep natural subject size while lifting the group and preserving bottom breathing space.',
  content: `${wallpaperCategoryCompositionSkill.content}\n底部不能因为放宽安全参考线而被当作无限可用空间。自动布局以safe底边加bottomOverflow作为有限外伸的构图目标，给真实画布底部留下明显呼吸空间；脚掌、尾尖、杯底不要压在画面最下沿。优先把整组上移，保留已获得的自然主体大小；顶部空间不足时才小幅调整统一比例，不退回过小的主体。原图有意出画的取景仍优先保留，不能为满足底部偏好制造新的裁断。这个底部目标属于布局偏好，实际检查仍区分顶部/画布硬边界与轻微构图偏差。扩图直接沿用新定位，不再把整组向下移动。`,
} as const

/** Initial selection freezes one visual focal unit before any protected-outline or safety measurement. */
export const wallpaperFocalSubjectCompositionSkill = {
  name: 'visual-wallpaper-focal-subject-v1',
  description: 'Choose one dominant subject or natural subject group, then preserve its complete visible structure through crop and expansion.',
  content: [
    '首次规划先确认唯一最高权重的视觉焦点单元，再量主体与安全区。这个单元可是一件主体，也可是主题与关系明确、缺一不可的自然主角组合，例如并列情侣、人物与宠物、并排展示的毛绒玩偶/角色摆件与同主题饮品甜点，或紧邻展示的双支口红。不要仅因饮品杯更高就把身旁同等清晰、同台面并列的角色玩偶降为supporting；也不要把后景花瓶、托盘、散落果粒、花瓣或桌布薄纱一并列成共同主角。',
    '按真实叙事、视觉显著性、清晰度、色彩重心和空间关系判断，不能只按最大面积、居中或是否容易入区选角。彩妆示例中，两支靠近且醒目的口红可组成唯一主角，周边粉底瓶、粉饼、粉盒、刷具和眼影盘只是搭配；这是选角方法，不是把所有图片都识别成口红。',
    'focalSubject只返回一个对象，name命名主角或主角组合，entityIds恰好列出全部primary的稳定ID，reason用一句像素依据说明焦点。其余独立物件为supporting，不因自身原图出画而阻断主角，也不要求进入主体安全区；不为陪衬测layoutFocus或精细四边。不能把独立陪衬改成critical-part绕过选角。',
    'critical-part仅限独立承担动作或手势的关键连接物（如舞者长绸带、琴弓、牵引绳、表达手势），不得把插在杯中的吸管、杯口奶油水果或系在杯身/玩偶上的蝴蝶结拆成独立critical-part——这些属于所属primary的固有结构，应直接包含在杯子或玩偶自身的primary完整框内。选中的真人仍是完整可见人身，不把身体降为背景、只保护脸；汽车的全部可见结构与既有四边100%要求不变。明确的一对人或有共同动作/角色搭配的组合不能任意丢掉其中一位。',
    'rect只给保守完整的初步可见范围，不做精细端点测量或sourceExtrema。后续独立裁片必须核完每个所选主体和关键部位的四边，再由Host定比例和位置；未知、主角原图真实截断仍阻断。风景和抽象没有独立实体时保留相应mode，不编造物体。焦点本身无法判断时报告uncertain，不把所有物件设为primary。',
    '裁剪、扩图及后续检查沿用已确认的focalSubject、角色、轮廓和统一变换，不重新选角，不因构图难而改角色。subject、priorities和editPrompt围绕已选焦点，保持陪衬自然的布景关系。不要输出候选排名或长篇逐物论证。',
    wallpaperBottomBalancedCompositionSkill.content,
  ].join('\n'),
} as const

/** Focal weight governs layout; supporting objects retain their observed structure and frame contacts. */
export const wallpaperFocalContextCompositionSkill = {
  ...wallpaperFocalSubjectCompositionSkill,
  name: 'visual-wallpaper-focal-subject-v2',
  description: 'Prioritize one focal unit while retaining coherent supporting objects at moved source boundaries.',
  content: `${wallpaperFocalSubjectCompositionSkill.content}\n陪衬不进入主角安全区核验，但仍记录简短的粗范围、sourceEdges及sourceIntent的真实取景、可见性和遮挡关系；例如后方瓶顶出原图上沿要如实记top/frame-cropped，不能因不是主角就省略。无需精量陪衬四边、逐物排名或论证其为什么不是主角。Host会区分原断口仍在成品外框、已移入画面内部和正常遮挡。内部断口在允许生成修复时须与可见物体自然连续，瓶盖与瓶颈、刷柄与刷毛、盘框与盘面保持合理连接、材质和透视；这不授权重绘健康主角，也不声称还原未拍到的真实部分。`,
} as const

/** Expansion keeps supporting topology independently from the focal safe-area priority. */
export const wallpaperSupportingStructureSkill = {
  name: 'visual-wallpaper-supporting-structure-v1',
  description: 'Continue confirmed interior frame cuts without changing focal subjects or completing normal occlusions.',
  content: '主角权重不等于允许破坏陪衬结构。仅处理Host列出的内部原图断口：依据已见轮廓、轴线、材质和透视形成合理连续的外形，不能以平切面、悬空盖顶、重复零件或背景涂抹代替连接。只在蒙版开放区与必要邻接处生成，不移动或重绘主角及健康物件。仍在成品外框的原有裁切可自然出画，正常遮挡不补隐藏部分；没有足够可见依据时保留待确认，不靠缩小主角或重排场景解决。新增部分属于生成补全，不宣称恢复原图真实像素。',
} as const

/** New source observers retain the full outline while layout applies category-specific limits. */
export const wallpaperPreparationCropSkillV3 = {
  ...wallpaperPreparationRoleSkillsV2.crop,
  name: 'visual-wallpaper-preparation-crop-v3',
  content: `${wallpaperPreparationRoleSkillsV2.crop.content}\n本阶段不选主体大小。非汽车左右、底部可越出构图参考线，不得因此报原图缺失或缩小测量框；完整主体仍须由后续布局留在真实画布内，顶部严格。汽车四边安全要求不变。`,
} as const

/** New background observations stay local to the editable exterior and cannot restyle protected subjects. */
export const wallpaperPreparationExpansionSkillV3 = {
  name: 'visual-wallpaper-preparation-expansion-v3',
  description: 'Describe the editable exterior background without restyling existing pixels or changing placement.',
  content: '本轮 stage 固定为 expansion。沿用给定原图、实体、轮廓证据和摆位，不重新识别主体或测框。只观察画框边界处需要向外延续的背景；不把主体外观、毛色、表情、材质或光照写成重绘要求，不请求整图调色、美化或重打光。backgroundBrief 恰好包含 version="background-only-v1"、setting、light、palette、texture、perspective 六个字段；后五项各用一句简洁描述，约 80 字以内，只陈述有像素依据的背景环境、入射光方向、背景颜色、材质和透视。局部接缝线索写入已有 summary；proposal 仅包含 backgroundBrief 和 summary，不嵌套第二层 backgroundBrief，不添加 uncertainties、settingNote、backgroundOnly 或其他字段。用 submit_wallpaper_evidence 提交当前 requestId，收到保存回执即结束。程序把这些观察限定到透明背景区，只向订阅生图提供已摆位主画布和对应蒙版；不发起复审、超分或导出，也不宣告生成成品合格。',
} as const

/** Independent final-image acceptance checks material defects without restarting source planning. */
export const wallpaperUsableReviewSkillV1 = {
  name: 'visual-wallpaper-usable-review-v1',
  description: 'Review the saved final wallpaper against the original and report only visible defects that affect use.',
  content: [
    '独立复审实际成品并与原图对照；复用已冻结entityId，不重做规划。汽车四边100%入安全区；非汽车顶部严格避开时间区，左右与底部仅为构图参考，轻微越出参考线不退回，完整留在真实画布即可。',
    '先抵消整体等比缩放与平移，再比对外观、身份、连接结构与关系。只拦截真正影响使用的major缺陷：明显接缝/贴片、重复主体、主体变形或身份改变、新增裁断、顶部或汽车硬越界。轻微纹理/光影差异、背景自然延续及细微构图偏差记minor或不记，不因吹毛求疵反复打回。',
    '确认像素后简洁提交结构化结论，避免冗长验算。仅在关键结论确无可见依据时填unknown并说明具体部位。',
  ].join('\n'),
} as const

/** New reviews bind all measured output coordinates to the actual final image, independently of reference positions. */
export const wallpaperUsableReviewSkillV2 = {
  ...wallpaperUsableReviewSkillV1,
  name: 'visual-wallpaper-usable-review-v2',
  content: `${wallpaperUsableReviewSkillV1.content}\nactualLayout与outputRect只使用第一张actual-wallpaper的完整画布归一化坐标(0..1)；wallpaper-original仅用于身份、外观和原图测量对照，不能把原图坐标填到output或actualLayout。`,
} as const

/** Source and output sizes use visible pixels independently from conservative protection bounds. */
export const wallpaperSourceSizeReviewSkill = {
  name: 'visual-wallpaper-source-size-v1',
  description: 'Measure visible source and output bodies in the existing review before comparing their sizes.',
  content: 'sourceMeasurements只量wallpaper-original原图，actualLayout只量actual-wallpaper成品，严禁把成品坐标直接抄到sourceMeasurements。对每个冻结主角/关键部位量紧贴自身可见像素的矩形，包含自身相连手脚/尾/杯底/茎叶，排除承托盘、后景、阴影、倒影和独立陪衬；正常遮挡只量可见部分。快速准确估量后直接提交，不在思考中反复微调小数位。',
} as const

/** New reviews compare tight visible extents without changing frozen protection or layout evidence. */
export const wallpaperUsableReviewSkill = {
  ...wallpaperUsableReviewSkillV2,
  name: 'visual-wallpaper-usable-review-v3',
  content: `${wallpaperUsableReviewSkillV2.content}\n${wallpaperSourceSizeReviewSkill.content}`,
} as const

/** Visual correspondence does not require a person's real-world name or invisible anatomy. */
export const wallpaperVisibleIdentitySkill = {
  name: 'visual-wallpaper-visible-identity-v1',
  description: 'Identify the same visible image entity without real-world identification or reconstruction of hidden parts.',
  content: '本任务的“身份”仅指原图与结果中的同一可见实体及其冻结entityId，不要求确认真人姓名、职务或真实身份；没有姓名牌、品牌文字或外部身份资料不是uncertainty，也不需要联网识人。用实际相貌、衣着、姿态、道具及相互关系描述视觉对应，后续复核原样沿用entityId与角色，不重新命名或拆换。正常原有遮挡不等于损伤或画框截断；保留讲台遮住的下半身、手掌包住的奖杯底部及水面遮住的脚部，不猜测其隐藏轮廓、不要求补全。测量和完整性只针对本图真实可见范围；看不清实际可见端点、关键连接或原图截断性质时仍须unknown。',
} as const

/** Independent part measurements retain their own extent instead of absorbing the connected parent. */
export const wallpaperEntityEdgeScopeSkill = {
  name: 'visual-wallpaper-entity-edge-scope-v1',
  description: 'Measure each named entity without merging an independent hand or prop into its connected parent.',
  content: '先按本条entityId和name确定测量对象，再沿指定方向量它的可见末端。人物整体框包含完整可见头部、躯干、手臂、手掌与脚；独立手势实体只从腕部到该手全部可见指尖，人物框仍另行包含同一条手臂和手掌。手掌连着前臂，不等于要把前臂或肩膀并入独立手掌框。独立道具只量道具自身从接触处到最外可见末端，不把持握的人、手掌或承托物并入。整只动物和杯具等整体实体仍包括自身相连的耳尾脚掌、杯梗、透明杯底、插入杯中的吸管、奶油顶和蝴蝶结等固有装饰，但必须严格排除下方的独立托盘、餐盘、瓷碟、杯垫、桌布、底座，以及后景花瓶、花束或相邻/堆叠的其他独立实体（其他entityId）；遇到并排或上下叠放的同类主体时，只量当前指定entityId这一件自身的边缘。若吸管下端没入液体、冰块或奶油，或局部被正常遮挡，本侧只量最后清晰可见的入液/入奶油/接触像素并记为measured，不得因液面或遮挡物内部的隐藏末端不可见而填unknown。相连关系用于核对归属，不自动合并不同entityId；部位范围一经确认便沿用，不为每条边重新解释。clear只说明指定实体在裁线外没有可见像素；实际归属或腕部连接仍不可辨时保留unknown，不靠猜测放行。',
} as const
