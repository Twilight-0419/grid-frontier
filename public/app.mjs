import {
  COLUMNS, PASS, PIECES, PLAYERS, SIZE, applyAction, cellIndex, cellsOf,
  checkMove, compareStandings, coordinates, inside, legalMoves, newMatch, ranking, restoreMatch, score, transform
} from './engine.mjs'
import { blockedSeats, candidates, describeDecision, describePlayedMove, moveExpressions } from './strategy.mjs'
import { blockedLine, EXPRESSIONS, EXPRESSION_NAMES, PASS_LINE } from './fish-voice.mjs'

const get = id => document.getElementById(id)
const board = get('board')
const tray = get('tray')
const modeButton = get('mode-button')
const status = get('turn-status')
const rotateButton = get('rotate-button')
const flipButton = get('flip-button')
const hintButton = get('hint-button')
const rulesDialog = get('rules-dialog')
const resetDialog = get('reset-dialog')
const resultDialog = get('result-dialog')
const guest = /^\/guest\/?$/.test(location.pathname)
const apiPath = guest ? '/guest/api/' : '/api/'
const SAVE_ID = guest ? 'grid-frontier-guest-v1' : 'grid-frontier-v4'
let guestKey = ''
const modelBody = () => JSON.stringify({ history: state.history, matchId, key: guestKey || undefined })
const BOARD_RANGE = `A1–${coordinates(SIZE - 1, SIZE - 1)}`
const OPENING_PIECE = 'V5'

const boardCells = []
const pieceButtons = new Map()
const startIndices = PLAYERS.map(({ corner }) => cellIndex(...corner))
const resultButton = document.createElement('button')
resultButton.className = 'button outline'
resultButton.textContent = '查看排名'
resultButton.addEventListener('click', showResults)
status.append(resultButton)

let state = newMatch()
let events = []
let decisions = []
let selected = OPENING_PIECE
let orientation = 0
let hover = [0, 0]
let suggested = null
let focusIndex = 0
let previewed = []
let feedback = ''
let modelAvailable = false
let statusLoaded = false
let useModel = true
let modelIssue = ''
let generation = 0
let activeRequest = null
let activeReaction = null
let moods = PLAYERS.map(() => 'calm')
let thinkingSeat = null
let matchId = crypto.randomUUID()
let hasLocalSave = false
let cloudAvailable = false
let cloudConflict = false
let cloudRevision = 0
let syncedMoves = 0
let localSaveVersion = 0
let syncedSaveVersion = 0
let uploadQueue = Promise.resolve()
let retryTimer
let retryCount = 0
let retryPending = false

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function fishAvatar(player, expression = 'calm') {
  const avatar = element('span', 'avatar')
  avatar.dataset.fish = player
  avatar.dataset.expression = expression
  avatar.style.setProperty('--portrait-y', `${player * 100 / 3}%`)
  avatar.setAttribute('aria-hidden', 'true')
  return avatar
}

function describeAction(player, action, decision) {
  if (action === PASS) {
    return { player, title: '无合法落点', message: PASS_LINE }
  }
  const cells = cellsOf(action)
  const { source, report } = decision || {}
  const sourceLabel = player === 0 ? '你的落子' : source === 'model' ? 'DeepSeek' : source === 'fallback' ? '备用策略' : '本地策略'
  const point = coordinates(action.x, action.y)
  return {
    player, title: `放置了 ${cells.length} 格`, meta: [point, sourceLabel].filter(Boolean).join(' · '),
    message: report?.reason || `我在 ${point} 铺下了 ${cells.length} 格。`, report
  }
}

