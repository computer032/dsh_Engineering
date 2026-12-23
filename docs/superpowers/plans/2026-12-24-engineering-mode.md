# 工程模式（Engineering Mode）插件实施计划

> **For agentic workers:** 本计划已由本会话按“原生执行”方式落地；步骤用 checkbox 记录实际状态。设计依据：`docs/DESIGN.md`。

**Goal:** 交付一个可通过 GitHub 安装、开启后出现“工程模式”自定义 Agent 预设、具备需求采访/需求文档审核/阶段汇报/文件隔离/完工报告与 C 盘保护的可运行 DSH 插件。

**Architecture:** 单个零依赖 Host 插件 bundle。`apply()` 动态调用 `ctx.agentPresets.register()`；为使用 `engineering` 预设的 Agent 在 `agent.ctx` 上挂提示词、8 个工程模式工具与 guard；所有状态与产出写入 `<workspace>/gong_cheng_mod/sessions/<sessionId>/`。

**Tech Stack:** Node.js 24 ESM、纯 JS、DSH `0.3.0-rc.5` Host API（`agentPresets`、`tools`、`systemPrompt`、`agent` 事件、`userQuestions`）、`node:test`。

**Spec:** `docs/DESIGN.md`（需求原文、目标/非目标、状态机、守护规则、已知限制）

## Global Constraints
- 插件名称“工程模式”；预设 id `engineering`；自定义预设仅在插件开启时存在。
- 采访最多 10 轮；每轮 1–3 问；语言通俗、带选项；需求文档必须经用户明确批准才能制作。
- 所有项目文件只写入会话专属文件夹 `<workspace>/gong_cheng_mod/sessions/<sessionId>/`。
- 未经用户批准禁止修改/创建 C 盘文件、修改系统文件与系统设置。
- 所有本次文件在 `gong_cheng_mod/` 中；最终推送 GitHub `computer032/dsh_Engineering`。
- `engines.dsh: ^0.3.0-rc.5`；无运行时依赖、无构建脚本。
- 不能只靠提示词：门禁、上限、文件路径与授权需有可测试的执行逻辑。

## Review Focus
- 第 11 次 `engineering_interview` 必须被拒绝，且前 10 次成功 → `tests/session.test.mjs`。
- `write` 目标为 `C:\...` 或文件夹外，在批准需求后仍必须被拒；`engineering_request_access` 批准后才允许 → `tests/guard.test.mjs` / `tests/session.test.mjs`。
- `.engineering/state.json` 与受管文档不能经由 write/edit/pwsh 绕过改写 → `tests/guard.test.mjs`。
- `pwsh` 不带 workdir、带 `..`、带外部绝对路径、带注册表/服务命令时必须被拒（除非有系统授权）。
- 关闭插件时预设消失、重新开启时恢复；预设在 Agent 切换时正确 attach/detach → 通过实机插件开关 + GUI 验证记录于 `docs/验证记录.md`。

---

### Task 1: 纯路径与状态模块
**Files:** `lib/paths.js`, `lib/state.js`, `tests/paths.test.mjs`, `tests/state.test.mjs`
- [x] 先写失败测试（会话文件夹、穿越向量、大小写、受管路径）。
- [x] 实现 `safeSegment` / `sessionFolder` / `isWithin` / `managedPaths` / `loadState` 等。
- [x] `node --test tests/paths.test.mjs tests/state.test.mjs` 全部通过。

### Task 2: 工程守护规则
**Files:** `lib/guard.js`, `tests/guard.test.mjs`
- [x] 测试：批准前拦截；文件夹外/C 盘；受管文档与 `.engineering`；apply_patch；pwsh workdir/绝对路径/`..`/系统命令；系统授权；只读工具放行。
- [x] 实现 `evaluateEngineeringGuard`、`checkShellCommand`、`parsePatchTargets`、`isGranted`。
- [x] 测试通过。

