import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EngineeringSession } from '../lib/session.js'
import { evaluateEngineeringGuard } from '../lib/guard.js'
import { createEngineeringTools } from '../lib/tool-definitions.js'

const AT = '2026-12-24T00:00:00.000Z'

function makeSession({ answer, workspace } = {}) {
  const ws = workspace ?? fs.mkdtempSync(path.join(os.tmpdir(), 'gc-session-'))
  const session = new EngineeringSession({
    sessionId: 'session-abc',
    workspace: ws,
    now: () => new Date(AT),
    askQuestions: async (questions) => {
      if (answer) return answer(questions)
      return {
        answers: questions.map(q => ({
          id: q.id,
          selected: q.options?.length ? [q.options[0].label] : [],
          custom: q.id === 'feedback' ? '希望能导出 Excel' : undefined,
        })),
      }
    },
  })
  return { session, ws, cleanup: () => fs.rmSync(ws, { recursive: true, force: true }) }
}

function begin(session) {
  return session.begin({ project_name: '记账小工具', initial_request: '我想做一个记账的小工具，但我说不清细节。' })
}

const SPEC = '# 需求文档\n\n## 项目需求\n记账。\n\n## 目标\n清楚知道钱花在哪里。\n\n## 怎么实现\n桌面小工具。\n\n## 效果图说明\n左侧列表、右侧统计。\n\n## 额外补充\n数据保存在本地。\n' + '补充说明。'.repeat(10)

test('tools refuse to run before engineering_begin', async () => {
  const { session, cleanup } = makeSession()
  try {
    await assert.rejects(async () => session.interview({ purpose: '了解', questions: [{ id: 'q1', question: '想做什么？' }] }), /engineering_begin/)
    await assert.rejects(async () => session.writeSpec({ markdown: SPEC }), /engineering_begin/)
    await assert.rejects(async () => session.review(), /engineering_begin/)
    await assert.rejects(async () => session.progress({ stage: 'a', summary: 'b' }), /engineering_begin/)
    await assert.rejects(async () => session.finish({ summary: 'x', file_changes: [] }), /engineering_begin/)
  } finally { cleanup() }
})

test('begin creates only the session folder and state, and is idempotent', () => {
  const { session, ws, cleanup } = makeSession()
  try {
    const result = begin(session)
    assert.equal(result.created, true)
    assert.equal(result.phase, 'interviewing')
    assert.equal(result.interviewRounds, 0)
    assert.equal(result.maxInterviewRounds, 10)
    assert.ok(result.folder.startsWith(path.join(ws, 'gong_cheng_mod', 'sessions')))
    assert.equal(fs.existsSync(path.join(result.folder, '.engineering', 'state.json')), true)
    assert.equal(fs.existsSync(path.join(result.folder, 'docs')), true)
    assert.equal(fs.existsSync(path.join(ws, 'elsewhere.txt')), false)
    const again = begin(session)
    assert.equal(again.created, false)
    assert.equal(again.folder, result.folder)
  } finally { cleanup() }
})

test('interview asks the user through the seam, counts one round, and records the answers', async () => {
  const { session, cleanup } = makeSession()
  try {
    begin(session)
    const r = await session.interview({
      purpose: '弄清楚谁用、在什么场景用',
      questions: [
        { id: 'who', question: '这个小工具主要给谁用？', options: [{ label: '只给我自己用' }, { label: '和家人一起用' }] },
        { id: 'scene', question: '你最希望先解决哪件事？', options: [{ label: '随手记账' }, { label: '月底统计' }] },
      ],
    })
    assert.equal(r.round, 1)
    assert.equal(r.remainingRounds, 9)
    assert.equal(r.answers.length, 2)
    assert.equal(r.answers[0].selected[0], '只给我自己用')
    const md = fs.readFileSync(path.join(session.folder, 'docs', '采访记录.md'), 'utf8')
    assert.match(md, /第 1 轮采访/)
    assert.match(md, /只给我自己用/)
    assert.match(md, /弄清楚谁用/)
    assert.equal(session.status().interviewRounds, 1)
  } finally { cleanup() }
})

test('interview requires an actual ask channel and validates questions', async () => {
  const { session, ws, cleanup } = makeSession()
  try {
    begin(session)
    await assert.rejects(async () => session.interview({ purpose: '', questions: [] }), /问题/)
    await assert.rejects(async () => session.interview({ purpose: 'x', questions: [{ id: 'a', question: '' }] }), /问题/)
    const noAsk = new EngineeringSession({ sessionId: 's2', workspace: ws })
    begin(noAsk)
    await assert.rejects(async () => noAsk.interview({ purpose: 'x', questions: [{ id: 'a', question: '吗？' }] }), /问答|提问/)
  } finally { cleanup() }
})

