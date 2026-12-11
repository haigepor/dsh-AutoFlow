# GitHub CLI

这个实验性插件为「变更请求」面板提供一个在 Host 上安装并登录 GitHub CLI 的入口。

插件会检查 `gh`，并执行 `gh auth status --hostname github.com`。未安装时，详情页可以在 Windows 上用 `winget`、在 macOS 上用 Homebrew 安装；已安装但未登录时，详情页会打开一个终端执行官方流程 `gh auth login --hostname github.com --git-protocol https --web`。变更请求面板读取同一份凭据存储，因此登录完成后无需重启即可读取 GitHub 变更请求。
