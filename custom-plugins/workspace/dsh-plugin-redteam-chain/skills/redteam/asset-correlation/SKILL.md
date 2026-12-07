---
name: asset-correlation
description: 资产关联：域名↔IP↔C 段↔证书↔服务的图谱化
whenToUse: 信息收集阶段性收口，需要形成资产关系视图时
role: recon
enabled: true
---

> **工具核对**：下面写的 `$DSH_HOME/redteam/toolkit/...` 是默认落点，不是事实。动手前先看 `redteam-toolkit` 约定的用户状态目录实机索引；无记录先探测，确认缺失后再走自举。把路径当既成事实直接敲下去，是这套技能最常见的失败方式。

## 关联规则
- 域名解析 → `resolves` 边（domain → asset）
- C 段归属 → `contains` 边（segment → asset）
- 端口开放 → `exposes` 边（asset → port）
- 证书 SAN 共享 → `shares_cert` 边

## 落库要求
通过 redteam_asset_link 写入 edge 表；重复关系幂等。

