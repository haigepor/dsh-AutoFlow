# 电影海报专项检索与筛选手册

## 1. 为什么不能直接裸搜 `movie poster`

AFP FAR 默认按 `contentCreated desc` 倒序返回，直接搜 `caption="movie poster"` 存在三类已实测失效问题：

1. **新片命名漂移**：`PHOTOS12-PH`（Archives du 7eme Art / Photo12）在 2025–2026 年绝大部分主流院线大片（如 *Jurassic World Rebirth*、*The Fantastic Four: First Steps*、*How to Train Your Dragon*、*Mission: Impossible - The Final Reckoning*、*28 Years Later*、*The Super Mario Galaxy Movie*）说明中写作 **`American poster`** / **`French poster`**，并不包含 `movie` 一词。
2. **新闻现场污染**：直接搜 `movie poster` / `film poster` 排在最前的通常是 `CFOTO-PH`、`NURPHOTO-PH`、`AFP-PH` 的「影院大厅观众走过海报」或「街头抗议者在电影海报上喷漆」新闻图。
3. **老片新传时间倒挂**：`CCL-PH`（Collection ChristopheL）将**图库上传时间**写入 `contentCreated`（例如 2026 年底上传 1977 年老片海报）。若只依赖接口排序而不核对影片实际年份，会把几十年前的老电影混入「最新电影」结果。

---

## 2. 按语种分组的实测检索词矩阵

### A. 适用于 `afp_photo_search_start` 的字面短语（工具会自动包装为 `caption="<query>"`）

| 语种分组 | 推荐字面查询词（直接传 `query`） | 主要来源 | 说明 |
|---|---|---|---|
| **英文原版 (`english`)** | `American poster` | `PHOTOS12-PH` | 2024–2026 好莱坞院线大片主力源，单页近 100% 纯度 |
| **英文原版 (`english`)** | `American movie poster` | `PHOTOS12-PH` | 含 2026 诺兰 *The Odyssey*、*The Devil Wears Prada 2* 等 |
| **英文原版 (`english`)** | `Affiche américaine` | `CCL-PH` | 2026 最新美版/国际院线与流媒体英文海报，需按片名 `(YYYY)` 校验年份 |
| **英文原版 (`english`)** | `British poster` / `Affiche anglaise` | `PHOTOS12-PH` / `CCL-PH` | 英国及英语区影片补充 |
| **法语版 (`french`)** | `French poster` | `PHOTOS12-PH` / `CCL-PH` | 含 2026 *Project Hail Mary*、2025 *Black Bag* 等法版院线海报 |
| **法语版 (`french`)** | `French movie poster` | `PHOTOS12-PH` | 含 2026 *Toy Story 5*、*Moana*、2025 *Wicked: For Good* 等 |
| **法语版 (`french`)** | `Affiche française` | `CCL-PH` | 2026 最新法版海报（覆盖欧洲及亚洲/华语片海外发行版），注意剔除横版条幅 |
| **多语种/国际版 (`multilingual`)** | `Affiche internationale` | `CCL-PH` | 国际通用版/多语种海报 |
| **多语种/国际版 (`multilingual`)** | `Japanese poster` / `Affiche japonaise` | `PHOTOS12-PH` / `CCL-PH` | 日版电影海报 |
| **多语种/国际版 (`multilingual`)** | `Italian poster` / `Affiche italienne` | `PHOTOS12-PH` / `CCL-PH` | 意版电影海报 |
| **多语种/国际版 (`multilingual`)** | `Spanish poster` / `Affiche espagnole` | `PHOTOS12-PH` / `CCL-PH` | 西版电影海报 |
| **多语种/国际版 (`multilingual`)** | `German poster` / `Affiche allemande` | `PHOTOS12-PH` / `CCL-PH` | 德版电影海报 |
| **多语种/国际版 (`multilingual`)** | `Canadian poster` / `Affiche canadienne` | `PHOTOS12-PH` / `CCL-PH` | 加拿大发行版海报 |
| **预告版补充** | `teaser poster` | `PHOTOS12-PH` / `GTYNA-PH` | 极简/先导预告海报，需注意排除新闻现场图 |

