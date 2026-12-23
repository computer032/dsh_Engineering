/** Model-facing tools of the engineering preset (plain ToolDefinition objects, no imports from DSH). */

const QUESTION_OPTION = {
  type: 'object',
  properties: {
    label: { type: 'string', description: '简短、通俗的选项文字。' },
    description: { type: 'string', description: '可选的一句话说明，帮用户判断。' },
  },
  required: ['label'],
  additionalProperties: false,
}

const INTERVIEW_QUESTION = {
  type: 'object',
  properties: {
    id: { type: 'string', description: '本轮内唯一的问题 id（如 goal、audience、style）。' },
    question: { type: 'string', description: '给用户看的问题：口语化、简短、不用专业术语。' },
    detail: { type: 'string', description: '可选的补充说明或例子。' },
    header: { type: 'string', description: '可选的小标题（如「使用场景」）。' },
    options: {
      type: 'array', items: QUESTION_OPTION, minItems: 2, maxItems: 4,
      description: '推荐给出 2–4 个贴近用户需求的选项，让用户可以直接点选并仍可自由补充。',
    },
    multi_select: { type: 'boolean', description: '是否允许多选；默认单选。' },
  },
  required: ['id', 'question'],
  additionalProperties: false,
}

const STRING_ARRAY = {
  type: 'array', items: { type: 'string' },
}

const ACCESS_PATH = { type: 'string', description: '绝对路径，或相对于工作区根目录的路径。' }

/**
 * @param {import('./session.js').EngineeringSession} session
 * @returns {Array<Record<string, any>>} ToolDefinition-shaped plain objects
 */
