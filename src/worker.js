'use strict'
// Child process: compiles files with one Sass version, so a crash or an endless loop stays here.
// stdin: {sass, files, loadPaths, aliases, prepend}; stdout: one JSON line per file.
const fs = require('fs')
const path = require('path')
const { pathToFileURL, fileURLToPath } = require('url')

const job = JSON.parse(fs.readFileSync(0, 'utf8'))
const sass = require(job.sass)
const aliases = Object.entries(job.aliases || {})

const prefix = job.prepend ? job.prepend.replace(/\r\n?/g, '\n') + '\n' : ''
const offset = prefix.split('\n').length - 1

// On Windows the same file can come back with a short name (RUNNER~1) or another drive-letter case.
function sameFile (a, b) {
  if (a === b) return true
  if (!a || path.basename(a).toLowerCase() !== path.basename(b).toLowerCase()) return false
  try { return path.relative(fs.realpathSync.native(a), fs.realpathSync.native(b)) === '' } catch { return false }
}

function where (span, entry) {
  if (!span) return null
  let file = ''
  try { file = span.url ? fileURLToPath(span.url) : '' } catch { file = String(span.url) }
  let line = span.start.line + 1
  if (prefix && sameFile(file, entry)) {
    if (line <= offset) file = '--prepend'
    else line -= offset
  }
  return { file, line, text: (span.text || '').replace(/\s+/g, ' ').slice(0, 120) }
}

const importer = {
  findFileUrl (url) {
    for (const [from, to] of aliases) {
      if (url === from || url.startsWith(from + '/')) return pathToFileURL(path.join(to, url.slice(from.length)))
    }
    // webpack style: ~package/file
    if (url.startsWith('~') && job.loadPaths[0]) return pathToFileURL(path.join(job.loadPaths[0], url.slice(1)))
    return null
  }
}

for (const file of job.files) {
  const out = { file, notes: [] }
  const seen = new Set()
  try {
    const options = {
      loadPaths: job.loadPaths,
      importers: [importer, new sass.NodePackageImporter(path.dirname(file))],
      charset: false,
      verbose: true,
      logger: {
        debug () {},
        warn (message, o) {
          if (!o.deprecation) return
          const at = where(o.span, file)
          const id = o.deprecationType.id
          const key = id + (at ? at.file + at.line + at.text : message)
          if (seen.has(key) || out.notes.length >= 400) return
          seen.add(key)
          out.notes.push({ id, ...at })
        }
      }
    }
    if (prefix) {
      const syntax = file.endsWith('.sass') ? 'indented' : file.endsWith('.css') ? 'css' : 'scss'
      const source = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
      out.css = sass.compileString(prefix + source, { ...options, url: pathToFileURL(file), syntax }).css
    } else out.css = sass.compile(file, options).css
  } catch (e) {
    out.error = String(e.sassMessage || e.message).slice(0, 400)
    out.at = where(e.span, file)
  }
  process.stdout.write(JSON.stringify(out) + '\n')
}
