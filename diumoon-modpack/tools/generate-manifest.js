// Genere manifest.json a partir du dossier files/
// - sur GitHub : lance automatiquement par l'action (BASE_URL fournie)
// - sur ton PC : node tools/generate-manifest.js (ou double-clic sur publier.bat)
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const ROOT = path.join(__dirname, '..')
const FILES_DIR = path.join(ROOT, 'files')
const baseUrl = (process.env.BASE_URL ||
  JSON.parse(fs.readFileSync(path.join(__dirname, 'site.json'), 'utf8')).baseUrl).replace(/\/+$/, '')

function walk(dir) {
  const out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...walk(full))
    else if (e.name !== '.gitkeep' && e.name !== 'README.txt') out.push(full)
  }
  return out
}

const files = walk(FILES_DIR).map(full => {
  const rel = path.relative(FILES_DIR, full).split(path.sep).join('/')
  const buf = fs.readFileSync(full)
  return {
    path: rel,
    size: buf.length,
    sha1: crypto.createHash('sha1').update(buf).digest('hex'),
    url: baseUrl + '/' + rel.split('/').map(encodeURIComponent).join('/')
  }
}).sort((a, b) => a.path.localeCompare(b.path))

fs.writeFileSync(path.join(ROOT, 'manifest.json'), JSON.stringify({ files }, null, 2))
console.log('manifest.json genere : ' + files.length + ' fichier(s)')
