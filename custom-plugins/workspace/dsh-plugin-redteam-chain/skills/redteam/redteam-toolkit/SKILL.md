---
name: redteam-toolkit
description: 工具链自举唯一入口：查缺哪些工具、一次问清全量还是按需、装完写索引
---

# 工具链自举与索引

红队技能只描述方法，不带二进制。这台机器上有什么、装在哪、版本多少，记录在用户状态目录的**实机工具索引**里；随包的[工具目录模板](references/tool-catalog.md)只列候选工具与别名。技能正文引用的每一个工具都从这里查路径。

**这是「缺工具」这件事的唯一入口。** 别的技能正文里如果写「调用 bootstrap」「走 bootstrap 补装」，指的就是本技能——没有单独的 bootstrap 工具，读到这里就按下面的流程走。

## 铁律

**禁止猜路径。** 技能文档里的 `$DSH_HOME/redteam/toolkit/<tool>` 是默认落点，不是事实。实际路径从实机工具索引取并复验。索引没有记录表示尚未验证，先检查用户指定路径或系统命令解析结果，确认缺失后再走自举。

**禁止假装能装。** 只有「可自举清单」里列出的工具可以代下。清单外的走手动安装指引，不许编造下载链接或版本号。

## 触发时机

任一条件成立就走自举流程：

1. 当前任务需要的工具没有实机验证记录。
2. 索引里记了路径，但实机验证失败（文件不存在、执行报错、版本不符）。
3. 当前任务需要的工具尚无实机验证记录。
4. 用户明说「环境没配好」「工具装一下」。

## 第一步：清点缺口

先按下文「实机工具索引」确定状态文件位置，只核验当前任务需要的工具。索引不存在时从工具目录模板获取名称与别名，不把模板当成安装清单。对已记录的路径也要复验；版本参数按工具官方帮助选择：

```bash
# 通用校验：能拿到版本号才算可用
<tool> --version 2>&1 | head -1
```

逐项比对后，把结果整理成一张缺口表再往下走，不要一开始就报一堆安装命令。

## 第二步：一次性问清四件事

**用一个问题卡片把下面四项一起问完**，不要分四轮追问。缺任何一项都装不对。

1. **范围**：只装当前任务缺的那几个，还是把整份清单一次装满？
2. **位置**：默认落点 `$DSH_HOME/redteam/toolkit`，还是换别的盘？
3. **方式**：我来下载安装并启用，还是你自己装好之后把路径给我，我只做配置？
4. **来源**：直连官方源，还是需要走镜像 / 代理？

问的时候顺带说明预估：按需一般几十到一百多 MB，全量约 1.5–2 GB，耗时 10 到 40 分钟不等。让用户按实际需要选。

## 第三步：按范围取工具

### 最小可用集

按任务选择依赖，不要求先装齐整组：

| 工具 | 用途 | 依赖 |
|---|---|---|
| Python 3.12 + pip | frida、impacket、pwntools、dirsearch 全靠它 | 无 |
| JDK 17+ | jadx、apktool、ghidra 依赖 Java | 无 |
| jadx | APK 反编译 | JDK |
| apktool | APK 解包重打包 | JDK |
| frida + frida-tools | 动态 Hook 主力 | Python |
| radare2 | 命令行二进制侦察 | 无 |
| nmap | 端口与服务识别 | 无 |

### 信息收集组

subfinder、dnsx、naabu、httpx（注意是 ProjectDiscovery 的，不是 Python httpx 库）、katana、ffuf、gobuster、dirsearch、nuclei

### 逆向组

ghidra、binwalk、yara、objdump/strings（MinGW 或 LLVM 自带）、capstone

### 内网与凭据组

impacket、fscan、gogo、hydra、hashcat、john、netexec

### 样本与取证组

pe-sieve、volatility3、cyberchef-cli

### 手动安装（不代下）

