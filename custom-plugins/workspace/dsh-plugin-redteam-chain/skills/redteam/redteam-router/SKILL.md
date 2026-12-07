---
name: redteam-router
description: 红队技能路由表：按任务阶段和意图定位该用哪个技能，避免在 70 个技能里选错
---

# 红队技能路由

目录里有七十来个技能，光看名字选容易挑错同族里的哪一个。这张表按**任务阶段**分组，先定位阶段，再在组内挑具体技能。

## 怎么用

1. 读用户的任务，判断落在哪个阶段（下面十个组）。
2. 在组内找最贴的那个技能，用技能加载工具载入它，按它的正文执行。
3. 一个任务跨多个阶段时，按阶段顺序串起来，不要并行乱打。
4. 组里找不到贴的，看「按目标类型」那张表再兜底。

**不要一次加载多个技能。** 挑最贴的一个，读完按它做；确实需要第二个时再单独加载。

## 零、先看环境（每次新会话第一件事）

先确定本次任务需要的能力，再检查对应依赖。无关依赖记为「不适用」，不阻塞当前任务。

| 问什么 | 看哪里 | 不齐怎么办 |
|---|---|---|
| 任务需要的本地工具可用吗？ | 加载 `redteam-toolkit`，读取用户状态目录的实机索引并复验 | 未验证或复验失败 → 按本次任务所需列缺口；随包模板不代表实机状态 |
| 任务需要外部服务吗？ | 仅检查本次要用的 FOFA、VPS 等服务 | 需要且未验证 → 加载 `redteam-setup`，一次说明相关缺口；本地任务不索取这些凭据 |
| 任务需要 IG5 引擎吗？ | 需要时运行 `mcp__ig5__ig5_doctor` | 引擎不可用则停止依赖它的步骤；三条数据通道可继续，见 `redteam-ig5` |

每项依赖记为「已验证 / 缺失 / 验证失败 / 不适用」，只在任务必需项缺失或验证失败时停止对应步骤，并说明可行替代方案。

**报缺口时要具体**：缺哪个、影响哪个阶段、装它多大多少时间。不要只报「缺少依赖」。

## 一、开工与收尾

| 场景 | 技能 |
|---|---|
| 工具索引全空、这次要用的工具不在表里 | `redteam-toolkit`（唯一入口，别的技能说「走 bootstrap」也是指它） |
| IG5 数据通道：加密材料恢复、协议分帧、容器拓扑；引擎运行时安装 | `redteam-ig5` |
| 首次使用引导：配 FOFA_KEY、VPS 登录、验通道 | `redteam-setup` |
| 不知道该用哪个技能 | `redteam-router`（本文件） |
| 任务要跨阶段编排（外网打点到域控） | `attack-chain` |
| 打完收尾：审查证据链、核对哈希 | `case-review` |
| 出报告、写 writeup | `docs-generator` |
| 画攻击路径图、数据流图 | `diagram-generator` |
| 查 20+ 渗透工具的调用规范与 MCP 暴露方式 | `pentest-tools` |

## 二、信息收集

先被动，再主动，顺序别反。

| 场景 | 技能 |
|---|---|
| 只拿公开数据源，不碰目标 | `passive-recon` |
| 按单位名或域名查互联网资产（FOFA） | `fofa-recon` |
| 一个域名铺开子域→解析→端口→存活 | `recon-pipeline` |
| 主动扫端口和服务，确认存活 | `active-scan` |
| 已发现 HTTP 服务，识别框架中间件 CMS | `web-fingerprint` |
| 阶段收口，把域名/IP/C 段/证书/服务串成图谱 | `asset-correlation` |

## 三、漏洞发现与验证

| 场景 | 技能 |
|---|---|
| 拿到存活清单，批量跑 Nday 模板 | `nuclei-scan` |
| Web 存活但指纹没线索，找后台/备份/源码/上传点 | `dir-bruteforce` |
| SRC 众测挖洞：五阶段 + 19 类 playbook + payload 库 | `src-hunter` |
| API 越权、JWT、OAuth 缺陷 | `api-security` |
| 暴露的 Redis/MySQL/ES/Docker 直取数据或写马 | `unauth-exploit` |
| 已知 CVE 只有补丁没 PoC | `patch-diff-exploit` |
| 白盒代码审计、Semgrep/CodeQL | `code-audit` |
| 数据库暴露面评估 | `database-security` |
| 云与 K8s、IMDS、容器逃逸 | `cloud-k8s` |
| 供应链、SBOM、CI/CD | `supply-chain-security` |
| 联邦身份 SAML/OIDC | `identity-federation` |
| 钓鱼邮件拆解、SPF/DKIM/DMARC | `email-security` |
| Wi-Fi 抓包与握手破解 | `wifi-wireless` |
| 射频、SDR、蓝牙 | `radio-sdr` |
| 工控 PLC/SCADA | `ot-ics` |
| 硬件 UART/JTAG 调试口 | `hardware-security` |

## 四、拿执行权限

| 场景 | 技能 |
|---|---|
| 有登录入口，要试口令 | `credential-attack` |
| 需要回连，在 VPS 上起监听 | `vps-reverse-shell` |
| 需要投递后续载荷 | `shell-handler` |
| 有上传点，要落地 WebShell | `webshell-toolkit` |
| 目标有 WAF 或封 IP 风险，需要代理池 | `cn-proxy-pool` |

