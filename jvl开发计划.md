# JVL 开发计划

> 目标：用 `d:\py-code\jvl` 从零重写 JVL。只保留核心功能。前端 Vue 3。先做 MVP：Repos / Changes / JJ Log。
> 参考功能：`d:\py-code\jj-view-local\py-changes.md`。

## 1. 范围

### MVP（本轮）

- [x] Activity Bar 容器 `JVL`，三个视图：Repositories / Changes / JJ Log
- [x] Repositories：扫描 workspace 一级子目录、聚焦、刷新、排序、变更数/冲突数/未推送数、右键 Untrack 仓库
- [x] Changes：聚焦仓库提交输入、Working Copy 分组、mutable 祖先分组、树/列表、打开 diff、Split Above/Below、Untrack 文件/文件夹、提交（禁空提交）
- [x] JJ Log：提交图（自算 lane）、chips
- [x] 刷新：`op_heads` 版本比较 + VS Code `FileSystemWatcher`；无 `@parcel/watcher`
- [x] 配置：`.jvl/jvl-config.json`（`track-repo`）、`jvl.*` 基础设置

### 后续（不在本轮）

- [ ] Line Blame / Line History
- [x] Commit Details 自定义编辑器
- [ ] Process Monitor
- [ ] 完整虚拟文件缓存/失败重试
- [ ] 多仓复杂摘要重试、e2e 全量迁移

## 2. 技术栈

| 层 | 选型 |
|---|---|
| 包管理 | pnpm workspace |
| Extension host | TypeScript 7.1 + esbuild |
| Webview | Vue 3.5 + Vite 8 + `@vitejs/plugin-vue` + `@vscode-elements/elements` + `@vscode/codicons` |
| 共享逻辑 | `src/shared`：纯 TS，无 `vscode`、无 Node 全局 |
| 校验 | Zod（host 边界） |
| Lint | Oxlint 1.98（TS/JS + `.vue` script 块） |
| Format | Oxfmt 0.83（精确锁版本；Vue/TS/JSON/Markdown） |
| Vue 类型检查 | `vue-tsc`（模板类型检查；Oxlint 不解析 Vue template） |
| 测试 | Vitest（含真实 jj 冒烟）+ Playwright e2e；规范见 [AGENTS.md](./AGENTS.md) |

## 3. 目录

```text
jvl/
  src/
    extension/    # extension.ts / jj.ts / repository-manager.ts / webview-html.ts / providers
    shared/       # types / template / parse / sort / tree / graph / op-heads
  packages/webview/ # Vue 3 + Vite（独立 TS 6 + vue-tsc）
  media/          # 图标
  e2e/            # 真实 VS Code e2e（规范见 AGENTS.md）
```

- 测试命名、e2e 命名、验证与调试规范见 [AGENTS.md](./AGENTS.md)

## 4. 迁移优先级

- [x] P0 工程骨架、构建、类型检查、Lint、单测入口 — `pnpm check` 通过
- [x] P1 shared：jj 模板/解析、排序、树、graph、op_heads 版本 — 单测通过
- [x] P2 extension：jj 调用、仓库扫描/聚焦/刷新、3 个 webview provider、命令 — 真实 jj 冒烟通过
- [x] P3 webview：Vue 三视图、消息桥、右键菜单、树/列表、diff 打开 — `pnpm build` 通过
- [x] P4 图标：活动栏图标改为向右开口 — 图标文件与 manifest 指向正确
- [x] P5 验证：按 [AGENTS.md](./AGENTS.md) 跑完整验证 — 全部通过

## 5. 关键决定

- 不引入 `@parcel/watcher`；watcher 用 VS Code API，刷新用 `op_heads` 版本跳过无变化。
- 不保留 `HostSystem` / `HostEnvironment` / `RemoteHostSystem`。
- 不保留 Svelte、`renderdag-ts`、`prettier`、`ts-pattern`、`which`、`vscode-uri`。
- 只读虚拟文件用 `TextDocumentContentProvider`（scheme `jvl-view`）。
- 提交草稿存 host，webview 用 `getState/setState`；不用 `retainContextWhenHidden` 保草稿。
- 命令/设置前缀用 `jvl.*`，避免与旧 `jj-view-local` 冲突。
- 图标：当前向下开口的图形改为向右开口，SVG 24×24，`currentColor`。
- Lint 用 Oxlint，格式化用 Oxfmt；`oxfmt` 锁精确版本，`pnpm check` 跑 `oxfmt --check`。
- Oxlint 只覆盖 `.vue` 的 `<script>` 块；模板类型错误交给 `vue-tsc`。
- `lint-core-isolation` / `lint-local-only` 这类自定义检查保留为 Node 脚本，Oxlint 不替代。

## 6. 验证与调试

见 [AGENTS.md](./AGENTS.md)。
