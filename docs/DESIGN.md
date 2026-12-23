# 工程模式插件 · 设计文档

日期：2026-12-24  
目标运行版本：DeepSeek Harness `0.3.0-rc.5`（`engines.dsh: ^0.3.0-rc.5`）  
实现目录：本仓库根目录（`gong_cheng_mod/`）

## 1. 需求（用户原话要点）

1. 插件名为“工程模式”，可上传到 GitHub 仓库，并且能从 DeepSeek Harness 的“添加插件”处用 GitHub 仓库地址安装；安装后出现在“已安装插件”中，显示插件信息与开启/关闭状态。
2. 插件开启时，在“设置 → Agent 预设 → 自定义”中动态出现“工程模式”预设；关闭时该预设消失。
3. 选中“工程模式”后，Agent 拥有与“创造模式”一样的功能，并额外按工程模式工作：
   - 先主动采访，一问一答、最多 10 轮，用非专业人士能听懂的简洁语言，并给出适合的选项；
   - 把项目的需求、目标、实现方式、效果图、额外补充写成 Markdown 文档，交给用户审核；
   - 用户不满意则继续采访/修订，直到用户批准；批准后严格按需求制作；
   - 每到一个阶段向用户做一次简洁的进度汇报；
   - 完工时生成一份 Markdown 报告：生成的文件位置、修改了哪些文件、改了什么内容、对电脑和系统设置做了哪些改动等。
4. 文件边界：工程模式对话产生的所有文件只放在对应工作区下、对应会话的新文件夹内。
5. 安全边界（用户追加）：工程模式下，未经用户批准，Agent 禁止修改 C 盘文件、修改系统文件、在 C 盘创建文件。
6. 本次对话的全部文件放在当前工作区 `gong_cheng_mod/` 下；最终插件上传到 <https://github.com/computer032/dsh_Engineering>。

## 2. 目标与非目标

### 目标
- 一条命令（粘贴 GitHub URL）即可安装；离线/本地路径也可安装用于开发。
- 开关状态与“工程模式”预设可用性严格一致。
- 工程模式的每一步（采访→需求文档→审核→制作→阶段汇报→完工报告）都有真实的工具、状态和文件留痕，而不是只靠提示词“自觉”。
- 文件隔离与 C 盘/系统保护是**可执行的守护**，并能在被拒时给出可操作的中文指引。
- 零运行时 npm 依赖（只用 Node 内置模块与宿主提供的服务），避免安装构建脚本。

### 非目标
- 不是多租户安全沙箱，不替代 DSH 的 `sandboxPolicy` / `approval` / 操作系统权限。
- 不实现独立的 UI 页面或自定义客户端组件：插件只通过已安装插件列表、DSH 原生问答控件、Agent 预设列表呈现。
- 不自动改用户的默认预设，不替用户点击“批准”。
- 不承诺跨 DSH 大版本兼容；复制自创造模式的清单需要在后续版本复核。

## 3. 架构

```
bundle (dsh-engineering-mode)
  package.json  dsh.bundle.patch → cordis.patch.yml
  cordis.patch.yml  → insert Host plugin id=gong-cheng-mode
  index.js        → Cordis Host plugin
    ├─ ctx.agentPresets.register({id:'engineering', name:'工程模式', plugins: […]})  ← 动态预设（开启即有）
    ├─ 监听 agent/created / agent-preset/selected / agent/disposed
    │    └─ attach(agent)：在 agent.ctx 上注册
    │         • systemPrompt.section('engineering-mode', order 550)
    │         • 8 个 ctx.tools.register(...) 工程模式工具
    │         • ctx.tools.guard(...) 文件 / 系统守护
    └─ ctx.effect 清理：插件卸载 → 取消预设注册 + 撤下所有 agent 的注册
```

