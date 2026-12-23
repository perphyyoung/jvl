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

## 7. Changes 对齐（不含 Multi-File Diff）

排除项：`Show Multi-File Diff` 不实现，不出现在 hover、右键菜单、分组菜单。

### P0 交互框架

- [x] `src/shared/change-actions.ts`：按行类型与分组状态计算动作列表，补单测。
- [x] `ContextMenu.vue` 对齐原项目：图标、分组分隔线、Esc/上下键、点击外部/右键关闭、视口边缘防溢出。
- [x] 文件行 hover 图标容器：状态徽标左侧，仅 hover/focus-within 显示；文件夹行无 hover 图标。
- [x] 文件行动作：Open Changes（hover + 菜单）、Split Above/Below（菜单）、Untrack（working copy，菜单）。
- [x] 文件夹行动作：Untrack（working copy，菜单）。
- [x] 样式对齐原项目：18×18 图标按钮、hover 背景、danger 态、状态徽标固定最右。

### P1 文件级 jj 操作

- [x] Restore：`jj restore [--changes-in <rev>] -- <paths>`；hover + 菜单；所有文件行。
- [x] Squash Files into Parent：`jj squash -r <rev> -u -- <paths>`；条件父提交 mutable。
- [x] Squash Files into Ancestor：QuickPick 选 mutable 祖先，`jj squash --from <rev> --into <ancestor> -u -- <paths>`；条件存在多个祖先。
- [x] Squash Files into Child：0 个子提交报错，1 个自动选，多个 QuickPick；`jj squash --from <rev> --into <child> -u -- <paths>`；条件非 working copy 或有子提交。
- [x] 快照补充字段：`parentMutable`、`hasChild`、`canSquash`；`multipleAncestors` 由 webview 按祖先列表计算。
- [x] `JjClient` 新增：`restore`、`squashRevision`、`getChildren`。
- [x] repo 测试覆盖 restore 与三种 squash files。

### P2 分组级操作（分组头 hover + 右键）

- [x] Working Copy 组：Absorb（`jj absorb`）、Abandon（`jj abandon <rev>`）；按条件显示。
- [x] Ancestor 组：Squash into Parent、Squash into Ancestor、Show Details（复用 `openCommitDetails`）、Edit（`jj edit <rev>`）。
- [x] 描述合并对齐原项目：源与目标描述都非空时走临时 `SQUASH_MSG` 编辑 + 完成命令；否则直接 `jj squash --from <rev> --into <target>`。
- [x] `JjClient` 新增：`absorb`、`abandon`、`edit`；祖先 QuickPick 排除当前 revision。
- [x] repo 测试覆盖 absorb、abandon、edit、squash revision into parent/ancestor。

### P3 验证与收尾

- [x] 单测：动作规则（working copy、mutable 祖先、immutable、多祖先、有子提交、文件夹）。
- [x] e2e：hover 图标、右键菜单分组、Open Changes、Split、Untrack、Restore、分组动作入口。
- [x] 全量 `pnpm check`、`pnpm test:repo`、`pnpm e2e`。
- [x] 确认菜单中无 `Show Multi-File Diff`。
