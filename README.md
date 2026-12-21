# JVL

VS Code 里的本地优先 Jujutsu (jj) UI。

> **基于 jj-view 改造。** JVL 是在原项目 [brychanrobot/jj-view](https://github.com/brychanrobot/jj-view) 的优秀基础上改造的。JVL 只保留本地核心功能，前端改为 Vue 3。与上游项目无关联，也不代表其官方立场。

## 功能

- Repositories：扫描 workspace 一级子目录、聚焦、排序、刷新、变更数、冲突数、未推送数、右键 Untrack 仓库。
- Changes：提交输入框、Working Copy 与 mutable 祖先分组（`@-n`）、树/列表切换并持久化、点击折叠目录、文件类型图标、右侧状态徽标、打开 diff、Split Above/Below、Untrack 文件/文件夹、禁止空提交。
- JJ Log：自算 lane 提交图、chips、root 显示 `root()`、单击行打开提交详情。
- Commit Details 自定义编辑器：查看和编辑描述、保存走 `jj describe`、revert、点击文件打开 diff、immutable 只读、外部变更刷新时保留未保存草稿。

## 要求

- VS Code 1.104 或更高。
- `jj` 在 PATH，或设置 `jvl.binaryPath`。
- 开发需要 pnpm、Node。

## 使用

1. 安装：`pnpm package` 生成 `jvl-win32-x64-<version>.vsix`，在 VS Code 里 Install from VSIX。
2. 打开含 `.jj` 的工作区。
3. 点 Activity Bar 的 JVL 图标。
4. 打开提交详情：JJ Log 单击行；或命令面板执行 `Open Commit Details`。
5. Changes 切树/列表：标题栏菜单 `View as Tree` / `View as List`。

## 设置

- `jvl.binaryPath`：jj 可执行文件路径，默认 `""`，空则用 PATH 里的 `jj`。
- `jvl.detectSubRepositories`：扫描 workspace 一级子目录里的仓库，默认 `true`。
- `jvl.scanRepositories`：额外扫描目录列表，默认 `[]`。
- `jvl.ignoredRepositories`：忽略的仓库目录列表，默认 `[]`。
- `jvl.changesDepth`：Changes 显示的 mutable 祖先层数，默认 `0`，0 表示全部。
- `jvl.logLimit`：JJ Log 最多显示提交数，默认 `200`，0 表示不限。
- `jvl.remoteLogDepth`：本地提交下方显示的远端提交数，默认 `10`，0 表示隐藏。
- `jvl.readTimeoutSeconds`：jj 读操作超时秒数，默认 `120`。

## 仓库配置

- `.jvl/jvl-config.json`：保存 `track-repo` 映射，`true` 追踪，`false` 隐藏。
- `.jvl/.gitignore`：内容 `*`，避免 `.jvl` 被 git 追踪。
- 扫描时只合并，不删除已有条目；损坏 JSON 只告警，不覆盖。

## 开发

```bash
pnpm install
pnpm test
pnpm check
pnpm test:repo
pnpm e2e
pnpm package
```

- `pnpm test`：Vitest 单元测试。
- `pnpm check`：格式检查、lint、类型检查、单测、构建。
- `pnpm test:repo`：真实 jj 冒烟测试。
- `pnpm e2e`：Playwright 启动真实 VS Code 和临时 jj 仓库。
- 目录：`src/extension`（VS Code API、jj 调用）、`src/shared`（纯 TS 逻辑）、`packages/webview`（Vue 3 + Vite）、`e2e`（Playwright）。
- 开发规范见 [AGENTS.md](./AGENTS.md)，范围与计划见 [jvl开发计划.md](./jvl开发计划.md)。
- 日志：dev 与 e2e 写项目根 `jvl.log`；release 写 `globalStorageUri/jvl.log`。

## License

Apache 2.0; see [`LICENSE`](LICENSE) for details.

Original work: Copyright 2026 Google LLC. Modifications in this fork are released under the same
license.