function trackAction(match, action, decision) {
  const player = match.turn
  const blocked = action === PASS ? [] : blockedSeats(match, player, action)
  applyAction(match, action)
  const expression = decision?.expression ?? (action === PASS ? 'upset' : blocked.length || cellsOf(action).length === 5 ? 'proud' : 'calm')
  moods[player] = expression
  const event = describeAction(player, action, decision)
  events.push({ ...event, expression })
  for (const { index, count } of blocked) {
    moods[index] = 'upset'
    events.push({
      player: index, title: '入口被堵', expression: 'upset',
      message: blockedLine(count, PLAYERS[player].name + '方', match.history.length + index)
    })
  }
  if (match.turn === null) {
    const standings = ranking(match)
    for (const seat of standings) {
      if (compareStandings(standings[0], seat) === 0) moods[seat.player] = 'proud'
    }
  }
}

function restoreSnapshot(saved, olderRules = false) {
  const restored = restoreMatch(saved.history)
  const replay = newMatch()
  moods = PLAYERS.map(() => 'calm')
  events = []
  decisions = saved.history.map((action, index) => {
    const entry = saved.decisions?.[index]
    const decision = olderRules ? (entry?.source ? { source: entry.source } : null) : entry
    trackAction(replay, action, decision)
    return decision
  })
  state = restored
}

function loadSave() {
  try {
    const current = localStorage.getItem(SAVE_ID)
    if (guest && !current) return
    const compatible = current ?? localStorage.getItem('grid-frontier-v3')
    const saved = JSON.parse(compatible ?? localStorage.getItem('grid-frontier-v2'))
    if (!saved) return
    restoreSnapshot(saved, !compatible)
    if (typeof saved.matchId === 'string') matchId = saved.matchId
    hasLocalSave = true
    useModel = saved.useModel !== false
    if (!current) save()
  } catch {
    state = newMatch()
    events = []
    decisions = []
    moods = PLAYERS.map(() => 'calm')
  }
}

function save() {
  try {
    localStorage.setItem(SAVE_ID, JSON.stringify({ matchId, history: state.history, decisions, useModel }))
    hasLocalSave = true
  } catch {
    // The current match remains playable when browser storage is unavailable.
  }
}

function showSaveStatus(text, synced = false) {
  const label = get('save-status')
  label.textContent = text
  label.classList.toggle('synced', synced)
}

function isPrefix(shorter, longer) {
  return shorter.length <= longer.length &&
    shorter.every((action, index) => {
      const other = longer[index]
      if (action === PASS || other === PASS) return action === other
      return action.id === other.id && action.orientation === other.orientation && action.x === other.x && action.y === other.y
    })
}

function retryCloudLater() {
  cloudAvailable = false
  retryPending = true
  showSaveStatus('云端暂不可用 · 浏览器存档')
  clearTimeout(retryTimer)
  const delay = [4000, 15000, 60000][retryCount++]
  if (delay && navigator.onLine) retryTimer = setTimeout(reconnectCloud, delay)
}

async function reconnectCloud() {
  if (!retryPending || cloudConflict) return
  retryPending = false
  clearTimeout(retryTimer)
  const run = generation
  const restored = await initializeCloud(true)
  if (restored && run === generation && state.turn !== null) void playBots()
}

window.addEventListener('online', reconnectCloud)
window.addEventListener('focus', reconnectCloud)

async function initializeCloud(reconnecting = false) {
  const startingId = matchId
  const startingLength = state.history.length
  try {
    const query = hasLocalSave ? '?id=' + encodeURIComponent(matchId) : ''
    const response = await fetch('/api/matches' + query, { signal: AbortSignal.timeout(5500) })
    if (!response.ok) {
      if (response.status >= 500) retryCloudLater()
      return
    }
    const remote = await response.json()
    if (!remote.available) return
    cloudAvailable = true
    let restored = false
    showSaveStatus('Supabase 云存档')
    if (remote.save && matchId === startingId) {
      const { id, revision, snapshot } = remote.save
      const local = state.history
      const canRestore = !reconnecting || (!localSaveVersion && state.turn === 0)
      if (canRestore && local.length === startingLength && isPrefix(local, snapshot.history)) {
        restoreSnapshot(snapshot)
        matchId = id
        cloudRevision = revision
        syncedMoves = state.history.length
        hover = null
        chooseRemaining()
        save()
        renderAll()
        restored = true
        showSaveStatus('Supabase 已同步', true)
      } else if (id === matchId && isPrefix(snapshot.history, local)) {
        cloudRevision = revision
        syncedMoves = snapshot.history.length
      } else if (reconnecting && id === matchId) {
        cloudConflict = true
        showSaveStatus('云端有更新 · 当前保存在此浏览器')
        return
      } else {
        // Preserve both histories when two browsers played different moves.
        matchId = crypto.randomUUID()
        save()
      }
    }
    if (state.history.length === syncedMoves && localSaveVersion === syncedSaveVersion) retryCount = 0
    queueCloudSave()
    return restored
  } catch {
    retryCloudLater()
  }
}

