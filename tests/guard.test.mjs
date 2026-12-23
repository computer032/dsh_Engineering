import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  checkShellCommand,
  evaluateEngineeringGuard,
  isGranted,
  parsePatchTargets,
  splitCommandSegments,
} from '../lib/guard.js'

const workspace = path.resolve('D:/work/demo')
const folder = path.join(workspace, 'gong_cheng_mod', 'sessions', 's1')
const outside = path.resolve('D:/work/other/plan.md')
const cFile = 'C:\\Users\\demo\\Desktop\\notes.txt'

function state(overrides = {}) {
  return {
    phase: 'approved',
    grants: [],
    ...overrides,
  }
}

function guard(toolName, args, stateOverrides = {}, extra = {}) {
  return evaluateEngineeringGuard({
    toolName,
    args,
    state: state(stateOverrides),
    folder,
    workspace,
    ...extra,
  })
}

test('write/edit/apply_patch and shell tools are denied before approval', () => {
  for (const toolName of ['write', 'edit', 'apply_patch', 'pwsh', 'bash', 'subagent', 'workflow']) {
    const reason = guard(toolName, { file_path: path.join(folder, 'a.txt'), command: 'Get-ChildItem', workdir: folder }, { phase: 'interviewing' })
    assert.equal(typeof reason, 'string', `${toolName} should be denied before approval`)
    assert.match(reason, /批准|审核/)
  }
  assert.equal(guard('read', { file_path: path.join(folder, 'a.txt') }, { phase: 'interviewing' }), undefined)
  assert.equal(guard('engineering_write_spec', {}, { phase: 'interviewing' }), undefined)
})

test('an approved write inside the session folder is allowed', () => {
  assert.equal(guard('write', { file_path: path.join(folder, 'src', 'app.js') }), undefined)
})

test('writes outside the session folder are denied without a grant and allowed with one', () => {
  const denied = guard('write', { file_path: outside })
  assert.equal(typeof denied, 'string')
  assert.match(denied, /engineering_request_access/)
  const allowed = guard('write', { file_path: outside }, { grants: [{ paths: [path.dirname(outside)], system: false }] })
  assert.equal(allowed, undefined)
  assert.equal(isGranted(state({ grants: [{ paths: [path.dirname(outside)] }] }), outside), true)
  assert.equal(isGranted(state(), outside), false)
})

test('a C: drive write is denied even after approval unless the user granted that path', () => {
  const denied = guard('write', { file_path: cFile })
  assert.equal(typeof denied, 'string')
  assert.match(denied, /C 盘|工程模式/)
  const granted = guard('write', { file_path: cFile }, { grants: [{ paths: ['C:\\Users\\demo\\Desktop'] }] })
  assert.equal(granted, undefined)
})

test('engineering state files and managed documents cannot be edited with plain write/edit', () => {
  for (const target of [
    path.join(folder, '.engineering', 'state.json'),
    path.join(folder, 'docs', '需求文档.md'),
    path.join(folder, 'docs', '采访记录.md'),
    path.join(folder, 'docs', '进度报告.md'),
    path.join(folder, 'docs', '完工报告.md'),
  ]) {
    const reason = guard('write', { file_path: target })
    assert.equal(typeof reason, 'string', `write to ${target} should be denied`)
    assert.match(reason, /engineering_/)
  }
  // Source files stay writable.
  assert.equal(guard('write', { file_path: path.join(folder, 'docs', '说明.md') }), undefined)
})

test('apply_patch targets are parsed and all must stay inside allowed roots', () => {
  // apply_patch paths are relative to the Session working directory (the workspace root).
  const prefix = path.relative(workspace, folder).replaceAll('\\', '/')
  const inside = [
    '*** Begin Patch',
    `*** Add File: ${prefix}/src/new.txt`,
    '+hello',
    `*** Update File: ${prefix}/docs/说明.md`,
    '@@',
    '-old',
    '+new',
    '*** End Patch',
  ].join('\n')
  assert.deepEqual(parsePatchTargets(inside), [`${prefix}/src/new.txt`, `${prefix}/docs/说明.md`])
  assert.equal(guard('apply_patch', { input: inside }), undefined)
  assert.equal(typeof guard('apply_patch', { input: inside }), 'undefined')
})

