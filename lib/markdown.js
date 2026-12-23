/** Markdown renderers for engineering-mode documents and the completion report. */

function oneLine(value) {
  return String(value ?? '').replace(/\r?\n/g, ' ').trim()
}

function cell(value) {
  return oneLine(value).replace(/\|/g, '\\|')
}

export function formatUserAnswer(answer) {
  if (!answer) return '（未记录）'
  const selected = Array.isArray(answer.selected) && answer.selected.length > 0 ? answer.selected.join('、') : ''
  const custom = typeof answer.custom === 'string' ? answer.custom.trim() : ''
  const parts = []
  if (selected !== '') parts.push(`选择了：${selected}`)
  if (custom !== '') parts.push(`补充：${custom}`)
  return parts.length > 0 ? parts.join('；') : '（用户未填写）'
}

export function renderInterviewEntry({ round, at, purpose, questions, answers }) {
  const lines = [`## 第 ${round} 轮采访`, '', `- 时间：${at}`]
  if (purpose) lines.push(`- 本轮目的：${oneLine(purpose)}`)
  lines.push('')
  questions.forEach((question, index) => {
    const heading = question.header ? `${index + 1}（${question.header}）` : `${index + 1}`
    lines.push(`### 问题 ${heading}`, '', question.question, '')
    if (question.detail) lines.push(`> ${question.detail.replace(/\r?\n/g, '\n> ')}`, '')
    if (Array.isArray(question.options) && question.options.length > 0) {
      for (const option of question.options) {
        lines.push(`- 选项：${option.label}${option.description ? ` —— ${option.description}` : ''}`)
      }
      lines.push('')
    }
    const answer = (Array.isArray(answers) ? answers : []).find(item => item && item.id === question.id)
    lines.push(`**用户回答：** ${formatUserAnswer(answer)}`, '')
  })
  return lines.join('\n') + '\n'
}

export function renderSpecHeader({ title, version, at, sessionId }) {
  return `<!-- 工程模式 · 需求文档 · 标题：${oneLine(title)} · v${version} · 更新时间：${at} · 会话：${sessionId} -->\n\n`
}

export function renderReviewEntry({ at, version, approved, feedback }) {
  return [
    `## 需求文档 v${version} 审核`,
    '',
    `- 时间：${at}`,
    `- 审核结果：**${approved ? '批准，开始制作' : '不批准，继续采访修改'}**`,
    `- 用户意见：${feedback ? feedback.replace(/\r?\n/g, '\n  ') : '（无）'}`,
    '',
  ].join('\n') + '\n'
}

export function renderProgressEntry({ number, at, stage, summary, next }) {
  const lines = [`## 阶段 ${number}：${oneLine(stage)}`, '', `- 时间：${at}`, `- 进展：${oneLine(summary)}`]
  if (next) lines.push(`- 下一步：${oneLine(next)}`)
  lines.push('')
  return lines.join('\n') + '\n'
}

/**
 * Build docs/完工报告.md.
 * @param {{
 *   state: any, files: Array<{path: string, size: number, modifiedAt: string}>, fileChanges: Array<{path: string, change: string}>,
 *   systemChanges: string[], verification: string[], knownIssues: string[], reportTime: string, reportRelPath: string,
 * }} input
 */
