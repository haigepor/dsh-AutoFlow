# AutoFlow custom plugin index

English | [中文](README.zh.md)

`index.json` uses version 1 of the DeepSeek Harness marketplace format (`@deepseek-ai/dsh-plugin-market-index`).

## Add the index

1. Open **Plugins** in the sidebar. Open the menu next to **Add plugin** and select **Discover**.
2. Choose **Index sources** in the toolbar or **Add index source** for the first index.
3. Choose the source:
   - **Git**: enter `https://github.com/haigepor/dsh-AutoFlow`, the path `custom-plugins/marketplace/index.json`, and a Git reference such as `main-new`.
   - **JSON**: host `index.json` over HTTPS, for example on GitHub Pages, and paste its URL.

## Update and validate commit IDs

After pushing a new release, set each plugin version’s `commit` field in `index.json` to the full 40-character commit ID. Run:

```sh
node --import tsx/esm custom-plugins/marketplace/validate.mjs
```