function queueCloudSave() {
  const needsSave = () => state.history.length > syncedMoves || localSaveVersion > syncedSaveVersion
  if (!cloudAvailable || cloudConflict || !needsSave()) return
  const queuedId = matchId
  uploadQueue = uploadQueue.then(async () => {
    if (queuedId !== matchId || !cloudAvailable || cloudConflict || !needsSave()) return
    const length = state.history.length
    const version = localSaveVersion
    try {
      const response = await fetch('/api/matches', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: queuedId, revision: cloudRevision, snapshot: { history: state.history, decisions } }),
        signal: AbortSignal.timeout(5500)
      })
      if (queuedId !== matchId) return
      if (response.status === 409) {
        cloudConflict = true
        showSaveStatus('云端有更新 · 当前保存在此浏览器')
        return
      }
      if (!response.ok) throw new Error('cloud save failed')
      const { save } = await response.json()
      if (queuedId !== matchId) return
      cloudRevision = save.revision
      syncedMoves = length
      syncedSaveVersion = version
      retryCount = 0
      showSaveStatus('Supabase 已同步', true)
    } catch {
      if (queuedId === matchId) retryCloudLater()
    }
  })
}

function createBoard() {
  board.parentElement.style.setProperty('--board-size', SIZE)
  get('board-coord').textContent = BOARD_RANGE
  for (const column of COLUMNS) get('columns').append(element('span', '', column))
  for (let y = 0; y < SIZE; y++) {
    get('rows').append(element('span', '', y + 1))
    const row = element('div', 'board-row')
    row.setAttribute('role', 'row')
    for (let x = 0; x < SIZE; x++) {
      const index = cellIndex(x, y)
      const cell = element('button', 'cell')
      cell.type = 'button'
      cell.dataset.index = index
      cell.setAttribute('role', 'gridcell')
      cell.tabIndex = index === 0 ? 0 : -1
      row.append(cell)
      boardCells.push(cell)
    }
    board.append(row)
  }
}

function createTray() {
  for (const piece of PIECES) {
    const button = element('button', 'piece-button')
    button.type = 'button'
    button.title = `${piece.id} · ${piece.size} 格`
    button.setAttribute('aria-label', `方块 ${piece.id}，${piece.size} 格`)
    button.append(element('span', 'mini'))
    button.addEventListener('click', () => {
      selected = piece.id
      orientation = 0
      suggested = null
      feedback = ''
      renderTray()
      renderPreview()
      renderStatus()
    })
    pieceButtons.set(piece.id, button)
    tray.append(button)
  }
}

function renderBoard() {
  const lastMove = state.history.findLast(action => action !== PASS)
  const lastCells = new Set(lastMove ? cellsOf(lastMove).map(([x, y]) => cellIndex(x, y)) : [])
  boardCells.forEach((cell, index) => {
    const owner = state.board[index]
    const corner = startIndices.indexOf(index)
    const starting = !owner && corner >= 0 && !state.players[corner].squares
    cell.className = 'cell'
    cell.classList.toggle('latest', lastCells.has(index))
    cell.classList.toggle('start', starting)
    if (owner) cell.dataset.owner = owner
    else delete cell.dataset.owner
    cell.style.setProperty('--seat', PLAYERS[owner ? owner - 1 : corner]?.color || PLAYERS[0].color)
    const desc = [coordinates(index % SIZE, Math.floor(index / SIZE))]
    if (owner) desc.push(PLAYERS[owner - 1].name)
    if (starting) desc.push(PLAYERS[corner].name + '方起始角')
    cell.setAttribute('aria-label', desc.join('，'))
  })
  previewed = []
  renderPreview()
}

