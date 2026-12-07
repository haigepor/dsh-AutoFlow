---
name: redteam-ig5
description: IG5 数据通道：加密材料恢复、协议分帧推断、容器与 JS 静态拓扑；缺引擎运行时按本文补装
---

# IG5 数据通道

IG5 是本包内置的一套逆向工具（上游 `dsh-infinite-gen-5@1.6.0`，已 vendored 到 `ig5/`）。它有三条**不需要任何运行时**的数据通道，和一个需要 **1.06 GB 运行时**的引擎通道。

工具名前缀统一是 `mcp__ig5__`。它以 `eager` 方式发布初始 `core` 工具集，三条数据通道可直接调用，例如 `mcp__ig5__ig5_crypto`。这里不需要先调用 DSH 的 `load_tools`。

**这个服务是红队预设的一条子行，不是 profile 级 MCP。** 所以「设置 → MCP 服务」页里看不到它——那一页只列 profile 层的 MCP 服务器，能编辑、能重启、能开关的都是那一层。IG5 这条行的生命周期跟着 `redteam` 预设走：选了该预设的会话拿到这十三个工具，别的预设和 `standard` 会话一个都拿不到。要改它的 `args`、`cwd`、`--runtime-root`，改的是本包的 `presets/redteam.patch.yml`；`IG5_TOOLSET` 与 `IG5_RUNTIME_ROOT` 两个环境变量会在组合时被读进去。

## 先判断走哪条

| 要做的事 | 走这条 | 需要运行时 |
|---|---|---|
| 猜 XOR/AES 密钥、看编码与压缩、AES 参数候选 | `ig5_crypto` | 否 |
| 从 PCAP 或报文里推分帧、字段、状态机 | `ig5_protocol` | 否 |
| 解 PyInstaller/ASAR、看 JS 与 Electron 拓扑 | `ig5_package` | 否 |
| 反编译、看函数、CFG、交叉引用 | `ig5_decompile` / `ig5_funcs` | **是** |
| 动态调试、断点、寄存器 | `ig5_dbg` | **是** |
| Unicorn 仿真、脱壳 | `ig5_emulate` | **是** |

仅在本次任务需要引擎工具时运行 `mcp__ig5__ig5_doctor` 确认引擎状态。返回 `REVERSE_UNAVAILABLE` 表示引擎不可用，三条数据通道仍可直接使用。高级工具不在初始清单时，先调用 `mcp__ig5__ig5_profile`，参数为 `{"toolset":"full"}`，等工具清单更新后再调用目标工具。这是 IG5 的工具集切换，与 DSH 的按需加载是两层独立机制。

## 三条数据通道怎么用

**参数形态容易错。** `input` 是对象不是字符串：

```json
{"action": "inspect", "input": {"path": "C:/samples/blob.bin"}}
{"action": "recover", "input": {"path": "C:/samples/blob.bin"}, "mode": "xor"}
{"action": "inspect", "input": {"data": "89504e47", "encoding": "hex"}}
```

传字符串会报 `INVALID_INPUT`。

**`ig5_crypto`** 动作用 `inspect` / `recover` / `transform` / `verify` / `result`。recover 是有界搜索：XOR 最多 32 字节密钥、4096 次尝试、8 KiB 采样。结果一定是**候选**不是结论——检查每个候选的 `verification`（`statistical-candidate` 就是统计推测）、`independent`、`authentication.status`。只有 `authentication.status` 通过才算真正验证。完整密钥放在 `keyMaterial.dataRef` 里以敏感引用复用，不要打印原文。

**`ig5_protocol`** 动作用 `inspect` / `capture` / `infer` / `decode` / `state_infer` / `state_validate` / `result`。infer 会分训练集和留出集核验，`status` 可能是 `budget-exhausted`——这时看 `budget` 字段知道它跑了多少，别当成"推不出来"。分帧候选有歧义时它会保留歧义，不要替它选一个。

**`ig5_package`** 动作用 `apk` / `firmware` / `unpack` / `js_app` / `trace_diff` / `result`。`js_app` 能吃任意文件或目录，做 JS 静态拓扑提取。

输入上限按通道分档：载荷检查 8 MiB，分析结果回读 8 MiB，协议推断样本合计 1 MiB，状态回溯清单 1 MiB。超了会直接给 `INPUT_LIMIT` 一类错误，不会截断后继续。输出用 `result_id` 加 `action=result` 分页取，不要把整块结果拉进上下文。

## 缺引擎运行时怎么装

`ig5_doctor` 返回 `REVERSE_UNAVAILABLE`、`readiness: missing-runtime`，或者 `ig5_decompile` 报 worker 不在运行，就是运行时没装。