### B. 适用于后台 `afp_refresh`（`afp-photo-search.mjs`）的 FAR 布尔源

- `caption="promotion of the film" AND caption="poster"`：`PHOTOS12-PH` 全语种最新电影海报聚合源，实测单页 40/40 命中 2025–2026 独立海报。
- 按语种拆分的独立来源（`english`、`french`、`multilingual`）：分别写入 `sourceMetadata`，确保召回多样且语种可追溯。

---

## 3. 上映年份校验与最新日期优先规则

1. **优先提取真实上映年份**：
   - `PHOTOS12-PH`：优先匹配说明中的 `Year : YYYY` / `Année : YYYY`（例如 `Year: 2026 USA`）；其 UNO 日期前缀通常也与上映年一致（`newsml.afp.com.20260101T000000Z...`）。
   - `CCL-PH`：优先匹配标题或 slug 末尾的 `(YYYY)`，或说明首行片名后的四位年份；**绝不将 `newsml.afp.com.2026xxxx` 上传日期当作影片上映年**。
2. **默认时间窗口**：从最新年份倒序推进（当前年 → 前一年 → 前两年，例如 2026 → 2025 → 2024），超过窗口的老电影在元数据预筛阶段自动剔除；用户明确指定历史年代时再放宽。
3. **同片去重**：`movie-poster` 默认 `maxPerTitle = 1`，避免单部电影的十余张变体海报占满整批额度；若用户明确要同一部片的多语种版本，再按语种各留 1 张。

---

## 4. 语种区分与题材可选筛选

### 语种标签（必须显式区分，不混写）

- `english`：画面与说明为英文原版/美版/英版海报（`American poster`、`American movie poster`、`Affiche américaine`、`British poster` 等）。
- `french`：画面或发行文案为法语版海报（`French poster`、`French movie poster`、`Affiche française`、`LE ... AU CINÉMA` 等）。
- `multilingual`：日/韩/意/西/德/国际版或中法/多语双语版海报（如中文片名 + 法语文案的《镖人》）。
- `other`：其他语种海报。

### 题材边界与可选筛选标签

默认接受以下全部电影题材，并在元数据/视觉结果中保留 `contentType` 供用户按需二次筛选：

| `contentType` | 含义 | 可选筛选示例 |
|---|---|---|
| `theatrical-feature` | 院线剧情/商业/科幻/动作/悬疑长片 | 用户要求「只要院线剧情/商业大片」时仅保留此项 + `animation` |
| `animation` | 动画电影（含 3D/2D 院线动画） | 用户要求「只要动画电影海报」时筛选此项 |
| `documentary` | 纪录片、音乐纪录片 | 用户要求「不要纪录片」时排除此项 |
| `re-release` | 经典重映、加长版、周年纪念放映 | 用户要求「只要全新上映、不要重映版」时排除此项 |
| `streaming` | 明确标有 `NOW STREAMING` 等流媒体首映海报 | 用户要求「只要院线版、不要流媒体」时排除此项 |
| `other` | 其他真实影片宣传海报 | — |

---

## 5. 画幅与视觉硬门槛

1. **竖版优先并硬校验（`frameOrientation=portrait`）**：标准电影海报为竖版（高 > 宽）。自动筛选阶段拒绝横版条幅（`landscape`，如 `512x214` 影院横幅）和方形裁切（`square`）。
2. **纯独立海报（`posterRole=standalone-poster`）**：必须由海报本体铺满画面；拒绝影院大厅路人合影（`in-scene-poster`）、红毯/发布会背板（`event-backdrop`）、普通无版式电影剧照（`movie-still`）以及政治/竞选/演唱会/商业广告海报（`non-movie-poster`）。
3. **片名与预告海报（`titleVisibility`）**：接受完整片名与演职员版式（`clear`），也接受官方极简预告海报（`minimal-teaser`，如仅含标志性视觉元素与上映日期的官方先导海报）；拒绝无法辨认海报版式的普通图片（`none`）。
4. **置信度门槛**：`movie-poster` 保持 `0.90` 的本地视觉置信度下限，并忽略 AFP 预览水印、版权条和网页控件。
