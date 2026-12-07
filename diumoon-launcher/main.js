const { app, BrowserWindow, ipcMain, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const fsp = fs.promises
const crypto = require('crypto')
const { pipeline } = require('stream/promises')
const { Readable } = require('stream')
const { Client } = require('minecraft-launcher-core')
const { Auth } = require('msmc')
const extract = require('extract-zip')
const config = require('./launcher-config.json')

const GAME_DIR = path.join(app.getPath('appData'), config.gameFolder)
const SETTINGS_FILE = path.join(GAME_DIR, 'diumoon-settings.json')

let win = null
let currentAuth = null
let playing = false

// ------------------------------------------------------------ utilitaires
function readSettings() {
  try {
    return Object.assign({ ram: config.defaultRam, msToken: null, username: null },
      JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')))
  } catch {
    return { ram: config.defaultRam, msToken: null, username: null }
  }
}
function writeSettings(s) {
  fs.mkdirSync(GAME_DIR, { recursive: true })
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2))
}
function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data)
}
function sha1File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1')
    fs.createReadStream(file)
      .on('data', d => h.update(d))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject)
  })
}
async function walk(dir) {
  const out = []
  let entries
  try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { return out }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...await walk(full))
    else out.push(full)
  }
  return out
}
async function downloadFile(url, dest) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error('Telechargement impossible (' + res.status + ') : ' + url)
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  const tmp = dest + '.part'
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp))
  await fsp.rename(tmp, dest)
}

// ------------------------------------------------------------ connexion Microsoft
async function login(forceNew) {
  const authManager = new Auth('select_account')
  const s = readSettings()
  let xbox = null
  if (!forceNew && s.msToken) {
    try { xbox = await authManager.refresh(s.msToken) } catch { xbox = null }
  }
  if (!xbox) xbox = await authManager.launch('electron')
  const mc = await xbox.getMinecraft()
  s.msToken = xbox.save()
  s.username = mc.profile.name
  writeSettings(s)
  currentAuth = mc.mclc()
  return mc.profile.name
}

// ------------------------------------------------------------ Java (installe automatiquement)
function findJavaw(dir) {
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        const c = path.join(dir, e.name, 'bin', 'javaw.exe')
        if (fs.existsSync(c)) return c
      }
    }
  } catch {}
  return null
}
async function ensureJava() {
  if (process.platform !== 'win32') return 'java'
  const dir = path.join(GAME_DIR, 'runtime', 'java' + config.javaMajor)
  let j = findJavaw(dir)
  if (j) return j
  send('status', 'Installation de Java (une seule fois)...')
  await fsp.mkdir(dir, { recursive: true })
  const zip = path.join(GAME_DIR, 'runtime', 'java.zip')
  await downloadFile('https://api.adoptium.net/v3/binary/latest/' + config.javaMajor +
    '/ga/windows/x64/jre/hotspot/normal/eclipse', zip)
  await extract(zip, { dir })
  await fsp.unlink(zip)
  j = findJavaw(dir)
  if (!j) throw new Error('Java introuvable apres installation')
  return j
}

// ------------------------------------------------------------ Forge
async function ensureForge() {
  const v = config.minecraftVersion + '-' + config.forgeVersion
  const file = path.join(GAME_DIR, 'forge', 'forge-' + v + '-installer.jar')
  if (!fs.existsSync(file)) {
    send('status', 'Telechargement de Forge...')
    await downloadFile('https://maven.minecraftforge.net/net/minecraftforge/forge/' + v +
      '/forge-' + v + '-installer.jar', file)
  }
  return file
}

