/** Persisted per-session engineering state. It always lives inside the session folder. */
import fs from 'node:fs'
import path from 'node:path'

export const STATE_VERSION = 1
export const MAX_INTERVIEW_ROUNDS = 10
export const PRESET_ID = 'engineering'

/** Every control and report path used by an engineering session. */
export function managedPaths(folder) {
  const docsDir = path.join(folder, 'docs')
  const stateDir = path.join(folder, '.engineering')
  return {
    stateDir,
    state: path.join(stateDir, 'state.json'),
    audit: path.join(stateDir, 'audit.jsonl'),
    docsDir,
    spec: path.join(docsDir, '需求文档.md'),
    specHistoryDir: path.join(docsDir, '需求文档-历史'),
    interview: path.join(docsDir, '采访记录.md'),
    progress: path.join(docsDir, '进度报告.md'),
    review: path.join(docsDir, '审核记录.md'),
    report: path.join(docsDir, '完工报告.md'),
  }
}

export function stateFile(folder) {
  return managedPaths(folder).state
}

/** Initial state created by `engineering_begin`. */
export function createInitialState({ sessionId, workspace, folder, projectName, initialRequest, maxInterviewRounds = MAX_INTERVIEW_ROUNDS, now = new Date().toISOString() }) {
  return {
    version: STATE_VERSION,
    preset: PRESET_ID,
    sessionId: String(sessionId),
    workspace,
    folder,
    projectName,
    initialRequest,
    phase: 'interviewing',
    interviewRounds: 0,
    maxInterviewRounds,
    specVersion: 0,
    specTitle: '',
    stages: [],
    reviews: [],
    grants: [],
    createdAt: now,
    updatedAt: now,
    finishedAt: null,
  }
}

/**
 * Load state.json. Returns null when no session has been started in `folder`.
 * A corrupt file is an error instead of being silently overwritten.
 */
export function loadState(folder) {
  const file = stateFile(folder)
  if (!fs.existsSync(file)) return null
  let value
  try {
    value = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`工程模式状态文件损坏，无法读取（${file}）：${error instanceof Error ? error.message : String(error)}`)
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value) || value.version !== STATE_VERSION) {
    throw new Error(`工程模式状态文件格式不受支持：${file}`)
  }
  return value
}

export function saveState(folder, state) {
  const paths = managedPaths(folder)
  fs.mkdirSync(paths.stateDir, { recursive: true })
  state.updatedAt = new Date().toISOString()
  fs.writeFileSync(paths.state, JSON.stringify(state, null, 2) + '\n', 'utf8')
}

/** Append one JSONL audit record (tool actions, approvals, state changes). */
export function appendAudit(folder, entry) {
  const paths = managedPaths(folder)
  fs.mkdirSync(paths.stateDir, { recursive: true })
  fs.appendFileSync(paths.audit, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', 'utf8')
}

export function appendText(folder, relativePath, text) {
  const target = path.resolve(folder, relativePath)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.appendFileSync(target, text, 'utf8')
}

export function writeText(folder, relativePath, text) {
  const target = path.resolve(folder, relativePath)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, text, 'utf8')
  return target
}

export function readText(folder, relativePath) {
  return fs.readFileSync(path.resolve(folder, relativePath), 'utf8')
}
