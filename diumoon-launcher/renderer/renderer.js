const $ = id => document.getElementById(id)
let state = null
let busy = false

function showLoggedIn(name) {
  $('username').textContent = name
  $('userBox').classList.remove('hidden')
  $('loginBtn').classList.add('hidden')
  $('playBtn').classList.remove('hidden')
}
function showLoggedOut() {
  $('userBox').classList.add('hidden')
  $('loginBtn').classList.remove('hidden')
  $('playBtn').classList.add('hidden')
}
function setStatus(msg) { $('status').textContent = msg }
function setBar(current, total) {
  $('bar').style.width = total ? Math.min(100, Math.round((current / total) * 100)) + '%' : '0%'
}

async function doLogin(force) {
  $('loginBtn').disabled = true
  setStatus('Connexion Microsoft...')
  const r = await api.login(force)
  $('loginBtn').disabled = false
  if (r.ok) { showLoggedIn(r.data); setStatus('Connecte. Clique sur JOUER !') }
  else { showLoggedOut(); setStatus('Erreur de connexion : ' + r.error) }
}

async function init() {
  state = await api.getState()
  document.title = state.name
  $('title').textContent = state.name.toUpperCase()
  $('ram').value = state.ram
  $('ramVal').textContent = state.ram + ' Go'

  api.serverStatus().then(s => {
    $('dot').classList.add(s.online ? 'on' : 'off')
    $('serverInfo').textContent = s.online
      ? 'Serveur en ligne - ' + s.players + ' / ' + s.max + ' joueurs'
      : 'Serveur hors ligne'
  })

  api.onStatus(setStatus)
  api.onProgress(p => { setBar(p.current, p.total); if (p.label) setStatus(p.label) })
  api.onGameClosed(() => {
    busy = false
    $('playBtn').disabled = false
    setBar(0, 0)
    setStatus('Jeu ferme. A bientot !')
  })

  if (state.hasToken) await doLogin(false)
  else showLoggedOut()
}

$('loginBtn').addEventListener('click', () => doLogin(true))
$('switchBtn').addEventListener('click', () => doLogin(true))
$('folderBtn').addEventListener('click', () => api.openFolder())
$('ram').addEventListener('input', e => {
  $('ramVal').textContent = e.target.value + ' Go'
  api.setRam(e.target.value)
})
$('playBtn').addEventListener('click', async () => {
  if (busy) return
  busy = true
  $('playBtn').disabled = true
  setBar(0, 0)
  const r = await api.play()
  if (!r.ok) {
    busy = false
    $('playBtn').disabled = false
    setStatus('Erreur : ' + r.error)
  }
})

init()
