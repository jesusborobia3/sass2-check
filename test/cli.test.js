'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const BIN = path.join(__dirname, '../bin/sass2-check.js')

function project (files) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 's2c-')))
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
  return dir
}
const run = (cwd, ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8' })

test('exit 0 and a summary when nothing changes', () => {
  const r = run(project({ 'a.scss': '.a { color: red }' }))
  assert.equal(r.status, 0)
  assert.match(r.stdout, /1 files.*0 break, 0 change, 1 same/)
})

test('exit 1, and the partial that holds the division is named', () => {
  const dir = project({ 'src/a.scss': '@use "b";', 'src/_b.scss': '$w: 10px;\n.b { width: $w / 4 }', 'node_modules/x/x.scss': '.x { width: lighten(red, 1%) }' })
  const r = run(dir)
  assert.equal(r.status, 1)
  assert.match(r.stdout, /CHANGES {2}src\/a\.scss \(1\)/)
  assert.match(r.stdout, /src\/_b\.scss:2/)
  assert.match(r.stdout, /1 files/)
})

test('node_modules, ~package and --alias are resolved', () => {
  const dir = project({
    'a.scss': '@use "~lib/one"; @use "lib/two"; @use "@/three";',
    'node_modules/lib/one.scss': '.one { color: red }',
    'node_modules/lib/two.scss': '.two { color: red }',
    'src/three.scss': '.three { color: red }'
  })
  const r = run(dir, 'a.scss', '--alias', '@=src')
  assert.equal(r.status, 0, r.stdout)
  assert.match(r.stdout, /1 same/)
})

test('--prepend supplies every entry and keeps entry and partial line numbers', () => {
  const dir = project({
    'theme/_vars.scss': '$w: 10px;',
    'src/_local.scss': '$n: 8px;\n.local { width: $n / 2 }',
    'src/a.scss': '@use "local";\n\n.a { width: $w / 4 }',
    'src/b.scss': '// heading\n.b { width: ($w / 4) * 2 }'
  })
  const r = run(dir, 'src', '--alias', '@=theme', '--prepend', '// injected\r\n@use "@/vars" as *;', '--format', 'json')
  assert.equal(r.status, 1, r.stderr)
  const [a, b] = JSON.parse(r.stdout).results
  assert.equal(a.status, 'changes')
  assert.deepEqual(a.sites.map(s => [path.basename(s.file), s.line]), [['_local.scss', 2], ['a.scss', 3]])
  assert.equal(b.status, 'breaks')
  assert.equal(b.at.line, 2)
})

test('errors in the injected code point to --prepend instead of the entry', () => {
  const r = run(project({ 'a.scss': '.a { color: red }' }), '--prepend', '// injected\n@error "stop";', '--format', 'json')
  const [a] = JSON.parse(r.stdout).results
  assert.equal(a.status, 'fails-in-v1')
  assert.equal(a.at.file, '--prepend')
  assert.equal(a.at.line, 2)
})

test('--prepend keeps indented Sass syntax', () => {
  const r = run(project({ 'a.sass': '.a\n  color: $color' }), '--prepend=$color: red')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /1 same/)
})

test('json and github formats', () => {
  const dir = project({ 'a.scss': '.a { color: lighten(#336699, 10%) }' })
  const j = JSON.parse(run(dir, '--format', 'json').stdout)
  assert.equal(j.results[0].status, 'changes')
  assert.match(j.versions.v2, /^2\./)
  assert.match(run(dir, '--format=github').stdout, /^::error file=a\.scss,title=CSS changes with Sass 2::/)
})

test('markdown format: one row per file that breaks or changes', () => {
  const dir = project({
    'breaks.scss': '$w: 10px;\n.a { width: ($w / 4) * 2 }',
    'changes.scss': '$w: 10px;\n.card { width: $w / 4 }',
    'same.scss': '.a { color: red }'
  })
  const r = run(dir, '--format', 'markdown')
  assert.equal(r.status, 1)
  assert.match(r.stdout, /^### sass2-check: Sass 1\.\S+ and 2\.\S+\n\n3 files: 1 break, 1 change, 1 same, 0 skipped\n/)
  const rows = r.stdout.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| File') && !l.startsWith('| ---'))
  assert.equal(rows.length, 2)
  assert.match(rows[0], /^\| breaks\.scss \| Breaks \| .*\(breaks\.scss:2\) \|$/)
  assert.equal(rows[1], '| changes.scss | Changes (1) | .card<br>v1: width: 2.5px<br>v2: width: 10px / 4 |')
})

test('markdown format escapes | and backticks in CSS values', () => {
  const r = run(project({ 'a.scss': '$w: 10px;\n.p { font-family: "a|b`c", $w / 4 }' }), '--format', 'markdown')
  const row = r.stdout.split('\n').find((l) => l.startsWith('| a.scss'))
  assert.match(row, /"a\\\|b\\`c"/)
  assert.equal(row.replace(/\\\|/g, '').split('|').length, 5, 'the row still has exactly three cells')
})

test('markdown format has no table when nothing changes', () => {
  const r = run(project({ 'a.scss': '.a { color: red }' }), '--format', 'markdown')
  assert.equal(r.status, 0)
  assert.doesNotMatch(r.stdout, /\| File/)
  assert.match(r.stdout, /1 files: 0 break, 0 change, 1 same/)
})

test('bad usage exits with 2', () => {
  const dir = project({ 'a.scss': '' })
  for (const args of [['--nope'], ['--prepend'], ['missing.scss'], ['--format', 'xml'], ['--max', '0'], ['--alias', 'x']]) assert.equal(run(dir, ...args).status, 2, args.join(' '))
  assert.equal(run(project({ 'x.txt': '' })).status, 2)
})

test('repeatable --ignore skips exact files and directory trees', (t) => {
  const css = '.example { color: red }'
  const dir = project({
    'src/generated/nested/a.scss': css,
    'src/generated-extra/b.scss': css,
    'src/skip.scss': css,
    'src/keep.scss': css
  })
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  for (const entries of [[], ['src', 'src/skip.scss']]) {
    const r = run(dir, ...entries, '--ignore', 'src/generated', '--ignore=src/skip.scss', '--format=json')
    assert.equal(r.status, 0, r.stderr)
    assert.deepEqual(JSON.parse(r.stdout).results.map(({ file }) => path.relative(dir, file).split(path.sep).join('/')), ['src/generated-extra/b.scss', 'src/keep.scss'])
  }
})