test('there are at most ten interview rounds in a whole session', async () => {
  const { session, cleanup } = makeSession()
  try {
    begin(session)
    for (let i = 1; i <= 10; i++) {
      const r = await session.interview({ purpose: `第${i}轮`, questions: [{ id: 'q', question: `第 ${i} 个问题？` }] })
      assert.equal(r.round, i)
      if (i === 10) assert.equal(r.remainingRounds, 0)
    }
    await assert.rejects(async () => session.interview({ purpose: '第11轮', questions: [{ id: 'q', question: '还能问吗？' }] }), /10|上限/)
    assert.equal(session.status().interviewRounds, 10)
    assert.equal(session.status().phase, 'interviewing')
  } finally { cleanup() }
})

test('writeSpec writes versioned markdown and moves to awaiting_review', async () => {
  const { session, cleanup } = makeSession()
  try {
    begin(session)
    await assert.rejects(async () => session.writeSpec({ markdown: SPEC }), /采访/)
    await session.interview({ purpose: '了解需求', questions: [{ id: 'q', question: '想做什么？', options: [{ label: '记账' }] }] })
    const r = session.writeSpec({ markdown: SPEC, title: '记账小工具需求文档' })
    assert.equal(r.version, 1)
    assert.equal(r.phase, 'awaiting_review')
    const spec = fs.readFileSync(path.join(session.folder, 'docs', '需求文档.md'), 'utf8')
    assert.match(spec, /记账小工具需求文档/)
    assert.match(spec, /v1/)
    assert.match(spec, /效果图说明/)
    assert.equal(fs.existsSync(path.join(session.folder, 'docs', '需求文档-历史', 'v1.md')), true)
    assert.equal(session.status().phase, 'awaiting_review')
  } finally { cleanup() }
})

test('writeSpec rejects a placeholder and keeps spec versions in history', async () => {
  const { session, cleanup } = makeSession()
  try {
    begin(session)
    await session.interview({ purpose: '了解需求', questions: [{ id: 'q', question: '想做什么？' }] })
    assert.throws(() => session.writeSpec({ markdown: '太短' }), /过短|详细/)
    session.writeSpec({ markdown: SPEC })
    session.writeSpec({ markdown: SPEC + '\n\n第二版补充：增加预算提醒。' })
    assert.equal(session.status().specVersion, 2)
    assert.equal(fs.existsSync(path.join(session.folder, 'docs', '需求文档-历史', 'v2.md')), true)
  } finally { cleanup() }
})

test('review records rejection and feedback, then can re-interview within the same budget', async () => {
  const { session, cleanup } = makeSession({
    answer: (questions) => ({
      answers: questions.map((q) => {
        if (q.id === 'decision') return { id: q.id, selected: ['不批准，继续采访修改'], custom: '' }
        return { id: q.id, selected: [], custom: '还需要一个预算提醒功能' }
      }),
    }),
  })
  try {
    begin(session)
    await session.interview({ purpose: '第一轮', questions: [{ id: 'q1', question: '主要用途？', options: [{ label: '记账' }] }] })
    session.writeSpec({ markdown: SPEC })
    const review = await session.review()
    assert.equal(review.approved, false)
    assert.equal(review.phase, 'interviewing')
    assert.match(review.feedback, /预算提醒/)
    assert.match(fs.readFileSync(path.join(session.folder, 'docs', '审核记录.md'), 'utf8'), /不批准/)
    const r2 = await session.interview({ purpose: '第二轮', questions: [{ id: 'q2', question: '提醒在什么时候发？' }] })
    assert.equal(r2.round, 2)
    assert.equal(session.status().interviewRounds, 2)
  } finally { cleanup() }
})

