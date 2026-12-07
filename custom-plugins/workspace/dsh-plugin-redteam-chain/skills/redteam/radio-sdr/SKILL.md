---
name: radio-sdr
description: 射频研究：SDR 信号识别、HackRF/RTL-SDR 抓包、蓝牙 BLE 分析、屏蔽室内的重放可行性验证
---

# RF / SDR Security Research

## ACTION REQUIRED（读完后立刻执行）

1. `NOW`: **频谱与发射受法律严格管制**；仅授权频段/屏蔽室/实验目标
2. `NOW`: scope 写明设备、频段、是否允许发射（默认只收）
3. `NEXT`: redteam-toolkit 的工具索引；SDR 硬件、驱动与 GNU Radio
4. `ACT`: 只接收识别 → 解调分析 → 实验室复现评估

## 适用场景

- 无线遥控/传感器等非 Wi-Fi RF（授权）
- ADS-B/遥控等协议研究（合法接收）
- 与 wifi-wireless 分工：本 skill 偏 **SDR 通用 RF**；Wi-Fi 攻防走 R29

## 工作流

```text
□ 法规与许可确认
□ 只收：识别中心频率与调制
□ GNU Radio / URH 分析
□ 重放仅屏蔽室且书面允许
□ 结论侧重：是否可未授权控制 / 加固建议
```

## 工具链

| 工具 | 用途 |
|------|------|
| RTL-SDR / HackRF（合规） | 收发硬件 |
| URH / GNU Radio | 分析 |
| Inspectrum | 信号 |

## 参考

- `references/sdr-lab-rules.md`
- `../wifi-wireless/` `../ot-ics/` `../hardware-security/`

## 任务完成自检

- [ ] 是否默认只收并记录法规边界？
- [ ] Checklist？