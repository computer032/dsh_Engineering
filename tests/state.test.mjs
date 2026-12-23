import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  appendAudit,
  appendText,
  createInitialState,
  loadState,
  managedPaths,
  saveState,
  stateFile,
} from '../lib/state.js'

function withTemp(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-state-'))
  try { return run(dir) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}

test('createInitialState has a safe, deterministic shape', () => {
  const at = '2026-12-24T00:00:00.000Z'
  const state = createInitialState({
    sessionId: 's1', workspace: 'D:\\work\\demo', folder: 'D:\\work\\demo\\gong_cheng_mod\\sessions\\s1',
    projectName: '记账工具', initialRequest: '我想记账', now: at,
  })
  assert.equal(state.version, 1)
  assert.equal(state.preset, 'engineering')
  assert.equal(state.phase, 'interviewing')
  assert.equal(state.interviewRounds, 0)
  assert.equal(state.maxInterviewRounds, 10)
  assert.equal(state.specVersion, 0)
  assert.deepEqual(state.stages, [])
  assert.deepEqual(state.grants, [])
  assert.deepEqual(state.reviews, [])
  assert.equal(state.createdAt, at)
})

test('saveState then loadState round-trips; loadState is null for a fresh folder', () => {
  withTemp(dir => {
    assert.equal(loadState(dir), null)
    const state = createInitialState({
      sessionId: 's1', workspace: dir, folder: dir, projectName: 'p', initialRequest: 'r', now: '2026-01-01T00:00:00.000Z',
    })
    saveState(dir, state)
    assert.equal(fs.existsSync(stateFile(dir)), true)
    assert.deepEqual(loadState(dir), state)
  })
})

test('corrupt state is reported, not silently replaced', () => {
  withTemp(dir => {
    fs.mkdirSync(path.join(dir, '.engineering'), { recursive: true })
    fs.writeFileSync(stateFile(dir), '{ not json', 'utf8')
    assert.throws(() => loadState(dir), /状态文件|state/i)
  })
})

test('appendAudit writes JSONL entries and appendText creates parent directories', () => {
  withTemp(dir => {
    appendAudit(dir, { action: 'begin', projectName: '记账工具' })
    appendAudit(dir, { action: 'interview', round: 1 })
    const lines = fs.readFileSync(path.join(dir, '.engineering', 'audit.jsonl'), 'utf8').trim().split('\n')
    assert.equal(lines.length, 2)
    assert.equal(JSON.parse(lines[0]).action, 'begin')
    assert.equal(JSON.parse(lines[1]).round, 1)
    assert.ok(typeof JSON.parse(lines[0]).at === 'string')
    appendText(dir, 'docs/采访记录.md', '# 采访记录\n')
    appendText(dir, 'docs/采访记录.md', '## 第 1 轮\n')
    assert.equal(fs.readFileSync(path.join(dir, 'docs', '采访记录.md'), 'utf8'), '# 采访记录\n## 第 1 轮\n')
  })
})

test('managedPaths lists the per-session control and report documents', () => {
  const folder = path.resolve('D:/work/demo/gong_cheng_mod/sessions/s1')
  const p = managedPaths(folder)
  assert.equal(p.stateDir, path.join(folder, '.engineering'))
  for (const key of ['spec', 'interview', 'progress', 'report', 'review']) {
    assert.ok(p[key].startsWith(folder))
  }
  assert.equal(p.spec, path.join(folder, 'docs', '需求文档.md'))
  assert.equal(p.report, path.join(folder, 'docs', '完工报告.md'))
})