function showPreview(move, className) {
  for (const [x, y] of cellsOf(move)) {
    if (!inside(x, y)) continue
    const cell = boardCells[cellIndex(x, y)]
    cell.classList.add('preview', className)
    previewed.push(cell)
  }
}

function renderPreview() {
  for (const cell of previewed) cell.classList.remove('preview', 'suggested', 'invalid', 'legal')
  previewed = []
  if (state.turn !== 0 || !selected) return
  if (suggested) showPreview(suggested, 'suggested')
  if (hover) {
    const move = { id: selected, orientation, x: hover[0], y: hover[1] }
    if (suggested && move.x === suggested.x && move.y === suggested.y) return
    showPreview(move, checkMove(state, 0, move) ? 'invalid' : 'legal')
  }
}

function renderTray() {
  const remaining = state.players[0].pieces
  get('piece-count').textContent = `${remaining.length} / ${PIECES.length}`
  for (const piece of PIECES) {
    const button = pieceButtons.get(piece.id)
    const available = remaining.includes(piece.id)
    const chosen = selected === piece.id
    button.disabled = !available || state.turn !== 0
    button.classList.toggle('used', !available)
    button.setAttribute('aria-pressed', String(chosen))
    const form = piece.forms[chosen ? orientation : 0]
    const mini = button.firstElementChild
    mini.setAttribute('aria-hidden', 'true')
    mini.replaceChildren(...form.cells.map(([x, y]) => {
      const tile = element('i')
      tile.style.gridArea = `${y + 1} / ${x + 1}`
      return tile
    }))
  }
  rotateButton.disabled = flipButton.disabled = !selected || state.turn !== 0
  hintButton.disabled = state.turn !== 0
}

function renderPlayers() {
  const container = get('players')
  const previous = [...container.children].map(card => card.firstElementChild?.dataset.expression)
  container.replaceChildren(...PLAYERS.map((player, index) => {
    const seat = state.players[index]
    const card = element('div', 'player')
    card.dataset.seat = index
    card.style.setProperty('--seat', player.color)
    card.classList.toggle('active', state.turn === index)
    card.classList.toggle('retired', seat.retired)
    if (state.turn === index) card.setAttribute('aria-current', 'true')
    const expression = thinkingSeat === index ? 'thinking' : moods[index]
    const expressionName = EXPRESSION_NAMES[EXPRESSIONS.indexOf(expression)]
    card.title = `${player.name}方 · ${expressionName}`
    const text = element('div', 'player-text')
    text.append(element('strong', '', index ? `${player.name} · AI` : '红 · 你'),
      element('small', '', seat.retired ? '已停手' : expression === 'calm' ? player.style : expressionName))
    const points = element('div', 'player-score')
    points.append(element('b', '', score(seat)), element('small', '', '分'))
    points.title = `覆盖 ${seat.squares} 格，已放 ${PIECES.length - seat.pieces.length} 块`
    const avatar = fishAvatar(index, expression)
    avatar.classList.toggle('reacting', previous[index] !== expression)
    const latestSpeech = events.findLast(event => event.player === index)?.message
    const line = thinkingSeat === index ? '唔……本鱼还在挑落点。' : latestSpeech
    card.append(avatar, text, points)
    if (line) card.append(element('p', 'fish-bubble corner-bubble', line))
    return card
  }))
}

