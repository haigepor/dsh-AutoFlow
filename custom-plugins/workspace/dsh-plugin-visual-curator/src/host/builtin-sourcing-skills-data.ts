/** Curated sourcing templates and customer-rated samples with public image links. */
import type { SourcingCriteria, SourcingSkill } from '../shared/sourcing.ts'

type Definition = { id: string; criteria: SourcingCriteria; samples: (SourcingSkill['samples'][number] & { sha256: string; sourceUrl: string; mime: 'image/jpeg' })[] }

/** Warm human life template with S/A ratings and public source URLs. */
export const curatedBuiltinSourcingSkillDefinitions: readonly Definition[] = [
  {
    "id": "warm-human-life",
    "criteria": {
      "name": "温暖人文生活",
      "markdown": "P1–P9 为用户指定 A 级锚点。P4（791824）是灰沙发上父母举起穿黄衣婴儿，原批处理把婴儿识别为小狗，已由主模型目视纠正。P5（793876）室内单腿平衡定式，手握脚与支撑脚构成动作证据；P6（753605）向日葵小径背影；P8（879096）游乐区面向镜头的拥抱合照，三者均是正例。P2（793516）优先作为上方扩展的潜力图：延续街巷上方环境，保留跨步、双臂与地面长影。P7 落叶车与补充 A 801165 的背景偏忙，可保留题材偏好但不得自动判为锁屏直出通过。可延续灰墙、天空或景深背景；不得补造脸、手、人物或接触关系。\n\n以 9:16 竖屏实际裁框判断。上方 1/4–1/3 优先保留天空、墙面、虚化背景或平缓渐变，避免主体关键部分与时钟重叠。现有 ready 是预览构图初筛，不等于最终像素验收通过。\n\n分开输出「直出候选」与「裁扩潜力」：直出候选须在裁框内保全关键主体、动作与必要环境；裁扩潜力须说明裁框、扩展方向、可延续背景及必须保留的内容。仅扩展低语义背景，不补造主体。背景不足且无法保全主体时拒绝。原图清晰度、最终扩图接缝与时钟覆盖需再次审核。\n\n出现女性时逐项审核：R1 遮盖肩部；R2 下装及膝或更长；R3 遮盖腹部；R4 避免暴露性服饰。无法看清时标为待核验，不凭遮挡推定通过。裁剪、扩图潜力不能豁免 R1–R4，不能通过改造身体或衣着制造通过证据。\n\n真实摄影类排除版权明确标记为 AI-generated 的图，以及合成 CGI、3D 渲染。视觉来源 uncertain 时转待核验，不视为已确认真实或已确认 AI；版权来源名称也不能单独证明画面真实。\n\n客户 S/A 评级与本次偏好匹配、时钟区、裁扩可行性和合规判断分别保存。全为正例，未提供经用户确认的反例，不凭空制造反例结论。",
      "composition": "人物与情境共同成立，手脚接触、视线关系和动作方向可读。优先中下部主体与上部留白；全身并非必需，但不能截断解释动作的手、脚、托举处或拥抱关系。9:16 裁框可保留必要道路、沙发、花丛与舟桨。",
      "subject": "人物在可辨认的生活场景中做具体动作，或与他人建立可见互动：亲子托举、拥抱、交谈、玩耍、划船、散步与扶帽。独处、背影、定式动作、面向镜头均可；不把是否摆拍或是否露正脸作为一票否决。",
      "negatives": "只有表情没有动作或情境依据的普通头像；严重磨皮、时尚广告导向、关键肢体切断、背景遮挡互动；明确 AI-generated、CGI 和3D。不要误拒合照、背影、瑜伽定式或看镜头。",
      "lighting": "自然窗光、柔和户外光或暖色侧逆光；面部、手势和衣着仍可辨。逆光与背影可以成立，不要求每张都有金色夕阳。",
      "color": "自然肤色与季节性环境色，暖意来自光线和互动；允许清蓝湖面、灰墙、黄色花田等不同配色，避免统一套橙色滤镜。",
      "queries": ["child playing autumn leaves", "parent child playful moment", "family canoe lake adventure", "walking flower field back view", "child playing garden", "environmental portrait everyday life", "natural light family embrace", "candid family outdoor lifestyle"]
    },
    "samples": [
      {
        "imageId": "builtin-sample:3fb714e64d3411c1ca8dc7c77ed9b9b6d2a632d5780c5b03bec41fe39e1c2a93",
        "name": "919543_湖面划独木舟的亲子户外休闲.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "3fb714e64d3411c1ca8dc7c77ed9b9b6d2a632d5780c5b03bec41fe39e1c2a93",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/09/24/0415383713.jpg"
      },
      {
        "imageId": "builtin-sample:08749ea975e50777e00d988faac0e48252758c93c79826de6d3c924fef4cc5d4",
        "name": "881641_台阶上的轮滑休憩.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "08749ea975e50777e00d988faac0e48252758c93c79826de6d3c924fef4cc5d4",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/28/1013547799.jpg"
      },
      {
        "imageId": "builtin-sample:24c53ffd580512d30ce996c0260f0343a22b5e9afb8f476a8d4d8a8490cf5b95",
        "name": "871652_儿童踩水嬉戏.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "24c53ffd580512d30ce996c0260f0343a22b5e9afb8f476a8d4d8a8490cf5b95",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/06/01/1139104696.jpg"
      },
      {
        "imageId": "builtin-sample:440d85cfe87ca423901ddc054321788f0180e99dfc7d36ad1224a02af744f49e",
        "name": "830093_草地母女相拥赤脚亲子互动.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "440d85cfe87ca423901ddc054321788f0180e99dfc7d36ad1224a02af744f49e",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/06/22/1124489964.jpg"
      },
      {
        "imageId": "builtin-sample:eeb8aacec792f78fffc70b73d5d138e136ae4f0638811fb27dab7ec86a888bf1",
        "name": "697562_仰拍蓝天白云下穿灰色系带风衣的男子.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "eeb8aacec792f78fffc70b73d5d138e136ae4f0638811fb27dab7ec86a888bf1",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/02/11/1121427151.jpg"
      },
      {
        "imageId": "builtin-sample:7d25b2e38a40ebe6eb3affb417f4df4b40d5515cb1dfbd875cd8048e9c17924f",
        "name": "709959_秋日草地中大笑的幼儿与飘落红叶.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "7d25b2e38a40ebe6eb3affb417f4df4b40d5515cb1dfbd875cd8048e9c17924f",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/03/02/0305454658.jpg"
      },
      {
        "imageId": "builtin-sample:5114ea3fecec5993813984028998bb620bbbb86b81f0e79eb394f9a6c6ab2261",
        "name": "879571_盛装儿童捧彩罐.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "5114ea3fecec5993813984028998bb620bbbb86b81f0e79eb394f9a6c6ab2261",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/27/1227099019.jpg"
      },
      {
        "imageId": "builtin-sample:671f6b49a2f82c4e7bbd10e0fbeffc0719752e0914348b7d390743034ed01a47",
        "name": "881129_花丛中的人物.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "671f6b49a2f82c4e7bbd10e0fbeffc0719752e0914348b7d390743034ed01a47",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2025/08/14/0652514596.jpg"
      },
      {
        "imageId": "builtin-sample:f6190a94897060820923945e9561c3102bf76fe6a259e9080884c5c9f95c4cb9",
        "name": "902936_湖面橙色独木舟双人举桨自拍欢呼.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "f6190a94897060820923945e9561c3102bf76fe6a259e9080884c5c9f95c4cb9",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/09/21/0342095713.jpg"
      },
      {
        "imageId": "builtin-sample:612462aa4a52ccff17ae0a023e08408793079ebe2cb512a31db3e7200136cc44",
        "name": "918868_孩子在草地上弹小吉他.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "612462aa4a52ccff17ae0a023e08408793079ebe2cb512a31db3e7200136cc44",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/10/08/0920092592.jpg"
      },
      {
        "imageId": "builtin-sample:5c6b0d4ea8eaf55098a07e8675cd3c77cd4a4d3f3094780b9b9d95b387b1a308",
        "name": "P1.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "5c6b0d4ea8eaf55098a07e8675cd3c77cd4a4d3f3094780b9b9d95b387b1a308",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/28/1124336825.jpg"
      },
      {
        "imageId": "builtin-sample:a8f2e6f81da218e8c2b9902a768585db230d9626a8234b68e92b15637e92b407",
        "name": "P2.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "a8f2e6f81da218e8c2b9902a768585db230d9626a8234b68e92b15637e92b407",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/26/0240016713.jpg"
      },
      {
        "imageId": "builtin-sample:697ad3da67859dd64175245691c4029f0021d4797529f56572c4d183a8dc0038",
        "name": "P3.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "697ad3da67859dd64175245691c4029f0021d4797529f56572c4d183a8dc0038",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/16/0644051602.jpg"
      },
      {
        "imageId": "builtin-sample:5424af8b4c3046586e96528555d355c699fc704b1edc697f5ac1929bd1611c20",
        "name": "P4.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "5424af8b4c3046586e96528555d355c699fc704b1edc697f5ac1929bd1611c20",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/26/0238592623.jpg"
      },
      {
        "imageId": "builtin-sample:9edbb7a2d123f3e17d08354211b438bee9751f059e4d3c50929482c76f38d992",
        "name": "P5.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "9edbb7a2d123f3e17d08354211b438bee9751f059e4d3c50929482c76f38d992",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/20/0409247090.jpg"
      },
      {
        "imageId": "builtin-sample:253db98b6d2f11d7aa735ee92ea10f004708e0727b93fed195d4d27f806e354a",
        "name": "P6.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "253db98b6d2f11d7aa735ee92ea10f004708e0727b93fed195d4d27f806e354a",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/04/09/0300438192.jpg"
      },
      {
        "imageId": "builtin-sample:04cee1e2691b73b5f1cf3e4c25b4cd1da17f9f00ec4ce022379982ea7fa90113",
        "name": "P7.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "04cee1e2691b73b5f1cf3e4c25b4cd1da17f9f00ec4ce022379982ea7fa90113",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/06/0202306719.jpg"
      },
      {
        "imageId": "builtin-sample:527c24d69107d717275472ecc29366094c03715a2efe1e986b8a1f4195de8295",
        "name": "P8.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "527c24d69107d717275472ecc29366094c03715a2efe1e986b8a1f4195de8295",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/27/1229508534.jpg"
      },
      {
        "imageId": "builtin-sample:61074832739affde3972208f509ef70d8de25510602aa6e4ed82809823e0dccd",
        "name": "P9.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "61074832739affde3972208f509ef70d8de25510602aa6e4ed82809823e0dccd",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/06/02/1137287235.jpg"
      },
      {
        "imageId": "builtin-sample:f9e76fac903eb3c6bb49baaaea8df0eeb753c2abcc9ef12201dc32aeaf4a84b4",
        "name": "801165_草地散步.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "f9e76fac903eb3c6bb49baaaea8df0eeb753c2abcc9ef12201dc32aeaf4a84b4",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/19/1010557192.jpg"
      },
      {
        "imageId": "builtin-sample:406fd15b5113bc747ee5bdc668576db36de34d112a7eb64906183d26ed657d58",
        "name": "737255_车门旁的人像.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "406fd15b5113bc747ee5bdc668576db36de34d112a7eb64906183d26ed657d58",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/03/27/1145104804.jpg"
      }
    ]
  }
]
