'use strict'
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const V1 = require.resolve('sass-v1')
const V2 = require.resolve('sass-v2')
const version = (main) => JSON.parse(fs.readFileSync(path.join(path.dirname(main), 'package.json'), 'utf8')).version

// Deprecations that Sass 2 turned into errors or new behaviour. "import", "global-builtin" and
// friends still only warn in v2, so they are not reported.
let gone
function removedInV2 () {
  if (!gone) {
    const { deprecations } = require('sass-v2')
    gone = new Set(Object.values(deprecations)
      .filter((d) => d.status === 'obsolete' && d.obsoleteIn && d.obsoleteIn.major === 2).map((d) => d.id))
  }
  return gone
}

function compile (sass, files, opts) {
  const job = { sass, files, loadPaths: opts.loadPaths || [], aliases: opts.aliases || {}, prepend: opts.prepend }
  const r = spawnSync(process.execPath, [path.join(__dirname, 'worker.js')], {
    input: JSON.stringify(job), encoding: 'utf8', timeout: opts.timeout || 300000, maxBuffer: 1 << 30, cwd: opts.cwd, env: opts.env || process.env
  })
  const out = new Map()
  for (const line of (r.stdout || '').split('\n')) {
    try { const o = JSON.parse(line); out.set(o.file, o) } catch {}
  }
  return out
}

// v2 prints some values with other spacing or zeros; a browser reads them the same.
const tidy = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([/*(),:>])\s*/g, '$1')
  .replace(/(^|[^\d.])0+\.(\d)/g, '$1.$2').trim()

const flat = (s) => s.replace(/\s+/g, ' ').trim()

// Division inside calc() is valid CSS, so calc(50% - 24px / 2) means the same as calc(50% - 12px).
function maskCalc (s) {
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (!/^calc\(/i.test(s.slice(i, i + 5)) || /[\w-]/.test(s[i - 1] || '')) { out += s[i]; continue }
    let depth = 0
    for (i += 4; i < s.length; i++) { if (s[i] === '(') depth++; if (s[i] === ')' && --depth === 0) break }
    out += 'calc()'
  }
  return out
}
// unique-id() gives other names in every run, so "x-u8a5yny" and "x-ukrbgd0" are the same thing.
const maskIds = (s) => s.replace(/(^|[^a-z0-9])u[a-z0-9]{5,8}(?![a-z0-9])/g, '$1u*')
const sameInBrowser = (a, b) => a === b || maskIds(a) === maskIds(b) || (/calc\(/i.test(a) && kind(a, b) === 'division' && maskCalc(a) === maskCalc(b))

// "selector|property: value" for every declaration, in order.
function declarations (css) {
  const out = []
  const stack = []
  let buf = ''
  let quote = ''
  let parens = 0
  const flush = () => { const t = flat(buf); if (t) out.push({ where: stack.join(' '), text: t }); buf = '' }
  css = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (quote) { buf += c; if (c === '\\') buf += css[++i] || ''; else if (c === quote) quote = ''; continue }
    if (c === '\\') { buf += c + (css[++i] || ''); continue }
    if (c === '"' || c === "'") quote = c
    if (c === '(') parens++
    if (c === ')') parens--
    if (parens > 0) { buf += c; continue }
    if (c === '{') { stack.push(flat(buf)); buf = ''; out.push({ where: stack.join(' '), text: '{' }) } else if (c === ';') flush()
    else if (c === '}') { flush(); stack.pop() } else buf += c
  }
  flush()
  return out
}

const COLOR = /(^|[^\w-])(red|green|blue|hue|saturation|lightness|whiteness|blackness|adjust-hue|saturate|desaturate|lighten|darken|opacify|fade-in|transparentize|fade-out)\(/
const SLASH = /(^|[^\w#.-])-?[\d.]+[a-z%]*\/-?[\d.]+/i

function kind (before, after) {
  before = tidy(before)
  after = tidy(after)
  if (COLOR.test(after) && !COLOR.test(before)) return 'color-function'
  if (SLASH.test(after) && !SLASH.test(before)) return 'division'
  return 'other'
}

function diff (a, b) {
  const x = declarations(a)
  const y = declarations(b)
  const changes = []
  const key = (d) => tidy(d.where) + '|' + tidy(d.text)
  if (x.length === y.length) {
    // Line by line: a changed selector is reported once, not again for each of its declarations.
    const own = (d) => tidy(d.text === '{' ? d.where + '{' : d.text)
    x.forEach((d, i) => { if (!sameInBrowser(own(d), own(y[i]))) changes.push({ selector: y[i].where, before: d.text === '{' ? d.where : d.text, after: y[i].text === '{' ? y[i].where : y[i].text }) })
  } else {
    const inY = new Set(y.map((d) => maskIds(key(d))))
    const inX = new Set(x.map((d) => maskIds(key(d))))
    for (const d of x) if (!inY.has(maskIds(key(d))) && d.text !== '{') changes.push({ selector: d.where, before: d.text, after: '' })
    for (const d of y) if (!inX.has(maskIds(key(d))) && d.text !== '{') changes.push({ selector: d.where, before: '', after: d.text })
    if (!changes.length) changes.push({ selector: '', before: `${x.length} parts`, after: `${y.length} parts` })
  }
  return changes.map((c) => ({ kind: kind(c.before, c.after), ...c }))
}

/**
 * Compiles each file with both versions. status: "same", "breaks" (v1 compiles, v2 does not),
 * "changes" (both compile, the CSS differs), "fails-in-v1" (says nothing about v2) or "timeout".
 */
function compare (files, opts = {}) {
  const a = compile(V1, files, opts)
  const b = compile(V2, files, opts)
  return files.map((file) => {
    const x = a.get(file)
    const y = b.get(file)
    if (!x || !y) return { file, status: 'timeout' }
    const sites = x.notes.filter((n) => removedInV2().has(n.id))
    if (x.error) return { file, status: 'fails-in-v1', error: x.error, at: x.at }
    if (y.error) return { file, status: 'breaks', error: y.error, at: y.at, sites }
    const changes = x.css === y.css ? [] : diff(x.css, y.css)
    return { file, status: changes.length ? 'changes' : 'same', changes, sites, empty: !x.css.trim() }
  })
}

module.exports = { compare, diff, declarations, removedInV2, kind, versions: { v1: version(V1), v2: version(V2) } }