function candidateDetails(report, turn, openReports) {
  const details = element('details', 'decision-report')
  details.dataset.turn = turn
  details.open = openReports.has(details.dataset.turn)
  details.append(element('summary', '', `查看 ${report.options.length} 个候选`))
  for (const [index, option] of report.options.entries()) {
    const chosen = index + 1 === report.choice
    const row = element('div', chosen ? 'candidate chosen' : 'candidate')
    const delta = option.spread > 0 ? '+' + option.spread : option.spread
    row.append(
      element('b', '', `${index + 1}. ${option.piece} · ${option.at}${chosen ? ' · 实走' : ''}`),
      element('div', '', `斜角 ${delta} · 封堵 ${option.block}`),
      element('div', 'candidate-coverage', option.coverage.join('、'))
    )
    details.append(row)
  }
  return details
}

function renderFeed() {
  const list = get('feed')
  const openReports = new Set([...list.querySelectorAll('details[open]')].map(details => details.dataset.turn))
  const rows = events.map(({ player, title, meta, message, report, expression }, turn) => {
    const item = element('li', 'fish-message')
    item.style.setProperty('--seat', PLAYERS[player].color)
    const bubble = element('div', 'fish-bubble')
    const heading = element('div', 'fish-speaker')
    const attribution = element('div', 'fish-attribution')
    attribution.append(element('strong', '', player ? PLAYERS[player].name : '红（你）'), element('span', 'event-meta', meta || title))
    heading.append(fishAvatar(player, expression), attribution)
    bubble.append(element('p', 'decision-reason', message))
    if (player && report && Array.isArray(report.options)) bubble.append(candidateDetails(report, turn, openReports))
    item.append(heading, bubble)
    return item
  }).reverse()
  const start = element('li')
  start.append(element('span', 'event-symbol', '◆'), element('span', '', '对局开始，红方先手。'))
  list.replaceChildren(...rows, start)
}

function renderMode() {
  const active = modelAvailable && useModel
  modeButton.disabled = !modelAvailable && !guest
  modeButton.setAttribute('aria-pressed', String(active))
  get('mode-label').textContent = !statusLoaded ? '连接对战服务' : active ? 'DeepSeek 模式' : '本地策略'
  modeButton.title = active ? '点击切换到本地策略' : modelAvailable || guest ? '点击启用 DeepSeek' : '当前使用内置对手策略'
}

function renderStatus() {
  const current = state.turn
  status.style.setProperty('--turn', PLAYERS[current ?? 0].color)
  resultButton.hidden = current !== null
  if (current === null) {
    get('turn-title').textContent = '对局结束'
    get('turn-detail').textContent = '四位玩家都已停手。'
  } else if (current === 0) {
    get('turn-title').textContent = '轮到你落子'
    get('turn-detail').textContent = feedback || (state.players[0].squares ? '选择方块，沿同色的斜角继续扩张。' : '第一块必须盖住左上角 A1。')
  } else {
    get('turn-title').textContent = `${PLAYERS[current].name} 正在思考`
    const progress = !statusLoaded && useModel ? '连接对战服务' : modelAvailable && useModel ? 'DeepSeek 决策中' : '本地策略计算中'
    get('turn-detail').textContent = modelIssue || `${PLAYERS[current].style} · ${progress}`
  }
}

function renderAll() {
  renderBoard()
  renderTray()
  renderPlayers()
  renderFeed()
  renderStatus()
}

function chooseRemaining() {
  if (!state.players[0].pieces.includes(selected)) {
    selected = PIECES.findLast(piece => state.players[0].pieces.includes(piece.id))?.id || null
  }
  orientation = 0
}

function record(action, source, report, expression) {
  const player = state.turn
  thinkingSeat = null
  const decision = { source, report, expression }
  trackAction(state, action, decision)
  decisions.push(decision)
  localSaveVersion++
  feedback = ''
  suggested = null
  hover = null
  if (player === 0) chooseRemaining()
  save()
  queueCloudSave()
  renderAll()
}

function place(x, y) {
  if (state.turn !== 0 || !selected) return
  const action = { id: selected, orientation, x, y }
  const issue = checkMove(state, 0, action)
  if (issue) {
    hover = [x, y]
    feedback = issue + '。'
    renderPreview()
    renderStatus()
    return
  }
  const after = restoreMatch([...state.history, action])
  const observed = describePlayedMove(state, after, 0, action)
  const { report } = describeDecision([observed], 0)
  record(action, 'human', report, moveExpressions(observed).at(-1))
  void playBots(observed)
}