test('apply_patch moving or creating files outside the folder is denied', () => {
  const patch = [
    '*** Begin Patch',
    '*** Add File: outside.txt',
    '+x',
    '*** Update File: inside.txt',
    '*** Move to: C:\\Users\\demo\\moved.txt',
    '*** End Patch',
  ].join('\n')
  const reason = guard('apply_patch', { input: patch })
  assert.equal(typeof reason, 'string')
  assert.match(reason, /outside\.txt|moved\.txt/)
})

test('parsePatchTargets parses CRLF patches', () => {
  const patch = '*** Begin Patch\r\n*** Add File: a.txt\r\n+x\r\n*** End Patch\r\n'
  assert.deepEqual(parsePatchTargets(patch), ['a.txt'])
})

test('pwsh must declare a workdir inside the session folder', () => {
  const missing = guard('pwsh', { command: 'Get-ChildItem' })
  assert.equal(typeof missing, 'string')
  assert.match(missing, /workdir/)
  const inside = guard('pwsh', { command: 'Get-ChildItem', workdir: folder })
  assert.equal(inside, undefined)
  const outsideWorkdir = guard('pwsh', { command: 'Get-ChildItem', workdir: 'D:/work/other' })
  assert.equal(typeof outsideWorkdir, 'string')
})

test('shell commands may not reference outside absolute paths without a grant', () => {
  const reason = guard('pwsh', { command: 'Get-Content C:\\Users\\demo\\secret.txt', workdir: folder })
  assert.equal(typeof reason, 'string')
  assert.match(reason, /C:\\\\Users|engineering_request_access|路径/)
  const granted = guard('pwsh', { command: 'Get-Content C:\\Users\\demo\\secret.txt', workdir: folder }, { grants: [{ paths: ['C:\\Users\\demo'] }] })
  assert.equal(granted, undefined)
})

test('shell commands may not traverse upward out of the folder', () => {
  assert.equal(typeof guard('pwsh', { command: 'Get-ChildItem ..\\..', workdir: folder }), 'string')
  assert.equal(typeof guard('pwsh', { command: 'cd ../; Get-ChildItem', workdir: folder }), 'string')
  assert.equal(checkShellCommand('Get-ChildItem .', { folder, workspace, state: state() }), undefined)
})

test('system-setting commands need an explicit system grant', () => {
  for (const command of [
    'reg add HKCU\\Software\\Demo /v X /d Y /f',
    'Set-ItemProperty -Path HKCU:\\Software\\Demo -Name X -Value Y',
    'schtasks /create /tn Demo /tr calc.exe /sc onlogon',
    'Set-Service -Name Spooler -StartupType Disabled',
    'Setx DEMO_VALUE 1',
  ]) {
    const denied = guard('pwsh', { command, workdir: folder })
    assert.equal(typeof denied, 'string', `should deny: ${command}`)
    const allowed = guard('pwsh', { command, workdir: folder }, { grants: [{ paths: [], system: true, reason: '用户已批准修改系统设置' }] })
    assert.equal(allowed, undefined, `system grant should allow: ${command}`)
  }
})

test('state files and managed docs stay protected from shell redirection', () => {
  const reason = guard('pwsh', { command: 'Set-Content .engineering\\state.json "{}"', workdir: folder })
  assert.equal(typeof reason, 'string')
  assert.match(reason, /engineering_/)
})

test('shell scanning finds relative and absolute write targets and helper segments', () => {
  const targets = splitCommandSegments('echo hi > out.txt; Set-Content -Path "sub/a.txt" -Value x')
  assert.ok(targets.some(s => s.includes('Set-Content')))
  assert.deepEqual(
    targets.map(segment => segment.length > 0).every(Boolean),
    true,
  )
})

test('unrelated read-only tools are never blocked by the engineering guard', () => {
  assert.equal(guard('read', { file_path: 'C:\\Windows\\win.ini' }), undefined)
  assert.equal(guard('glob', { path: 'C:\\Users\\demo' }), undefined)
  assert.equal(guard('web_search', { queries: ['x'] }), undefined)
  assert.equal(guard('cordis_inspect', {}), undefined)
})

test('malformed tool arguments leave validation to the tool itself', () => {
  assert.equal(guard('write', {}), undefined)
  assert.equal(guard('write', { file_path: '' }), undefined)
  assert.equal(guard('apply_patch', {}), undefined)
})

test('guard also protects when no state exists yet', () => {
  const reason = evaluateEngineeringGuard({
    toolName: 'write', args: { file_path: path.join(folder, 'a.txt') }, state: null, folder, workspace,
  })
  assert.equal(typeof reason, 'string')
  assert.match(reason, /尚未|开始|批准/)
})
