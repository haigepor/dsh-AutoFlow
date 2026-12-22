---
description: "为 AutoFlow 提供 Codex 订阅授权、生图工具和本地 HTTP 服务。"
kind: "package-bundle"
---
# dsh-plugin-codex-subscription

[English](README.md) | 中文

新图片任务在可选的 `evidence` 中保留实际指定的尺寸、质量、格式及安全的请求标识，以及响应确实报告的尺寸、质量和格式。每份产物保留服务返回的 `generationId`。这些标签不能代表实际像素或视觉质量，原图尺寸须依据已保存原件或其归一化元数据。无效的辅助报告不会丢弃有效图片，历史任务不补造证据；原始响应正文、图片 base64、凭据和签名 URL 均不保存。新读取器可读旧任务，旧版严格读取器可能拒绝含新字段的任务，保留新证据时须使用兼容的读取器。

## 概述

使用 ChatGPT 订阅账号进行 AutoFlow 模型调用、生图和本地 OpenAI 兼容调用。原生图片工具在会话中显示生成卡片与图库，外部客户端可以使用 HTTP MCP 服务。授权由已有的已认证调用方发起，账号和登录交互由模型设置负责；本包不新增独立设置页面。

原生图片注册能力需要配套 AutoFlow 宿主；旧版支持宿主继续加载订阅插件，并对画布生图记录明确的升级提示。可恢复蒙版编辑还需要配套的 LLM 任务接口。适配器保留 PNG 文件蒙版的透明通道，校验首张画布尺寸，并按调用方操作 ID 保存输入摘要；同一所有者与 ID 复用原任务，不同输入则拒绝。任务读取不派发新请求，供应商结果未知时不自动重试。清理辅助任务历史后仍保留最小操作回执并标记产物不可用，防止静默重建同一付费操作。现有单次生图调用继续可用。

## 目录