// ------------------------------------------------------------ synchronisation des fichiers
function safeRel(rel) {
  const n = path.posix.normalize(String(rel).replace(/\\/g, '/'))
  if (n.startsWith('..') || n.startsWith('/') || /^[a-zA-Z]:/.test(n)) {
    throw new Error('Chemin refuse dans le manifest : ' + rel)
  }
  return n
}
async function syncFiles() {
  send('status', 'Recherche de mises a jour...')
  const res = await fetch(config.manifestUrl + '?t=' + Date.now(), { cache: 'no-store' })
  if (!res.ok) throw new Error('Impossible de lire le manifest de mise a jour (' + res.status + ')')
  const manifest = await res.json()
  const files = manifest.files.map(f => Object.assign({}, f, { path: safeRel(f.path) }))
  const wanted = new Set(files.map(f => f.path))

  // supprime ce qui n'est plus dans le manifest (dossiers geres seulement)
  for (const folder of config.managedFolders) {
    for (const file of await walk(path.join(GAME_DIR, folder))) {
      const rel = path.relative(GAME_DIR, file).split(path.sep).join('/')
      if (!wanted.has(rel)) await fsp.unlink(file).catch(() => {})
    }
  }

  // determine ce qui manque ou a change
  const todo = []
  for (const f of files) {
    const dest = path.join(GAME_DIR, f.path)
    let ok = false
    try {
      const st = await fsp.stat(dest)
      ok = st.size === f.size && (await sha1File(dest)) === f.sha1
    } catch {}
    if (!ok) todo.push(f)
  }
  if (todo.length === 0) { send('status', 'Tout est a jour.'); return }

  const totalBytes = todo.reduce((a, f) => a + f.size, 0) || 1
  let doneBytes = 0
  let doneFiles = 0
  let index = 0
  const worker = async () => {
    while (index < todo.length) {
      const f = todo[index++]
      send('status', 'Telechargement : ' + f.path)
      const dest = path.join(GAME_DIR, f.path)
      await downloadFile(f.url, dest)
      if ((await sha1File(dest)) !== f.sha1) {
        await fsp.unlink(dest).catch(() => {})
        throw new Error('Fichier corrompu : ' + f.path)
      }
      doneBytes += f.size
      doneFiles++
      send('progress', { current: doneBytes, total: totalBytes,
        label: doneFiles + ' / ' + todo.length + ' fichiers' })
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
}

// ------------------------------------------------------------ lancement du jeu
async function play() {
  if (playing) return
  if (!currentAuth) throw new Error('Connecte-toi avec Microsoft avant de jouer.')
  playing = true
  try {
    await syncFiles()
    const javaPath = await ensureJava()
    const forge = config.loader === 'forge' ? await ensureForge() : null
    const s = readSettings()
    send('status', 'Preparation de Minecraft (le premier lancement est long)...')

    const launcher = new Client()
    launcher.on('download-status', e => {
      if (e && e.total) send('progress', { current: e.current, total: e.total, label: 'Minecraft : ' + e.type })
    })
    launcher.on('progress', e => {
      if (e && e.total) send('progress', { current: e.task, total: e.total, label: 'Installation : ' + e.type })
    })
    launcher.on('close', () => {
      playing = false
      if (win && !win.isDestroyed()) { win.show(); win.restore() }
      send('game-closed')
    })

    const child = await launcher.launch({
      authorization: currentAuth,
      root: GAME_DIR,
      javaPath,
      version: { number: config.minecraftVersion, type: 'release' },
      forge: forge || undefined,
      memory: { max: s.ram + 'G', min: '2G' },
      server: { host: config.server.host, port: config.server.port },
      overrides: { detached: false }
    })
    if (!child) throw new Error('Minecraft n\'a pas pu demarrer.')
    send('status', 'Minecraft se lance, bon jeu !')
    if (win && !win.isDestroyed()) win.minimize()
  } catch (err) {
    playing = false
    throw err
  }
}

// ------------------------------------------------------------ fenetre + IPC
function createWindow() {
  win = new BrowserWindow({
    width: 940, height: 560, resizable: false, autoHideMenuBar: true,
    title: config.name, backgroundColor: '#120a24',
    icon: path.join(__dirname, 'assets', 'logo.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false
    }
  })
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'))
}

const wrap = fn => async (...args) => {
  try { return { ok: true, data: await fn(...args) } }
  catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) } }
}

ipcMain.handle('get-state', () => {
  const s = readSettings()
  return { name: config.name, server: config.server, ram: s.ram, username: s.username, hasToken: !!s.msToken }
})
ipcMain.handle('login', wrap(force => login(!!force)))
ipcMain.handle('play', wrap(() => play()))
ipcMain.handle('set-ram', (_, n) => { const s = readSettings(); s.ram = Math.min(16, Math.max(2, Number(n) || 4)); writeSettings(s) })
ipcMain.handle('open-folder', () => shell.openPath(GAME_DIR))
ipcMain.handle('server-status', async () => {
  try {
    const r = await fetch('https://api.mcsrvstat.us/3/' + config.server.host + ':' + config.server.port)
    const j = await r.json()
    return { online: !!j.online, players: j.players ? j.players.online : 0, max: j.players ? j.players.max : 0 }
  } catch { return { online: false, players: 0, max: 0 } }
})

app.whenReady().then(() => {
  fs.mkdirSync(GAME_DIR, { recursive: true })
  createWindow()
})
app.on('window-all-closed', () => app.quit())
