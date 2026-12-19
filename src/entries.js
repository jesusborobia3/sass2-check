'use strict'
const fs = require('fs')
const path = require('path')

const isSass = (f) => /\.(scss|sass)$/.test(f)

// Every Sass file under dir, without node_modules and hidden folders.
function walk (dir, skip = () => false, exclude = () => false) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (exclude(p)) continue
    if (e.isDirectory()) { if (e.name !== 'node_modules' && !e.name.startsWith('.') && !skip(e.name)) out.push(...walk(p, skip, exclude)) } else if (e.isFile() && isSass(e.name)) out.push(p)
  }
  return out.sort()
}

const isPartial = (f) => path.basename(f).startsWith('_')

module.exports = { walk, isSass, isPartial }
