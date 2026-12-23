/**
 * 工程模式 (Engineering Mode) — Host half.
 *
 * When this bundle's Host plugin is active it dynamically registers the
 * `engineering` Agent preset through ctx.agentPresets.register(). The preset
 * therefore exists only while the plugin is switched on; disabling the plugin
 * runs the registration disposer and removes it from the roster.
 *
 * For Agents composed under that preset (including Agents that switch to it
 * later, via the `agent-preset/selected` event) the plugin attaches, on the
 * Agent's own context: the engineering workflow prompt, seven engineering
 * tools and a guard that protects the session folder and blocks unapproved
 * C:-drive / system mutations. All of this lives on the Agent context so it
 * is removed when the Agent is disposed, when the preset is switched away,
 * or when the plugin is unloaded.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildEngineeringPlugins, buildEngineeringPrompt } from './lib/preset.js'
import { sessionFolder } from './lib/paths.js'
import { PRESET_ID } from './lib/state.js'
import { EngineeringSession } from './lib/session.js'
import { createEngineeringTools } from './lib/tool-definitions.js'
import { evaluateEngineeringGuard } from './lib/guard.js'

export const name = 'engineering-mode'
export const inject = ['agentPresets', 'tools', 'systemPrompt', 'agents']

const PRESET_DESCRIPTION = '先采访后动工：最多 10 轮问答挖清真实需求，写成需求文档交你审核；'
  + '批准后才按文档制作，每个阶段汇报进度，完工时生成改动清单。开启时出现在“自定义”预设中。'

function validSkillsDir(dir) {
  if (typeof dir !== 'string' || dir === '') return undefined
  try {
    return fs.statSync(path.join(dir, 'dsh-doc', 'SKILL.md')).isFile() ? dir : undefined
  } catch { return undefined }
}

function skillsDirFromBase(base) {
  if (base === undefined || base === null) return undefined
  try {
    const requireFromBase = createRequire(base)
    const manifest = requireFromBase.resolve('@deepseek-ai/dsh-agent-preset/package.json')
    return validSkillsDir(path.join(path.dirname(manifest), 'skills'))
  } catch { return undefined }
}

/**
 * Locate the `skills` directory that carries the dsh-doc skill in the running
 * DSH installation. It is the same directory Creator mode mounts. Resolution
 * is tried through the preset registry's module base, the documented runtime
 * environment, Electron's resources folder, and finally the plugin's
 * ancestors. Failing to locate it only drops the optional extra skill; the
 * preset still loads.
 */
