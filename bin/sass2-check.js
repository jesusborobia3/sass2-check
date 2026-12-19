#!/usr/bin/env node
'use strict'
const fs = require('fs')
const path = require('path')
const { compare, versions } = require('../src/compare')
const { walk, isPartial } = require('../src/entries')

const HELP = `Usage: sass2-check [file.scss | folder ...] [options]

Compiles each file with Sass ${versions.v1} and ${versions.v2} and reports what stops compiling and
what compiles to different CSS. Without paths it takes every non-partial .scss and .sass here.

Options:
  --ignore <path>      skip a file or directory relative to the current directory (repeatable)
  --load-path <dir>    extra load path (repeatable); the nearest node_modules is always added
  --alias <name=dir>   bundler alias, for example --alias @=src (repeatable)
  --prepend <sass>     add Sass before each entry, like a bundler's additionalData
  --format <f>         text (default), json, github, markdown
  --max <n>            differences to print per file (default 5)
  -h, --help           this help

Exit code: 0 same CSS, 1 something breaks or changes, 2 bad usage.
`

function parse (argv) {
  const o = { paths: [], ignores: [], loadPaths: [], aliases: {}, format: 'text', max: 5 }
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]
    let inline
    const eq = a.indexOf('=')
    if (a.startsWith('--') && eq > 0) { inline = a.slice(eq + 1); a = a.slice(0, eq) }
    const value = () => {
      const v = inline !== undefined ? inline : argv[++i]
      if (v === undefined || v === '') throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '-h' || a === '--help') o.help = true
    else if (a === '--ignore') o.ignores.push(path.resolve(value()))
    else if (a === '--load-path') o.loadPaths.push(path.resolve(value()))
    else if (a === '--prepend') o.prepend = value()
    else if (a === '--alias') {
      const [name, dir] = value().split('=')
      if (!name || !dir) throw new Error('--alias needs name=dir')
      o.aliases[name] = path.resolve(dir)
    } else if (a === '--format') o.format = value()
    else if (a === '--max') o.max = Number(value())
    else if (a.startsWith('-')) throw new Error(`unknown option ${a}`)
    else o.paths.push(a)
  }
  if (!['text', 'json', 'github', 'markdown'].includes(o.format)) throw new Error(`unknown format ${o.format}`)
  if (!Number.isInteger(o.max) || o.max < 1) throw new Error('--max needs a positive number')
  return o
}