- **预设动态注册**：`ctx.agentPresets.register(definition)` 在插件 `apply` 里 `await`，返回 `unregister`。插件停用时调用它；注册表删除 definition 后，预设从 roster 消失。这就是“开启有、关闭无”的机制。
- **为什么不用静态 patch**：静态 `preset-engineering` 行不会随插件开关消失；动态注册从机制上绑定到插件生命周期。
- **预设内容**：`lib/preset.js` 的 `buildEngineeringPlugins()` 逐项复制 `@deepseek-ai/dsh-web-app/presets/cordis.patch.yml`（DSH 0.3.0-rc.5）的插件组合，把 YAML 里的 `!!js` 条件改成运行时布尔值（平台、`profileContext` 是否存在、dsh-doc 技能目录）。个人说明（persona）文字换成工程模式角色。
- **按 Agent 作用域挂载**：不是全局注册工具，而是通过 `agent/created` 和 `agent-preset/selected` 事件找到使用 `engineering` 预设的 agent，在 `agent.ctx` 上注册提示词、工具与 guard。切换预设时撤下；agent 释放或插件卸载时也撤下。
- **工具**：`lib/tool-definitions.js` 只构造 `ToolDefinition` 形状的普通对象（不 import DSH 包），执行体交给 `EngineeringSession`（`lib/session.js`）。
- **状态与文档**：全部在会话文件夹内。`.engineering/state.json` 是唯一状态；`.engineering/audit.jsonl` 追加审计；`docs/*.md` 面向用户。
- **守护**：`lib/guard.js` 是纯函数；`index.js` 的 guard 闭包每次从磁盘读状态再调用它，因此重启/恢复会话后策略仍一致。

### 关键决策

| 决策 | 原因 |
| --- | --- |
| 预设 id 用 `engineering` | 稳定、ASCII；名称“工程模式”通过 preset.name 自带，不依赖宿主语言包 |
| 预设 `order: 6` | 与现有自定义“QQ 纯聊天”同序，按 id 排序；对现有预设无侵入 |
| 不静态声明 preset 行 | 必须随插件开关而出现/消失 |
| 用 `userQuestions.ask` 直接做采访与审核 | 让“提问/审核/授权”是真实的用户交互，而不是模型可以编造的文本；也天然复用 DSH 的原生问答 UI |
| 采访状态用独立工具维护 | 轮数上限、审核门禁、完成门禁都可验证、可测试 |
| 工程模式工具用 `engineering_` 前缀并放在 Agent 作用域 | 不和标准工具重名；不污染其它预设 |
| 完成报告由插件扫描文件夹自动生成 | 文件位置/大小/修改时间是事实，不靠模型口述；模型只需补充“改了什么、验证了什么” |
| 状态放 `.engineering/` 并保护 | 防止模型用 write/edit/pwsh 改写状态绕过“批准前禁止写入” |

## 4. 会话状态机

```
(无状态) --engineering_begin--> interviewing
interviewing --engineering_interview (1..10)--> interviewing
interviewing --engineering_write_spec--> awaiting_review
awaiting_review --engineering_review(不批准)--> interviewing
awaiting_review --engineering_review(批准)--> approved
approved --engineering_write_spec--> awaiting_review     （需求变更，重新审核）
approved --engineering_interview--> approved             （仍 ≤10 轮，用于补充需求）
approved --engineering_progress (n 次)--> approved
approved --engineering_finish--> completed
completed --engineering_progress / engineering_finish / writeSpec / interview--> …
```

- **采访预算**：`state.interviewRounds` 跨整个会话累计（被拒后继续采访也算），`maxInterviewRounds = 10`。第 11 次直接报错，并提示去写需求文档。
- **审核门禁**：`engineering_review` 只接受 `awaiting_review`；`engineering_progress`、`engineering_finish` 只接受 `approved/completed`；`writeSpec` 必须在至少 1 轮采访之后。
- **写入门槛**：guard 在阶段不是 `approved/completed`（或尚无状态）时拒绝 `write/edit/apply_patch/pwsh/bash/subagent/subagent_fork/workflow`；其余只读/调研工具和 `engineering_*` 不受影响。

