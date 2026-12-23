import test from 'node:test'
import assert from 'node:assert/strict'
import { buildEngineeringPlugins, buildEngineeringPrompt } from '../lib/preset.js'

const ids = rows => rows.map(row => row.id)

test('the engineering preset carries the Creator tool composition', () => {
  const rows = buildEngineeringPlugins({ platform: 'win32', hasProfileContext: true, dshDocSkillsDir: 'D:/dsh/skills' })
  for (const id of [
    'persona', 'agent-instructions', 'time-context', 'tool-bash', 'tool-pwsh', 'tool-fs', 'tool-fs-search',
    'tool-jobs', 'tool-schedule', 'command-goal', 'tool-goal', 'planning', 'compaction', 'delegation',
    'tool-ask-user', 'tool-todo', 'tool-web', 'tool-cordis', 'skill-filesystem', 'tool-skill', 'present',
    'tool-plugin-manager', 'tool-plugin-market',
  ]) {
    assert.ok(ids(rows).includes(id), `missing creator row ${id}`)
  }
})

test('platform-specific tools are disabled by a plain boolean instead of !!js', () => {
  const win = buildEngineeringPlugins({ platform: 'win32', hasProfileContext: true })
  const linux = buildEngineeringPlugins({ platform: 'linux', hasProfileContext: true })
  assert.equal(win.find(r => r.id === 'tool-bash').disabled, true)
  assert.equal(win.find(r => r.id === 'tool-pwsh').disabled, false)
  assert.equal(linux.find(r => r.id === 'tool-bash').disabled, false)
  assert.equal(linux.find(r => r.id === 'tool-pwsh').disabled, true)
})

test('profile-only creator tools follow whether profileContext exists', () => {
  const noProfile = buildEngineeringPlugins({ platform: 'win32', hasProfileContext: false })
  const withProfile = buildEngineeringPlugins({ platform: 'win32', hasProfileContext: true })
  assert.equal(noProfile.find(r => r.id === 'tool-plugin-manager').disabled, true)
  assert.equal(noProfile.find(r => r.id === 'tool-plugin-market').disabled, true)
  assert.equal(withProfile.find(r => r.id === 'tool-plugin-manager').disabled, false)
})

test('skill-filesystem gets the dsh-doc skill directory when one is supplied', () => {
  const rows = buildEngineeringPlugins({ platform: 'win32', hasProfileContext: true, dshDocSkillsDir: 'D:/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills' })
  const skill = rows.find(r => r.id === 'skill-filesystem')
  assert.deepEqual(skill.config.customSkillDirs, ['D:/dsh/node_modules/@deepseek-ai/dsh-agent-preset/skills'])
  const without = buildEngineeringPlugins({ platform: 'win32', hasProfileContext: true })
  assert.equal(without.find(r => r.id === 'skill-filesystem').config, undefined)
})

test('all Creator rows survive: skill, present, ask-user, web and workflow capabilities', () => {
  const rows = buildEngineeringPlugins({ platform: 'win32', hasProfileContext: true })
  assert.ok(rows.find(r => r.id === 'delegation').config.some(r => r.id === 'tool-workflow'))
  assert.ok(rows.find(r => r.id === 'compaction').config.some(r => r.id === 'compaction-basic'))
  assert.equal(rows.find(r => r.id === 'tool-web').config.searchTimeoutMs, 60000)
  assert.equal(rows.find(r => r.id === 'tool-todo').config.allowParallelInProgress, true)
})

test('engineering prompt carries the workflow, limits, folder and system-write boundary', () => {
  const folder = 'D:/work/demo/gong_cheng_mod/sessions/s1'
  const text = buildEngineeringPrompt(folder)
  for (const phrase of ['工程模式', 'engineering_begin', 'engineering_interview', '10 轮', 'engineering_write_spec', 'engineering_review', 'engineering_progress', 'engineering_request_access', 'engineering_finish', folder, 'C 盘', '未经', '效果图', '验收']) {
    assert.ok(text.includes(phrase), `prompt should mention ${phrase}`)
  }
})
