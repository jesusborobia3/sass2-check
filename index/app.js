'use strict'
/* Runs in the page; also loaded by the tests. */

// Package names in a package.json, a package-lock.json or a plain list of names.
function packageNames (text) {
  const names = new Set()
  let d = null
  try { d = JSON.parse(text) } catch { /* not JSON: try it as a list */ }
  if (d && typeof d === 'object') {
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) Object.keys(d[k] || {}).forEach((n) => names.add(n))
    for (const p of Object.keys(d.packages || {})) if (p.includes('node_modules/')) names.add(p.split('node_modules/').pop())
  } else if (!/[{}]/.test(text)) {
    for (const w of text.split(/[\s,]+/)) {
      const m = /^["']?((?:@[\w.-]+\/)?[\w.-]+)/.exec(w)
      if (m) names.add(m[1])
    }
  }
  return [...names].map((n) => n.toLowerCase())
}

function start () {
  const $ = (id) => document.getElementById(id)
  const rows = [...document.querySelectorAll('tbody tr')]
  const buttons = [...document.querySelectorAll('button[data-f]')]
  const q = $('q')
  let filter = 'attention'
  const attention = (v) => v === 'breaks' || v === 'changes'

  function apply () {
    const t = q.value.trim().toLowerCase()
    let n = 0
    for (const r of rows) {
      const v = r.dataset.v
      r.hidden = !((filter === 'all' || v === filter || (filter === 'attention' && attention(v))) && r.dataset.name.includes(t))
      if (!r.hidden) n++
    }
    for (const b of buttons) b.className = b.dataset.f === filter ? 'on' : ''
    $('n').textContent = n + ' shown'
  }

  function anchor () {
    try { return decodeURIComponent(location.hash.slice(1)) } catch { return '' }
  }

  function restore () {
    const params = new URLSearchParams(location.search)
    q.value = params.get('q') || ''
    const show = params.get('show')
    filter = buttons.some((b) => b.dataset.f === show) ? show : (q.value ? 'all' : 'attention')
    apply()

    const h = anchor()
    if (!h) return
    const r = $(h)
    if (!r || !r.dataset.name) { $('n').textContent = `"${h}" is not in the index`; return }
    if (r.hidden) { filter = 'all'; q.value = ''; apply() }
    r.scrollIntoView()
  }

  function update () {
    apply()
    const url = new URL(location.href)
    if (filter === 'attention' && !q.value) url.searchParams.delete('show')
    else url.searchParams.set('show', filter)
    if (q.value) url.searchParams.set('q', q.value)
    else url.searchParams.delete('q')
    // A stale anchor would undo the new filter on reload.
    if (url.hash && $(anchor())?.hidden) url.hash = ''
    history.replaceState(history.state, '', url)
  }

  function mine () {
    const out = $('mine')
    out.textContent = ''
    const text = $('pkg').value.trim()
    if (!text) return
    const names = packageNames(text)
    const p = document.createElement('p')
    out.append(p)
    if (!names.length) { p.textContent = 'No package names found. Is the JSON complete?'; return }
    const byName = new Map(rows.map((r) => [r.dataset.name, r]))
    const found = names.map((n) => byName.get(n)).filter(Boolean)
    const bad = found.filter((r) => attention(r.dataset.v))
    p.textContent = `${names.length} packages, ${found.length} of them in this index, ${bad.length} with a problem.`
    const ul = document.createElement('ul')
    for (const r of [...bad, ...found.filter((r) => !bad.includes(r))]) {
      const li = document.createElement('li')
      const a = document.createElement('a')
      a.href = '#' + r.id
      a.textContent = r.dataset.name
      li.append(a, ': ' + r.querySelector('.st').textContent)
      ul.append(li)
    }
    out.append(ul)
  }

  for (const b of buttons) b.onclick = () => { filter = b.dataset.f; update() }
  q.oninput = () => { if (q.value && filter === 'attention') filter = 'all'; update() }
  $('pkg').oninput = mine
  window.addEventListener('hashchange', restore)
  restore()
  mine()
}

if (typeof document !== 'undefined') start()
if (typeof module !== 'undefined') module.exports = { packageNames }
