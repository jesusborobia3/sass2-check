#!/usr/bin/env node
'use strict'
// Builds index.html (one #<package> anchor per row), feed.xml and index.json.
// Usage: node index/site.js [dataDir] [outDir]
const fs = require('fs')
const path = require('path')
const { SITE, anchor } = require('./anchor')

const REPO = 'https://github.com/jesusborobia3/sass2-check'
const ORDER = ['breaks', 'changes', 'same', 'loads', 'untested']
const LABEL = { breaks: 'Does not compile', changes: 'CSS changes', same: 'Same CSS', loads: 'Loads', untested: 'Not tested' }
const HELP = {
  breaks: 'at least one file compiles with Sass 1 and stops with an error in Sass 2',
  changes: 'it compiles with both, but the CSS is not the same',
  same: 'every file that compiles with Sass 1 gives the same CSS with Sass 2',
  loads: 'it loads with Sass 2 but writes no CSS on its own (only variables, mixins or functions), and its mixins were not called',
  untested: 'none of its files compiles on its own with Sass 1, so there is nothing to compare'
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const label = (v) => LABEL[v] || v
function fmt (n) {
  n = Number(n) || 0
  return n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e4 ? Math.round(n / 1e3) + ' k' : n >= 1e3 ? (n / 1e3).toFixed(1) + ' k' : String(n)
}

// Files are "bootstrap/scss/_functions.scss"; only the package's own version is known.
function source (p, at) {
  if (!at || !at.file) return ''
  const line = `${at.file}:${at.line}`
  if (!at.file.startsWith(p.name + '/')) return `<small>(in ${esc(line)})</small>`
  const url = `https://unpkg.com/${p.name}@${p.version}/${at.file.slice(p.name.length + 1).split('/').map(encodeURIComponent).join('/')}`
  return `<small>(<a href="${esc(url)}">${esc(line)}</a>)</small>`
}

function details (p) {
  const out = []
  if (p.error) out.push(`<code>${esc(p.error.text)}</code> ${source(p, p.error.at)}`)
  for (const c of (p.changes || []).slice(0, p.error ? 1 : 2)) out.push(`<code>${esc(c.before || '(nothing)')}</code> → <code>${esc(c.after || '(nothing)')}</code> <small>${esc(c.file)}</small>`)
  if (p.sites && p.sites.total) out.push(`<small>${p.sites.total} ${p.sites.total === 1 ? 'line uses' : 'lines use'} something removed</small>`)
  if (p.verdict === 'untested' && p.reason) out.push(`<small class="muted">${esc(p.reason)}</small>`)
  return out.join('<br>') || '<span class="muted">—</span>'
}

function row (p) {
  const id = anchor(p.name)
  const f = p.files || {}
  const tested = (f.same || 0) + (f.changes || 0) + (f.breaks || 0)
  return `<tr id="${esc(id)}" data-v="${esc(p.verdict)}" data-name="${esc(p.name.toLowerCase())}">
<td><a href="#${esc(id)}">#</a> <a href="https://www.npmjs.com/package/${esc(p.name)}">${esc(p.name)}</a> <small>${esc(p.version)}</small></td>
<td class="n">${esc(fmt(p.weekly))}</td>
<td><span class="st ${esc(p.verdict)}" title="${esc(HELP[p.verdict])}">${esc(label(p.verdict))}</span>${tested ? `<br><small>${(f.breaks || 0) + (f.changes || 0)} of ${tested} files</small>` : ''}</td>
<td>${details(p)}</td>
</tr>`
}

function html (idx, events) {
  const pkgs = idx.packages
  const by = (...vs) => pkgs.filter((p) => vs.includes(p.verdict))
  const sum = (l) => esc(fmt(l.reduce((n, p) => n + (p.weekly || 0), 0)))
  const button = (f, text, n) => `<button data-f="${f}">${esc(text)} (${n})</button>`
  const buttons = [button('attention', 'Needs attention', by('breaks', 'changes').length), ...ORDER.map((v) => button(v, LABEL[v], by(v).length)), button('all', 'All', pkgs.length)].join(' ')
  const recent = (events || []).slice(0, 10).map((e) => `<li>${esc(e.date.slice(0, 10))} <a href="#${esc(anchor(e.name))}">${esc(e.name)}</a> ${esc(e.version)}: ${esc(label(e.from))} → ${esc(label(e.to))}</li>`).join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Which npm packages compile with Sass 2</title>
<meta name="description" content="${pkgs.length} npm packages that publish Sass, compiled with Sass 1 and Sass 2: which stop compiling and which give different CSS.">
<link rel="alternate" type="application/rss+xml" title="Sass 2 package index: changes" href="feed.xml">
<style>
body{font:15px/1.45 system-ui,sans-serif;max-width:1150px;margin:2em auto;padding:0 1em;color:#222}
table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #ddd;padding:.4em;vertical-align:top;text-align:left;overflow-wrap:anywhere}td.n{text-align:right;white-space:nowrap}
.st{padding:.1em .4em;border-radius:3px;background:#eee;white-space:nowrap}.breaks{background:#f7c6c6}.changes{background:#fbe3c0}.same{background:#d9f2d9}.loads{background:#e6f0e6}
.muted{color:#666}button{margin:.1em;cursor:pointer}button.on{font-weight:bold}tr:target{outline:2px solid #36c}input{padding:.3em}code{font-size:90%}textarea{width:100%;box-sizing:border-box;font-family:monospace}
/* phones: one card per row instead of a table wider than the screen */
@media (max-width:700px){thead{display:none}table,tbody,tr,td{display:block}tr[hidden]{display:none}tr{border-bottom:1px solid #8886;padding:.6em 0}td,td.n,td.num{border:0;padding:.1em 0;text-align:left;overflow-wrap:anywhere}td:empty{display:none}td:nth-child(2):not(:empty)::before{content:"Weekly downloads: ";font-size:85%;opacity:.7}td:nth-child(4):not(:empty)::before{content:"Sass 1 → Sass 2: ";font-size:85%;opacity:.7}}
</style></head><body>
<h1>Which npm packages compile with Sass 2</h1>
<p>${pkgs.length} npm packages that publish <code>.scss</code> or <code>.sass</code>, each compiled with Sass ${esc(idx.versions.v1)} and ${esc(idx.versions.v2)}, comparing the CSS.
<b>${by('breaks').length}</b> (${sum(by('breaks'))} downloads a week) stop compiling and <b>${by('changes').length}</b> (${sum(by('changes'))}) compile to different CSS without an error. Last run ${esc(idx.generated.slice(0, 10))}, repeated every Thursday.</p>
<p><label for="pkg">Paste your <code>package.json</code> or <code>package-lock.json</code>. It stays in your browser.</label><br>
<textarea id="pkg" rows="4" spellcheck="false"></textarea></p>
<div id="mine" aria-live="polite"></div>
<p><small>To check your own Sass: <code>npx github:jesusborobia3/sass2-check</code> (Node 20.19 or later).
Each package is tested with its default settings and the files that compile on their own, so "Same CSS" does not cover mixins you call or variables you change, and a few of the changed rows mean the same in a browser.
Many people who download these packages only use their compiled CSS, which Sass 2 does not touch.
Until a package is fixed, staying on <code>sass@1</code> keeps it working.
Wrong row? <a href="${REPO}/issues">Open an issue</a>. · <a href="feed.xml">RSS of changes</a> · <a href="index.json">JSON</a> · <a href="${REPO}">Code</a></small></p>
${recent ? `<h2>Recent changes</h2><ul>${recent}</ul>` : ''}
<p>${buttons} <input id="q" type="search" placeholder="Filter by name" aria-label="Filter by name"> <span id="n" class="muted" aria-live="polite"></span></p>
<table><thead><tr><th>Package</th><th>Weekly</th><th>With Sass 2</th><th>What happens (Sass 1 → Sass 2)</th></tr></thead>
<tbody>
${pkgs.map(row).join('\n')}
</tbody></table>
<script src="app.js"></script>
</body></html>
`
}

function rss (events, idx) {
  const items = (events || []).slice(0, 50).map((e) => {
    const what = `${label(e.from)} → ${label(e.to)}${e.prevVersion && e.prevVersion !== e.version ? ` (${e.prevVersion} → ${e.version})` : ''}`
    return `<item><title>${esc(`${e.name}: ${what}`)}</title><link>${esc(SITE + '#' + anchor(e.name))}</link><guid isPermaLink="false">${esc(`${e.name}@${e.version}:${e.to}:${e.date}`)}</guid><pubDate>${new Date(e.date).toUTCString()}</pubDate></item>`
  }).join('\n')
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0"><channel>
<title>Sass 2 package index: changes</title>
<link>${SITE}</link>
<description>npm packages whose Sass 2 result changed between weekly runs. Last run ${esc(idx.generated.slice(0, 10))}.</description>
${items}
</channel></rss>
`
}

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } }

function build (dataDir, outDir) {
  const idx = JSON.parse(fs.readFileSync(path.join(dataDir, 'index.json'), 'utf8'))
  const events = readJSON(path.join(dataDir, 'events.json'), [])
  fs.mkdirSync(outDir, { recursive: true })
  const write = (f, s) => fs.writeFileSync(path.join(outDir, f), s)
  write('index.html', html(idx, events))
  write('feed.xml', rss(events, idx))
  write('index.json', JSON.stringify(idx))
  write('app.js', fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'))
  write('.nojekyll', '')
  return { packages: idx.packages.length, events: events.length }
}

if (require.main === module) {
  const root = path.join(__dirname, '..')
  const [dataDir = path.join(root, 'data'), outDir = path.join(root, 'site')] = process.argv.slice(2)
  console.log(build(dataDir, outDir))
}
module.exports = { build, html, rss, ORDER, LABEL, HELP }
