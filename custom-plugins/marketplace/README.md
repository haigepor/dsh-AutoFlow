# AutoFlow 自定义插件源索引

`index.json` 遵循 DeepSeek Harness 插件市场格式 1（`@deepseek-ai/dsh-plugin-market-index`），可直接作为 DSH「插件 → 发现 → 索引源」的自定义插件来源使用。

## 添加方式

1. 打开左侧栏 **插件** 页面，切换到 **发现** 标签页。
2. 点击工具栏中的 **索引源** 按钮。
3. 支持两种添加方式：
   - **Git 仓库模式**：填入仓库地址 `https://github.com/haigepor/dsh-AutoFlow`，索引文件路径填 `custom-plugins/marketplace/index.json`，Git 引用填对应分支（如 `main-new`）。
   - **JSON 直连模式**：将 `index.json` 托管到任意 HTTPS 地址（如 GitHub Raw / GitHub Pages）后直接粘贴 URL。

## 校验与更新提交哈希

发布新提交后，把 `index.json` 中各插件版本的 `commit` 更新为已推送的 40 位提交哈希，并运行校验脚本：

```sh
node --import tsx/esm custom-plugins/marketplace/validate.mjs
```