### 工程模式工具

| 工具 | 作用 | 主要文件 |
| --- | --- | --- |
| `engineering_begin` | 创建会话文件夹与初始状态；幂等 | `.engineering/state.json` |
| `engineering_interview` | 通过 `ctx.userQuestions.ask` 发起一轮采访，等待用户回答并计数，最多 10 轮 | `docs/采访记录.md` |
| `engineering_write_spec` | 写入/更新需求文档并保留历史版本，阶段→`awaiting_review` | `docs/需求文档.md`、`docs/需求文档-历史/vN.md` |
| `engineering_review` | 展示需求文档并请用户选择“批准，开始制作 / 不批准，继续采访修改”，记录意见 | `docs/审核记录.md` |
| `engineering_progress` | 记录一个阶段的简报 | `docs/进度报告.md` |
| `engineering_request_access` | 向用户申请访问会话文件夹之外的路径或修改系统设置的权限；批准后写入 `state.grants` | `state.json`、audit |
| `engineering_finish` | 扫描文件夹并生成完工报告；阶段→`completed` | `docs/完工报告.md` |
| `engineering_status` | 只读查看阶段、轮数、版本、授权与下一步 | — |

所有工具的参数在 `lib/tool-definitions.js` 声明 JSON Schema，在 `lib/session.js` 再做显式校验（不依赖 `defineTool`，因此插件不 import 任何 DSH 包）。

## 5. 文件隔离与守护规则

### 5.1 会话文件夹

`<workspace>/gong_cheng_mod/sessions/<safe(sessionId)>/`。`sessionId` 经 `safeSegment()`：只保留 `[A-Za-z0-9._-]`，去掉路径分隔符、前导点，避开 Windows 保留名；即使传 `../../x` 也只会成为 sessions 下的一个普通子目录。测试覆盖了穿越向量。

### 5.2 守护（`evaluateEngineeringGuard`）

| 工具 | 规则 |
| --- | --- |
| `write` / `edit` | `file_path` 相对工作区解析。目标在会话文件夹内→放行；在 `.engineering/` 或受管文档（`需求文档.md`、`采访记录.md`、`进度报告.md`、`审核记录.md`、`完工报告.md`、`需求文档-历史/`）→拒绝；文件夹外→必须命中 `state.grants[].paths` 才放行。错误信息指引用 `engineering_request_access`。 |
| `apply_patch` | 解析 `*** Add File/Update File/Delete File/Move to:` 目标路径，逐个按上条检查。解析不到目标→拒绝。 |
| `pwsh` / `bash` | 必须给出 `workdir`，且 `workdir` 在会话文件夹内或命中授权目录。然后审计 `command`：`.engineering` 路径→拒绝；`..` 段→拒绝；出现未获批准/未授权的 Windows 盘符绝对路径/带引号的绝对路径→拒绝；出现系统目录环境变量或系统修改命令模式（写注册表、计划任务、服务、`setx`、ACL、关机、系统功能、全局包安装、`git config --global/--system` 等）→没有 `state.grants[].system === true` 就拒绝。 |
| `subagent` / `subagent_fork` / `workflow` | 批准前一律拒绝（它们可能代替主 Agent 写文件）；批准后放行，其实际工具调用若落入同一 guard 作用域仍按上面规则检查。 |
| `engineering_*` | 由工具自身检查阶段与权限，guard 直接放行。 |
| 其它只读/调研工具 | 不拦截（`read`、`glob`、`grep`、`web_search`、`cordis_inspect` 等）。 |

**授权的粒度与生效**：`engineering_request_access` 的参数是 `{reason, paths?, system?}`。批准后，`paths`（按工作区解析成绝对路径）加入 `state.grants`，`system: true` 记录系统授权。规则是“授权根目录的后代都允许”，只在当前会话有效（状态随会话文件夹保存），并写入审计与完工报告。授权与“需求文档批准”相互独立：批准了需求文档，不代表可以改 C 盘；要改 C 盘/系统，仍需单独批准。

