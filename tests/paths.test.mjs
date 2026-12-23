import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { isWithin, relativePosix, resolveFromWorkspace, safeSegment, sessionFolder } from '../lib/paths.js'

test('sessionFolder places each session under <workspace>/gong_cheng_mod/sessions/<id>', () => {
  const workspace = path.resolve('D:/work/demo')
  assert.equal(
    sessionFolder(workspace, 'abc-123'),
    path.join(workspace, 'gong_cheng_mod', 'sessions', 'abc-123'),
  )
})

test('safeSegment cannot escape the sessions directory', () => {
  for (const hostile of ['../../etc', '..\\..\\windows', 'a/b\\c', 'CON', '', '.', '..', 'nul']) {
    const segment = safeSegment(hostile)
    assert.ok(segment.length > 0)
    assert.ok(!segment.includes('/') && !segment.includes('\\'))
    assert.notEqual(segment, '.')
    assert.notEqual(segment, '..')
    const folder = sessionFolder(path.resolve('D:/work/demo'), hostile)
    assert.ok(isWithin(path.resolve('D:/work/demo/gong_cheng_mod/sessions'), folder))
  }
})

test('isWithin accepts descendants and rejects siblings and traversal', () => {
  assert.equal(isWithin('D:/work/run', 'D:/work/run/a/b.txt'), true)
  assert.equal(isWithin('D:/work/run', 'D:/work/run'), true)
  assert.equal(isWithin('D:/work/run', 'D:/work/run2/a.txt'), false)
  assert.equal(isWithin('D:/work/run', 'D:/work/run/../other/a.txt'), false)
  assert.equal(isWithin('D:/work/run', 'D:/other/run/a.txt'), false)
})

test('isWithin honors Windows case-insensitivity when asked', () => {
  assert.equal(isWithin('D:/Work/Run', 'd:/work/run/file.txt', { caseInsensitive: true }), true)
  assert.equal(isWithin('D:/Work/Run', 'd:/work/run/file.txt', { caseInsensitive: false }), false)
})

test('resolveFromWorkspace resolves relative paths against the workspace', () => {
  assert.equal(resolveFromWorkspace('D:/work/demo', 'src/a.txt'), path.resolve('D:/work/demo/src/a.txt'))
  assert.equal(resolveFromWorkspace('D:/work/demo', 'C:/Temp/x.txt'), path.resolve('C:/Temp/x.txt'))
})

test('relativePosix reports folder-relative paths with forward slashes', () => {
  const folder = path.resolve('D:/work/demo/gong_cheng_mod/sessions/s1')
  assert.equal(relativePosix(folder, path.join(folder, 'docs', '需求文档.md')), 'docs/需求文档.md')
})
