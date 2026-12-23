/** State machine and documents of one engineering-mode conversation. */
import fs from 'node:fs'
import path from 'node:path'
import { isWithin, relativePosix, resolveFromWorkspace, sessionFolder } from './paths.js'
import {
  appendAudit, appendText, createInitialState, loadState, managedPaths, MAX_INTERVIEW_ROUNDS, saveState, writeText,
} from './state.js'
import { renderCompletionReport, renderInterviewEntry, renderProgressEntry, renderReviewEntry, renderSpecHeader } from './markdown.js'

const APPROVE_DECISION = '批准，开始制作'
const REJECT_DECISION = '不批准，继续采访修改'
const APPROVE_ACCESS = '批准'
const REJECT_ACCESS = '不批准'
const MAX_QUESTIONS_PER_ROUND = 3
const MIN_SPEC_CHARS = 80

function nonEmpty(value, name, maxLength = 4000) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`参数 ${name} 必须是非空字符串。`)
  const text = value.trim()
  if (text.length > maxLength) throw new Error(`参数 ${name} 过长（最多 ${maxLength} 个字符）。`)
  return text
}

function optionalText(value, maxLength = 2000) {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  if (text === '') return undefined
  return text.slice(0, maxLength)
}

function normalizeQuestions(raw) {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('一轮采访必须包含至少 1 个问题（questions）。')
  if (raw.length > MAX_QUESTIONS_PER_ROUND) throw new Error(`一轮采访最多 ${MAX_QUESTIONS_PER_ROUND} 个问题，请把不紧急的问题留到下一轮。`)
  const seen = new Set()
  return raw.map((item, index) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) throw new Error(`questions[${index}] 必须是对象。`)
    const id = optionalText(item.id, 60) ?? `q${index + 1}`
    if (seen.has(id)) throw new Error(`本轮采访的问题 id 重复：${id}`)
    seen.add(id)
    let question
    try { question = nonEmpty(item.question, `questions[${index}].question`, 2000) } catch {
      throw new Error(`采访问题格式不正确：questions[${index}].question 必须是非空字符串。`)
    }
    let options
    if (item.options !== undefined) {
      if (!Array.isArray(item.options) || item.options.length === 0) throw new Error(`问题 ${id} 的 options 必须是非空数组或省略。`)
      if (item.options.length > 4) throw new Error(`问题 ${id} 最多给出 4 个选项，保持简单。`)
      options = item.options.map((option, optionIndex) => {
        if (option === null || typeof option !== 'object') throw new Error(`问题 ${id} 的选项格式不正确。`)
        const label = nonEmpty(option.label, `questions[${index}].options[${optionIndex}].label`, 120)
        const description = optionalText(option.description, 300)
        return description === undefined ? { label } : { label, description }
      })
    }
    const normalized = { id, question }
    const header = optionalText(item.header, 80)
    if (header !== undefined) normalized.header = header
    const detail = optionalText(item.detail, 1000)
    if (detail !== undefined) normalized.detail = detail
    if (options !== undefined) normalized.options = options
    if (item.multi_select === true || item.multiSelect === true) normalized.multiSelect = true
    return normalized
  })
}

function decisionIsApproval(item, approveLabel, rejectLabel) {
  if (item === null || typeof item !== 'object') return false
  const selected = Array.isArray(item.selected) ? item.selected : []
  if (selected.includes(approveLabel)) return true
  if (selected.includes(rejectLabel)) return false
  const words = [...selected, typeof item.custom === 'string' ? item.custom : ''].join(' ')
  const yes = /批准|同意|开始制作|允许|approve/i.test(words)
  const no = /不批准|不同意|不允许|拒绝|继续采访|继续修改|暂不/.test(words)
  return yes && !no
}

function describeFiles(folder) {
  const out = []
  const skipped = []
  const visit = (dir) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name === '.engineering') continue
      if (entry.name === '.git' || entry.name === 'node_modules') { skipped.push(relativePosix(folder, path.join(dir, entry.name))); continue }
      const abs = path.join(dir, entry.name)
      if (entry.isDirectory()) { visit(abs); continue }
      if (!entry.isFile()) continue
      const stat = fs.statSync(abs)
      out.push({
        path: relativePosix(folder, abs),
        size: stat.size,
        modifiedAt: new Date(stat.mtimeMs).toISOString(),
      })
    }
  }
  visit(folder)
  out.sort((a, b) => a.path.localeCompare(b.path))
  return { files: out, skipped }
}

/**
 * One engineering-mode conversation. The directory is the only place where
 * this object writes; every tool routes through it.
 */