**装之前先问主公三件事**（一张卡片问完，别分三轮）：装不装、装到哪、谁下载。约 415 MB，装完 5–10 分钟。

## 按清单装

版本和摘要钉在 `scripts/ig5-runtime.json` 里，装的动作交给 `scripts/install-ig5-runtime.ps1`。先看它要做什么再落盘：

```powershell
# 只解析清单，不下载：报每个源的资产、校验值和大小对不对
.\scripts\install-ig5-runtime.ps1 -DryRun

# 真装：下载 → 校验 SHA-256 → 解压 → 落到 %USERPROFILE%\.ig5\runtimes
.\scripts\install-ig5-runtime.ps1
```

清单按顺序试源，主源是 `Minglink/dsh-infinite-gen-5`；备用是 `haigepor/dsh-infinite-gen-5`（上游的 fork），**目前零 release、`has_downloads=false`，只能当源码镜像**，脚本会明确跳过它而不是退回未校验的下载。只有钉了 `assetSha256` 的源才会被下载，校验不过直接失败，不会降级接受。

当前钉的是 `IG5-1.6.0-Windows-x64-portable.zip`：434,770,742 字节（约 415 MB），`878b79fd…d1fd54`。发布页在 <https://github.com/Minglink/dsh-infinite-gen-5/releases>。

## 手工路径

不想跑脚本就按同样的清单自己走：下载同名资产 → `Get-FileHash -Algorithm SHA256` 对上清单 → 解压 → 在解压结果里找到含 `ghidra\runtime.json` 的那一层（它下面还有 `x64dbg\`、`python\`、`jdk\`）→ 把这一层整个放到 `%USERPROFILE%\.ig5\runtimes`。

**服务自己找运行时，不用配。** 判定顺序在 `ig5/source/mcp_host_bridge.js` 的 `resolveMultiHostConfig`（139-161 行）：只有既没 `--runtime-root` 也没 `IG5_RUNTIME_ROOT` 时才去探三个候选——`<包>/ig5/runtimes`、`%USERPROFILE%\.ig5\runtimes`、`%USERPROFILE%\.dsh\plugins\dsh-infinite-gen-5\runtimes`——取第一个含 `ghidra/runtime.json` 或 `x64dbg/runtime.json` 的。默认落点是第二项，所以放对位置就够。

装在别处才需要 `IG5_RUNTIME_ROOT=<那个目录>` 再重启。**装之前不要设**，设了引擎会把「缺运行时」的报错换成「路径不对」。

装完重启应用，在红队会话里跑 `ig5_doctor`：`readiness` 从 `missing-runtime` 变成 `ready-to-start`，`startupVerified: true` 才算真装好。

装完把这条记进实机工具索引（`redteam-toolkit` 拥有那个状态文件）：运行时目录、版本、来源、校验值、验证时间。下次换机器或换包不用重新探一遍，也不会把「没探过」当成「没有」。

## 两条别踩的岔路

**`install.bat` / `plugin\install.ps1` 不是给这条链用的。** 那是给「把 IG5 当宿主插件装」的场景准备的一键安装器：它会关掉运行中的 DSH、把 IG5 注册成 profile 插件、再拉起应用。本包已经内置了 IG5 的 MCP 服务，再跑一次会得到第二份插件和一个抢同一个 `serverName` 的服务。解压后只取运行时目录，别执行根目录的安装器。要给 Antigravity / Claude Code / Codex 也挂上时，才用 `plugin\scripts\install_multihost.ps1 -Targets all`。

**`ig5/scripts/distribution.json` 是另一条路的清单，别拿它当本清单。** 那是源码安装用的 1.0.0 原生运行时供体，1,064,580,056 字节；对应的 `ig5/scripts/bootstrap_distribution.ps1` 在头部硬拒 `Minglink` 以外的仓库和 `v1.0.0-*` 以外的 tag，既不跟这条回落链，也不认 1.6.0。走发行包的话它整个用不上。

## 商用工具的边界

`ig5_run_idapython` 只在机器上已有合法 IDA 授权时才用，配置项 `IG5_IDA_DIR` 指向实际安装目录。没装就明确说没装，不要绕着走。

## 上游技能

`ig5/skills/` 里有上游的八份原文（`ig5-triage`、`ig5-crypto`、`ig5-protocol`、`ig5-deep-dive` 等）。它们默认 IG5 引擎全部可用，用到引擎那部分时要先确认运行时状态；方法论部分（先证后改、观察与推测分开、不穷举）可以直接参考。注意这八个目录**不在** `skill-filesystem` 的扫描根里（只扫 `skills/redteam`），要读得直接按路径打开。
