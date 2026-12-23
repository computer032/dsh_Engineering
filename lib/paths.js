/** Pure path helpers for the engineering-mode session folder. */
import path from 'node:path'

/** Root folder created inside every workspace that hosts an engineering session. */
export const ROOT_DIR = 'gong_cheng_mod'
/** Sub-folder holding one folder per engineering conversation. */
export const SESSIONS_SUBDIR = 'sessions'

/**
 * Turn arbitrary session text into one safe path segment. It can never contain
 * a separator, be `.`/`..`, or be empty.
 * @param {unknown} value
 * @returns {string}
 */
export function safeSegment(value) {
  let s = String(value ?? '').replace(/[^A-Za-z0-9._-]/g, '_').replace(/_+/g, '_').replace(/^\.+/, '_').slice(0, 80)
  if (s === '' || s === '.' || s === '..') s = 'session'
  // Windows reserved device names (CON, NUL, COM1, ...) are not usable as directories.
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(s)) s = `_${s}`
  return s
}

/** Absolute folder that holds all files of one engineering conversation. */
export function sessionFolder(workspace, sessionId) {
  return path.join(path.resolve(workspace), ROOT_DIR, SESSIONS_SUBDIR, safeSegment(sessionId))
}

/** Resolve a model-supplied path the way the coding tools do: relative to the workspace. */
export function resolveFromWorkspace(workspace, target) {
  return path.resolve(path.resolve(workspace), target)
}

/** Lexical containment check. Case-insensitive on Windows. */
export function isWithin(root, target, { caseInsensitive = process.platform === 'win32' } = {}) {
  let r = path.resolve(root)
  let t = path.resolve(target)
  if (caseInsensitive) { r = r.toLowerCase(); t = t.toLowerCase() }
  if (t === r) return true
  const prefix = r.endsWith(path.sep) ? r : r + path.sep
  return t.startsWith(prefix)
}

/** Relative display path using forward slashes. */
export function relativePosix(root, target) {
  return path.relative(root, target).split(path.sep).join('/')
}
