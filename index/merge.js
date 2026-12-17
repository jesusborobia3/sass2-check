#!/usr/bin/env node
'use strict'
// Joins the shards written by probe/probe.js into data/index.json and records verdict changes
// in data/events.json. Usage: node index/merge.js <folder with the shard files>
const fs = require('fs')
const path = require('path')
const DATA = path.join(__dirname, '..', 'data')
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } }

function join (shards, expected, now) {
  const seen = new Map()
  for (const s of shards) for (const r of s.rows) seen.set(r.name, r)
  const packages = [...seen.values()].sort((a, b) => b.weekly - a.weekly || a.name.localeCompare(b.name))
  if (packages.length < expected * 0.98) throw new Error(`only ${packages.length} of ${expected} packages came back`)
  const failed = packages.filter((p) => /^(npm could not|the probe failed)/.test(p.reason || '')).length
  if (failed > expected * 0.1) throw new Error(`${failed} packages could not be installed: not a usable run`)
  const versions = [...new Set(shards.map((s) => JSON.stringify(s.versions)))]
  if (versions.length !== 1) throw new Error('the shards used different Sass versions: ' + versions.join(' '))
  return { generated: now, versions: shards[0].versions, packages }
}

// Not news: a package seen for the first time, one that could not be tested in either run, or a
// verdict that moved with the same package and the same Sass (then only our probe changed).
function changes (old, idx) {
  const before = new Map(((old && old.packages) || []).map((p) => [p.name, p]))
  const sameSass = old && JSON.stringify(old.versions) === JSON.stringify(idx.versions)
  const out = []
  for (const p of idx.packages) {
    const o = before.get(p.name)
    if (!o || o.verdict === p.verdict || o.verdict === 'untested' || p.verdict === 'untested') continue
    if (sameSass && o.version === p.version) continue
    out.push({ date: idx.generated, name: p.name, from: o.verdict, to: p.verdict, version: p.version, prevVersion: o.version })
  }
  return out
}

if (require.main === module) {
  const dir = process.argv[2]
  const shards = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
  const expected = JSON.parse(fs.readFileSync(path.join(DATA, 'packages.json'), 'utf8')).length
  const idx = join(shards, expected, new Date().toISOString())
  const events = changes(readJSON(path.join(DATA, 'index.json'), null), idx)
  // One package per line keeps the weekly diffs readable.
  fs.writeFileSync(path.join(DATA, 'index.json'), `{"generated":${JSON.stringify(idx.generated)},"versions":${JSON.stringify(idx.versions)},"packages":[\n${idx.packages.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`)
  fs.writeFileSync(path.join(DATA, 'events.json'), JSON.stringify([...events, ...readJSON(path.join(DATA, 'events.json'), [])].slice(0, 300), null, 1) + '\n')
  const n = {}
  for (const p of idx.packages) n[p.verdict] = (n[p.verdict] || 0) + 1
  console.log(idx.packages.length, 'packages', JSON.stringify(n), events.length, 'change(s)')
}
module.exports = { join, changes }
