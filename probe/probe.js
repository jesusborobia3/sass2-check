'use strict'
// Installs packages from data/packages.json without running their scripts and compiles their Sass
// with v1 and v2. Usage: node probe/probe.js <shard> <shards> <out.json> [name ...]
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const { compare, versions } = require('../src/compare')
const { walk, isPartial } = require('../src/entries')

const MAX_FILES = 80
const SKIP = /^(tests?|__tests__|spec|docs?|docs_src|demos?|examples?|storybook|stories|playground|test-eyeglass|node_modules)$/i

function install (name, version, peers) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 's2-'))
  fs.writeFileSync(path.join(dir, 'package.json'), '{"private":true}')
  const r = spawnSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--silent', peers ? '--force' : '--legacy-peer-deps', `${name}@${version}`],
    { cwd: dir, timeout: 180000, stdio: 'ignore' })
  return { dir, ok: r.status === 0 }
}

// What a user would load: non-partials, _index files, or else what package.json or the name points to.
function entries (root) {
  const all = walk(root, (d) => SKIP.test(d))
  const depth = (f) => f.split(path.sep).length
  const near = (l) => l.sort((a, b) => depth(a) - depth(b) || a.localeCompare(b)).slice(0, MAX_FILES)
  const main = all.filter((f) => !isPartial(f) || /^_index\./.test(path.basename(f)))
  if (main.length) return near(main)
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  const named = [pkg.sass, pkg.style, pkg.main].filter((x) => typeof x === 'string').map((x) => path.resolve(root, x)).filter((f) => all.includes(f))
  return named.length ? named : near(all).slice(0, 3)
}

// path inside node_modules: "bootstrap/scss/_functions.scss"
const short = (f) => String(f || '').split(/node_modules[\\/]/).pop().replace(/\\/g, '/')

// Long values (selectors, data: URLs) are cut around the first difference, not before it.
function cut (a, b) {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  const from = i > 100 ? i - 60 : 0
  const part = (s) => (from ? '…' : '') + s.slice(from, from + 160) + (s.length > from + 160 ? '…' : '')
  return { before: a && part(a), after: b && part(b) }
}

const message = (s) => s.replace(/\s+/g, ' ').trim()

function summarize (results) {
  const count = (s) => results.filter((r) => r.status === s).length
  const files = { same: count('same'), changes: count('changes'), breaks: count('breaks'), skipped: count('fails-in-v1') + count('timeout') }
  const tested = results.filter((r) => r.status === 'same')
  const verdict = files.breaks ? 'breaks' : files.changes ? 'changes' : tested.some((r) => !r.empty) ? 'same' : tested.length ? 'loads' : 'untested'
  const row = { verdict, files }
  const site = (x) => ({ file: short(x.file), line: x.line, text: x.text, ...(x.id ? { id: x.id } : {}) })
  const broken = results.find((r) => r.status === 'breaks')
  if (broken) row.error = { text: message(broken.error).slice(0, 200), ...(broken.at ? { at: site(broken.at) } : {}) }
  const changed = results.filter((r) => r.status === 'changes')
  if (changed.length) {
    const seen = new Set()
    row.changes = changed.flatMap((r) => r.changes.map((c) => ({ ...c, file: short(r.file) })))
      .sort((a, b) => (a.kind === 'other') - (b.kind === 'other'))
      .filter((c) => { const k = c.before + c.after; return !seen.has(k) && seen.add(k) }).slice(0, 3)
      .map((c) => ({ kind: c.kind, file: c.file, selector: c.selector.slice(-120), ...cut(c.before, c.after) }))
  }
  if (broken || changed.length) {
    const seen = new Set()
    const sites = results.filter((r) => r.status === 'breaks' || r.status === 'changes').flatMap((r) => r.sites || []).map(site)
      .filter((s) => { const k = s.file + s.line + s.id; return !seen.has(k) && seen.add(k) })
    row.sites = { total: sites.length, first: sites.slice(0, 5) }
  }
  if (verdict === 'untested') row.reason = ((results.find((r) => r.error) || {}).error || 'timeout').split('\n')[0].slice(0, 160)
  return row
}

function probe (name, version) {
  let best = null
  for (const peers of [false, true]) {
    const { dir, ok } = install(name, version, peers)
    try {
      const nm = path.join(dir, 'node_modules')
      const root = path.join(nm, name)
      if (!fs.existsSync(path.join(root, 'package.json'))) { best = best || { verdict: 'untested', files: {}, reason: ok ? 'empty package' : 'npm could not install it' }; continue }
      const list = entries(fs.realpathSync(root))
      if (!list.length) return best || { verdict: 'untested', files: {}, reason: 'its Sass files are only tests, docs or examples' }
      // No secrets for the compiler: third-party Sass can read files through @use.
      const row = summarize(compare(list, { loadPaths: [nm], timeout: 180000, cwd: dir, env: { PATH: process.env.PATH } }))
      if (!best || row.files.skipped < (best.files.skipped ?? Infinity)) best = row
      if (!row.files.skipped) break // nothing missing: no need to install the peers
    } finally { fs.rmSync(dir, { recursive: true, force: true }) }
  }
  return best
}

if (require.main === module) {
  const [shard, shards, out, ...only] = process.argv.slice(2)
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/packages.json'), 'utf8'))
    .filter((p, i) => only.length ? only.includes(p.name) : i % Number(shards) === Number(shard))
  const rows = []
  for (const p of list) {
    let row
    try { row = probe(p.name, p.version) } catch (e) { row = { verdict: 'untested', files: {}, reason: 'the probe failed: ' + e.message.slice(0, 100) } }
    rows.push({ name: p.name, version: p.version, weekly: p.weekly, ...row })
    console.log(p.name, p.version, row.verdict, JSON.stringify(row.files), row.error ? row.error.text.slice(0, 80) : row.reason || '')
  }
  fs.writeFileSync(out, JSON.stringify({ versions, rows }))
}
module.exports = { entries, summarize, short, cut }