## 五、进入内网

按隧道需求选，不要四个都上。

| 场景 | 技能 |
|---|---|
| 已拿到 WebShell/RCE，要开 SOCKS5 进内网 | `suo5-tunnel` |
| 非 WebShell 入口、只能出 HTTP、要端口转发 | `chisel-tunnel` |
| 要长期稳定隧道、把内网端口映出来 | `frp-tunnel` |
| 进内网后快速铺资产、找弱口令 | `fscan-intranet` |
| 大网段测绘、要指纹、尽量少发包 | `gogo-intranet` |

## 六、横向与提权

| 场景 | 技能 |
|---|---|
| 用已有凭据或哈希横向、枚举域、dump 凭据 | `lateral-movement` |
| Kerberos、AD CS、BloodHound、NTLM 中继 | `windows-ad` |

## 七、二进制逆向

**先判断目标类型再选工具**，选错工具会浪费大量时间。

| 目标 | 技能 |
|---|---|
| 不知道该走哪条路、通用方法论 | `reverse-engineering` |
| exe/dll/so/elf，要反编译深挖 | `ida-reverse` |
| 没有 IDA，用开源反编译 | `ghidra-reverse` |
| 命令行快速侦察、打补丁、二进制比对 | `radare2` |
| Binary Ninja、HLIL/MLIL | `binary-ninja-reverse` |
| .NET / C#、ConfuserEx 混淆 | `dotnet-reverse` |
| 剥离符号的 Go / Rust | `go-rust-reverse` |
| macOS / Mach-O | `macos-reverse` |
| 加壳、反调试、OLLVM 控制流平坦化 | `reverse-engineering` |
| 跨版本比对、缺 PDB 推导符号 | `binary-diff` |
| 恶意样本、YARA、沙箱 | `malware-analysis` |
| 自定义二进制协议、Protobuf、PCAP | `protocol-reverse` |
| 栈/堆/内核 pwn，写可用 exploit | `pwn-chain` |
| 逆向 EDR 再绕过 | `edr-bypass-re` |

## 八、移动与前端

| 场景 | 技能 |
|---|---|
| APK 解包、smali 改包、Frida Hook | `apk-reverse` |
| Android + iOS 统一的动态插桩与检测绕过 | `mobile-reverse` |
| 前端签名、加密参数、补环境 | `js-reverse` |
| JS 自定义 opcode VM、风控引擎 | `dsl-vm-reverse` |
| 浏览器扩展逆向 | `browser-extension-reverse` |
| 桌面厚客户端 | `thick-client` |
| 固件提取→仿真→利用 | `firmware-pentest` |

## 九、自动化操作

| 场景 | 技能 |
|---|---|
| 无依赖 headless Chromium，抓渲染页面、截图、抓接口 | `browser-automation` |
| 需要真实浏览器登录态或驱动 Windows 桌面 GUI | `kimi-webbridge` / `browser-pentest` |
| Playwright 自动化 | `browser-pentest` |

## 十、LLM 与蓝队

| 场景 | 技能 |
|---|---|
| 提示词注入、工具滥用、记忆投毒 | `llm-security` |
| 蓝队假说驱动狩猎、Sigma 检测工程 | `threat-hunting` |
| IOC 富化、OSINT、活动归因 | `threat-intelligence` |
| 内存/磁盘取证、PCAP 溯源 | `digital-forensics` |
| CTF、AWD、靶场 | `ctf-sandbox` |

## 按目标类型兜底

技能名对不上时，按目标本身查这张表：

| 拿到的东西 | 先走 |
|---|---|
| 一个域名 | `recon-pipeline` |
| 一个 IP 和端口 | `active-scan` |
| 一个 APK | `apk-reverse` |
| 一个 IPA | `mobile-reverse` |
| 一个 exe / dll | `ida-reverse` 或 `dotnet-reverse` |
| 一个 so / elf | `ida-reverse` 或 `radare2` |
| 一段混淆的 JS | `js-reverse` |
| 一份 PCAP | `protocol-reverse` |
| 一个固件镜像 | `firmware-pentest` |
| 一个可疑样本 | `malware-analysis` |
| 一串加密配置或疑似密文 | `redteam-ig5`（`ig5_crypto` 先跑候选） |
| 一份 PCAP 或自定义协议报文 | `redteam-ig5`（`ig5_protocol` 推分帧） |
| 一个 PyInstaller / Electron 包 | `redteam-ig5`（`ig5_package` 解包） |
| 一个 Web 站 | `web-fingerprint` → `nuclei-scan` → `dir-bruteforce` |
| 一个 API 端点 | `api-security` |
| 一个域环境 | `windows-ad` |

## 阶段顺序

跨阶段任务按这个顺序推进，不要跳：

```
信息收集 → 漏洞发现 → 拿执行权限 → 进入内网 → 横向提权 → 收尾出报告
```

中途某步卡住时**换路不放弃**：静态不通换动态，IDA 不通换 r2 或 Ghidra，Java 层不通看 so，页面观察不够就断点。
