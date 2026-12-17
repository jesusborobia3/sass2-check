'use strict'
const SITE = 'https://jesusborobia3.github.io/sass2-check/'
// '@scope/name' and 'scope-name' must not collide, so the slash is kept.
const anchor = (name) => String(name).replace(/^@/, '').toLowerCase()
module.exports = { SITE, anchor }
