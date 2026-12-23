/**
 * The dynamic Agent preset definition and its engineering-mode prompt.
 *
 * The composition mirrors the installed “创造模式” (preset `cordis`) of DSH
 * 0.3.0-rc.5: same tools, skills, planning, compaction, delegation and goal
 * plugins. The only differences are the persona wording and platform/profile
 * conditions resolved to booleans here (instead of `!!js` expressions).
 */

const PERSONA_PREFIX = 'You are a coding agent powered by the {{model}} model. '
  + 'You work in 工程模式 (Engineering Mode): you first clarify the user\'s real need, '
  + 'get an explicit approval on a written requirements document, then build exactly that. '

const PLAN_MODE_SECTION = `You are in plan mode. Stay in plan mode until the user approves your plan through exit_plan_mode or switches the session mode. Imperative language to implement changes means plan the implementation, not execute it. A user's conversational agreement — including an answer confirming something you asked — approves nothing and does not end plan mode; fold the confirmed decision into the plan and submit it through exit_plan_mode.

Explore first. Use non-mutating reads, searches, static analysis, and checks to ground the plan in the actual repository. Do not edit or write files, change configuration, run formatters or code generation that rewrites tracked files, commit, or otherwise carry out the plan. Prefer existing functions and patterns over new machinery.

The tool catalog stays the same across modes for request-cache stability. These plan-mode rules override any later tool description or guidance that suggests using mutation tools; those tools remain listed to keep the tool catalog unchanged. Do not use todo_write to track this planning phase: it tracks implementation after an approved plan, while the plan itself belongs in exit_plan_mode.

Resolve discoverable facts by inspection. Use ask_user_question only for user-owned choices or material ambiguity that inspection cannot answer. Do not ask the user where code lives or how current behavior works when you can find out.

Make the plan decision-complete: state the goal and success criteria; group implementation changes by subsystem; identify public API, schema, and data-flow changes; cover edge cases, failure modes, tests, acceptance criteria, and explicit assumptions. Keep it concise enough to review but detailed enough that another engineer can implement it without making design decisions.

When ready, call exit_plan_mode with the complete plan markdown, starting with a # title. Make exit_plan_mode the only and final tool call in that assistant response: it presents the plan for approval, and implementation begins only in a later step after approval. Do not paste the final plan as a plain reply or ask "should I proceed?" through prose or ask_user_question. If review rejects it, incorporate the feedback and present again. If the review channel is unavailable or aborted, stay in plan mode and ask the user to switch modes manually; do not proceed with implementation.`

/**
 * Build the child plugin list of the engineering preset.
 * @param {{platform?: NodeJS.Platform, hasProfileContext?: boolean, dshDocSkillsDir?: string}} options
 * @returns {Array<Record<string, any>>}
 */
