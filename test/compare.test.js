'use strict'
const test = require('node:test')
const assert = require('node:assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { compare, diff } = require('../src/compare')

function project (files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's2t-'))
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    fs.writeFileSync(path.join(dir, name), text)
  }
  return dir
}
const one = (text, name = 'a.scss') => compare([path.join(project({ [name]: text }), name)])[0]

test('plain CSS and math.div() give the same result', () => {
  const r = one('@use "sass:math"; .a { width: math.div(10px, 2); &:hover { color: red } }')
  assert.equal(r.status, 'same')
  assert.deepEqual(r.changes, [])
})

test('a "/" division that used to run now reaches the CSS', () => {
  const r = one('$w: 10px; .a { width: $w / 4 }')
  assert.equal(r.status, 'changes')
  assert.equal(r.changes.length, 1)
  assert.equal(r.changes[0].kind, 'division')
  assert.equal(r.changes[0].selector, '.a')
  assert.match(r.changes[0].before, /2\.5px/)
  assert.ok(r.sites.some((s) => s.id === 'slash-div' && s.line === 1))
})

test('arithmetic on a division stops compiling', () => {
  const r = one('$w: 10px;\n.a { width: ($w / 4) * 2 }')
  assert.equal(r.status, 'breaks')
  assert.equal(r.at.line, 2)
})

test('lighten() is left in the CSS', () => {
  const r = one('.a { color: lighten(#336699, 10%) }')
  assert.equal(r.status, 'changes')
  assert.equal(r.changes[0].kind, 'color-function')
  assert.match(r.changes[0].after, /lighten\(/)
})

test('a division inside calc() means the same', () => {
  assert.equal(one('$g: 24px; .a { width: calc(50% - #{$g / 2}) }').status, 'same')
})

test('a "/" that never divided is not reported', () => {
  const r = one('.a { font: 12px/1.5 serif; grid-area: 1 / 2 / 3 / 4 }')
  assert.equal(r.status, 'same')
})

test('a file that Sass 1 cannot compile says nothing about v2', () => {
  assert.equal(one('.a { color: $missing }').status, 'fails-in-v1')
})

test('the indented syntax works too', () => {
  assert.equal(one('$w: 10px\n.a\n  width: $w / 4\n', 'a.sass').status, 'changes')
})

test('one bad file does not hide the next one', () => {
  const dir = project({ 'a.scss': '.a { color: $missing }', 'b.scss': '.b { color: red }' })
  assert.deepEqual(compare([path.join(dir, 'a.scss'), path.join(dir, 'b.scss')]).map((r) => r.status), ['fails-in-v1', 'same'])
})

test('diff ignores spacing, comments and leading zeros', () => {
  assert.deepEqual(diff('.a {\n  margin: 0.5em;\n}', '/* x */.a{margin:.5em}'), [])
})

test('diff finds a changed value, selector and missing rule', () => {
  assert.equal(diff('.a{b:1;c:2}', '.a{b:1;c:3}').length, 1)
  assert.equal(diff('.a{b:1}', '.z{b:1}').length > 0, true)
  assert.deepEqual(diff('.a{b:1}.c{d:2}', '.a{b:1}').map((c) => c.before), ['d:2'])
})

test('diff is not fooled by braces and semicolons inside strings and urls', () => {
  const css = '.a{content:"};{";background:url(data:image/png;base64,AA)}'
  assert.deepEqual(diff(css, css + ' '), [])
})

test('names from unique-id() are not a difference', () => {
  assert.equal(one('$n: "in-#{unique-id()}"; .a { animation: $n 1s } @keyframes #{$n} { to { color: red } }').status, 'same')
})

test('a negative division is a division, and a changed selector is reported once', () => {
  assert.equal(one('$w: 16px; .a { margin: -$w / 2 }').changes[0].kind, 'division')
  assert.equal(diff('.a{b:1;c:2}', '.z{b:1;c:2}').length, 1)
})
