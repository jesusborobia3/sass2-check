'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const path = require('path')
const vm = require('node:vm')
const { join, changes } = require('../index/merge')
const { html, rss, ORDER, LABEL, HELP } = require('../index/site')
const { packageNames } = require('../index/app')
const { summarize, cut } = require('../probe/probe')

const V = { v1: '1.0.0', v2: '2.0.0' }
const pkg = (name, verdict, more) => ({ name, version: '1.0.0', weekly: 10, verdict, files: {}, ...more })

test('merge joins the shards and refuses an incomplete run', () => {
  const s = [{ versions: V, rows: [pkg('a', 'same')] }, { versions: V, rows: [pkg('b', 'breaks', { weekly: 99 })] }]
  assert.deepEqual(join(s, 2, 'now').packages.map((p) => p.name), ['b', 'a'])
  assert.throws(() => join(s, 10, 'now'), /only 2 of 10/)
  assert.throws(() => join([s[0], { versions: { v1: '1', v2: '3' }, rows: s[1].rows }], 2, 'now'), /different Sass versions/)
  assert.throws(() => join([{ versions: V, rows: [pkg('a', 'untested', { reason: 'npm could not install it' })] }], 1, 'now'), /could not be installed/)
})

test('events leave out new packages and untested ones', () => {
  const old = { packages: [pkg('a', 'breaks'), pkg('b', 'same'), pkg('c', 'untested')] }
  const idx = { generated: '2026-12-24T00:00:00.000Z', packages: [pkg('a', 'same', { version: '1.0.1' }), pkg('b', 'untested'), pkg('c', 'breaks'), pkg('d', 'breaks')] }
  assert.deepEqual(changes(old, idx).map((e) => [e.name, e.from, e.to, e.version]), [['a', 'breaks', 'same', '1.0.1']])
  assert.deepEqual(changes(null, idx), [])
})

test('the page escapes what comes from the packages', () => {
  const bad = '<img src=x onerror=1>'
  const idx = { generated: '2026-12-17T00:00:00.000Z', versions: V, packages: [pkg('@s/a', 'breaks', { error: { text: bad, at: { file: '@s/a/x.scss', line: 3 } }, changes: [{ before: bad, after: bad, file: bad }] })] }
  const h = html(idx, [])
  assert.ok(!h.includes('<img'))
  assert.match(h, /id="s\/a"/)
  assert.match(h, /unpkg\.com\/@s\/a@1\.0\.0\/x\.scss/)
  assert.ok(!rss([{ date: idx.generated, name: bad, from: 'same', to: 'breaks', version: '1' }], idx).includes('<img'))
})

test('names come from package.json, a lockfile or a list', () => {
  assert.deepEqual(packageNames('{"dependencies":{"bootstrap":"^5"},"devDependencies":{"@a/B":"1"}}'), ['bootstrap', '@a/b'])
  assert.deepEqual(packageNames('{"packages":{"":{},"node_modules/x":{},"node_modules/x/node_modules/@a/y":{}}}'), ['x', '@a/y'])
  assert.deepEqual(packageNames('bootstrap@5.3.9, @a/b'), ['bootstrap', '@a/b'])
  assert.deepEqual(packageNames('{"dependencies": {'), [])
})

test('probe verdicts', () => {
  const f = (status, more) => ({ file: '/t/node_modules/a/x.scss', status, changes: [], sites: [], ...more })
  assert.equal(summarize([f('same'), f('breaks', { error: 'x' })]).verdict, 'breaks')
  assert.equal(summarize([f('same'), f('changes', { changes: [{ kind: 'other', selector: '', before: 'a', after: 'b' }] })]).verdict, 'changes')
  assert.equal(summarize([f('same', { empty: true })]).verdict, 'loads')
  assert.equal(summarize([f('same')]).verdict, 'same')
  assert.equal(summarize([f('fails-in-v1', { error: 'no file' })]).verdict, 'untested')
})

test('index links restore and update filters without hiding a linked package', () => {
  const rows = ['breaks', 'same'].map((v) => ({ dataset: { name: '@scope/' + v, v } }))
  const buttons = ['attention', 'breaks', 'all'].map((f) => ({ dataset: { f } }))
  const ids = { q: { value: '' }, n: {}, pkg: { value: '' }, mine: {}, 'scope/same': rows[1] }
  const document = {
    getElementById: (id) => ids[id],
    querySelectorAll: (selector) => selector === 'tbody tr' ? rows : buttons
  }
  const location = new URL('https://example.org/?show=breaks&q=%40scope%2F')
  const history = { replaceState: (_, title, url) => { location.href = url } }
  const events = {}
  const window = { addEventListener: (name, fn) => { events[name] = fn } }
  vm.runInNewContext(fs.readFileSync(require.resolve('../index/app'), 'utf8'), { document, window, location, history, URL, URLSearchParams })

  assert.equal(ids.q.value, '@scope/')
  assert.equal(buttons[1].className, 'on')
  assert.deepEqual(rows.map((r) => r.hidden), [false, true])
  buttons[2].onclick()
  assert.equal(location.searchParams.get('show'), 'all')
  ids.q.value = 'a+b & c'
  ids.q.oninput()
  assert.equal(location.searchParams.get('q'), ids.q.value)

  let scrolled = false
  rows[1].scrollIntoView = () => { scrolled = true }
  location.hash = '#scope/same'
  events.hashchange()
  assert.ok(scrolled && !rows[1].hidden)
  buttons[1].onclick()
  assert.equal(location.hash, '')
  assert.ok(!location.searchParams.has('q'))
})

test('published data: every package has a known verdict', () => {
  const file = path.join(__dirname, '../data/index.json')
  if (!fs.existsSync(file)) return
  const idx = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.ok(idx.packages.length > 800)
  for (const p of idx.packages) assert.ok(LABEL[p.verdict] && HELP[p.verdict] && ORDER.includes(p.verdict), p.name)
  assert.equal(new Set(idx.packages.map((p) => p.name)).size, idx.packages.length)
  assert.ok(!/\/(home|tmp)\/|s2-\w{6}/.test(JSON.stringify(idx)), 'a path of the machine that ran the probe leaked')
})

test('long values are cut around the difference', () => {
  const c = cut('x'.repeat(300) + 'A', 'x'.repeat(300) + 'B')
  assert.match(c.before, /^….*A$/)
  assert.match(c.after, /B$/)
  assert.deepEqual(cut('a', ''), { before: 'a', after: '' })
})
