// Static contract checks for the installed bundle. Run with `node tests/static-check.mjs`.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))

assert.equal(pkg.name, 'dsh-engineering-mode')
assert.equal(pkg.type, 'module')
assert.equal(pkg.engines.dsh, '^0.3.0-rc.5')
assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
assert.equal(pkg.exports['.'], './index.js')
assert.equal(pkg.exports['./icon'], './icon.svg')
assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
assert.ok(pkg.files.includes('index.js'))
assert.ok(pkg.files.includes('cordis.patch.yml'))
assert.ok(pkg.files.includes('lib'))
assert.ok(pkg.files.includes('locale/*.json'))
assert.ok(pkg.files.includes('icon.svg'))

const patch = fs.readFileSync(path.join(root, 'cordis.patch.yml'), 'utf8')
assert.match(patch, /^\s*- insert:/m)
assert.match(patch, /id: gong-cheng-mode/)
assert.match(patch, /name: 'dsh-engineering-mode'/)
// Only comments may mention the static preset row that this bundle deliberately avoids.
const patchBody = patch.split(/\r?\n/).filter(line => !line.trimStart().startsWith('#')).join('\n')
assert.doesNotMatch(patchBody, /preset-engineering/)
assert.doesNotMatch(patchBody, /dsh-agent-preset/)

for (const required of ['index.js', 'cordis.patch.yml', 'icon.svg', 'README.md', 'LICENSE', 'locale/zh.json', 'locale/en.json', 'docs/DESIGN.md', 'docs/USAGE.md']) {
  assert.equal(fs.existsSync(path.join(root, required)), true, `missing ${required}`)
}

const zh = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'zh.json'), 'utf8'))
assert.equal(zh.meta.title, '工程模式')
assert.ok(zh.meta.description.includes('Agent 预设'))
const en = JSON.parse(fs.readFileSync(path.join(root, 'locale', 'en.json'), 'utf8'))
assert.equal(en.meta.title, 'Engineering mode')
assert.ok(en.meta.description.length > 30)

const icon = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8')
assert.match(icon, /<svg[^>]*width="36"[^>]*height="36"/)
assert.doesNotMatch(icon, /<script|<style|<text|<image|foreignObject|onload=/i)
assert.ok(Buffer.byteLength(icon) < 256 * 1024)

// The Host module must import without the DSH runtime at top level.
const mod = await import('../index.js')
assert.equal(typeof mod.apply, 'function')
assert.ok(Array.isArray(mod.inject))
for (const service of ['agentPresets', 'tools', 'systemPrompt']) assert.ok(mod.inject.includes(service))
assert.equal(typeof mod.createPresetDefinition, 'function')

console.log('static-check: OK')
