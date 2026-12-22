export const SIZE = 20
export const COLUMNS = 'ABCDEFGHIJKLMNOPQRST'

export const PLAYERS = [
  { name: '红', color: '#f07682', corner: [0, 0], style: '你的席位' },
  { name: '黄', color: '#f7c46c', corner: [SIZE - 1, 0], style: '扩张型' },
  { name: '蓝', color: '#77b6f6', corner: [SIZE - 1, SIZE - 1], style: '封锁型' },
  { name: '绿', color: '#6ccca5', corner: [0, SIZE - 1], style: '铺场型' }
]

function parseShape(pattern) {
  return pattern.split('/').flatMap((row, y) => [...row].flatMap((cell, x) => cell === '#' ? [[x, y]] : []))
}

function normalize(cells) {
  const left = Math.min(...cells.map(([x]) => x))
  const top = Math.min(...cells.map(([, y]) => y))
  return cells.map(([x, y]) => [x - left, y - top]).sort(([x1, y1], [x2, y2]) => y1 - y2 || x1 - x2)
}

function signature(cells) {
  return cells.map(point => point.join(',')).join(';')
}

const operations = [
  cells => normalize(cells.map(([x, y]) => [-y, x])),
  cells => normalize(cells.map(([x, y]) => [-x, y]))
]

function makePiece(id, pattern) {
  const first = parseShape(pattern)
  const forms = []
  for (const origin of [first, operations[1](first)]) {
    let cells = origin
    for (let turn = 0; turn < 4; turn++) {
      const key = signature(cells)
      if (!forms.some(form => form.key === key)) {
        forms.push({
          cells, key, width: Math.max(...cells.map(([x]) => x)) + 1,
          height: Math.max(...cells.map(([, y]) => y)) + 1
        })
      }
      cells = operations[0](cells)
    }
  }
  return { id, forms, size: first.length }
}

export const PIECES = [
  ['I1', '#'], ['I2', '#/#'], ['I3', '#/#/#'], ['V3', '#./##'],
  ['I4', '#/#/#/#'], ['L4', '.#/.#/##'], ['T4', '#./##/#.'], ['O4', '##/##'], ['Z4', '##./.##'],
  ['I5', '#/#/#/#/#'], ['L5', '.#/.#/.#/##'], ['N5', '.#/.#/##/#.'], ['P5', '.#/##/##'],
  ['U5', '##/.#/##'], ['Y5', '#./##/#./#.'], ['T5', '.#./.#./###'], ['V5', '#../#../###'],
  ['W5', '##./.##/..#'], ['Z5', '#../###/..#'], ['F5', '#../###/.#.'], ['X5', '.#./###/.#.']
].map(([id, pattern]) => makePiece(id, pattern))

const PIECE_IDS = PIECES.map(piece => piece.id)
const PIECE_BY_ID = Object.fromEntries(PIECES.map(piece => [piece.id, piece]))
export const PASS = 'pass'
export const EDGE = [[1, 0], [-1, 0], [0, 1], [0, -1]]
export const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]]
export const inside = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE
export const cellIndex = (x, y) => y * SIZE + x
export const coordinates = (x, y) => `${COLUMNS[x]}${y + 1}`

export function transform(piece, orientation, operation) {
  const cells = operations[operation](piece.forms[orientation].cells)
  return piece.forms.findIndex(form => form.key === signature(cells))
}

export function newMatch() {
  return {
    board: new Uint8Array(SIZE * SIZE),
    players: PLAYERS.map(() => ({ pieces: [...PIECE_IDS], squares: 0, retired: false })),
    turn: 0,
    history: []
  }
}

function contacts(board, x, y, directions, owner) {
  return directions.some(([dx, dy]) => inside(x + dx, y + dy) && board[cellIndex(x + dx, y + dy)] === owner)
}

