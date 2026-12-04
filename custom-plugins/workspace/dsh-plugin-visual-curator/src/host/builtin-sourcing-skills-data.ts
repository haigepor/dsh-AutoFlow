/** Curated sourcing templates and customer-rated samples with public image links. */
import type { SourcingCriteria, SourcingSkill } from '../shared/sourcing.ts'

type Definition = { id: string; criteria: SourcingCriteria; samples: (SourcingSkill['samples'][number] & { sha256: string; sourceUrl: string; mime: 'image/jpeg' })[] }

/** Warm human life template with S/A ratings and public source URLs. */
export const curatedBuiltinSourcingSkillDefinitions: readonly Definition[] = [
  {
    "id": "warm-human-life",
    "criteria": {
      "name": "温暖人文生活",
      "markdown": "以自然彩色的生活方式摄影和环境人像为主，呈现真实人物在可读日常情境中的自然、温暖、松弛或安静状态。画面须达到生活方式编辑摄影的审美完成度：人物状态真实，光线舒适可读，环境层次与日常细节共同传递亲近感；不能因出现人物、咖啡馆、骑行或户外题材就通过。优先选择温暖陪伴（亲子、长辈、伴侣、人与宠物）、居家慢生活与手作工作（备餐、阅读饮茶、花艺咖啡馆）、户外自然与松弛旅行（草地、湖面、花田、徒步运动、车窗停留）及有日常状态感的都市漫步；覆盖多年龄、多季节与多环境，允许独处、背影、侧脸、放松姿态与看镜头，不要求每张微笑、多人互动或强烈动作。\n\n冷静的都市环境肖像与轻造型人像仅作为低优先级支线少量保留，仍须具备舒适可读的光线、自然环境层次与明确生活温度，不应占主导；只有题材相近、偏冷或温度较弱的候选不通过；缺乏生活情境与情绪温度、仅靠摆拍姿势或冷峻酷感支撑的街头造型人像与纯时尚广告应判风格不符。画面优先自然彩色；纯黑白摄影降级处理，仅当真实生活瞬间或亲近情感极强时才可接受，偏冷峻、高反差、缺少生活线索的黑白街头摆拍不通过。\n\n拒绝欠曝死黑的逆光剪影、人物细节难读的阴暗室内背影、以冷灰玻璃金属空间为主而人物缩在边角的空旷室内、夜间刺眼灯箱或导览牌主导的游客随手拍，以及缺少自然生活瞬间的科技产品、VR或商业摆拍图库照。背影或独处本身不构成拒绝理由，须依据人物可读性、光线与生活温度判断。\n\n人物的头部与躯干应足以辨认其主体身份，动作、手势或环境关系可读。完整背影、侧身、半身环境人像均可。若树叶、花朵或道具占据主体，人物被原图边缘截成角落里的手、膝或局部肢体，且头部、躯干不可辨，应判风格不符；不能把捡叶动作或可扩背景当作通过依据。不得以扩图补造缺失人物、脸、手、衣着或接触关系。\n\n以9:16竖屏实际裁框判断，上方1/4–1/3优先保留平静的天空、墙面、树荫、虚化背景或渐变，避免时钟遮挡关键人物。直出候选须保全主体、动作与必要环境；横图或背景不足的图片可评为裁扩潜力，须明确裁框、扩展方向、可延续背景及必须保留内容。只延伸低语义背景，无法保全主体则拒绝。预览构图初筛不等于最终清晰度、接缝和时钟覆盖验收。\n\n出现女性时逐项审核：R1遮盖肩部；R2下装及膝或更长；R3遮盖腹部；R4避免暴露性服饰。无法看清或被桌面、船体等物体遮挡时待核验，不凭遮挡或情境推定通过；裁扩潜力不豁免R1–R4。\n\nUnsplash预览水印允许通过，最终下载原图时再检查；不能仅凭预览水印判风格不符。明确AI-generated、CGI、3D渲染不属于真实摄影；来源或视觉证据不确定时待核验，不把来源名称单独当作真实证明。\n\n样例用于题材与审美偏好对照，其中少量都市造型样图仅代表低优先级可接受支线；样例等级不替代本次衣着、风格、时钟区与裁扩判断。既有P1–P9为A级参考，新增参考的S/A为工作分级，可由用户调整。样例涵盖多季节、多光色，搜索不应集中于枫叶或秋季。",
      "composition": "环境人像为主，中景、半身或全身均可，人物头部与躯干足以辨认主体，手势、视线或生活状态清楚。重心偏中下部，上方1/4–1/3优先留出低干扰空间承接时钟；保留关键肢体、托举、拥抱与工具关系。拒绝叶片或道具主导、人物只剩角落局部肢体的构图。 人物是可读的情绪与生活主体，不能以冷空建筑空间、刺眼灯箱或导览牌为视觉主角；裁扩可行性不替代摄影审美。",
      "subject": "优先全年龄人物的真实生活与温暖环境人像：亲子陪伴、长辈散步、阅读饮茶、居家烹饪、店铺手作、儿童玩耍骑车、花田园艺、湖面户外与车窗旅行；允许独处、背影、侧脸、放松姿态与看镜头。冷静的都市漫步与轻造型人像仅作低优先级支线少量接受，须有舒适可读光线与明确生活温度，只有题材相近或偏冷低温度的候选不通过，不得取代主流生活日常。",
      "negatives": "没有可辨认人物主体的叶片或道具特写；人物被裁成角落手膝碎片；关键肢体或互动关系截断；缺乏生活情境与温度的冷峻街头摆拍、纯造型人像或时尚广告；冷峻高反差、缺少生活线索的纯黑白街头摆拍；欠曝死黑逆光剪影；阴暗压抑低温度室内背影；冷灰空旷玻璃金属空间与边角微小人物；夜间刺眼灯箱、导览牌或荧光灯主导的游客随手拍；缺少自然生活瞬间的商业科技、VR与摆拍图库照；严重磨皮、明确AI-generated、CGI、3D。不笼统排除有生活感的城市环境人像、独处、背影、看镜头或Unsplash预览水印。",
      "lighting": "自然窗光、柔和日光、城市散射光或侧逆光，人物姿态、手势、衣着与生活细节清楚，明暗层次舒适可读。允许阴天、室内、蓝天及有层次的柔和暗部，不要求金色夕阳或统一高明度；拒绝欠曝死黑、人物成为不可读剪影、阴暗压抑低温度氛围与刺眼灯箱主导的照明。",
      "color": "优先自然彩色摄影，保留真实肤色与跨季节环境色（暖木、米白、灰墙、绿荫、花田、湖蓝、天蓝与雪山均可），暖意可来自人物状态、陪伴或光线，不依赖统一暖色滤镜或秋叶。纯黑白降级处理，仅生活瞬间与情感极强时才接受。 冷灰玻璃金属色或霓虹灯箱主导且缺少人物情绪温度的候选不通过；综合色温不替代人物细节与光线可读性。",
      "queries": [
        "sunlit candid family lifestyle portrait warm natural light",
        "parent child warm family embrace",
        "senior couple walking park portrait",
        "woman cooking home kitchen natural light",
        "florist barista artisan working shop",
        "child riding bicycle running park",
        "woman flower field garden portrait",
        "train window travel portrait sunlight",
        "hiker mountain trail nature lifestyle",
        "woman drinking coffee warm sunlit cafe portrait",
        "urban street lifestyle portrait walking",
        "people everyday life candid portrait"
      ]
    },
    "samples": [
      {
        "imageId": "builtin-sample:b211695d05858691b1a9151c87640d4eafac64b39698ea44b67ca5a718cf0597",
        "name": "公园草地互相搀扶散步的老年伴侣.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "b211695d05858691b1a9151c87640d4eafac64b39698ea44b67ca5a718cf0597",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/04/0133259052.jpg"
      },
      {
        "imageId": "builtin-sample:72f1ab5c7f33ff4e502da75e80d45ba66982efaee7c0141fd53d90910a7b5a3e",
        "name": "明亮厨房切蔬果的居家女子.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "72f1ab5c7f33ff4e502da75e80d45ba66982efaee7c0141fd53d90910a7b5a3e",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/01/22/1213547416.jpg"
      },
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
        "imageId": "builtin-sample:83be08f1f90455a0838bc426ac7b75a5bf6bbde45d100216fcc224d50538cd8d",
        "name": "窗边沙发捧热饮微笑的女子.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "83be08f1f90455a0838bc426ac7b75a5bf6bbde45d100216fcc224d50538cd8d",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/18/0321267071.jpg"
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
        "imageId": "builtin-sample:70be93914046708c79162b7e599d7d98536d9b252c9b4c351c55358a098233f1",
        "name": "花店围裙整理白菊的花艺师.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "70be93914046708c79162b7e599d7d98536d9b252c9b4c351c55358a098233f1",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/23/1003335798.jpg"
      },
      {
        "imageId": "builtin-sample:1255a7b7d3b273e8c5a18ffb19c71d8ba70dfb4384695adc6c5e58e6dd2c6eff",
        "name": "火车窗边披肩远眺的旅人.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "1255a7b7d3b273e8c5a18ffb19c71d8ba70dfb4384695adc6c5e58e6dd2c6eff",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/30/1058542414.jpg"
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
        "imageId": "builtin-sample:fd5c632b2649494269067939622693c1727d686c94675fdd20fea4026a072089",
        "name": "城市街巷手提皮包行走的男士.jpg",
        "role": "positive",
        "grade": "S",
        "sha256": "fd5c632b2649494269067939622693c1727d686c94675fdd20fea4026a072089",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/31/1057441243.jpg"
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
        "imageId": "builtin-sample:78ff1707a21da127b22d86529f2e641632b9ab6e6637b9ad5927bd65c812acf9",
        "name": "秋林结伴徒步情侣.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "78ff1707a21da127b22d86529f2e641632b9ab6e6637b9ad5927bd65c812acf9",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/03/25/1222374312.jpg"
      },
      {
        "imageId": "builtin-sample:154c872e8477aa94dfa1c7133402476319ec94f94918d9690bdb5d2c5e8a5e39",
        "name": "草坪赤脚奔跑的幼童.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "154c872e8477aa94dfa1c7133402476319ec94f94918d9690bdb5d2c5e8a5e39",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/03/31/0400398587.jpg"
      },
      {
        "imageId": "builtin-sample:7d0b25a1a64ec4d6b5b1fd14cd4e29bffb09298d81429321366104b5baccdd53",
        "name": "日落山脊远眺山谷的徒步者.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "7d0b25a1a64ec4d6b5b1fd14cd4e29bffb09298d81429321366104b5baccdd53",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/03/15/1102205856.jpg"
      },
      {
        "imageId": "builtin-sample:d1c0e4a391af28399b70c633809e4a145af17d90c5ae146e3c7fd7e69b5b43ed",
        "name": "蓝天格桑花海举花背影.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "d1c0e4a391af28399b70c633809e4a145af17d90c5ae146e3c7fd7e69b5b43ed",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/11/09/0219313422.jpg"
      },
      {
        "imageId": "builtin-sample:00ef43ebb5efe0cdb8563c3e07910ea0acb9dfdd5d85e156fbe94612f3dc3201",
        "name": "深灰建筑墙边随性倚靠的青年.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "00ef43ebb5efe0cdb8563c3e07910ea0acb9dfdd5d85e156fbe94612f3dc3201",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/06/10/0146458300.jpg"
      },
      {
        "imageId": "builtin-sample:42c3b52aa1d9061cca3a00c53cc2565871942da0841c54e7f1cbb5a9ad172c14",
        "name": "林间伸手挂爱心卡片的小女孩背影.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "42c3b52aa1d9061cca3a00c53cc2565871942da0841c54e7f1cbb5a9ad172c14",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/10/16/1248337652.jpg"
      },
      {
        "imageId": "builtin-sample:51336c9aab46c1d71309625574c1a760c519faf3c02d0de49686f17103ea6244",
        "name": "金色草地提编织包散步的女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "51336c9aab46c1d71309625574c1a760c519faf3c02d0de49686f17103ea6244",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/31/1103033848.jpg"
      },
      {
        "imageId": "builtin-sample:daf95ff11b4c3fbd23d5dda8e21bd2c5bdec05045b1a8750fd16222a2fda1998",
        "name": "雪山木桩小憩仰望的登山女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "daf95ff11b4c3fbd23d5dda8e21bd2c5bdec05045b1a8750fd16222a2fda1998",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/09/21/1231246989.jpg"
      },
      {
        "imageId": "builtin-sample:c423a2f723dae367da66276ce0f1446f52cba9a8815f4b476d8125d84364a0bb",
        "name": "客厅阳光地板戴耳机冥想的女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "c423a2f723dae367da66276ce0f1446f52cba9a8815f4b476d8125d84364a0bb",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2025/05/08/0404066115.jpg"
      },
      {
        "imageId": "builtin-sample:c223bf74e86d8e74ac0c250fab18080dd6e4311bed92e4b19f8d3047a7da3787",
        "name": "绿荫前手握薰衣草的贝雷帽女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "c223bf74e86d8e74ac0c250fab18080dd6e4311bed92e4b19f8d3047a7da3787",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/18/0320123010.jpg"
      },
      {
        "imageId": "builtin-sample:858c6da9156ddcd9bf5aa0172698e8dbb6f36be8975289c14f90e82e24a70637",
        "name": "窗边毛毯低头读绘本的幼童.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "858c6da9156ddcd9bf5aa0172698e8dbb6f36be8975289c14f90e82e24a70637",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2025/04/23/1248493801.jpeg"
      },
      {
        "imageId": "builtin-sample:7dea770c66bfaede195c24a137666dd69a723cd725847606083c0a4e6b1a1331",
        "name": "咖啡馆端玻璃罩甜点的店员.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "7dea770c66bfaede195c24a137666dd69a723cd725847606083c0a4e6b1a1331",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/06/09/0524209505.jpg"
      },
      {
        "imageId": "builtin-sample:b5887b5cfe0ca07ad24f7b63ace05b9414eb18366bb0dd9fbcb7170c20505240",
        "name": "工业风采光空间穿棕色西装的女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "b5887b5cfe0ca07ad24f7b63ace05b9414eb18366bb0dd9fbcb7170c20505240",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/31/1105518458.jpg"
      },
      {
        "imageId": "builtin-sample:1ca91cf853fba270f0ca4245a62116ac427ef2e8504fe2d79505aba3ce94898c",
        "name": "棕榈步道围巾微笑的老年绅士.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "1ca91cf853fba270f0ca4245a62116ac427ef2e8504fe2d79505aba3ce94898c",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/10/16/0620497708.jpg"
      },
      {
        "imageId": "builtin-sample:0b856195ac3d22275acbad18e7a75b6e5709e663e9763887965c300089e39d4d",
        "name": "现代社区步道穿蓝西装漫步的女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "0b856195ac3d22275acbad18e7a75b6e5709e663e9763887965c300089e39d4d",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/10/16/0132501419.jpg"
      },
      {
        "imageId": "builtin-sample:097802eab5f16ca55a24a89f1eab5012308cef813fbdd90258395d7870206312",
        "name": "林荫小路戴头盔骑单车的男孩.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "097802eab5f16ca55a24a89f1eab5012308cef813fbdd90258395d7870206312",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/09/24/0417499668.jpg"
      },
      {
        "imageId": "builtin-sample:6be4af3f2c2b4db6c822e3889df35aa183dd9875fb8121f7b2c0b54d12cc9f5b",
        "name": "木质咖啡馆喝咖啡看书的复古女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "6be4af3f2c2b4db6c822e3889df35aa183dd9875fb8121f7b2c0b54d12cc9f5b",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/31/1058571148.jpg"
      },
      {
        "imageId": "builtin-sample:5d091e22f52c1a8c9b2e03d6542eb46357b845f883a171b845c1cd7ba2cc0304",
        "name": "城市街角手持咖啡的通勤女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "5d091e22f52c1a8c9b2e03d6542eb46357b845f883a171b845c1cd7ba2cc0304",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/31/1106452374.jpg"
      },
      {
        "imageId": "builtin-sample:8df27e62e4e05c547e0b113207a79a2ffd6b6b64d65443f98bbf85d24f16fb96",
        "name": "公园大树长椅读书的红发女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "8df27e62e4e05c547e0b113207a79a2ffd6b6b64d65443f98bbf85d24f16fb96",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/11/03/1030024152.jpg"
      },
      {
        "imageId": "builtin-sample:e6257356e44f9baec75b81cc3f6e80c8124609ae868b457602c3227b4e3a6e73",
        "name": "花园戴白帽打理盆栽的长辈.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "e6257356e44f9baec75b81cc3f6e80c8124609ae868b457602c3227b4e3a6e73",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/18/0842188769.jpg"
      },
      {
        "imageId": "builtin-sample:a30a206e8b4cb1b712523a84d1b5af58e1976d5c74f82ba36bb7a042540b6e57",
        "name": "车库光影中坐于复古摩托的男士.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "a30a206e8b4cb1b712523a84d1b5af58e1976d5c74f82ba36bb7a042540b6e57",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/08/13/0124256970.jpg"
      },
      {
        "imageId": "builtin-sample:ea4ff3b39e19300a9a26437c112ccc2bebf4aaa830a885882e015dfed852764f",
        "name": "玻璃阳台旁倚栏沉思的眼镜女子.jpg",
        "role": "positive",
        "grade": "A",
        "sha256": "ea4ff3b39e19300a9a26437c112ccc2bebf4aaa830a885882e015dfed852764f",
        "mime": "image/jpeg",
        "sourceUrl": "https://shengbo-xjp.oss-ap-southeast-1.aliyuncs.com/Upload/File/2026/05/24/0349473709.jpg"
      }
    ]
  }
]