async function narratePlayerMove(observed) {
  activeReaction?.abort()
  const controller = new AbortController()
  activeReaction = controller
  const id = matchId
  const index = state.history.length - 1
  const event = events.findLast(item => item.player === 0)
  try {
    const response = await fetch(apiPath + 'reaction', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: modelBody(),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(14000)])
    })
    if (!response.ok) return
    const data = await response.json()
    if (id === matchId && !controller.signal.aborted) updateBudget(data)
    const { source, report, expression } = data
    if (id !== matchId || controller.signal.aborted || source !== 'model' || !report?.reason ||
        !moveExpressions(observed).includes(expression)) return
    decisions[index] = { source: 'human', report, expression }
    event.message = report.reason
    event.report = report
    event.expression = expression
    if (events.findLast(item => item.player === 0) === event) moods[0] = expression
    localSaveVersion++
    save()
    queueCloudSave()
    renderFeed()
    renderPlayers()
  } catch {
    // The move already has a matching local reaction.
  } finally {
    if (activeReaction === controller) activeReaction = null
  }
}

function adjust(operation) {
  if (state.turn !== 0 || !selected) return
  const piece = PIECES.find(candidate => candidate.id === selected)
  orientation = transform(piece, orientation, operation)
  suggested = null
  feedback = ''
  renderTray()
  renderPreview()
  renderStatus()
}

function hint() {
  if (state.turn !== 0) return
  const best = candidates(state, 0, 1)[0]?.move
  if (!best) return
  selected = best.id
  orientation = best.orientation
  suggested = best
  hover = null
  feedback = `推荐落点 ${coordinates(best.x, best.y)}，点击高亮方块落子。`
  renderTray()
  renderPreview()
  renderStatus()
  moveFocus(best.x, best.y)
}

function moveFocus(x, y) {
  if (!inside(x, y)) return
  boardCells[focusIndex].tabIndex = -1
  focusIndex = cellIndex(x, y)
  const cell = boardCells[focusIndex]
  cell.tabIndex = 0
  cell.focus({ preventScroll: true })
}

function cellAt(event) {
  const cell = event.target.closest('.cell')
  if (!cell) return null
  const index = Number(cell.dataset.index)
  return [index % SIZE, Math.floor(index / SIZE)]
}

board.addEventListener('pointerover', event => {
  const point = cellAt(event)
  if (!point || event.pointerType === 'touch') return
  hover = point
  get('board-coord').textContent = coordinates(...point)
  renderPreview()
})
board.addEventListener('pointerleave', () => {
  hover = null
  renderPreview()
})
board.addEventListener('focusin', event => {
  const point = cellAt(event)
  if (!point) return
  boardCells[focusIndex].tabIndex = -1
  focusIndex = cellIndex(...point)
  boardCells[focusIndex].tabIndex = 0
  hover = point
  get('board-coord').textContent = coordinates(...point)
  renderPreview()
})
board.addEventListener('click', event => {
  const point = cellAt(event)
  if (!point) return
  if (suggested && cellsOf(suggested).some(([x, y]) => x === point[0] && y === point[1])) {
    place(suggested.x, suggested.y)
  } else {
    place(...point)
  }
})
board.addEventListener('keydown', event => {
  const shifts = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
  const delta = shifts[event.key]
  if (!delta) return
  event.preventDefault()
  moveFocus(focusIndex % SIZE + delta[0], Math.floor(focusIndex / SIZE) + delta[1])
})

