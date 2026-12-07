---
name: redteam-setup
description: 按任务核验外部服务：一次说明所需凭据与通道、验证就绪状态及缺失影响
---

# 首次使用引导

**触发条件**：当前任务需要某项外部服务且尚未验证，或用户明确要求配置该服务。本地文件、IG5 数据通道和不依赖这些服务的任务，不要求 FOFA_KEY 或 VPS。只为任务必需服务收集配置，不把首次进入预设视为索取全部凭据的理由。

**核心原则**：**一次性把话说完，一次要齐**。挤牙膏式反复找用户要东西是这套引导存在的唯一理由。

和 `redteam-toolkit` 的分工：**本技能管凭据与外部服务**（FOFA_KEY、VPS、载荷服务），**`redteam-toolkit` 管本地工具二进制**。两边都缺时合并列出当前任务的缺口；凭据、本地工具与 IG5 引擎分别验证，不互相充当完成条件。

## 一、要用户提供什么（一次列清，说清为什么和给到哪）

| 要什么 | 为什么必须 | 给到哪 | 没有会怎样 |
|---|---|---|---|
| **FOFA_KEY** | 资产测绘靠它铺开单位互联网资产面 | 环境变量 `FOFA_KEY`，或写进 `$DSH_HOME/.env` | 只能用 crt.sh 加子域枚举，**未备案与边缘资产会大量漏掉** |
| **VPS 登录方式** | 反弹 Shell 必须落到公网可控主机，载荷投递与隧道中转也依赖它 | `REDTEAM_VPS_HOST`（`用户@主机`）、`REDTEAM_VPS_KEY`（私钥路径，默认 `$DSH_HOME/redteam/toolkit/vps/id_rsa`） | 拿不到服务器权限、投递不了载荷、进不了内网 |
| （可选）其他测绘平台 key | Quake / Hunter / ZoomEye 与 FOFA 结果差异大，交叉能多找资产 | 环境变量，按需 | 少一路交叉验证 |

只列当前任务所需项。需要用户提供的凭据未到位时停止依赖该服务的步骤，说明替代方案并等待用户选择；其他依赖已验证的独立步骤可继续。

用户的 key **不要写进仓库、不要贴进报告**。写进 `$DSH_HOME/.env` 即可。

### FOFA_KEY 怎么拿

1. 登录 <https://fofa.info> → 头像 → 个人中心 → API Key；
2. 个人版限额 10,000 次/月、1 秒 1 次并发。**按 1 秒 1 次限速，不要调高**，超了会触发 45012 封禁；
3. 自测：`curl -s "https://fofa.info/api/v1/info/my?key=<KEY>"`，返回 `"error":false` 即有效。

### VPS 怎么准备

- 一台公网可达的 Linux VPS，1 核 1G 够用。安全组放行 `22`、`9000-9999`（反弹 Shell 监听段）、`9100`（载荷分发）；
- 私钥放到 `$DSH_HOME/redteam/toolkit/vps/id_rsa`，权限 `chmod 600`；
- 验连通：`ssh -i <私钥> <user>@<ip> 'echo ok'`；
- 载荷服务：VPS 上建 `~/payload`，跑 `python3 -m http.server 9100`（tmux 常驻），目标机 `curl http://<ip>:9100/fscan` 就能拉工具。

## 二、验证（必须实测，不要只看文件存在）

```bash
# 1) FOFA key 有效
curl -s "https://fofa.info/api/v1/info/my?key=$FOFA_KEY" | grep -o '"error":[a-z]*'

# 2) VPS 可达
ssh -i "$DSH_HOME/redteam/toolkit/vps/id_rsa" -o BatchMode=yes <user>@<ip> 'echo ok'

# 3) 载荷服务在跑
curl -s -o /dev/null -w '%{http_code}' "http://<ip>:9100/"
```

对每项任务相关依赖记录「已验证 / 缺失 / 验证失败 / 不适用」。只有本次需要的服务均验证通过才报告该任务外部服务就绪；不适用项不执行探测。任何必需项失败就说明影响并停止对应步骤。

本地工具二进制（fscan、nuclei、subfinder 等）的体检走 `redteam-toolkit` 的技能索引，不在本技能范围。

## 三、保存验证记录

在用户可写的 DSH home 下保存 `redteam/service-readiness.md`，记录服务名称、用途、状态、主机、验证时间、命令和脱敏结果，不保存凭据。DSH home 的解析与写入失败处理遵循 `redteam-toolkit` 的实机索引规则。历史 `.setup-complete` 不能替代逐项验证；不适用项不得记为验证通过。

改完 `$DSH_HOME/.env` 后**必须重启 dsh**，否则当前进程读不到新环境变量。这一步要明确告诉用户，智能体不能替他重启。

## 四、用户不给某些资源时（降级口径）

| 缺什么 | 降级方案 | 必须向用户说明的限制 |
|---|---|---|
| FOFA_KEY | crt.sh 证书透明 + `passive-recon` + `recon-pipeline`（subfinder/ksubdomain/dnsx）+ 搜索引擎与备案信息 | **资产收集不完整**，未备案与边缘资产会漏 |
| VPS | 只做不需要落地的成果（账号权限、数据、未授权访问、WebShell 交付） | **拿不到服务器权限、进不了内网** |
| 系统工具 | 用工具箱里现有替代品 | 漏洞发现能力大幅下降，Nday 检测基本瘫痪 |
| 全部都没有 | 只做纯被动信息收集与资产梳理 | 明确说「这次只能做到信息收集阶段」 |

**降级决定要写进汇报**，用户需要知道这次是在什么条件下打的。

## 五、报结论

按「能用什么 / 缺什么 / 缺的影响是什么」三条报给用户。不要复述配置过程。