IDA Pro、Binary Ninja、Burp Suite Pro、JEB Pro — 商业许可，只输出安装指引，不下载、不破解、不规避许可。

## 第四步：装

优先使用已确认可用且符合用户安装选择的包管理器；没有时列出安装选项，按用户已给定的授权执行：

```bash
# 检查现有的
command -v choco scoop winget brew apt dnf pacman 2>/dev/null
```

在 Windows PowerShell 中先用 `Get-Command choco,scoop,winget -ErrorAction SilentlyContinue` 检查包管理器。仅在用户允许安装且已确认 choco 可用时使用对应安装命令；上述 Bash 探测用于 Linux、macOS 或已选择的 WSL 环境：

```bash
choco install -y python312 jdk17 openjdk --no-progress
choco install -y nmap hashcat john ffuf gobuster --no-progress
```

Python 系走 pipx / pip，装进独立 venv 避免污染系统 Python：

```bash
python -m venv "$DSH_HOME/redteam/venv"
"$DSH_HOME/redteam/venv/Scripts/pip" install frida-tools impacket pwntools dirsearch
```

Go 系走官方二进制，解压到约定落点：

```bash
TK="$DSH_HOME/redteam/toolkit"
mkdir -p "$TK"/{subfinder,dnsx,naabu,httpx,katana,nuclei}
# 每个工具从 GitHub Release 取对应平台包，解压到自己的目录
```

**版本固定。** 不许用 `latest` 偷懒，下载链接里写明确切版本号，装完记进索引。这样换机器能复现同一套。

## 第五步：验证并写索引

每个装完的工具立刻验一遍，验过才写进索引：

```bash
<tool> --version        # 能输出才算成功
<tool> -h 2>&1 | head   # 还要确认子命令在
```

**失败就停。** 同一个工具自动装两次都失败，不要重试第三次，直接输出手动安装步骤让用户接手。反复重试是在浪费时间。

验证通过后写入下文的用户状态文件，记录绝对路径、版本、安装方式、下载来源、验证命令、验证时间和结果摘要。失败时保留失败记录，不标为 `ok`，不把未执行的命令当作验证结果。

## 第六步：报告

装完回一份简短清单：装了什么、在哪、版本多少、还剩什么没装。不要复述安装日志。

---

## 实机工具索引

状态位置按以下优先级解析：当前会话中用户明确指定的状态文件；否则使用已解析的 DSH home 下的 `redteam/toolkit/index.md`。DSH home 优先取当前进程 `DSH_HOME`，未设置时为用户主目录下的 `.dsh`。Windows PowerShell 使用 `$env:DSH_HOME` 与 `$env:USERPROFILE`，Bash 使用 `$DSH_HOME` 与用户主目录。宿主系统与 WSL、远端主机分别记录，不能共用同一条可用状态。

读取已有实机索引后再查随包[工具目录模板](references/tool-catalog.md)。模板不得覆盖实机记录，也不得修改随包技能来保存本机状态。没有状态文件表示尚未验证，不表示机器上没有工具。

每条记录使用以下字段；别名归到同一个工具，ProjectDiscovery httpx 与 Python httpx 分别识别。新增工具也按同样字段登记，不受模板名单限制。

| 工具 | 别名 | 状态 | 主机与平台 | 绝对路径 | 版本 | 安装方式 | 来源 | 验证命令 | 验证时间 | 结果摘要 |
|---|---|---|---|---|---|---|---|---|---|---|

状态为 `ok`、`missing`、`manual` 或 `failed`；无记录为未知。`ok` 必须有本机执行成功的证据，`missing` 只能在路径和命令探测均未找到后填写。验证不需要打印密钥或令牌。

写入时先在目标目录写临时文件并校验内容，再替换索引。权限拒绝、磁盘错误或替换失败时停止写入，说明哪个路径失败；保留旧索引和本次验证结果，请用户选择可写的状态位置。不得提高权限掩盖失败，不得把未保存的结果报告为已持久化。