const issueLabels = {
  quota: '今日 10 局已用完，本局使用本地策略。',
  quotaUnavailable: '暂时无法核实额度，已改用本地策略。',
  invalidGame: '请刷新页面或开始新局。',
  branch: '同一局出现不同走法，已改用本地策略。',
  repeat: '这一步已请求过模型，使用本地策略。',
  credentials: '模型账户暂不可用，已切换备用策略。',
  rate: '模型请求受限，已切换备用策略。',
  timeout: '模型响应超时，已切换备用策略。',
  selection: '模型选点无效，已切换备用策略。',
  unconfigured: '模型尚未配置，正在使用本地策略。',
  upstream: '模型服务暂不可用，已切换备用策略。'
}

async function modelMove() {
  const controller = new AbortController()
  activeRequest = controller
  try {
    const response = await fetch(apiPath + 'move', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: modelBody(),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(14000)])
    })
    if (!response.ok) return { issue: 'upstream' }
    return await response.json()
  } catch (error) {
    return { issue: error.name === 'TimeoutError' ? 'timeout' : 'upstream' }
  } finally {
    if (activeRequest === controller) activeRequest = null
  }
}

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))

async function playBots(observed) {
  const run = ++generation
  if (useModel && !statusLoaded) await modelReady
  if (run !== generation) return
  if (observed && modelAvailable && useModel) void narratePlayerMove(observed)
  while (run === generation && state.turn !== null) {
    const player = state.turn
    const possible = legalMoves(state, player, { limit: 1 }).length > 0
    if (player === 0 && possible) return
    await wait(player === 0 ? 600 : 280)
    if (run !== generation) return
    if (!possible) {
      record(PASS, 'rules')
      continue
    }
    thinkingSeat = player
    renderPlayers()
    let decision
    if (modelAvailable && useModel) decision = await modelMove()
    if (run !== generation) return
    if (decision && useModel) updateBudget(decision)
    if (!useModel) decision = undefined
    const valid = decision?.action && decision.action !== PASS && decision.report && !checkMove(state, player, decision.action)
    const chosen = valid ? decision : describeDecision(candidates(state, player), player)
    const source = valid && decision.source === 'model' ? 'model' : decision ? 'fallback' : 'local'
    modelIssue = issueLabels[decision?.issue] || ''
    record(chosen.action, source, chosen.report)
  }
  if (run === generation && state.turn === null && !document.querySelector('dialog[open]')) showResults()
}

function showResults() {
  if (resultDialog.open) return
  const scores = ranking(state)
  const best = scores[0]
  const winners = scores.filter(seat => compareStandings(best, seat) === 0)
  const names = winners.map(seat => PLAYERS[seat.player].name).join('、')
  get('winner').textContent = winners.length > 1 ? `${names}并列第一，共 ${best.score} 分。` :
    best.player === 0 ? `你以 ${best.score} 分赢得了本局！` : `${names}以 ${best.score} 分赢得了本局。`
  let place = 1
  get('ranking').replaceChildren(...scores.map((seat, index) => {
    if (index && compareStandings(scores[index - 1], seat) !== 0) place = index + 1
    const item = element('li')
    item.style.setProperty('--seat', PLAYERS[seat.player].color)
    item.append(element('span', '', place), element('strong', '', seat.player === 0 ? '红（你）' : PLAYERS[seat.player].name),
      element('small', '', `已放 ${PIECES.length - seat.pieces.length} 块 · ${seat.score} 分`))
    return item
  }))
  resultDialog.showModal()
}

function reset() {
  generation++
  activeRequest?.abort()
  activeReaction?.abort()
  state = newMatch()
  matchId = crypto.randomUUID()
  cloudRevision = 0
  syncedMoves = 0
  localSaveVersion = 0
  syncedSaveVersion = 0
  cloudConflict = false
  if (cloudAvailable) showSaveStatus('Supabase 云存档')
  events = []
  decisions = []
  moods = PLAYERS.map(() => 'calm')
  thinkingSeat = null
  selected = OPENING_PIECE
  orientation = 0
  suggested = null
  hover = [0, 0]
  feedback = ''
  modelIssue = ''
  boardCells[focusIndex].tabIndex = -1
  focusIndex = 0
  boardCells[0].tabIndex = 0
  get('board-coord').textContent = BOARD_RANGE
  save()
  renderAll()
}