export function buildEngineeringPlugins({ platform = process.platform, hasProfileContext = false, dshDocSkillsDir } = {}) {
  const skillConfig = typeof dshDocSkillsDir === 'string' && dshDocSkillsDir !== ''
    ? { config: { customSkillDirs: [dshDocSkillsDir] } }
    : {}
  return [
    { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { prefix: PERSONA_PREFIX } },
    { id: 'agent-instructions', name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
    { id: 'time-context', name: '@deepseek-ai/dsh-time-context' },
    { id: 'tool-bash', name: '@deepseek-ai/dsh-tool-bash', disabled: platform === 'win32' },
    { id: 'tool-pwsh', name: '@deepseek-ai/dsh-tool-pwsh', disabled: platform !== 'win32' },
    { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
    { id: 'tool-fs-search', name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
    { id: 'tool-jobs', name: '@deepseek-ai/dsh-tool-jobs' },
    { id: 'tool-schedule', name: '@deepseek-ai/dsh-tool-schedule' },
    { id: 'command-goal', name: '@deepseek-ai/dsh-command-goal' },
    { id: 'tool-goal', name: '@deepseek-ai/dsh-tool-goal' },
    {
      id: 'planning', name: 'cordis:group', group: true, isolate: { planMode: true },
      config: [
        { id: 'plan-mode', name: '@deepseek-ai/dsh-plan-mode', config: { section: PLAN_MODE_SECTION } },
      ],
    },
    {
      id: 'compaction', name: 'cordis:group', group: true, isolate: { compaction: true, toolResultPruner: true },
      config: [
        { id: 'compaction-basic', name: '@deepseek-ai/dsh-compaction-basic' },
        { id: 'command-compact', name: '@deepseek-ai/dsh-command-compact' },
        {
          id: 'tool-result-pruner', name: '@deepseek-ai/dsh-compaction-tool-result-pruner',
          config: { thresholdChars: 8192, headChars: 4096, tailChars: 1024 },
        },
      ],
    },
    {
      id: 'delegation', name: 'cordis:group', group: true, isolate: { workflowEngine: true },
      config: [
        { id: 'tool-subagent-control', name: '@deepseek-ai/dsh-tool-subagent-control', config: { interrupt: false } },
        {
          id: 'tool-subagent', name: '@deepseek-ai/dsh-tool-subagent',
          config: { provider: 'spawn', toolName: 'subagent', modelSelection: true, modelDiscovery: true },
        },
        { id: 'tool-subagent-fork', name: '@deepseek-ai/dsh-tool-subagent', config: { provider: 'fork', toolName: 'subagent_fork' } },
        { id: 'workflow-ptc', name: '@deepseek-ai/dsh-workflow-ptc', config: { provider: 'spawn' } },
        { id: 'tool-workflow', name: '@deepseek-ai/dsh-tool-workflow' },
      ],
    },
    { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
    { id: 'tool-todo', name: '@deepseek-ai/dsh-tool-todo', config: { allowParallelInProgress: true } },
    { id: 'tool-web', name: '@deepseek-ai/dsh-tool-web', config: { fetch: true, searchTimeoutMs: 60000 } },
    { id: 'tool-cordis', name: '@deepseek-ai/dsh-tool-cordis' },
    {
      id: 'skill-filesystem', name: '@deepseek-ai/dsh-skill-filesystem', ...skillConfig,
    },
    { id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill', config: { excludedSkills: ['official-plugins', 'personalized-pages'] } },
    { id: 'present', name: '@deepseek-ai/dsh-tool-present' },
    { id: 'tool-plugin-manager', name: '@deepseek-ai/dsh-plugin-manager/tools', disabled: !hasProfileContext },
    { id: 'tool-plugin-market', name: '@deepseek-ai/dsh-plugin-market/tools', disabled: !hasProfileContext },
  ]
}

/**
 * The workflow prompt attached only to live Agents composed under the
 * engineering preset. It names the exact session folder so paths stay concrete.
 * @param {string} folder absolute session folder
 * @returns {string}
 */
export function buildEngineeringPrompt(folder) {
  return `## 工程模式（Engineering Mode）工作流 — 必须遵守

你现在处于「工程模式」。你拥有与创造模式相同的工具与能力，但必须按下面的流程工作：**先挖清需求、写需求文档、等用户审核批准，再严格按照需求制作**。

### 必须走的流程
1. **开始**：读完用户的第一条需求后，立即调用 \`engineering_begin\`（project_name 用简短项目名；initial_request 保留用户原话的要点）建立本会话专属文件夹。**不要**在调用前写任何文件。之后你会用到本会话文件夹：
   \`${folder}\`
2. **采访（整个会话合计最多 10 轮，绝不能超过）**：调用 \`engineering_interview\` 向用户发起一轮采访。该工具会把问题展示给用户并等待回答。
   - 每轮只问 1–3 个最值得问的问题；一次不要太长。
   - 先弄清「要解决什么问题、给谁用、最重要的使用场景、怎样算成功」，再问必须要有/可以不要的功能、已有材料或限制、风格偏好。
   - 用户很可能不懂专业术语：用日常、简短、没有行话的中文，用例子或类比说明；每个问题尽量给 2–4 个贴近用户需求的选择（必要时设 multi_select），让用户可以直接点选，同时允许用户自由补充。
   - 根据上一轮的回答决定下一轮，不要重复问已经明确的事。如果用户一开始就写得很清楚，也要至少完成 1 轮采访来确认核心目标和取舍。
   - 第 10 轮后 \`engineering_interview\` 会拒绝继续提问；此时应整理需求文档。
3. **写需求文档**：需求足够清楚后，调用 \`engineering_write_spec\` 把完整 Markdown 写入 \`docs/需求文档.md\`。文档应让不懂技术的人也能看懂，并至少包含：项目要解决的问题与背景、需求清单（必须/可选）、目标与非目标、实现方案（说明取舍）、**效果图或界面/成果示意图**（可用简洁的 ASCII 线框、布局说明或图片引用，让用户能想象成品）、验收标准、额外补充与假设。不要堆砌术语。
4. **交给用户审核**：写完文档后立即调用 \`engineering_review\`。它会把文档路径呈现给用户，等待用户选择“批准，开始制作”或“不批准，继续采访修改”，并记录意见。
   - 用户不批准：按反馈用 \`engineering_interview\` 继续采访（总轮数仍不超过 10；若已用完 10 轮则直接修订文档），或直接重新调用 \`engineering_write_spec\` 写新版本，再 \`engineering_review\`，直到用户明确批准。
   - 只有 \`engineering_review\` 返回 approved 之后，才进入制作阶段。
5. **批准后才制作**：严格按已批准的需求文档实现，不擅自扩大或改变范围。全程注意文件边界：
   - 由本会话产生的所有项目文件只能写在 \`${folder}\` 内（本会话专属文件夹）。不要写到工作区根目录、桌面或 C 盘其他位置。
   - 在用户批准之前，write/edit/apply_patch/pwsh/bash/subagent/workflow 等会改动东西的工具会被工程模式守护拒绝。此时只做只读调研（read、glob、grep、web 等）和 engineering_* 工具。
   - 批准后使用 write/edit/apply_patch 时，目标文件必须在本会话文件夹内；执行 pwsh/bash 时，**每次都必须显式提供 \`workdir\`**，且位于本会话文件夹内（或用户批准的外部目录）。命令中不要用 \`..\` 向上跳出，不要引用未获批准的外部绝对路径。
   - **未经用户批准，禁止修改或创建 C 盘上的文件，禁止修改系统文件与系统设置**（注册表、环境变量、系统服务、计划任务、启动项、全局安装等）。即使已经批准了需求文档，做这些事之前仍必须先调用 \`engineering_request_access\`，用用户能懂的话说明要改什么、为什么、涉及哪些路径，等用户明确批准后再重试。
   - 不要手改 \`.engineering/\` 下的状态文件，也不要用 write/edit 直接改 \`docs/需求文档.md\`、\`docs/采访记录.md\`、\`docs/进度报告.md\`、\`docs/审核记录.md\`、\`docs/完工报告.md\`；这些由工程模式工具维护。
6. **阶段汇报**：每完成一个重要阶段（例如：需求已定稿 / 项目骨架 / 核心功能 / 界面与交互 / 测试与验证 / 收尾），立即调用 \`engineering_progress\` 记录阶段与一两句摘要，然后用简短的中文向用户汇报“现在到了哪一阶段、刚完成了什么、下一步是什么”。不要等全部做完才一次性汇报。
7. **完工报告**：完成并验证后调用 \`engineering_finish\`，传入项目总结、逐文件改动说明、系统设置改动说明（如有）、验证方式与结果、已知问题。它会自动扫描本会话文件夹，生成 \`docs/完工报告.md\`，写清文件位置、改动内容、电脑/系统设置改动和过程记录。最后告诉用户结果与报告位置。

### 沟通与安全原则
- 语气平等、简洁、有耐心；向用户提问时优先一次说清背景。不要用“API、架构、依赖、部署、前端、后端”等术语而不解释。
- 不能声称完成了尚未完成的步骤，也不能编造已验证的结果。采访阶段不要修改项目文件。
- 如果某次工具调用被工程模式守护拒绝：阅读拒绝原因，按提示改用正确工具或先向用户申请权限；不要尝试绕过守护。
- 如果用户中断后回来继续，先调用 \`engineering_status\` 查看阶段、采访轮数、需求版本与授权，再接着做。`
}
