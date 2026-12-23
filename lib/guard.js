/**
 * Engineering-mode guard for coding tools.
 *
 * This is a best-effort policy layer on top of the Harness sandbox. It:
 *  - blocks mutation tools before the user approved the requirements document;
 *  - keeps write/edit/apply_patch inside the session folder unless the user
 *    explicitly granted another path through `engineering_request_access`;
 *  - requires shell calls to declare a workdir inside the session folder and
 *    refuses commands that reference unapproved absolute paths, traverse
 *    upward, or change system settings without an explicit system grant;
 *  - protects the `.engineering/` state and managed documents from edits.
 */
import path from 'node:path'
import { isWithin, resolveFromWorkspace } from './paths.js'

const CASE_INSENSITIVE = process.platform === 'win32'

/** Tools that may write or cause writes and therefore need an approved spec. */
export const PRE_REVIEW_BLOCKED = new Set([
  'write', 'edit', 'apply_patch', 'pwsh', 'bash', 'subagent', 'subagent_fork', 'workflow',
])

const PHASE_LABEL = {
  interviewing: '需求采访中',
  awaiting_review: '等待用户审核需求文档',
  approved: '需求已批准，制作中',
  completed: '已完成',
}

const MANAGED_DOC_NAMES = new Set(['需求文档.md', '采访记录.md', '进度报告.md', '审核记录.md', '完工报告.md'])

/** True when an absolute path was explicitly granted by the user for this session. */
export function isGranted(state, target) {
  const grants = state?.grants
  if (!Array.isArray(grants)) return false
  return grants.some(grant => Array.isArray(grant?.paths) && grant.paths.some(root => {
    if (typeof root !== 'string' || root === '') return false
    try { return isWithin(root, target, { caseInsensitive: CASE_INSENSITIVE }) } catch { return false }
  }))
}

export function hasSystemGrant(state) {
  return Array.isArray(state?.grants) && state.grants.some(grant => grant?.system === true)
}

function managedDocDenial(folder, absPath, toolName) {
  const stateDir = path.join(folder, '.engineering')
  if (isWithin(stateDir, absPath, { caseInsensitive: CASE_INSENSITIVE })) {
    return `工程模式：.engineering 内的状态与审计文件只能由工程模式工具维护，不能用 ${toolName} 修改。请使用 engineering_status / engineering_write_spec / engineering_finish 等工具。`
  }
  if (MANAGED_DOC_NAMES.has(path.basename(absPath))) {
    const docsDir = path.join(folder, 'docs')
    if (isWithin(docsDir, absPath, { caseInsensitive: CASE_INSENSITIVE })) {
      return `工程模式：${path.basename(absPath)} 是由工程模式工具管理的文档，不能直接用 ${toolName} 修改。请改用 engineering_write_spec / engineering_progress / engineering_finish 等工具。`
    }
  }
  const historyDir = path.join(folder, 'docs', '需求文档-历史')
  if (isWithin(historyDir, absPath, { caseInsensitive: CASE_INSENSITIVE })) {
    return `工程模式：需求文档历史由 engineering_write_spec 自动维护，不能直接用 ${toolName} 修改。`
  }
  return undefined
}

function pathDenied(absPath, folder) {
  return `工程模式：目标路径不在本会话文件夹内，且没有用户批准。只能写「${folder}」内的文件。`
    + `如果确实需要改动其他位置（尤其 C 盘或系统目录），先调用 engineering_request_access 说明原因和路径，等用户明确批准后再重试。被拒绝的路径：${absPath}`
}

function deniedByStage(state, toolName) {
  if (state === null || state === undefined) {
    return '工程模式：会话尚未初始化。请先调用 engineering_begin 建立会话文件夹并开始需求采访；在需求文档获批前不能修改文件或执行命令。'
  }
  return `工程模式：当前阶段为「${PHASE_LABEL[state.phase] ?? state.phase}」，用户尚未批准需求文档，禁止使用 ${toolName} 修改文件或执行命令。请先用 engineering_interview 采访用户，再用 engineering_write_spec 写需求文档，并用 engineering_review 取得明确批准。`
}

/**
 * Parse file targets from a `*** Begin Patch` text.
 * @param {string} patchText
 * @returns {string[]}
 */