get('rules-button').addEventListener('click', () => rulesDialog.showModal())
get('reset-button').addEventListener('click', () => {
  if (state.history.length && state.turn !== null) {
    resetDialog.returnValue = ''
    resetDialog.showModal()
  } else reset()
})
for (const dialog of [resetDialog, resultDialog]) {
  dialog.addEventListener('close', () => {
    if (dialog.returnValue === 'reset') reset()
    dialog.returnValue = ''
  })
}
rotateButton.addEventListener('click', () => adjust(0))
flipButton.addEventListener('click', () => adjust(1))
hintButton.addEventListener('click', hint)
function updateBudget(data) {
  const label = get('quota')
  if (data.quota) {
    label.hidden = false
    get('guest-link').hidden = false
    label.textContent = issueLabels[data.quota.issue] || `今日可开 ${data.quota.remaining} / 10 局 · 北京时间零点重置`
    if (['quota', 'branch', 'invalidGame'].includes(data.quota.issue)) {
      useModel = false
      renderMode()
    }
  }
  if (guest && data.issue === 'credentials') {
    setGuestKey('')
    label.hidden = false
    label.textContent = '密钥不可用或余额不足，请重新设置。'
  }
}

const guestDialog = get('guest-dialog')
function setGuestKey(value) {
  activeRequest?.abort()
  activeReaction?.abort()
  guestKey = value
  modelAvailable = useModel = Boolean(value)
  modelIssue = ''
  get('quota').hidden = true
  get('guest-settings').textContent = value ? '更换或清除密钥' : '使用自己的 API'
  guestDialog.close()
  renderMode()
  renderStatus()
}
if (guest) {
  get('subtitle').textContent = '访客对局 · 可免费使用本地策略'
  get('guest-settings').hidden = false
  get('guest-settings').onclick = () => guestDialog.showModal()
  get('guest-close').onclick = () => guestDialog.close()
  get('guest-clear').onclick = () => setGuestKey('')
  guestDialog.onclose = () => {
    get('guest-key').value = ''
    get('key-error').textContent = ''
  }
  get('guest-form').onsubmit = event => {
    event.preventDefault()
    const key = get('guest-key').value.trim()
    if (!/^sk-[a-zA-Z0-9_-]{16,128}$/.test(key)) {
      get('key-error').textContent = '请填写完整的 DeepSeek 密钥。'
      return
    }
    setGuestKey(key)
  }
}
modeButton.addEventListener('click', () => {
  if (guest && !guestKey) return guestDialog.showModal()
  useModel = !useModel
  if (!useModel) {
    activeRequest?.abort()
    activeReaction?.abort()
  }
  modelIssue = ''
  save()
  renderMode()
  renderStatus()
})
document.addEventListener('keydown', event => {
  if (event.altKey || event.ctrlKey || event.metaKey || document.querySelector('dialog[open]')) return
  const key = event.key.toLowerCase()
  if (key === 'r') adjust(0)
  if (key === 'f') adjust(1)
  if (key === 'h') hint()
})

loadSave()
if (state.history.length) hover = null
chooseRemaining()
createBoard()
createTray()
renderAll()
renderMode()
const modelReady = (async () => {
  if (guest) {
    statusLoaded = true
    useModel = false
    renderMode()
    return
  }
  for (const timeout of [2500, 4000]) {
    try {
      const response = await fetch('/api/status', { signal: AbortSignal.timeout(timeout + 2200) })
      if (response.ok) {
        const data = await response.json()
        modelAvailable = data.model === true
        updateBudget(data)
        break
      }
      if (response.status < 500) break
    } catch {
      // Retry this read once. Never replay a billable move or reaction.
    }
  }
  statusLoaded = true
  renderMode()
  renderStatus()
})()
const startupGeneration = generation
await Promise.all([guest ? null : initializeCloud(), modelReady])
// A fast opening move may already have started the opponents during sync.
if (generation === startupGeneration && state.turn !== null) void playBots()