export class EngineeringSession {
  constructor({ sessionId, workspace, folder, maxInterviewRounds = MAX_INTERVIEW_ROUNDS, askQuestions, now = () => new Date() }) {
    this.sessionId = String(sessionId)
    this.workspace = path.resolve(workspace)
    this.folder = folder === undefined ? sessionFolder(this.workspace, this.sessionId) : path.resolve(folder)
    this.maxInterviewRounds = Number.isInteger(maxInterviewRounds) && maxInterviewRounds > 0 ? maxInterviewRounds : MAX_INTERVIEW_ROUNDS
    this.askQuestions = askQuestions
    this.now = now
    this.paths = managedPaths(this.folder)
  }

  nowIso() {
    const value = typeof this.now === 'function' ? this.now() : new Date()
    return (value instanceof Date ? value : new Date(value)).toISOString()
  }

  readState() {
    return loadState(this.folder)
  }

  requireState() {
    const state = this.readState()
    if (state === null) throw new Error('尚未开始工程模式会话：请先调用 engineering_begin 建立本会话文件夹。')
    return state
  }

  nextHint(state) {
    if (state === null) return '调用 engineering_begin 开始工程模式会话。'
    switch (state.phase) {
      case 'interviewing': {
        const remaining = Math.max(0, state.maxInterviewRounds - state.interviewRounds)
        if (remaining === 0) return `采访已达到 ${state.maxInterviewRounds} 轮上限：请立即调用 engineering_write_spec 整理需求文档，然后调用 engineering_review。`
        return `调用 engineering_interview 发起第 ${state.interviewRounds + 1} 轮采访（还剩 ${remaining} 轮）；核心需求清楚后可调用 engineering_write_spec 写需求文档。`
      }
      case 'awaiting_review': return '调用 engineering_review 请用户审核 docs/需求文档.md；获得批准前不能制作。'
      case 'approved': return '已获批：按需求文档开始制作；每个阶段调用 engineering_progress 汇报，完工调用 engineering_finish。'
      case 'completed': return '项目已完成并生成 docs/完工报告.md。如需继续修改，仍只在会话文件夹内操作，并再次汇报阶段与完工报告。'
      default: return '调用 engineering_status 查看当前阶段。'
    }
  }

  begin(args = {}) {
    const existing = this.readState()
    if (existing !== null) {
      return {
        created: false, folder: existing.folder, workspace: existing.workspace, projectName: existing.projectName,
        phase: existing.phase, interviewRounds: existing.interviewRounds, maxInterviewRounds: existing.maxInterviewRounds,
        remainingRounds: Math.max(0, existing.maxInterviewRounds - existing.interviewRounds),
        specVersion: existing.specVersion, next: this.nextHint(existing),
      }
    }
    const projectName = nonEmpty(args.project_name, 'project_name', 80).replace(/\s+/g, ' ')
    const initialRequest = nonEmpty(args.initial_request, 'initial_request', 20000)
    fs.mkdirSync(this.paths.docsDir, { recursive: true })
    const now = this.nowIso()
    const state = createInitialState({
      sessionId: this.sessionId, workspace: this.workspace, folder: this.folder,
      projectName, initialRequest, maxInterviewRounds: this.maxInterviewRounds, now,
    })
    saveState(this.folder, state)
    appendAudit(this.folder, { action: 'begin', projectName, sessionId: this.sessionId })
    return {
      created: true, folder: this.folder, workspace: this.workspace, projectName, phase: state.phase,
      interviewRounds: 0, maxInterviewRounds: state.maxInterviewRounds, remainingRounds: state.maxInterviewRounds,
      specVersion: 0, statePath: '.engineering/state.json', next: this.nextHint(state),
    }
  }