### 5.3 安全边界与限制（诚实声明）

- 守护是**静态、保守、启发式**的：它无法完美解析任意 PowerShell（变量拼接路径、编码命令、后台进程、.NET 方法、别名等都可能绕过静态检查）。真正的强制边界仍是 DSH 的 `sandboxPolicy`（`workspace-write` 等）与操作系统权限；本插件不修改、也不绕过它们。
- 在 `approval: never` 的会话里，DSH 自带的沙箱升级审批会被自动拒绝；但工程模式自己的 `engineering_request_access` 走的是普通用户问答（`userQuestions`），用户仍然可以明确批准或拒绝。批准后若沙箱仍拒绝某个 C 盘 shell 写入，属于沙箱配置，需要用户调整权限预设或沙箱范围，插件不会自动降级安全设置。
- 文件系统工具（write/edit/apply_patch）经过的是 DSH 的 `ctx.fs` 与沙箱；我们的 guard 在其之前执行。若会话处于只读沙箱，批准后仍会被 DSH 沙箱拒绝，这是预期行为。
- 当前实现只覆盖本版本的标准工具名（`write/edit/apply_patch/pwsh/bash/subagent/...`）；已安装的其它插件新增的“可写”工具不在白名单式拦截范围内。`engineering_status` 等工程模式工具不拦截。
- 若不希望守护影响，用户可在“插件”页关闭本插件；关闭后工程模式预设也会从列表中消失。

## 6. 完工报告内容

`engineering_finish` 调用 `renderCompletionReport` 生成 `docs/完工报告.md`，内容包括：

1. 基本信息：项目名、会话 ID、工作区、会话文件夹、创建/完工时间、需求版本、采访轮数、阶段次数；
2. 对话生成的文件位置：真实扫描会话文件夹得到的相对路径、大小、最后修改时间与改动说明；
3. 逐文件改动说明：由 Agent 传给 `engineering_finish.file_changes` 的 `{path, change}`；路径必须是会话文件夹内；
4. 电脑与系统设置改动：`state.grants`（用户批准过哪些路径/系统设置）+ Agent 申报的实际系统改动；没有也会明确说明“未记录”；
5. 验证与验收：Agent 传入的验证方式和结果；
6. 已知问题/未完成事项；
7. 过程记录：采访轮数、审核历史（批准/不批准及意见）、每个阶段的时间/摘要/下一步；最后附项目总结。

## 7. 测试策略

- `tests/paths.test.mjs`：会话文件夹生成、路径穿越向量、跨平台大小写、包含关系。
- `tests/guard.test.mjs`：批准前拦截、批准后放行；文件夹外/ C 盘 / 受管文档 / `.engineering` 保护；`apply_patch` 目标解析；shell 的 workdir、绝对路径、`..`、系统命令与系统授权；只读工具不误拦。
- `tests/state.test.mjs`：初始状态、读写往返、损坏状态报错、审计 JSONL、受管路径。
- `tests/session.test.mjs`：完整状态机（含 10 轮上限、拒绝→采访→修订→批准、授权、完工报告、越界 file_changes 拒绝）与工具定义形状。
- `tests/preset.test.mjs`：与创造模式的插件清单对应、平台/profile 条件、技能目录、提示词关键词。
- `tests/static-check.mjs` + `npm run check`：包清单、导出、`engines.dsh`、locale 标题、图标尺寸与无脚本、Host 模块可在普通 Node 下 import 且导出 `apply` / `inject`。

另外进行实机安装验证（通过 `plugin_manager` 安装本目录、观察 `application: applied`），以及在 Web GUI 中确认“已安装插件”与“Agent 预设 → 自定义”的显示与开关联动；结果见 [完工报告.md](完工报告.md) 与验证记录。