- [使用本包](#use)
- [管理接口](#management)
- [配置](#configuration)
- [实现](#implementation)
- [模型体验](#model-experience)
- [已知限制](#limitations)

<a id="use"></a>
## 使用本包

插件面向基于 DSH `0.2.3-alpha.3` 的 AutoFlow 宿主，使用 AutoFlow 的插件动作与账号、模型接口。桌面版会等待当前工作结束后自动重启，使已安装的插件更新生效。

文本模型目录条目可设置 `nativeWebSearch` 覆盖值。发现阶段优先读取 Codex 的 `supports_search_tool` 元数据，再匹配已知模型规则；用户显式选择优先。账号能力分组包含搜索支持，因此开启搜索的路由会排除明确不支持它的账号。原生搜索持有选中账号的租约直至完成，复用 Codex 鉴权，并向现有网页搜索工具返回结构化来源。

AutoFlow 将本包作为可选安装依赖分发，各默认 profile 均不启用。通过现有插件管理启用，或将包名加入 profile 的 bundles。插入的条目是 `codex-subscription` 和可独立开关的 `codex-subscription-tools`。停用会停止监听和工作，保留凭据与图片。

已安装插件分区通过与 AFP 相同的更新器提供独立 GitHub 更新。检查使用 bundle 声明的稳定来源；自动安装需明确开启，重启后应用更新并保留账号数据与配置。来源、资产和验证范围见[发布指南](release/README.zh.md)。模型页面仍属于 AutoFlow 应用。

插件图标跟随应用当前解析后的主题：亮色模式保留原来的 OpenAI 标志，暗色模式使用生成的白色透明标志；系统模式随操作系统偏好切换。

生成过程中，每张已保存的图片按原比例显示在对应步骤下方。轮次结束后，多张成图合为一组，点击右侧缩略图或按方向键可切换左侧主图。点击图片可打开本会话图库，展开标题可查看参考图步骤和原调用详情。可选的 `description` 提供步骤标题，不展示提示词，也不会传给生图服务。常规结果查询在原位置更新任务。过程摘要显示当前生图状态，生成期间轮换本地化提示。后台标签页暂停提示计时，开启减少动态效果时直接切换提示，不再上滑。展开进行中的任务可查看预估进度，重新打开历史图片时显示预览加载状态。后续记录和后台确认的结束状态优先于进行中快照，部分完成或结果待确认时仍保留已保存图片。离开页面后，已受理的生成任务继续执行。重载图片会读取已保存内容。

模型 provider 为 `autoflow-codex`，发布 `options.catalog` 中明确选择的文字模型；能力和可用账号仍以账号发现结果为准。发现结果支持时，文字条目可将 `serviceTier` 设为 `default`、`priority` 或 `ultrafast`。该选择作为模型默认值，Session 可单独覆盖；派发时排除不支持所选档位的账号。生图模型使用图片 API。已安装原生目录仅为已知 ID 补充服务端省略的字段。本包不注册供应商页面或登录按钮。

本地中转默认关闭，地址为 `127.0.0.1:3426`。即使在 loopback 上也需要可独立撤销的网关密钥。`gateway-create` 仅在创建时返回密钥；账号 OAuth token 不进入管理响应。

| 路由 | 行为 |
|---|---|
| `GET /v1/models` | 已选择且当前可路由的文字模型 |
| `POST /v1/responses` | 原始 Responses SSE 或最终 JSON |
| `GET /v1/responses` 或 `/responses` 升级 WebSocket | 顺序执行 `response.create`，支持当前连接内续接 |
| `POST /v1/chat/completions` | 文本和图片输入、函数工具及流式响应 |
| `POST /v1/images/generations` | 生成图片 |
| `POST /v1/images/edits` | JSON／multipart 参考图及可选蒙版 |
| `POST /mcp/image` | Streamable HTTP 的 `generate_image`／`generation_result` |

外部客户端使用 `Authorization: Bearer <gateway-key>`。图片结果可包含内联原图或限定任务的短时签名下载地址。服务不接受任意服务器本地文件路径。

OpenAI 兼容 POST 路由支持 identity、gzip 和 zstd 请求体，分别限制压缩与解压后的字节数。Responses WebSocket 每个 turn 都重新检查 Bearer、Host 和 Origin，与 HTTP 共用并发限制，并支持 `response.cancel`。连接仅保留最后一个完整响应；`previous_response_id` 恢复此前输入与输出，再追加新输入。未知、已淘汰或其他连接的 ID 明确报错。续接使用同一模型，新连接发送完整历史。`generate:false` 在本地执行零用量预热。换账号时移除恢复历史中的加密推理，保留普通消息及工具往返。

MCP 同时接受 `/mcp/magpie/image`、Magpie 的 `reference_images` 和 `generation_result({id})`，并保留 `referenceImages`／`task_id` 写法。等待及文件元数据使用 `usemagpie.ai/pending` 和 `usemagpie.ai/files` 供兼容消费方读取。超过内联预算的图片保留签名下载地址。图片输入支持尺寸比例及 `outputFormat`（HTTP／MCP 使用 `output_format`）。

<a id="management"></a>
## 管理接口

已认证 owner 可向 `POST /api/codex-subscription/manage` 提交 `{ "operation": "…", "args": { … } }`。Host 消费方也可通过现有插件管理调用 `dsh-plugin-codex-subscription` 的 `manage` action。管理接口与使用网关密钥的推理及 MCP 接口分开。

| 操作 | 结果 |
|---|---|
| `login-start`、`login-status`、`login-complete`、`login-cancel` | 浏览器授权地址、安全状态、回调提交与取消 |
| `account-list`、`account-update`、`account-remove`、`model-list` | 安全账号信息、带 revision 的修改及模型发现 |
| `account-status`、`account-quota`、`account-refresh` | 完整账号状态、last-good 额度或显式刷新额度及模型 |
| `account-use-reset` | 带 revision 校验，消耗一张可用额度重置卡 |
| `model-routes` | 完整能力组、稳定 ID、上游模型 ID 及可用账号键 |
| `model-catalog`、`model-catalog-save` | 明确选择的文字／生图模型及发现候选；带 revision 的保存 |
| `configure`、`snapshot` | 带 revision 的配置修改及有界状态 |
| `protocol-status` | 安全的 WebSocket 计数、降级记忆及版本协商来源 |
| `gateway-create`、`gateway-revoke`、`relay-test` | 网关密钥更换／撤销及本地连接测试 |
| `image-submit`、`image-result`、`image-cancel`、`history-prune` | 持久任务句柄、结果与显式历史清理 |
| `image-session-view`，参数 `{ sessionId }` | 当前 Session 的任务状态与图片标识，不含账号信息或提示词 |

登录时调用 `login-start`，由调用方在用户浏览器打开返回的 `authorizationUrl`，再查询 `login-status`。自动回调与手动 `login-complete` 共用 PKCE／state 校验，支持回调端口 1455 和 1457。插件不提交密码，也不会取消其他应用的登录监听。

令牌兑换和凭据保存完成后，回调才返回自动关闭的成功 HTML；浏览器拒绝脚本关闭时保留手动关闭提示。登录不添加模型或改变默认模型。`modelCatalog()` 读取明确选择和候选，`catalogModels()` 列出已选择且可路由的文字模型。通过 `model-catalog-save` 保存 `{ revision, entries: [{ kind: "text" | "image", id, name }], defaultImageModel?, autoProbeImages? }`。文字 ID 必须已发现或已配置；生图 ID 原样传给上游，不据此推断权限。只有明确传入 `defaultImageModel` 才修改默认生图模型。已准备请求保留其能力。

生图下拉选项合并已配置型号、当前生图默认项和此前保存的官方型号，并保留显式填写自定义 ID 的入口。打开设置、读取目录或启动插件均不会自动发现型号或生成探测图，即使旧 profile 的 `autoProbeImages` 或 `imageDiscovery.autoProbe` 已开启也不会执行。历史探测回执保留；它们不能证明图片响应背后的实际型号。选择型号不会改动当前默认值，只有显式保存为默认生图模型才会修改。

账号页可在 `account-list` 中设置 `includeChatUsage: true`，通过同一 OAuth 账号读取独立的 `chatUsage` 观察。只读的输入框元数据请求不含提示词或消息，不启动生成。它投影 `limits_progress.image_gen` 的接口报告值及接口参考时间；聊天消息次数未提供时保持未提供状态。生图计量未验证，参考时间会随查询变化。这些观察不能作为 Visual Curator 可用次数或扣费的依据，也不参与生图调度。读取失败保留上次成功值并标记过期，不改变授权状态或 Work 调度。模型路由和图片来源枚举不请求这项元数据。

账号身份组合用户与工作区。同一 Team 的不同成员分别保存；重新登录同一身份保留账号键、控制项和名称，包括任务或重放引用的旧账号键。信息包含用户／邮箱、工作区、token 到期时间（`tokenExpiresAt`，兼容别名为 `expiresAt`）、可选的未来订阅到期时间（`subscriptionUntil`）、套餐来源、授权状态、分操作冷却及发现时间。实时额度套餐优先于 token 声明，缺失额度保持未知。

Host 插件注入 `codexSubscription` 后，可调用 `accounts.getAccountStatus(accountKey)`、`accounts.getAccountQuota(accountKey)`、`accounts.refreshAccount(accountKey, signal)`、`accounts.modelRoutes()`，以及原有登录、账号修改、模型发现和图片方法。状态／额度默认本地读取；传入 `{ fresh: true, signal }` 会显式刷新额度及模型，绕过 TTL 并合并并发刷新。管理 action 接收 `{ accountKey, fresh? }`，其中 `account-refresh` 只接收 `{ accountKey }`。`requestResponses(body, signal)` 的响应体必须消费或取消；`protocolStatus()` 读取本地传输／版本状态。

`auth.state` 为 `ready`、`refreshing`、`refresh-required` 或 `needs-login`。终止型刷新拒绝按凭据代次持久保存，直到成功刷新或重新授权；网络／5xx 失败仍可重试，旧拒绝不能撤销新凭据。额度包含 credits、allowed／held 状态、消费上限、窗口时长／重置及可用 reset 数量和可选到期时间。`status`、`freshness`、`lastSuccessfulAt`、`attemptedAt` 和安全 `errorCode` 区分 last-good 值与读取失败。读取额度不会消耗重置卡。`account-use-reset` 显式消耗一张可用卡，并报告上游结果。

Plus、Pro 和 Business 共用 OAuth 和动态发现，套餐名不代表固定额度或生图权限。可空字段保留有效窗口。Business 工作区超额使用必须明确尚有组织额度，且没有消费／所有者限制；Team 与 `self_serve_business_prolite` 保留 reserve 规则。`credits.usable` 对齐 Magpie 的积分续用提示：不限额，或报告有积分且余额为正／未知。明确的非正余额取消提示；上游 held 状态与用户 `allowCredits` 保持独立。HTTP、超时和响应解析失败使用不同 `errorCode` 和可选 HTTP `errorStatus`，不返回原始上游消息。

`account-update` 通过 revision 修改 `allowCredits`，默认值为 `true`，与 Magpie 一致；`autoResetWeek` 和 `autoResetExpiring` 均需主动开启，默认 `false`。周额度策略可在消耗付费积分前重置已耗尽的周额度；禁用积分时，仅在没有可用账号后尝试重置。临期策略仅在成功读取最新额度且已有额度消耗时使用即将到期的重置卡。每个账号的重置操作串行执行；重置成功但使用记录无法保存时报告失败，在补写记录成功前阻止继续消耗。将 `allowCredits` 设为 `false` 时，已知耗尽且未重置的窗口会阻止文本派发，轮询失败、字段缺失和重启均保留保护。额度轮询及 HTTP／WS 实时观察通过 Home credential provider 持久保存，关闭时等待写入完成。上游 held／工作区超额规则也参与文本调度。有效 `Retry-After-Ms` 优先于 `Retry-After` 秒数及 HTTP 日期，可延长分操作冷却，不缩短已有等待；安全重试／请求信息贯穿原生错误、图片任务存储及本地 HTTP 错误。

共享请求定义由 [management.ts](src/shared/management.ts) 管理。access、refresh 和 ID token 仅保存在 Host credentials；模型可见的原生图片工具不提供账号或网关管理能力。

<a id="configuration"></a>
## 配置

部署设置通过 profile patch 提供。此示例在创建网关密钥前保持中转关闭：

```json
[{"id":"codex-subscription","config":{"options":{"images":{"defaultModel":"gpt-image-2","timeoutMs":300000},"relay":{"enabled":false,"port":3426}}}}]
```

默认值与限制由 [config.ts](src/host/config.ts) 定义。图片任务默认五分钟期限，可配置到一小时；原生工具和 MCP 的快速等待最多二十秒。`options.images.uiPollIntervalMs` 控制浏览器共享任务读取间隔，默认 1000 ms，范围 250–30000 ms。页面释放后会停止读取，不会取消任务。已接收任务保留自己的配置。网关限制请求体、响应、并发及签名地址有效期。

`maxRequestImages` 默认允许单次模型请求保留 50 次图片出现。`imageOffloadCountQuantum` 默认每次省略最早的 10 次出现，不能超过该上限。`requestImageBudgetCount` 默认为 20，将 base64 图片总预算划为固定的单图目标，不随当前图片数量变化。原始字节目标取 `requestImageMaxBytes` 与 `floor(maxRequestImageBytes / requestImageBudgetCount / 4) * 3` 中较小者；`requestImagePixelBudget` 另行限制缩放后的像素数。总预算不足以为每个目标分配一组 base64 字节时，配置在加载时被拒绝。

`options.upstream.mode` 默认为 `auto`，设为 `sse` 可强制使用 HTTP。WebSocket 连接超时默认三十秒，不支持的主机及 1009 大小记忆默认十分钟，单消息限制为 16 MiB，队列字节限制为 32 MiB。每个连接保留接收时的配置。`options.models.fallbackMaxTokens` 默认为 8192，用于服务端未声明输出限制的新模型。`options.version` 控制本地元数据发现、默认十分钟的探测间隔及缓存读取上限。

`options.relay.maxSocketConnections` 默认 8，`maxSocketQueuedTurns` 默认每连接 2 个排队 turn，`maxSocketHistoryBytes` 默认每连接 32 MiB。恢复后的请求也必须符合 `maxRequestBytes`。`modelCooldownLimit` 限制记忆的账号／模型故障数量，默认 512；明确指向 reasoning 档位或 service tier 的拒绝只影响对应组合。`protocol-status` 返回最近一次请求的安全传输方式、原因和请求标识，不含账号身份、正文或凭据。

<a id="implementation"></a>
## 实现

<details>
<summary>实现细节</summary>

配套 AutoFlow Host 还通过 `ctx.llm.registerImageProvider` 暴露已配置及从官方发现的图片型号。辅助图片消费方复用现有账号调度、请求限制与 ImageService 任务生命周期。每次辅助调用拥有自己的图片任务，从 profile 附件解析参考图，分别返回原图与规范化预览引用；等待被取消时中止同一个已受理任务。该能力不创建公开中转密钥，也不向 Session 添加消息。

[plugin.ts](src/host/plugin.ts) 注册账号、模型、发现和已认证管理能力。内部模型调用复用 `PiAiAdapter`，其 SSE 消费方与外部 Responses 共用 [upstream.ts](src/host/upstream.ts)。pi-ai 依赖必须与 Harness 适配器使用同一版本，二者共享流实例与会话类型。仅发往固定 Codex Responses 地址的流式 POST 使用 WebSocket，图片 REST 和 OAuth 调用保留 HTTP。[ImageService](src/host/images/service.ts) 为原生工具、MCP 和 Images 路由提供统一持久任务服务。

WebSocket 使用 `responses_websockets=2026-02-06` 握手并发送 `response.create`。turn-state／Lite 请求头进入 `client_metadata`，前导 metadata 和额度事件转换成安全响应头。握手被拒、连接数限制及响应发布前断线会降级为原始 HTTP 请求体。不支持的主机和 1009 消息大小分别记忆；握手的 401、429 或服务端错误不禁用下一次 WS 尝试。发布响应后的流错误不会触发 HTTP 重放。取消及卸载关闭连接、定时器和自有代理 agent，代理路由沿用 Host 启动器的策略。

[models.ts](src/host/models.ts) 消费服务端的上下文、最大上下文、输出预算、输入模态、reasoning 档位／默认值和 service tier。[routes.ts](src/host/accounts/routes.ts) 按完整能力分组：上游模型 ID 选择完整能力最强的组，首先比较上下文；其他组使用 `dsh-cap:…` ID。`model-routes` 还提供每组稳定的 `capabilityId`，该组变为默认组后仍可解析。所有降级候选账号必须支持该组声明的全部能力。prepare 冻结描述符、默认值和账号，新增账号或后来目录不能改变已准备调用。原生与 raw 请求均发送真实上游模型 ID。显式 raw reasoning／tier 请求选择兼容的完整能力组，信息不足的新模型保持不可用。

[version.ts](src/host/version.ts) 从 `clientVersion`、本地 Codex 包元数据、`models_cache.json.client_version` 和已认证网关客户端的 version／User-Agent 提示中选择较新的数字版本。选中版本不会降低，不执行探测到的 CLI，也不读取 `auth.json`。版本变化会刷新目录，共享 fetch 将选中版本应用到模型列表查询、version 请求头及 Codex User-Agent。本地发现可单独关闭，不影响已认证客户端提示。

[codex-request.ts](src/host/codex-request.ts) 统一无状态历史转换、缓存标识、reasoning 和 service tier 规则，保留调用方指令及显式工具选择。配置的版本基线默认为 `0.159.0`。完整 HTTP 401／402／403／429 拒绝、已识别的模型专属 404 和首个 SSE 事件中的明确拒绝可逐个尝试符合条件的账号，派发前终止型刷新拒绝也可换号。收到普通 SSE 进度事件后即提交当前响应：后续错误、普通服务端失败、网络结果未知和已有部分输出均不授权重放。401 可在共享锁内更新被拒的凭据，同时保留原请求失败结果。

已认证网关元数据使用有界请求头允许列表。缓存标识按网关密钥隔离，turn-state 仅在记录的账号与凭据代际一致时复用。响应元数据保留模型 ETag、模型、reasoning、重试及请求标识。ETag 改变只使对应账号的候选能力缓存失效，通过 single-flight 刷新；已选择模型和默认值均不改变。原始 SSE 保留已收到的字节，EOF 没有终态事件时追加明确的 `incomplete_response` 错误。

任务按 profile 隔离，在恢复至卸载期间持有跨进程写锁。每张原图与规范化预览分别提交。部分成功保留已保存图片并标记 `image-partial-result`；已有附件的中断任务在重启后仍可读取。已发送但未确认结果的任务记录为 `outcome-unknown`，不会自动重复付费请求。账号凭据由 Home 的 credential provider 独立持久保存。

</details>

<a id="model-experience"></a>
## 模型体验

`autoflow-codex` 保留 AutoFlow 已记录的系统指令。`codex_image_generate` 返回持久任务，`codex_image_result` 查询或取消该任务。规范工具结果保留附件引用和状态；只有当前模型支持图片输入时才向模型提供图片内容。

编辑时，`referenceAttachmentIds` 接受当前会话可见的图片 ID 或本会话图片任务返回的 ID；`latest` 选择最近一张可见图片，无可见图片时选择本会话已生成的图片。生成图片的 ID 使用保留的原图。`maskAttachmentId` 按相同授权和字节限制读取遮罩。未知及其他会话的 ID 在派发前拒绝；外部 HTTP／MCP 输入不会因此获得会话附件读取能力。规范错误结果保留安全的重试时间与请求 ID。

生图使用已启用、授权有效的账号，不要求开启 `allowCredits`。生图权限和额度由图片后端判断，文字额度百分比不代表生图权益。`allowCredits` 控制已知订阅窗口耗尽后的本地文字调度，不会作为图片计费选项发送。图片后端没有已验证的“仅用订阅”消费控制，图片计费仍遵循账号及工作区策略。已有失败任务继续保留，需要明确重新提交。

<a id="limitations"></a>
## 已知限制

Codex 订阅授权与 OpenAI Platform API key 分开，模型及图片访问以账号和工作区权益为准，Codex 专用接口可能变化。模型目录仍保存在实例内，重启后首次发现失败会返回空目录。已知额度持久保存，从未成功观察额度的账号仍为未知。旧版本写入可能丢弃新增可选健康／额度字段，避免新旧版本同时操作同一 Home。身份修复无法恢复此前已被覆盖的凭据。

远程图片下载当前要求公有 IPv4 目的地址及标准 HTTP(S) 端口，本地路径、私网、仅 IPv6 的目的地址和内嵌凭据 URL 会被拒绝。文本输出开始后不会拼接另一个账号的输出；HTTP 的 `previous_response_id` 及未支持的 Chat 参数会明确拒绝，当前连接内的历史续接仅通过 Responses WebSocket 提供。

本包不提供独立可执行程序或 stdio server。浏览器模块提供图片工具卡片与 Session 图库；OAuth 仍使用 OpenAI 的外部登录页面，模型页面的登录展示由应用的模型设置消费方负责。

本包实现 Codex OAuth。尚未实现 Magpie 独立的 `chatgpt-api` Sign in with ChatGPT provider、自动导入其他应用凭据、原生 Codex 辅助路由（`alpha/search`、compact／Lite）或完整多厂商路由。没有包／缓存元数据的独立 CLI 二进制需要显式 `clientVersion` 基线或已认证客户端提示。远程图片下载使用地址固定的下载器，即使 API fetch 使用代理，也可能需要直连出网。

## 开发

```sh
pnpm --filter dsh-plugin-codex-subscription run check
pnpm --filter dsh-plugin-codex-subscription test
pnpm --filter dsh-plugin-codex-subscription run build
```

### 开发备注

协议 fixture、生命周期测试与源码构建不能证明某个账号的真实订阅或生图权益。完整授权、推理和生图验证需要用户完成登录，并使用该账号的可用额度。