export function parsePatchTargets(patchText) {
  const targets = []
  for (const line of patchText.split(/\r?\n/)) {
    const m = /^\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/.exec(line)
    if (m !== null) targets.push(m[1])
  }
  return targets
}

/** Split a PowerShell command into its top-level statement fragments (for auditing helpers). */
export function splitCommandSegments(command) {
  return command.split(/\r?\n|;|&&|\|\|/).map(part => part.trim()).filter(Boolean)
}

function quotedStrings(text) {
  const out = []
  const re = /"([^"]*)"|'([^']*)'/g
  let m
  while ((m = re.exec(text)) !== null) out.push(m[1] ?? m[2])
  return out
}

/** Absolute Windows drive paths (quoted or bare) mentioned by a command. */
export function extractAbsolutePaths(command) {
  const found = new Set()
  for (const quoted of quotedStrings(command)) {
    if (/^[A-Za-z]:[\\/]/.test(quoted.trim())) found.add(quoted.trim())
  }
  const re = /(?:^|[\s"'`=(,;|&])([A-Za-z]:[\\/][^\s"'`;|&<>)]*)/g
  let m
  while ((m = re.exec(command)) !== null) {
    found.add(m[1].replace(/[.,;]+$/, ''))
  }
  return [...found]
}

const SYSTEM_COMMAND_PATTERNS = [
  ['HKEY/注册表路径', /\b(?:hklm|hkcu|hkcr|hkcc|hku):/i],
  ['Registry 驱动器', /\bregistry::/i],
  ['reg.exe 修改', /\breg(?:\.exe)?\s+(?:add|delete|import|restore|load|unload|copy|save)\b/i],
  ['计划任务', /\bschtasks(?:\.exe)?\b/i],
  ['系统服务', /\b(?:set|new|remove|start|stop|restart)-service\b/i],
  ['服务控制管理器', /\bsc(?:\.exe)?\s+(?:create|delete|config|start|stop|failure)\b/i],
  ['环境变量', /\bsetx(?:\.exe)?\b|setenvironmentvariable|\[(?:system\.)?environment\]::/i],
  ['启动配置', /\bbcdedit(?:\.exe)?\b/i],
  ['ACL/所有权', /\b(?:takeown|icacls|cacls|set-acl)(?:\.exe)?\b/i],
  ['电源/关机', /\b(?:shutdown(?:\.exe)?|restart-computer|stop-computer|powercfg(?:\.exe)?)\b/i],
  ['系统功能', /\b(?:dism(?:\.exe)?|pnputil(?:\.exe)?|netsh(?:\.exe)?|wevtutil(?:\.exe)?|auditpol(?:\.exe)?|fsutil(?:\.exe)?|vssadmin(?:\.exe)?|enable-bitlocker|disable-bitlocker)\b/i],
  ['软件包安装', /\b(?:winget|choco|msiexec(?:\.exe)?|add-appxpackage)\b/i],
  ['全局包安装', /\b(?:npm|pnpm|yarn)\s+(?:install|i|add)\s+(?:[^\r\n]*\s)?(?:-g|--global)\b/i],
  ['全局 Git 配置', /\bgit\s+config\s+--(?:global|system)\b/i],
  ['注册表 cmdlet', /\b(?:set|new|remove|clear|rename)-itemproperty\b/i],
]

const SYSTEM_ENV_REF = /\$env:(?:systemroot|windir|programfiles(?:\(x86\))?|programdata|appdata|localappdata|userprofile|homedrive|homepath|temp|tmp|path|pathext)\b|%(?:systemroot|windir|programfiles|programdata|appdata|localappdata|userprofile|temp|tmp|path|pathext)%/i

/**
 * Audit one PowerShell/bash command string.
 * @returns {string | undefined} denial message, or undefined when allowed
 */
export function checkShellCommand(command, { folder, workspace, state }) {
  if (typeof command !== 'string' || command.trim() === '') return undefined

  if (/(?:^|[\\/\s"'])\.engineering(?:[\\/]|$|[\s"'])/i.test(command)) {
    return '工程模式：不能通过命令修改 .engineering 内的工程状态与审计文件。请使用 engineering_status / engineering_write_spec / engineering_finish 等工具。'
  }

  if (/(?:^|[\s"'`(=,;|&\\/])\.\.(?:$|[\s"'`),;|&\\/])/m.test(command)) {
    return '工程模式：命令包含上级目录（..）路径，可能访问或写到本会话文件夹之外，已拒绝。请改为本会话文件夹内的相对路径，或先调用 engineering_request_access 申请访问外部路径。'
  }

  const offenders = extractAbsolutePaths(command).filter((p) => {
    try {
      return !isWithin(folder, path.resolve(p), { caseInsensitive: CASE_INSENSITIVE }) && !isGranted(state, p)
    } catch { return true }
  })
  if (offenders.length > 0) {
    return `工程模式：命令引用了本会话文件夹之外、且未获用户批准的路径（${offenders.join('；')}），已拒绝。`
      + '如果确实需要，请先调用 engineering_request_access 说明原因与路径，等用户明确批准后再重试。'
  }

  const systemGrant = hasSystemGrant(state)
  if (!systemGrant) {
    if (SYSTEM_ENV_REF.test(command)) {
      return '工程模式：命令引用了系统目录或环境变量（可能读写 C 盘或系统设置），但用户尚未批准系统改动。请先调用 engineering_request_access({system:true, reason:...}) 取得明确批准。'
    }
    for (const [label, pattern] of SYSTEM_COMMAND_PATTERNS) {
      if (pattern.test(command)) {
        return `工程模式：命令疑似会修改系统设置（${label}），但用户尚未批准系统改动。请先调用 engineering_request_access({system:true, reason:...}) 向用户说明并取得明确批准。`
      }
    }
  }
  return undefined
}

function checkPatch(args, state, folder, workspace) {
  if (typeof args?.input !== 'string') return undefined
  const targets = parsePatchTargets(args.input)
  if (targets.length === 0) {
    return '工程模式：无法从补丁中识别目标文件路径，已拒绝执行。请使用 *** Add File / Update File / Move to / Delete File 标头指定会话文件夹内的文件。'
  }
  for (const raw of targets) {
    const abs = resolveFromWorkspace(workspace, raw)
    const managed = managedDocDenial(folder, abs, 'apply_patch')
    if (managed !== undefined) return managed
    if (isWithin(folder, abs, { caseInsensitive: CASE_INSENSITIVE })) continue
    if (isGranted(state, abs)) continue
    return pathDenied(abs, folder)
  }
  return undefined
}

/**
 * Decide whether a tool call is allowed in an engineering-mode agent.
 * @param {{toolName: string, args: any, state: any, folder: string, workspace: string}} input
 * @returns {string | undefined} a model-facing denial, or undefined to allow
 */
export function evaluateEngineeringGuard({ toolName, args, state, folder, workspace }) {
  if (typeof toolName !== 'string' || toolName === '') return undefined
  if (toolName.startsWith('engineering_')) return undefined
  const phase = state?.phase
  const approved = phase === 'approved' || phase === 'completed'

  if (!approved && PRE_REVIEW_BLOCKED.has(toolName)) return deniedByStage(state, toolName)

  if (toolName === 'write' || toolName === 'edit') {
    const raw = args?.file_path
    if (typeof raw !== 'string' || raw.trim() === '') return undefined
    const abs = resolveFromWorkspace(workspace, raw)
    const managed = managedDocDenial(folder, abs, toolName)
    if (managed !== undefined) return managed
    if (isWithin(folder, abs, { caseInsensitive: CASE_INSENSITIVE })) return undefined
    if (isGranted(state, abs)) return undefined
    return pathDenied(abs, folder)
  }

  if (toolName === 'apply_patch') return checkPatch(args, state, folder, workspace)

  if (toolName === 'pwsh' || toolName === 'bash') {
    const workdir = args?.workdir
    if (typeof workdir !== 'string' || workdir.trim() === '') {
      return `工程模式：${toolName} 调用必须显式提供 workdir，而且 workdir 要位于本会话文件夹内（当前为「${folder}」）或已获用户批准的外部目录。`
    }
    const absWorkdir = resolveFromWorkspace(workspace, workdir)
    if (!isWithin(folder, absWorkdir, { caseInsensitive: CASE_INSENSITIVE }) && !isGranted(state, absWorkdir)) {
      return pathDenied(absWorkdir, folder)
    }
    return checkShellCommand(args?.command, { folder, workspace, state })
  }

  return undefined
}
