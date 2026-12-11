---
kind: upgrade-guide
description: "内置 DeepSeek API 路线现在默认停用，启用前不提供任何模型。"
---

# DeepSeek API 路线默认停用

[English](guide.md) | 中文

## 变更

由 `@deepseek-ai/dsh-llm-deepseek-api-key` 挂载的内置 DeepSeek API 路线（`deepseek-official`）现在默认停用。停用期间它不提供任何模型，输入框的模型选择器不会列出该路线的模型，模型调用也会被拒绝。Models 设置页仍会显示该提供商，并提供启用操作。

该路线由 `llm-deepseek` 设置段中的 `enabled` 键控制。单独挂载时默认值为 `true`，而随产品提供的基础 bundle 设置为 `enabled: false`；因此升级用户会看到路线处于停用状态，直到手动启用。DeepSeek 账号（`deepseek-account`）与其他第三方提供商不受影响。

## 迁移

1. 打开 **设置 → 模型 → 提供商**，找到 **DeepSeek API** 卡片。
2. 如果需要使用该路线，点击 **启用**。卡片会变为已配置或缺少密钥状态，其模型重新加入模型目录。
3. 也可以在 profile 配置中设置该键并重新加载：

   ```yaml
   - id: llm-deepseek
     config:
       enabled: true
   ```

4. 确认该路线的模型出现在 **设置 → 模型 → 模型目录** 以及输入框的模型选择器中。
5. 如需再次停用，在提供商卡片上点击 **停用**，或设置 `enabled: false`。