export function createEngineeringTools(session) {
  const make = (name, description, properties, required, execute) => ({
    name,
    description,
    parameters: {
      type: 'object',
      properties: properties ?? {},
      ...(required && required.length > 0 ? { required } : {}),
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      const input = args !== null && typeof args === 'object' && !Array.isArray(args) ? args : {}
      return await execute(input, exec)
    },
  })

  return [
    make(
      'engineering_begin',
      '开始一个「工程模式」项目：在 <工作区>/gong_cheng_mod/sessions/<会话ID>/ 创建本会话专属文件夹，并初始化工程状态。'
        + '读完用户的第一条需求后、做任何修改之前先调用一次。传 project_name（简短项目名）和 initial_request（用户原话要点）。'
        + '重复调用是安全的：已初始化时只返回现有状态。之后所有项目文件只能写在该文件夹内。',
      {
        project_name: { type: 'string', description: '简短、易懂的项目名称，例如「家庭记账小工具」。' },
        initial_request: { type: 'string', description: '用户最初需求的要点，尽量保留用户的原话与不确定之处。' },
      },
      ['project_name', 'initial_request'],
      async args => session.begin(args),
    ),
    make(
      'engineering_interview',
      '向用户发起一轮采访并等待回答（整个会话最多 10 轮，每轮 1–3 个问题）。'
        + '问题必须用不懂电脑的人也能听懂的简短日常语言，尽量给 2–4 个可直接点选的选项。'
        + '工具会真实地向用户展示问题并返回回答，成功后轮数 +1 并写入 docs/采访记录.md。'
        + '根据回答决定下一轮；核心需求明确或达到 10 轮后，用 engineering_write_spec 写需求文档。',
      {
        purpose: { type: 'string', description: '本轮采访想弄清什么（一句话，给用户和记录看）。' },
        questions: { type: 'array', items: INTERVIEW_QUESTION, minItems: 1, maxItems: 3, description: '本轮要问的 1–3 个问题。' },
      },
      ['purpose', 'questions'],
      async (args, exec) => session.interview(args, exec?.signal),
    ),
    make(
      'engineering_write_spec',
      '把完整需求文档（Markdown）写入本会话的 docs/需求文档.md 并保留历史版本，然后把阶段设为「等待用户审核」。'
        + '至少完成 1 轮采访后才能调用。文档要通俗、完整：项目背景与需求、必须/可选功能、目标与非目标、实现方式、'
        + '效果图或布局示意（ASCII 线框也可以）、验收标准、额外补充与假设。写后立即调用 engineering_review 请用户审核；'
        + '不要直接修改 docs/需求文档.md。',
      {
        markdown: { type: 'string', description: '完整的需求文档 Markdown 正文（至少 80 个字符）。' },
        title: { type: 'string', description: '可选的文档标题；默认是「<项目名> · 需求文档」。' },
      },
      ['markdown'],
      async args => session.writeSpec(args),
    ),
    make(
      'engineering_review',
      '就当前需求文档向用户发起正式审核：会把需求文档内容与路径展示给用户，等待其选择「批准，开始制作」或「不批准，继续采访修改」并记录意见。'
        + '只有本工具返回 approved=true 之后，工程模式才允许写项目文件和执行命令。若用户不批准，按反馈继续采访或修订文档后再次调用。',
      {},
      [],
      async (_args, exec) => session.review(exec?.signal),
    ),
    make(
      'engineering_progress',
      '记录并汇报一个项目阶段的完成情况，写入 docs/进度报告.md。获得需求批准后，每完成一个重要阶段就调用一次；'
        + '调用后用一两句话向用户汇报：现在到了哪一阶段、完成了什么、下一步是什么。',
      {
        stage: { type: 'string', description: '阶段名称，例如「项目骨架」「核心功能」「测试与验证」。' },
        summary: { type: 'string', description: '这一阶段完成了什么（简洁、具体）。' },
        next: { type: 'string', description: '可选的下一步计划。' },
      },
      ['stage', 'summary'],
      async args => session.progress(args),
    ),
    make(
      'engineering_request_access',
      '向用户申请访问本会话文件夹之外的路径，或修改系统设置的权限（C 盘文件、系统目录、注册表、环境变量、系统服务、计划任务等）。'
        + '工程模式守护默认禁止未经批准的外部路径与系统改动。调用后会把原因和范围展示给用户并等待批准；'
        + '只有 approved=true 才表示用户明确批准，之后才能重试对应操作。若被拒绝，不要绕过。',
      {
        reason: { type: 'string', description: '用大白话向用户解释：要改什么、为什么必须这么做。' },
        paths: { type: 'array', items: ACCESS_PATH, description: '需要访问或修改的路径（绝对路径或相对工作区）。' },
        system: { type: 'boolean', description: '是否涉及系统设置（注册表、环境变量、服务、计划任务等）。' },
      },
      ['reason'],
      async (args, exec) => session.requestAccess(args, exec?.signal),
    ),
    make(
      'engineering_finish',
      '项目完成并验证后调用：自动扫描本会话文件夹，生成 docs/完工报告.md（文件位置清单、逐文件改动内容、电脑/系统设置改动、'
        + '验证结果、已知问题和过程记录）。需要传项目总结、逐文件改动说明、系统改动说明（没有就传空数组）、验证结果和已知问题。'
        + '调用后把结果与报告位置告诉用户。',
      {
        summary: { type: 'string', description: '项目的最终总结：交付了什么、效果如何。' },
        file_changes: {
          type: 'array',
          description: '逐文件改动说明：每个生成或修改的文件一条。路径相对本会话文件夹（也接受文件夹内的绝对路径）。',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '文件路径，例如 src/app.js 或 docs/需求文档.md。' },
              change: { type: 'string', description: '这个文件的具体改动内容。' },
            },
            required: ['path', 'change'],
            additionalProperties: false,
          },
        },
        system_changes: {
          type: 'array',
          items: { type: 'string' },
          description: '对电脑或系统设置做过的实际改动的说明（例如注册表、环境变量、安装的服务）；没有就传空数组。',
        },
        verification: { type: 'array', items: { type: 'string' }, description: '做过的验证与结果（测试、构建、手工检查等）。' },
        known_issues: { type: 'array', items: { type: 'string' }, description: '未完成事项或已知问题；没有可传空数组。' },
      },
      ['summary', 'file_changes'],
      async args => session.finish(args),
    ),
    make(
      'engineering_status',
      '读取当前工程模式会话的状态：阶段、采访轮数、剩余轮数、需求版本、已获授权、会话文件夹与下一步建议。'
        + '用于确认进度，或在用户中断后回来继续时恢复上下文。不修改任何文件。',
      {},
      [],
      async () => session.status(),
    ),
  ]
}

// Keep the string-array schema shape available for tests and future schema extensions.
export const __schema = { STRING_ARRAY }