  async _ask(questions, signal) {
    if (typeof this.askQuestions !== 'function') {
      throw new Error('当前会话没有可用的用户问答通道，无法向用户提问。')
    }
    try {
      const result = await this.askQuestions(questions, signal)
      return Array.isArray(result?.answers) ? result.answers : []
    } catch (error) {
      throw new Error(`向用户提问失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  async interview(args = {}, signal) {
    const state = this.requireState()
    if (state.phase === 'awaiting_review') {
      throw new Error('当前正在等待用户审核需求文档，请先调用 engineering_review（或先修订需求文档），不能继续采访。')
    }
    if (state.phase !== 'interviewing' && state.phase !== 'approved') {
      throw new Error(`当前阶段（${state.phase}）不能进行需求采访。`)
    }
    if (state.interviewRounds >= state.maxInterviewRounds) {
      throw new Error(`采访已达到上限（${state.maxInterviewRounds} 轮）。请调用 engineering_write_spec 整理需求文档并交由 engineering_review 审核。`)
    }
    const questions = normalizeQuestions(args.questions)
    const purpose = nonEmpty(args.purpose, 'purpose', 400)
    const answers = await this._ask(questions, signal)
    const round = state.interviewRounds + 1
    const at = this.nowIso()
    state.interviewRounds = round
    state.updatedAt = at
    saveState(this.folder, state)
    if (round === 1) {
      writeText(this.folder, 'docs/采访记录.md', `# 工程模式 · 采访记录\n\n> 项目：${state.projectName}  \n> 会话：${state.sessionId}  \n> 最多采访轮数：${state.maxInterviewRounds}\n\n`)
    }
    appendText(this.folder, 'docs/采访记录.md', renderInterviewEntry({ round, at, purpose, questions, answers }))
    appendAudit(this.folder, { action: 'interview', round, purpose, questions: questions.map(q => q.question), answered: answers.length })
    return {
      round, maxRounds: state.maxInterviewRounds, remainingRounds: state.maxInterviewRounds - round,
      answers, file: 'docs/采访记录.md', phase: state.phase, next: this.nextHint(state),
    }
  }

  writeSpec(args = {}) {
    const state = this.requireState()
    if (!['interviewing', 'awaiting_review', 'approved'].includes(state.phase)) {
      throw new Error(`当前阶段（${state.phase}）不能写需求文档。`)
    }
    if (state.interviewRounds < 1) {
      throw new Error('请先完成至少 1 轮 engineering_interview 采访，再写需求文档；需求不明确时不要急着动手。')
    }
    const markdown = nonEmpty(args.markdown, 'markdown', 200000)
    if (markdown.length < MIN_SPEC_CHARS) {
      throw new Error(`需求文档内容过短（${markdown.length} 字符）；请写得更详细，至少 ${MIN_SPEC_CHARS} 个字符，说明需求、目标、实现方式、效果图和补充。`)
    }
    const title = (optionalText(args.title, 120) ?? `${state.projectName} · 需求文档`).replace(/\s+/g, ' ')
    const version = (state.specVersion ?? 0) + 1
    const at = this.nowIso()
    const historyPath = `docs/需求文档-历史/v${version}.md`
    writeText(this.folder, historyPath, markdown + '\n')
    const content = renderSpecHeader({ title, version, at, sessionId: state.sessionId }) + markdown + '\n'
    writeText(this.folder, 'docs/需求文档.md', content)
    state.specVersion = version
    state.specTitle = title
    state.phase = 'awaiting_review'
    state.updatedAt = at
    saveState(this.folder, state)
    appendAudit(this.folder, { action: 'write-spec', version, title, chars: markdown.length })
    return {
      path: 'docs/需求文档.md', historyPath, version, title, phase: state.phase,
      bytes: Buffer.byteLength(content, 'utf8'), next: this.nextHint(state),
    }
  }

  async review(signal) {
    const state = this.requireState()
    if (state.phase !== 'awaiting_review') {
      throw new Error('当前没有待审核的需求文档。请先调用 engineering_write_spec 写需求文档，再调用 engineering_review。')
    }
    let specText = ''
    try { specText = fs.readFileSync(this.paths.spec, 'utf8') } catch { specText = '（需求文档文件缺失，请先重新调用 engineering_write_spec。）' }
    let specMarkdown = specText.replace(/^<!--[\s\S]*?-->\s*/, '').trim()
    if (specMarkdown.length > 12000) specMarkdown = `${specMarkdown.slice(0, 12000)}\n\n……（内容较长，完整内容见 docs/需求文档.md）`
    const questions = [
      {
        id: 'decision',
        header: '需求文档审核',
        question: `请审核《${state.specTitle || state.projectName}》（v${state.specVersion}，文件 docs/需求文档.md）。是否批准按照这份需求开始制作？`,
        detail: specMarkdown,
        options: [
          { label: APPROVE_DECISION, description: '批准后才会修改文件、执行命令并开始制作。' },
          { label: REJECT_DECISION, description: '不批准：回到采访阶段，按你的意见继续修改需求。' },
        ],
      },
      {
        id: 'feedback',
        header: '修改意见（可选）',
        question: '如果有需要修改或补充的地方，请写在这里；如果已批准，可以留空。',
      },
    ]
    const answers = await this._ask(questions, signal)
    const decision = answers.find(item => item && item.id === 'decision')
    const feedbackItem = answers.find(item => item && item.id === 'feedback')
    const approved = decisionIsApproval(decision, APPROVE_DECISION, REJECT_DECISION)
    const feedbackParts = []
    if (typeof decision?.custom === 'string' && decision.custom.trim() !== '') feedbackParts.push(decision.custom.trim())
    if (typeof feedbackItem?.custom === 'string' && feedbackItem.custom.trim() !== '') feedbackParts.push(feedbackItem.custom.trim())
    if (Array.isArray(feedbackItem?.selected) && feedbackItem.selected.length > 0) feedbackParts.push(feedbackItem.selected.join('、'))
    const feedback = feedbackParts.join('；').trim()
    const at = this.nowIso()
    state.reviews.push({ at, version: state.specVersion, approved, feedback })
    state.phase = approved ? 'approved' : 'interviewing'
    state.updatedAt = at
    saveState(this.folder, state)
    if (state.reviews.length === 1) {
      writeText(this.folder, 'docs/审核记录.md', `# 工程模式 · 需求审核记录\n\n> 项目：${state.projectName}\n\n`)
    }
    appendText(this.folder, 'docs/审核记录.md', renderReviewEntry({ at, version: state.specVersion, approved, feedback }))
    appendAudit(this.folder, { action: 'review', version: state.specVersion, approved, hasFeedback: feedback !== '' })
    return {
      approved, feedback, phase: state.phase, version: state.specVersion, reviewFile: 'docs/审核记录.md',
      next: approved ? this.nextHint(state) : '用户暂未批准：请根据意见继续 engineering_interview（总轮数仍不超过 10；若已用完则直接修订需求文档），修改后再次调用 engineering_write_spec 与 engineering_review。',
    }
  }

  progress(args = {}) {
    const state = this.requireState()
    if (state.phase !== 'approved' && state.phase !== 'completed') {
      throw new Error('需求文档尚未获得用户批准，不能开始制作或汇报制作阶段。请先完成 engineering_review。')
    }
    const stage = nonEmpty(args.stage, 'stage', 120).replace(/\s+/g, ' ')
    const summary = nonEmpty(args.summary, 'summary', 2000)
    const next = optionalText(args.next, 1000)
    const number = state.stages.length + 1
    const at = this.nowIso()
    state.stages.push({ number, at, stage, summary, ...(next === undefined ? {} : { next }) })
    state.updatedAt = at
    saveState(this.folder, state)
    if (number === 1) writeText(this.folder, 'docs/进度报告.md', `# 工程模式 · 进度报告\n\n> 项目：${state.projectName}\n\n`)
    appendText(this.folder, 'docs/进度报告.md', renderProgressEntry({ number, at, stage, summary, next }))
    appendAudit(this.folder, { action: 'progress', stage: number, label: stage })
    return {
      stage: number, totalStages: number, file: 'docs/进度报告.md', phase: state.phase,
      next: '请用一两句话向用户汇报：现在到了哪个阶段、完成了什么、下一步是什么。',
    }
  }

  async requestAccess(args = {}, signal) {
    const state = this.requireState()
    const reason = nonEmpty(args.reason, 'reason', 500)
    const system = args.system === true
    const rawPaths = args.paths === undefined ? [] : args.paths
    if (!Array.isArray(rawPaths)) throw new Error('参数 paths 必须是字符串数组或省略。')
    if (rawPaths.length > 20) throw new Error('一次权限申请最多列出 20 个路径。')
    const paths = [...new Set(rawPaths.map((p) => {
      const text = nonEmpty(p, 'paths[]', 1000)
      return path.resolve(resolveFromWorkspace(this.workspace, text))
    }))]
    if (paths.length === 0 && !system) throw new Error('权限申请至少需要 paths（路径数组）或 system: true。')
    const scopeText = [paths.length > 0 ? `路径：${paths.join('；')}` : '', system ? '系统设置（注册表、环境变量、服务、计划任务等）' : ''].filter(Boolean).join('；')
    const question = {
      id: 'access',
      header: '工程模式 · 权限申请',
      question: `工程模式需要你的明确批准才能继续：${reason}。涉及范围：${scopeText}。是否允许？`,
      detail: '批准仅对本次工程模式会话生效。批准后 Agent 才能重试被守护拦截的对应操作；不批准则不会执行。',
      options: [
        { label: APPROVE_ACCESS, description: '允许这次申请所涉及的外部路径或系统改动。' },
        { label: REJECT_ACCESS, description: '拒绝；Agent 不得执行该操作。' },
      ],
    }
    const answers = await this._ask([question], signal)
    const item = answers.find(answer => answer && answer.id === 'access')
    const approved = decisionIsApproval(item, APPROVE_ACCESS, REJECT_ACCESS)
    if (approved) {
      state.grants.push({ at: this.nowIso(), reason, paths, system })
      state.updatedAt = this.nowIso()
      saveState(this.folder, state)
    }
    appendAudit(this.folder, { action: 'request-access', approved, reason, paths, system })
    return {
      approved, reason, paths, system, phase: state.phase, grants: state.grants,
      next: approved ? '用户已批准这次申请：现在可以重试对应操作（仍受其他工程模式守护与沙箱限制）。' : '用户没有批准：不要执行该操作，也不要尝试绕过。',
    }
  }

  finish(args = {}) {
    const state = this.requireState()
    if (state.phase !== 'approved' && state.phase !== 'completed') {
      throw new Error('需求文档尚未获得用户批准，不能完成项目或生成完工报告。请先完成 engineering_review 并获得批准。')
    }
    const summary = nonEmpty(args.summary, 'summary', 5000)
    if (!Array.isArray(args.file_changes)) throw new Error('参数 file_changes 必须是数组（可为空，但建议逐文件说明改动）。')
    const fileChanges = []
    const changeByPath = new Map()
    for (const [index, item] of args.file_changes.entries()) {
      if (item === null || typeof item !== 'object') throw new Error(`file_changes[${index}] 必须是 {path, change} 对象。`)
      const raw = nonEmpty(item.path, `file_changes[${index}].path`, 1000)
      const change = nonEmpty(item.change, `file_changes[${index}].change`, 4000)
      let abs = resolveFromWorkspace(this.workspace, raw)
      if (!isWithin(this.folder, abs)) {
        const alt = path.resolve(this.folder, raw)
        if (isWithin(this.folder, alt)) abs = alt
      }
      if (!isWithin(this.folder, abs)) throw new Error(`file_changes 的路径必须在本次工程模式会话文件夹范围内：${raw}`)
      const rel = relativePosix(this.folder, abs)
      if (changeByPath.has(rel)) changeByPath.set(rel, `${changeByPath.get(rel)}\n${change}`)
      else changeByPath.set(rel, change)
    }
    for (const [rel, change] of changeByPath) fileChanges.push({ path: rel, change })
    const toTextList = (value, name) => {
      if (value === undefined) return []
      if (!Array.isArray(value)) throw new Error(`参数 ${name} 必须是字符串数组。`)
      return value.map(v => typeof v === 'string' ? v.trim() : (v && typeof v === 'object' && typeof v.description === 'string' ? v.description.trim() : '')).filter(Boolean)
    }
    const systemChanges = toTextList(args.system_changes, 'system_changes')
    const verification = toTextList(args.verification, 'verification')
    const knownIssues = toTextList(args.known_issues, 'known_issues')
    const at = this.nowIso()
    const { files, skipped } = describeFiles(this.folder)
    const listed = files.filter(file => file.path !== 'docs/完工报告.md')
    let report = renderCompletionReport({
      state, files: listed, fileChanges, systemChanges, verification, knownIssues,
      reportTime: at, reportRelPath: 'docs/完工报告.md',
    })
    if (skipped.length > 0) report += `\n> 未逐一列出的目录：${skipped.map(relative => `\`${relative}\``).join('、')}。\n`
    report += `\n> 项目总结：${summary}\n`
    writeText(this.folder, 'docs/完工报告.md', report)
    state.phase = 'completed'
    state.finishedAt = at
    state.updatedAt = at
    saveState(this.folder, state)
    appendAudit(this.folder, { action: 'finish', files: listed.length, interviewRounds: state.interviewRounds, specVersion: state.specVersion })
    return {
      report: 'docs/完工报告.md', folder: this.folder, phase: state.phase, files: listed.length,
      interviewRounds: state.interviewRounds, specVersion: state.specVersion, stages: state.stages.length,
      next: '告诉用户完工结果和 docs/完工报告.md 的位置；只有用户要求时再继续修改。',
    }
  }

  status() {
    const state = this.readState()
    if (state === null) {
      return {
        initialized: false, folder: this.folder, workspace: this.workspace, phase: null,
        interviewRounds: 0, maxInterviewRounds: this.maxInterviewRounds, remainingRounds: this.maxInterviewRounds,
        specVersion: 0, next: this.nextHint(null),
      }
    }
    return {
      initialized: true, projectName: state.projectName, phase: state.phase, folder: state.folder, workspace: state.workspace,
      interviewRounds: state.interviewRounds, maxInterviewRounds: state.maxInterviewRounds,
      remainingRounds: Math.max(0, state.maxInterviewRounds - state.interviewRounds),
      specVersion: state.specVersion, specTitle: state.specTitle, stages: state.stages.length,
      grants: state.grants, next: this.nextHint(state),
    }
  }
}