function nodeModules (dir) {
  for (;;) {
    const p = path.join(dir, 'node_modules')
    if (fs.existsSync(p)) return p
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
}

// Sass reports real paths, and on Windows the working directory may be a short name (RUNNER~1).
const CWDS = [process.cwd(), fs.realpathSync.native(process.cwd())]
const rel = (f) => {
  const r = CWDS.map((d) => path.relative(d, f)).find((x) => !x.startsWith('..') && !path.isAbsolute(x))
  return (r || f).replace(/\\/g, '/')
}
const at = (x) => x && x.file ? `${rel(x.file)}:${x.line}` : ''
const WHY = {
  'slash-div': '"/" no longer divides: use math.div()',
  'color-functions': 'removed colour function: use color.adjust(), color.scale() or color.channel()'
}
const why = (id) => WHY[id] || `${id}: see https://sass-lang.com/d/${id}`

function text (results, o) {
  const out = []
  for (const r of results) {
    if (r.status === 'same') continue
    if (r.status === 'breaks') out.push(`BREAKS   ${rel(r.file)}`, `         ${r.error.split('\n')[0]}`, `         at ${at(r.at)}`)
    else if (r.status === 'changes') {
      out.push(`CHANGES  ${rel(r.file)} (${r.changes.length})`)
      for (const c of r.changes.slice(0, o.max)) out.push(`         ${c.selector}`, `           v1  ${c.before || '(nothing)'}`, `           v2  ${c.after || '(nothing)'}`)
      if (r.changes.length > o.max) out.push(`         ...and ${r.changes.length - o.max} more (--max)`)
    } else if (r.status === 'fails-in-v1') out.push(`SKIPPED  ${rel(r.file)}`, `         does not compile with Sass 1 either: ${r.error.split('\n')[0]}`)
    else out.push(`SKIPPED  ${rel(r.file)} (timeout)`)
    if (r.sites && r.sites.length && r.status !== 'same') {
      out.push('         lines to fix:')
      for (const s of r.sites.slice(0, o.max)) out.push(`           ${at(s)}  ${s.text}  (${why(s.id)})`)
      if (r.sites.length > o.max) out.push(`           ...and ${r.sites.length - o.max} more (--max)`)
    }
    out.push('')
  }
  const n = (s) => results.filter((r) => r.status === s).length
  out.push(`${results.length} files, Sass ${versions.v1} and ${versions.v2}: ${n('breaks')} break, ${n('changes')} change, ${n('same')} same, ${n('fails-in-v1') + n('timeout')} skipped`)
  return out.join('\n')
}

function github (results) {
  const e = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
  const p = (s) => e(s).replace(/:/g, '%3A').replace(/,/g, '%2C')
  const out = []
  for (const r of results) {
    if (r.status === 'breaks') out.push(`::error file=${p(rel(r.file))},title=Breaks with Sass 2::${e(`${r.error.split('\n')[0]} (${at(r.at)})`)}`)
    if (r.status === 'changes') out.push(`::error file=${p(rel(r.file))},title=CSS changes with Sass 2::${e(`${r.changes.length} differences, first: ${r.changes[0].before} -> ${r.changes[0].after}`)}`)
  }
  return out.join('\n')
}

// Escape text for a Markdown table cell: "|" would end the cell, a backtick would open
// code, and *, _, ~, < or [ would turn CSS values into formatting, HTML or links.
const cell = (s) => String(s).replace(/\r?\n/g, ' ').replace(/[\\`*_[\]<>|~]/g, '\\$&')

function markdown (results) {
  const n = (s) => results.filter((r) => r.status === s).length
  const out = [
    `### sass2-check: Sass ${versions.v1} and ${versions.v2}`,
    '',
    `${results.length} files: ${n('breaks')} break, ${n('changes')} change, ${n('same')} same, ${n('fails-in-v1') + n('timeout')} skipped`
  ]
  const rows = results.filter((r) => r.status === 'breaks' || r.status === 'changes')
  if (!rows.length) return out.join('\n')
  out.push('', '| File | Result | First difference |', '| --- | --- | --- |')
  for (const r of rows) {
    if (r.status === 'breaks') {
      const where = at(r.at) ? ` (${at(r.at)})` : ''
      out.push(`| ${cell(rel(r.file))} | Breaks | ${cell(r.error.split('\n')[0] + where)} |`)
    } else {
      const c = r.changes[0]
      const where = c.selector ? `${cell(c.selector)}<br>` : ''
      out.push(`| ${cell(rel(r.file))} | Changes (${r.changes.length}) | ${where}v1: ${cell(c.before || '(nothing)')}<br>v2: ${cell(c.after || '(nothing)')} |`)
    }
  }
  return out.join('\n')
}

function main () {
  let o
  const files = []
  try {
    o = parse(process.argv.slice(2))
    if (o.help) { process.stdout.write(HELP); return 0 }
    const ignored = (file) => o.ignores.some((ignore) => {
      const relative = path.relative(ignore, file)
      return relative === '' || (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative))
    })
    for (const p of o.paths.length ? o.paths : ['.']) {
      const abs = path.resolve(p)
      if (!fs.existsSync(abs)) throw new Error(`${p} does not exist`)
      if (ignored(abs)) continue
      if (fs.statSync(abs).isDirectory()) files.push(...walk(abs, undefined, ignored).filter((f) => !isPartial(f)))
      else files.push(abs)
    }
    if (!files.length) throw new Error('no .scss or .sass files found (files starting with "_" are skipped unless you name them)')
  } catch (e) {
    console.error(`sass2-check: ${e.message}`)
    return 2
  }
  const nm = nodeModules(process.cwd())
  const results = compare([...new Set(files)], { loadPaths: [...(nm ? [nm] : []), ...o.loadPaths], aliases: o.aliases, prepend: o.prepend })
  if (o.format === 'json') console.log(JSON.stringify({ versions, results }, null, 2))
  else { const t = o.format === 'github' ? github(results) : o.format === 'markdown' ? markdown(results) : text(results, o); if (t) console.log(t) }
  return results.some((r) => r.status === 'breaks' || r.status === 'changes') ? 1 : 0
}

process.exitCode = main()