test('approval unlocks building, progress reporting, and completion', async () => {
  const { session, cleanup } = makeSession({
    answer: (questions) => ({
      answers: questions.map((q) => {
        if (q.id === 'decision') return { id: q.id, selected: ['批准，开始制作'], custom: '' }
        if (q.id === 'feedback') return { id: q.id, selected: [], custom: '' }
        if (q.id === 'access') return { id: q.id, selected: ['批准'], custom: '' }
        return { id: q.id, selected: ['以用户选择为准'], custom: '' }
      }),
    }),
  })
  try {
    begin(session)
    await assert.rejects(async () => session.progress({ stage: '骨架', summary: '开始搭建' }), /批准|阶段/)
    await session.interview({ purpose: '了解需求', questions: [{ id: 'q', question: '主要用途？', options: [{ label: '记账' }] }] })
    session.writeSpec({ markdown: SPEC })
    await assert.rejects(async () => session.finish({ summary: 'x', file_changes: [] }), /批准|阶段/)
    const review = await session.review()
    assert.equal(review.approved, true)
    assert.equal(review.phase, 'approved')
    // A C: drive path needs a user approved grant first.
    const guardBefore = evaluateEngineeringGuard({
      toolName: 'write', args: { file_path: 'C:\\Temp\\gc-export\\out.txt' }, state: session.readState(), folder: session.folder, workspace: session.workspace,
    })
    assert.equal(typeof guardBefore, 'string')
    const access = await session.requestAccess({ reason: '把导出文件保存到桌面', paths: ['C:\\Temp\\gc-export'] })
    assert.equal(access.approved, true)
    const guardAfter = evaluateEngineeringGuard({
      toolName: 'write', args: { file_path: 'C:\\Temp\\gc-export\\out.txt' }, state: session.readState(), folder: session.folder, workspace: session.workspace,
    })
    assert.equal(guardAfter, undefined)
    const progress = session.progress({ stage: '核心功能', summary: '记账与统计已完成', next: '补测试' })
    assert.equal(progress.stage, 1)
    assert.match(fs.readFileSync(path.join(session.folder, 'docs', '进度报告.md'), 'utf8'), /核心功能/)
    fs.mkdirSync(path.join(session.folder, 'src'), { recursive: true })
    fs.writeFileSync(path.join(session.folder, 'src', 'app.js'), 'console.log("ledger")\n')
    const done = session.finish({
      summary: '完成一个本地记账小工具。',
      file_changes: [{ path: 'src/app.js', change: '实现记账、统计与预算提醒。' }],
      system_changes: [{ description: '无（未改动任何系统设置）' }],
      verification: ['单元测试通过', '手工走查记账流程'],
      known_issues: ['暂无'],
    })
    assert.equal(done.phase, 'completed')
    const report = fs.readFileSync(path.join(session.folder, 'docs', '完工报告.md'), 'utf8')
    assert.match(report, /完工报告/)
    assert.match(report, /完成一个本地记账小工具/)
    assert.match(report, /src\/app\.js/)
    assert.match(report, /实现记账、统计与预算提醒/)
    assert.match(report, /docs\/需求文档\.md/)
    assert.match(report, /docs\/采访记录\.md/)
    assert.match(report, /C:\\Temp\\gc-export/)
    assert.match(report, /已有.*批准|已获.*批准|批准/)
    assert.match(report, /单元测试通过/)
    assert.equal(session.status().phase, 'completed')
  } finally { cleanup() }
})

test('finish rejects file_changes pointing outside the session folder', async () => {
  const { session, cleanup } = makeSession({
    answer: (questions) => ({ answers: questions.map(q => ({ id: q.id, selected: q.options?.length ? [q.options[0].label] : [], custom: '' })) }),
  })
  try {
    begin(session)
    await session.interview({ purpose: 'x', questions: [{ id: 'q', question: '用途？' }] })
    session.writeSpec({ markdown: SPEC })
    await session.review()
    assert.throws(() => session.finish({ summary: 'x', file_changes: [{ path: 'D:/other/a.txt', change: 'x' }] }), /文件夹|范围/)
  } finally { cleanup() }
})

test('requestAccess denial records no grant', async () => {
  const { session, cleanup } = makeSession({
    answer: (questions) => ({ answers: questions.map(q => ({ id: q.id, selected: [q.options?.[1]?.label ?? '不批准'], custom: '' })) }),
  })
  try {
    begin(session)
    const r = await session.requestAccess({ reason: '修改系统环境变量', system: true })
    assert.equal(r.approved, false)
    assert.equal(session.readState().grants.length, 0)
  } finally { cleanup() }
})

test('the tool definitions are well formed and engineering_status returns the session state', async () => {
  const { session, cleanup } = makeSession()
  try {
    begin(session)
    const tools = createEngineeringTools(session)
    assert.deepEqual(tools.map(t => t.name).sort(), [
      'engineering_begin', 'engineering_finish', 'engineering_interview', 'engineering_progress',
      'engineering_request_access', 'engineering_review', 'engineering_status', 'engineering_write_spec',
    ])
    for (const tool of tools) {
      assert.equal(typeof tool.description, 'string')
      assert.ok(tool.description.length > 10)
      assert.equal(tool.parameters.type, 'object')
      assert.equal(typeof tool.execute, 'function')
      assert.equal(typeof tool.output.render, 'function')
      assert.equal(tool.output.schema.type, 'object')
    }
    const status = await tools.find(t => t.name === 'engineering_status').execute({}, { signal: new AbortController().signal })
    assert.equal(status.phase, 'interviewing')
    assert.equal(status.projectName, '记账小工具')
    const beginResult = await tools.find(t => t.name === 'engineering_begin').execute({ project_name: 'x', initial_request: 'y' }, { signal: new AbortController().signal })
    assert.equal(beginResult.created, false)
  } finally { cleanup() }
})