export function resolveDshDocSkillsDir(ctx) {
  try {
    const base = ctx?.agentPresets?.ctx?.baseUrl
    const found = skillsDirFromBase(base)
    if (found !== undefined) return found
  } catch { /* ignore */ }

  try {
    const installDir = process.env.DSH_INSTALL_DIR
    if (typeof installDir === 'string' && installDir !== '') {
      const requireFromInstall = createRequire(path.join(installDir, 'package.json'))
      const manifest = requireFromInstall.resolve('@deepseek-ai/dsh-agent-preset/package.json')
      const found = validSkillsDir(path.join(path.dirname(manifest), 'skills'))
      if (found !== undefined) return found
    }
  } catch { /* ignore */ }

  try {
    const resources = process.resourcesPath
    if (typeof resources === 'string' && resources !== '') {
      for (const relative of [
        ['app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills'],
        ['app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills'],
        ['app.asar.unpacked', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills'],
      ]) {
        const found = validSkillsDir(path.join(resources, ...relative))
        if (found !== undefined) return found
      }
    }
  } catch { /* ignore */ }

  try {
    let dir = path.dirname(fileURLToPath(import.meta.url))
    for (let depth = 0; depth < 14; depth++) {
      const found = validSkillsDir(path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills'))
      if (found !== undefined) return found
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch { /* ignore */ }

  return undefined
}

/** The dynamic preset definition registered with ctx.agentPresets. */
export function createPresetDefinition(ctx) {
  let hasProfileContext = false
  try { hasProfileContext = ctx.get('profileContext') !== undefined } catch { /* ignore */ }
  return {
    id: PRESET_ID,
    name: '工程模式',
    description: PRESET_DESCRIPTION,
    order: 6,
    plugins: buildEngineeringPlugins({
      platform: process.platform,
      hasProfileContext,
      dshDocSkillsDir: resolveDshDocSkillsDir(ctx),
    }),
  }
}

function workspaceOf(ctx, agent) {
  try {
    const workingDirectory = ctx.get('workingDirectory')
    if (workingDirectory && typeof workingDirectory.get === 'function') {
      const value = workingDirectory.get(agent.session)
      if (typeof value === 'string' && value.trim() !== '') return path.resolve(value)
    }
  } catch { /* fall through to the persisted session header */ }
  const headerCwd = agent?.session?.header?.cwd
  if (typeof headerCwd === 'string' && headerCwd.trim() !== '') return path.resolve(headerCwd)
  return undefined
}

function warn(ctx, message) {
  try {
    if (ctx.logger && typeof ctx.logger.warn === 'function') ctx.logger.warn(message)
  } catch { /* ignore logging failure */ }
}

/**
 * Cordis plugin entry. Registers the preset, its dynamic availability, and the
 * per-Agent prompt/tools/guard attachments.
 * @param {any} ctx Cordis context
 */
export async function apply(ctx) {
  const presetDefinition = createPresetDefinition(ctx)
  const unregisterPreset = await ctx.agentPresets.register(presetDefinition)
  ctx.effect(() => () => unregisterPreset(), 'engineering-mode: preset')

  /** @type {Map<string, {agent: any, stop: (() => void) | null}>} */
  const attachments = new Map()

  const attach = (agent) => {
    const sessionId = String(agent.session.id)
    if (attachments.has(sessionId)) return
    let workspace
    try { workspace = workspaceOf(ctx, agent) } catch { workspace = undefined }
    if (workspace === undefined) {
      warn(ctx, 'engineering-mode: cannot determine the workspace directory for this session; the engineering preset is not attached.')
      return
    }
    const folder = sessionFolder(workspace, sessionId)
    const session = new EngineeringSession({
      sessionId,
      workspace,
      folder,
      askQuestions: async (questions, signal) => {
        const userQuestions = ctx.get('userQuestions')
        if (!userQuestions || typeof userQuestions.ask !== 'function') {
          throw new Error('当前环境没有可用的用户问答通道（userQuestions）。')
        }
        return await userQuestions.ask({ questions, agent, ...(signal === undefined ? {} : { signal }) })
      },
    })
    const tools = createEngineeringTools(session)
    /** @type {{agent: any, stop: (() => void) | null}} */
    const record = { agent, stop: null }
    let stopEffect
    try {
      stopEffect = agent.ctx.effect(() => {
        const disposers = []
        try {
          disposers.push(agent.ctx.systemPrompt.section({
            name: 'engineering-mode',
            order: 550,
            interpolate: false,
            text: buildEngineeringPrompt(folder),
          }))
          for (const tool of tools) disposers.push(agent.ctx.tools.register(tool))
          disposers.push(agent.ctx.tools.guard((exec) => {
            let state = null
            try {
              state = session.readState()
            } catch (error) {
              return `工程模式：无法读取会话状态（${error instanceof Error ? error.message : String(error)}）。请先调用 engineering_status 检查，再继续。`
            }
            return evaluateEngineeringGuard({ toolName: exec.name, args: exec.arguments, state, folder, workspace })
          }))
        } catch (error) {
          for (const dispose of disposers.splice(0)) { try { dispose() } catch { /* ignore */ } }
          throw error
        }
        return () => {
          for (const dispose of disposers.splice(0)) { try { dispose() } catch { /* ignore */ } }
          if (attachments.get(sessionId) === record) attachments.delete(sessionId)
        }
      }, 'engineering-mode: agent')
    } catch (error) {
      warn(ctx, `engineering-mode: failed to attach to agent ${sessionId}: ${error instanceof Error ? error.message : String(error)}`)
      attachments.delete(sessionId)
      return
    }
    record.stop = stopEffect
    attachments.set(sessionId, record)
  }

  const detach = (sessionId) => {
    const record = attachments.get(String(sessionId))
    if (!record) return
    attachments.delete(String(sessionId))
    try { record.stop?.() } catch { /* ignore */ }
  }

  ctx.effect(() => () => {
    for (const record of [...attachments.values()]) {
      try { record.stop?.() } catch { /* ignore */ }
    }
    attachments.clear()
  }, 'engineering-mode: attached agents')

  ctx.on('agent/created', ({ agent }) => {
    try {
      if (ctx.agentPresets.composedPreset(agent.ctx) === PRESET_ID) attach(agent)
    } catch (error) {
      warn(ctx, `engineering-mode: agent/created handling failed: ${error instanceof Error ? error.message : String(error)}`)
    }
    return undefined
  }, { global: true })

  ctx.on('agent-preset/selected', (sessionId, agentPreset) => {
    try {
      if (agentPreset === PRESET_ID) {
        const agent = ctx.agents.get(sessionId)
        if (agent !== undefined && agent !== null) attach(agent)
      } else {
        detach(sessionId)
      }
    } catch (error) {
      warn(ctx, `engineering-mode: preset selection handling failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }, { global: true })

  ctx.on('agent/disposed', ({ agent }) => {
    const sessionId = String(agent.session.id)
    const record = attachments.get(sessionId)
    if (record !== undefined && record.agent === agent) detach(sessionId)
  }, { global: true })

  // A live engineering session may outlive a disable/enable cycle of this
  // plugin. Re-attach to already-live Agents that are still composed under it.
  try {
    for (const agent of ctx.agents.list()) {
      try {
        if (ctx.agentPresets.composedPreset(agent.ctx) === PRESET_ID) attach(agent)
      } catch { /* ignore one bad agent */ }
    }
  } catch (error) {
    warn(ctx, `engineering-mode: could not scan live agents: ${error instanceof Error ? error.message : String(error)}`)
  }
}
