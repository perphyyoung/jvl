# AGENTS.md

本文件为开发规范。
功能范围、技术栈、迁移优先级见 [jvl开发计划.md](./jvl开发计划.md)。
命令以 `package.json` scripts 为准。

## 开发规范

- 只用 pnpm。禁用 npm。
- 命令用 `&&` 串联。
- 中文回答。中文注释。
- 单测与源文件同目录：`x.y` 对应 `x.test.y`。
- e2e 放根目录 `e2e/`。实际测试文件两位数字前缀，如 `01-repos.spec.ts`。辅助文件 `e2e-*` 命名，如 `e2e-helpers.ts`。
- `src/shared` 纯 TS。禁止 `vscode`、Node 全局。
- `src/extension` 管 VS Code API、`node:fs`、`node:child_process`。host 边界用 Zod 校验。
- `packages/webview` 纯浏览器 Vue。禁止 Node。
- 视图贡献必须写 `"type": "webview"`。缺它 VS Code 按 TreeView 处理，`resolveWebviewView` 不调用。
- esbuild host bundle 保留 `navigator: 'undefined'`。Zod JIT 探测在 VS Code Node 24 host 触发 navigator 报错。
- 禁止魔术数。用命名常量。
- 不猜方案。先复现，拿运行时证据，再改。
- 沙箱写项目外失败：停。改项目内路径；不行问用户。
- 改完跑 `pnpm check`。改 jj 调用/模板跑 `pnpm test:repo`。改视图接线/交互跑 `pnpm e2e`。
- 测试输出完整读。禁止截断后下结论。
- 收尾基于真实 diff 输出提交信息（有改动就输出）：
  - 概括当前工作副本的完整实际 diff，不是只概括本轮对话改动；未提交的历史改动仍在 diff 中也要纳入。
  - 生成前先跑 `jj diff`（或 `git diff`）并完整读取输出；`--stat` / `status` 只辅助，不得作为唯一依据。
  - 逐文件核对 diff 中的 `+/-` 行；提交信息里的文件、行为和术语必须能在 diff 中找到依据。
  - 格式遵守约定式提交 `<类型>[可选范围]: <描述>`，类型用 `rules` / `skill` / `e2e` / `test` / `feat` / `fix` / `docs` / `style` / `refactor` / `perf` / `build` / `ci` / `chore` / `revert`；非必要不加正文和脚注；提交信息用中文。
  - 以代码块给出提交信息，并换行写「输出结束」。
  - 代码改动必须 `pnpm check` 通过后才输出；纯文档改动不强制质量门。

## 验证分层

- 纯逻辑：Vitest，与源文件同目录。命令 `pnpm test`。
- 真实 jj：`src/**/*.repo.test.ts`。命令 `pnpm test:repo`。临时目录 `tmp/`。
- 扩展接线：`pnpm e2e`。Playwright 启动真实 VS Code + 临时 jj 仓库。
- 完整门禁：`pnpm check`。
- 打包：`pnpm package`。
- `pnpm e2e` 使用 VS Code 1.145.0，固定在 `.vscode-test/vscode-win32-x64-archive-1.145.0/Code.exe`。

## 日志

- release：写 VS Code 官方 Output 通道 `JVL`（`createOutputChannel('JVL', { log: true })`），不写文件、不轮转。
- dev 与 e2e：统一文件项目根 `jvl.log`；轮转：单文件上限 1 MiB，满后改名 `jvl.old.log`，只留当前 + old 两份。
- 级别：`debug` / `info` / `warn` / `error`。release 输出通道由 `LogOutputChannel` 级别控制；dev 文件记 `info` 以上，e2e 记 `debug`；console dev/release 只留 `warn` 以上，e2e 静音。
- extension host：`src/extension/logger.ts` 的 `getLogger()`。行首前缀：`[start]`、`[quit]`、`[scan]`、`[refresh]`、`[jj]`、`[config]`、`[webview]`、`[watch]`。
- webview：`bridge.ts` 的 `log(level, message)` 发给 host，host 加 `[renderer]` 写同一文件。
- e2e：`e2e/e2e-logger.ts` 写同一 `jvl.log`。fixtures 自动写 `▶` / `✓` / `✗`。`@vscode/test-electron` 用 `SilentReporter`，terminal 只留 Playwright 测试输出。
- 禁止静默 catch：捕获后至少写一条日志。

## 调试步骤

1. 先跑相关测试。完整读失败输出。
2. 定位：纯逻辑看单测；jj 行为看 `pnpm test:repo`；VS Code/webview 回归看 `pnpm e2e`；交互复现看 `playwright-cli`。
3. 用运行时证据确认。看日志、快照、console。禁止猜。
4. 修后重跑对应测试。收尾跑 `pnpm check`。

## 何时适用 playwright-cli

适用：

- 在真实 VS Code 看 webview DOM、快照、console、定位器。
- `pnpm e2e` 失败，需交互式复现。
- 临时验证消息桥、菜单、树/列表、diff 打开。

不适用：

- 不替代 `pnpm e2e` 回归。
- 不替代 Vitest 单测、`pnpm test:repo`。
- 不是测试运行器。
- 不替代 `pnpm check`。

## VS Code CDP 调试

`playwright-cli` 只管连接与交互，不负责启动 VS Code。启动参数固定，不写重复脚本：

- 可执行文件：`d:\py-code\jvl\.vscode-test\vscode-win32-x64-archive-1.145.0\Code.exe`。先跑一次 `pnpm e2e` 确保存在。
- 参数：`--remote-debugging-port=9222`、`--extensionDevelopmentPath=d:\py-code\jvl`、`--user-data-dir=d:\py-code\jvl\tmp\cdp\user-data`、`--extensions-dir=d:\py-code\jvl\tmp\cdp\extensions`、`--disable-workspace-trust`、`--new-window`、`--no-sandbox`、`--disable-gpu`。工作区固定 `d:\py-code\jvl\tmp\cdp\demo`。
- 工作区准备：`tmp\cdp\demo` 空目录执行 `jj git init --colocate`，写 `a.txt`。
- 进程后台保活。shell 退出会回收子进程。
- 沙箱阻止写 AppData：固定设 `LOCALAPPDATA=d:\py-code\jvl\tmp\localappdata`、`PWTEST_DAEMON_SESSION_DIR=d:\py-code\jvl\tmp\localappdata\ms-playwright\daemon`。

连接与交互按 skill 标准命令：

```powershell
playwright-cli attach --cdp=http://localhost:9222
playwright-cli snapshot
playwright-cli find "JVL"
```

- `attach` 后同 shell 串联命令。daemon 随 shell 结束退出。
- 常用：`snapshot`、`find`、`eval`、`console error`。
- webview 在 iframe。快照含嵌套 frame。
- 不用 `--config ... open`。VS Code Electron 会导航到 `about:blank`。只用 `attach --cdp`。
- 日志：项目根 `jvl.log`。exthost 日志在 `d:\py-code\jvl\tmp\cdp\user-data\logs\<time>\window1\exthost\`。

## 常见坑

- 视图不渲染：先查 `package.json` views 是否有 `"type": "webview"`。再查 `resolveWebviewView` 是否调用。
- Extension Host 启动报 `navigator`：查 esbuild host define。
- CDP 写 AppData：设 `LOCALAPPDATA` + `PWTEST_DAEMON_SESSION_DIR` 到项目 `tmp/`。
- VS Code 进程消失：启动 shell 已退出。后台保活。