export function renderCompletionReport({ state, files, fileChanges, systemChanges, verification, knownIssues, reportTime, reportRelPath }) {
  const changeOf = new Map(fileChanges.map(item => [item.path, item.change]))
  const lines = []
  lines.push(`# 工程模式 · 完工报告：${oneLine(state.projectName)}`, '')
  lines.push('> 本报告由「工程模式」插件在调用 `engineering_finish` 时自动生成，记录本会话生成的文件、改动内容与系统改动。', '')

  lines.push('## 一、基本信息', '')
  lines.push(`- 项目名称：${oneLine(state.projectName)}`)
  lines.push(`- 会话 ID：${state.sessionId}`)
  lines.push(`- 工作区：\`${state.workspace}\``)
  lines.push(`- 本会话专属文件夹：\`${state.folder}\``)
  lines.push(`- 会话创建时间：${state.createdAt}`)
  lines.push(`- 完工报告生成时间：${reportTime}`)
  lines.push(`- 需求文档：\`docs/需求文档.md\`（v${state.specVersion}${state.specTitle ? `，${oneLine(state.specTitle)}` : ''}）`)
  lines.push(`- 采访轮数：${state.interviewRounds} / ${state.maxInterviewRounds}`)
  lines.push(`- 阶段汇报次数：${Array.isArray(state.stages) ? state.stages.length : 0}`)
  lines.push('')

  lines.push('## 二、对话生成的文件位置', '')
  lines.push(`本次工程模式对话产生的项目文件全部位于本会话专属文件夹：\`${state.folder}\`。`, '')
  if (files.length === 0) {
    lines.push('（文件清单为空：工程模式未记录到生成的文件。）', '')
  } else {
    lines.push('| 文件（相对会话文件夹） | 大小（字节） | 最后修改时间 | 改动说明 |', '| --- | ---: | --- | --- |')
    for (const file of files) {
      lines.push(`| ${cell(file.path)} | ${file.size} | ${cell(file.modifiedAt)} | ${cell(changeOf.get(file.path) ?? '（未单独说明）')} |`)
    }
    lines.push('')
  }
  lines.push(`> 本完工报告自身位于 \`${reportRelPath}\`（相对会话文件夹）。\`.engineering/\` 内是工程模式的状态与审计记录；\`.git/\`、\`node_modules/\` 内部文件未逐一列出。`, '')

  lines.push('## 三、逐文件改动说明', '')
  if (fileChanges.length === 0) {
    lines.push('未提供逐文件改动说明。', '')
  } else {
    for (const item of fileChanges) {
      lines.push(`### \`${item.path}\``, '', item.change, '')
    }
  }

  lines.push('## 四、电脑与系统设置改动', '')
  const grants = Array.isArray(state.grants) ? state.grants : []
  if (grants.length === 0 && systemChanges.length === 0) {
    lines.push('工程模式未记录任何已获批准或已申报的对本会话文件夹之外的路径、C 盘、系统文件的改动，也未记录任何系统设置改动。', '')
  } else {
    if (grants.length > 0) {
      lines.push('### 经用户明确批准的访问 / 改动', '')
      for (const grant of grants) {
        lines.push(`- ${grant.at}：${oneLine(grant.reason)}`)
        const scope = []
        if (Array.isArray(grant.paths) && grant.paths.length > 0) scope.push(grant.paths.map(p => `\`${p}\``).join('、'))
        if (grant.system === true) scope.push('系统设置')
        lines.push(`  - 批准范围：${scope.join('；') || '（未注明）'}`)
      }
      lines.push('')
    }
    if (systemChanges.length > 0) {
      lines.push('### Agent 申报的电脑 / 系统改动', '')
      for (const change of systemChanges) lines.push(`- ${change}`)
      lines.push('')
    }
  }
  lines.push('> 说明：工程模式守护会拦截未经批准的 C 盘/系统命令、文件夹外写入与未授权的外部路径引用；它是辅助防线，不能替代系统沙箱和用户复核。', '')

  lines.push('## 五、验证与验收', '')
  if (verification.length === 0) lines.push('（Agent 未提供验证记录。）', '')
  else for (const item of verification) lines.push(`- [x] ${item}`)
  lines.push('')

  lines.push('## 六、已知问题与未完成事项', '')
  if (knownIssues.length === 0) lines.push('（无。）', '')
  else for (const item of knownIssues) lines.push(`- ${item}`)
  lines.push('')

  lines.push('## 七、过程记录', '')
  lines.push(`- 采访轮数：${state.interviewRounds} / ${state.maxInterviewRounds}`)
  lines.push(`- 需求文档版本：v${state.specVersion}`)
  for (const review of Array.isArray(state.reviews) ? state.reviews : []) {
    lines.push(`- 需求审核（v${review.version}，${review.at}）：${review.approved ? '批准' : '不批准'}${review.feedback ? `；意见：${oneLine(review.feedback)}` : ''}`)
  }
  for (const stage of Array.isArray(state.stages) ? state.stages : []) {
    lines.push(`- 阶段 ${stage.number}「${oneLine(stage.stage)}」：${oneLine(stage.summary)}${stage.next ? `（下一步：${oneLine(stage.next)}）` : ''}`)
  }
  lines.push('', '---', '', '如需继续修改，请在本会话中继续与工程模式 Agent 对话；项目文件仍应写在本会话文件夹内。', '')
  return lines.join('\n')
}