function checkCells(state, player, form, left, top) {
  const owner = player + 1
  const corner = PLAYERS[player].corner
  const isFirst = state.players[player].squares === 0
  let connects = false
  for (const [dx, dy] of form.cells) {
    const x = left + dx
    const y = top + dy
    if (state.board[cellIndex(x, y)]) return '方块不能重叠'
    if (contacts(state.board, x, y, EDGE, owner)) return '同色方块不能共边'
    if (isFirst ? x === corner[0] && y === corner[1] : contacts(state.board, x, y, DIAGONAL, owner)) connects = true
  }
  return connects ? null : isFirst ? '第一块必须盖住你的起始角' : '至少要有一处同色斜角相接'
}

export function checkMove(state, player, move) {
  if (typeof move?.id !== 'string' || !state.players[player]?.pieces.includes(move.id)) return '这个方块不可用'
  if (!Number.isInteger(move.orientation)) return '这个方块的方向不可用'
  const form = PIECE_BY_ID[move.id].forms[move.orientation]
  if (!form) return '这个方块的方向不可用'
  if (!Number.isInteger(move.x) || !Number.isInteger(move.y) ||
      !inside(move.x, move.y) || move.x + form.width > SIZE || move.y + form.height > SIZE) return '方块超出棋盘'
  return checkCells(state, player, form, move.x, move.y)
}

export function frontier(state, player) {
  if (!state.players[player].squares) {
    const [x, y] = PLAYERS[player].corner
    return state.board[cellIndex(x, y)] ? [] : [[x, y]]
  }
  const owner = player + 1
  const open = []
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (!state.board[cellIndex(x, y)] &&
          !contacts(state.board, x, y, EDGE, owner) &&
          contacts(state.board, x, y, DIAGONAL, owner)) open.push([x, y])
    }
  }
  return open
}

export function legalMoves(state, player, { limit = Infinity } = {}) {
  const seat = state.players[player]
  if (seat.retired || !seat.pieces.length) return []
  const targets = frontier(state, player)
  const moves = []
  for (const id of seat.pieces) {
    const piece = PIECE_BY_ID[id]
    for (const [orientation, form] of piece.forms.entries()) {
      const checked = new Set()
      for (const [x, y] of targets) {
        for (const [dx, dy] of form.cells) {
          const left = x - dx
          const top = y - dy
          if (left < 0 || top < 0 || left + form.width > SIZE || top + form.height > SIZE) continue
          const key = cellIndex(left, top)
          if (checked.has(key)) continue
          checked.add(key)
          if (!checkCells(state, player, form, left, top)) {
            moves.push({ id, orientation, x: left, y: top })
            if (moves.length >= limit) return moves
          }
        }
      }
    }
  }
  return moves
}

export function cellsOf(move) {
  return PIECE_BY_ID[move.id].forms[move.orientation].cells.map(([x, y]) => [move.x + x, move.y + y])
}

export function applyAction(state, action) {
  const player = state.turn
  if (player === null) throw new Error('本局已结束')
  const seat = state.players[player]
  if (action === PASS) {
    if (legalMoves(state, player, { limit: 1 }).length) throw new Error('还有合法位置，不能跳过')
    seat.retired = true
    state.history.push(PASS)
  } else {
    const issue = checkMove(state, player, action)
    if (issue) throw new Error(issue)
    const cells = cellsOf(action)
    for (const [x, y] of cells) state.board[cellIndex(x, y)] = player + 1
    seat.pieces = seat.pieces.filter(id => id !== action.id)
    seat.squares += cells.length
    if (seat.pieces.length === 0) seat.retired = true
    state.history.push({ id: action.id, orientation: action.orientation, x: action.x, y: action.y })
  }

  state.turn = null
  for (let offset = 1; offset <= PLAYERS.length; offset++) {
    const next = (player + offset) % PLAYERS.length
    if (!state.players[next].retired) {
      state.turn = next
      break
    }
  }
  return state
}

export function restoreMatch(history) {
  if (!Array.isArray(history) || history.length > (PIECES.length + 1) * PLAYERS.length) throw new Error('对局记录无效')
  return history.reduce((state, action) => applyAction(state, action), newMatch())
}

export function score(seat) {
  return seat.squares
}

export function compareStandings(a, b) {
  return score(b) - score(a) || a.pieces.length - b.pieces.length
}

export function ranking(state) {
  return state.players.map((seat, player) => ({ ...seat, player, score: score(seat) }))
    .sort(compareStandings)
}
