import { DIAGONAL, EDGE, PLAYERS, cellIndex, cellsOf, coordinates, frontier, inside, legalMoves } from './engine.mjs'
import { moveLine } from './fish-voice.mjs'

const STYLES = [
  { area: 3.9, spread: 1.5, block: 1.1 },
  { area: 3.9, spread: 2.9, block: 0.5 },
  { area: 3.3, spread: 1.2, block: 4.3 },
  { area: 6.3, spread: 1.4, block: 0.8 }
]

export function candidates(state, player, limit = 6) {
  const moves = legalMoves(state, player)
  if (!moves.length) return []
  const weights = STYLES[player]
  const rivals = new Uint8Array(state.board.length)
  for (let index = 0; index < PLAYERS.length; index++) {
    if (index === player || state.players[index].retired || !state.players[index].squares) continue
    for (const [x, y] of frontier(state, index)) rivals[cellIndex(x, y)]++
  }
  const ownFrontier = new Set(state.players[player].squares ? frontier(state, player).map(([x, y]) => cellIndex(x, y)) : [])
  const ranked = moves.map(move => {
    const cells = cellsOf(move)
    const claimed = new Set(cells.map(([x, y]) => cellIndex(x, y)))
    const newCorners = new Set()
    const lostCorners = new Set()
    const occupied = (x, y) => state.board[cellIndex(x, y)] || claimed.has(cellIndex(x, y)) && player + 1
    let block = 0
    for (const [x, y] of cells) {
      const key = cellIndex(x, y)
      block += rivals[key]
      if (ownFrontier.has(key)) lostCorners.add(key)
      for (const [dx, dy] of EDGE) {
        if (inside(x + dx, y + dy) && ownFrontier.has(cellIndex(x + dx, y + dy))) lostCorners.add(cellIndex(x + dx, y + dy))
      }
      for (const [dx, dy] of DIAGONAL) {
        const nx = x + dx
        const ny = y + dy
        if (!inside(nx, ny) || occupied(nx, ny) || ownFrontier.has(cellIndex(nx, ny))) continue
        if (EDGE.some(([ex, ey]) => inside(nx + ex, ny + ey) && occupied(nx + ex, ny + ey) === player + 1)) continue
        newCorners.add(cellIndex(nx, ny))
      }
    }
    const spread = newCorners.size - lostCorners.size
    const value = cells.length * weights.area + spread * weights.spread + block * weights.block
    return { move, cells, spread, block, value }
  }).sort((a, b) => b.value - a.value)

  const shortlist = []
  const represented = new Set()
  const distinct = Math.min(3, limit)
  for (const entry of ranked) {
    if (represented.has(entry.move.id) || entry.value < ranked[0].value - 14) continue
    shortlist.push(entry)
    represented.add(entry.move.id)
    if (shortlist.length === distinct) break
  }
  for (const entry of ranked) {
    if (shortlist.length === limit) break
    if (!shortlist.includes(entry)) shortlist.push(entry)
  }
  return shortlist.sort((a, b) => b.value - a.value)
}

const focusByPlayer = ['area', 'expand', 'block', 'area']

export function blockedSeats(state, player, action) {
  const occupied = new Set(cellsOf(action).map(([x, y]) => cellIndex(x, y)))
  return state.players.flatMap((seat, index) => {
    if (index === player || seat.retired || !seat.squares) return []
    const count = frontier(state, index).filter(([x, y]) => occupied.has(cellIndex(x, y))).length
    return count ? [{ index, count }] : []
  })
}

export function describePlayedMove(before, after, player, move) {
  const occupied = before.players[player].squares
  const spread = frontier(after, player).length - (occupied ? frontier(before, player).length : 0)
  const block = blockedSeats(before, player, move).reduce((total, seat) => total + seat.count, 0)
  return { move, cells: cellsOf(move), spread, block }
}

export function moveExpressions(option) {
  const expressions = ['calm']
  if (option.block > 0 || option.cells.length >= 4 || option.spread >= 3) expressions.push('proud')
  if (option.spread < 0) expressions.push('upset')
  return expressions
}

export function describeDecision(options, player, choice = 1, focus) {
  const selected = options[choice - 1]
  const factors = new Set(['area'])
  if (selected.spread > 0) factors.add('expand')
  if (selected.block > 0) factors.add('block')
  const preferred = player ? focusByPlayer[player] : selected.block > 0 ? 'block' : 'expand'
  const reason = [focus, preferred, 'block', 'expand', 'area'].find(factor => factors.has(factor))
  return {
    action: selected.move,
    report: {
      choice,
      reason: moveLine(player, selected, reason),
      options: options.map(({ move, cells, spread, block }) => ({
        piece: move.id, at: coordinates(move.x, move.y),
        coverage: cells.map(([x, y]) => coordinates(x, y)),
        spread, block
      }))
    }
  }
}