### Task 3: 会话状态机与文档
**Files:** `lib/markdown.js`, `lib/session.js`, `tests/session.test.mjs`
- [x] 测试：begin 幂等、interview 计数与 10 轮上限、writeSpec 版本、review 拒绝/批准、progress、requestAccess、finish 报告、越界 file_changes 拒绝。
- [x] 实现 `EngineeringSession`：`begin` / `interview` / `writeSpec` / `review` / `progress` / `requestAccess` / `finish` / `status`。
- [x] 测试通过。

### Task 4: 预设组成、提示词与工具定义
**Files:** `lib/preset.js`, `lib/tool-definitions.js`, `tests/preset.test.mjs`
- [x] 测试：创造模式清单齐全、平台/profile 条件、dsh-doc 技能、提示词关键词、工具形状。
- [x] 从 `@deepseek-ai/dsh-web-app/presets/cordis.patch.yml` 复制组件清单并转成运行期布尔条件。
- [x] 实现 8 个工程模式工具定义（JSON Schema + execute）。
- [x] 测试通过。

### Task 5: Host 插件装配（动态预设 + 按 Agent 挂载）
**Files:** `index.js`
- [x] `apply()`：`await ctx.agentPresets.register(...)` + effect 撤销。
- [x] 监听 `agent/created`、`agent-preset/selected`、`agent/disposed`，挂载/卸下提示词、工具与 guard。
- [x] 插件停用时撤销预设与所有挂载；重启后对已存在 engineering Agent 重新 attach。
- [x] 不 import 任何 DSH 包（只依赖 Node 内置模块）；普通 Node 下可 import。

### Task 6: 元数据、图标、文档
**Files:** `package.json`, `cordis.patch.yml`, `locale/*.json`, `icon.svg`, `README.md`, `LICENSE`, `docs/*`, `.gitignore`
- [x] 包名、`engines.dsh`、`exports`、`files`、`dsh.bundle.patch`。
- [x] 中英 locale 标题「工程模式 / Engineering mode」与能力说明；原创 36×36 圆规刻度图标。
- [x] README、DESIGN、USAGE、PUBLISHING、本计划。
- [x] `node tests/static-check.mjs` 通过。

### Task 7: 实机安装与GUI验证
- [x] `node --test tests/*.test.mjs` 全部通过；`npm run check` 通过。
- [x] `plugin_manager install_bundle` 安装本目录（绝对路径）→ `application: applied`，`fiberPhase: active`。
- [x] 已安装插件栏显示“工程模式”、开关（开）与说明；图标为圆规 + 刻度尺。
- [x] 设置 → Agent 预设 → 自定义 显示“工程模式”；关闭→消失；重开→恢复。
- [x] 记录结果至 `docs/验证记录.md`；截图保存在本地 `evidence/`（含个人信息，未提交、未入包）。
- [x] 真实新会话 E2E：选“工程模式”→ 调 `engineering_begin` → 第 1 轮问题卡片 → 提交回答 → 第 2 轮问题；落盘 `gong_cheng_mod/sessions/<会话ID>/.engineering/state.json`（rounds=1）与 `docs/采访记录.md`。

### Task 8: 提交并上传 GitHub
- [x] `git init`、提交源码（不含会话运行时 `/sessions/`、本地 `evidence/`）→ 首发提交 `5796081`。
- [x] 用户已在浏览器登录 GitHub；通过本机 Git Credential Manager 完成 `git push -u origin main`（不读取/不保存密码文本）。
- [x] 验证远程仓库可读：`git ls-remote origin` 与本地 HEAD 一致；GitHub API 确认 public、默认分支 main。
- [x] 用 GitHub URL 走了一次真实安装验证：移除本地 link 安装 →（清理残留 junction 后）`install_bundle https://github.com/computer032/dsh_Engineering` → `application: applied` → 已安装插件 active → 预设重新出现。详见 `docs/验证记录.md` 第 6 节。
- [x] 生成最终 `docs/完工报告.md`（本次构建的文件位置、改动说明、系统改动、验证与遗留）。
