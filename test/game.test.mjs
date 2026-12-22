import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  COLUMNS, PASS, PIECES, PLAYERS, SIZE, applyAction, cellIndex, cellsOf, checkMove, compareStandings,
  coordinates, legalMoves, newMatch, ranking, restoreMatch, score, transform
} from '../public/engine.mjs'
import { blockedSeats, candidates } from '../public/strategy.mjs'
import { createHandler } from '../server/handler.mjs'

const first = { id: 'V5', orientation: 0, x: 0, y: 0 }

test('the 20 by 20 board has one of every free shape of size one to five', () => {
  const state = newMatch()
  assert.equal(SIZE, 20)
  assert.equal(state.board.length, 400)
  assert.equal(COLUMNS.length, SIZE)
  assert.deepEqual(PLAYERS.map(({ name }) => name), ['红', '黄', '蓝', '绿'])
  assert.deepEqual(PLAYERS.map(({ corner }) => coordinates(...corner)), ['A1', 'T1', 'T20', 'A20'])
  assert.deepEqual([1, 2, 3, 4, 5].map(size => PIECES.filter(piece => piece.size === size).length), [1, 1, 2, 5, 12])
  assert.equal(PIECES.reduce((sum, piece) => sum + piece.size, 0), 89)
  const layouts = PIECES.flatMap(piece => piece.forms.map(form => form.key))
  assert.equal(new Set(layouts).size, layouts.length)
})

test('opening corners, overlap, edge contact and rotation are enforced', () => {
  const state = newMatch()
  assert.match(checkMove(state, 0, { ...first, x: 1 }), /起始角/)
  assert.throws(() => applyAction(state, PASS), /不能跳过/)
  const piece = PIECES.find(({ id }) => id === first.id)
  const rotated = transform(piece, 0, 0)
  assert.notEqual(rotated, 0)
  assert.equal(transform(piece, transform(piece, 0, 1), 1), 0)

  applyAction(state, first)
  const single = { id: 'I1', orientation: 0 }
  assert.match(checkMove(state, 0, { ...single, x: 0, y: 0 }), /重叠/)
  assert.match(checkMove(state, 0, { ...single, x: 1, y: 0 }), /共边/)
  assert.match(checkMove(state, 0, { ...single, x: 7, y: 7 }), /斜角/)
  assert.equal(checkMove(state, 0, { ...single, x: 3, y: 3 }), null)
})

test('a four-seat match completes with legal moves, area scoring and replay', () => {
  const state = newMatch()
  let passes = 0
  while (state.turn !== null) {
    const player = state.turn
    const option = candidates(state, player, 1)[0]
    if (!option) {
      assert.equal(legalMoves(state, player).length, 0)
      passes++
    } else {
      assert.equal(checkMove(state, player, option.move), null)
    }
    applyAction(state, option?.move ?? PASS)
    assert.ok(state.history.length <= (PIECES.length + 1) * PLAYERS.length)
  }
  assert.ok(state.history.length > 35)
  assert.ok(passes > 0)
  assert.deepEqual(restoreMatch(state.history), state)
  assert.equal(state.players.reduce((total, seat) => total + score(seat), 0),
    state.board.filter(Boolean).length)
  const results = ranking(state)
  assert.equal(results[0].score, Math.max(...state.players.map(score)))
})

test('same occupied area is ranked by number of pieces placed', () => {
  const twoPieces = { squares: 8, pieces: PIECES.slice(2) }
  const threePieces = { squares: 8, pieces: PIECES.slice(3) }
  assert.equal(score(twoPieces), score(threePieces))
  assert.ok(compareStandings(threePieces, twoPieces) < 0)
})

test('a real occupied diagonal triggers the affected seat reaction', () => {
  const state = newMatch()
  state.board[cellIndex(3, 3)] = 2
  state.board[cellIndex(5, 5)] = 1
  state.players[0].squares = state.players[1].squares = 1
  const action = { id: 'I1', orientation: 0, x: 4, y: 4 }
  assert.equal(checkMove(state, 0, action), null)
  assert.deepEqual(blockedSeats(state, 0, action), [{ index: 1, count: 1 }])
  assert.deepEqual(blockedSeats(state, 0, { ...action, x: 6, y: 6 }), [])
})

const exampleEnv = { MODEL_API_KEY: 'test-value', MODEL_NAME: 'test-model', MODEL_BASE_URL: 'https://model.example' }
const modelRequest = (history = [first]) => new Request('http://localhost/api/move', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ history })
})

test('model is offered legal candidates and cannot select outside the list', async () => {
  const state = restoreMatch([first])
  const options = candidates(state, 1)
  for (const choice of [2, 999]) {
    const handle = createHandler(() => undefined, async (_url, request) => {
      assert.equal(request.redirect, 'manual')
      const position = JSON.parse(JSON.parse(request.body).messages[1].content)
      assert.equal(position.棋盘.length, SIZE)
      assert.equal(position.候选.length, options.length)
      return Response.json({ choices: [{ message: { content: JSON.stringify({ choice, focus: 'area' }) } }] })
    })
    const result = await (await handle(modelRequest(), exampleEnv)).json()
    assert.equal(result.source, choice === 2 ? 'model' : 'local')
    assert.deepEqual(result.action, options[choice === 2 ? 1 : 0].move)
    const { report } = result
    assert.equal(report.choice, choice === 2 ? 2 : 1)
    assert.deepEqual(report.options[report.choice - 1].coverage, cellsOf(result.action).map(([x, y]) => coordinates(x, y)))
    if (choice === 2) assert.match(report.reason, /^(咕噜|唔|嘿嘿|嗯哼|哦鲸鲸|好啦)，.*\d 格/)
  }
})

test('red uses DeepSeek to react to the actual human move with a supported expression', async () => {
  const request = history => new Request('https://site.example/api/reaction', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ history })
  })
  const handle = createHandler(() => undefined, async (_url, options) => {
    const messages = JSON.parse(options.body).messages
    assert.match(messages[0].content, /你只点评/)
    assert.match(messages[0].content, /calm、proud/)
    assert.equal(JSON.parse(messages[1].content).候选.length, 1)
    return Response.json({ choices: [{ message: { content: '{"choice":1,"focus":"expand","expression":"proud"}' } }] })
  })
  const state = restoreMatch([first])
  const yellow = candidates(state, state.turn, 1)[0].move
  assert.equal((await handle(request([first, yellow]), exampleEnv)).status, 400)
  const result = await (await handle(request([first]), exampleEnv)).json()
  assert.deepEqual(result.action, first)
  assert.equal(result.source, 'model')
  assert.equal(result.expression, 'proud')
  assert.match(result.report.reason, /斜角/)
})

test('malformed history and unauthorized hosted callers cannot invoke the model', async () => {
  const handle = createHandler(() => undefined, async () => assert.fail('unexpected model call'))
  assert.equal((await handle(modelRequest([PASS]), exampleEnv)).status, 400)
  assert.equal((await handle(modelRequest(), exampleEnv, true)).status, 401)
})

test('provider failures use a legal move and apply the credential cooldown', async () => {
  let requests = 0
  const handle = createHandler(() => undefined, async () => {
    requests++
    return new Response(null, { status: 402 })
  })
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await (await handle(modelRequest(), exampleEnv)).json()
    assert.equal(result.source, 'local')
    assert.equal(result.upstreamStatus, 402)
    assert.equal(checkMove(restoreMatch([first]), 1, result.action), null)
    assert.equal(result.report.choice, 1)
  }
  assert.equal(requests, 1)
})

test('Supabase saves are owned, revision-checked and unavailable without credentials', async () => {
  const id = '958d15f7-02aa-4b8e-a379-ab852aaaeff4'
  const save = { id, snapshot: { history: [first], decisions: [{ source: 'human' }] }, revision: 0 }
  const env = {
    SUPABASE_URL: 'https://project.example', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example',
    SUPABASE_SAVE_TOKEN: 'server-only-test-token'
  }
  const user = 'fixture-player'
  const call = (input, options = {}) => new Request('https://site.example/api/matches' + input, {
    method: options.body ? 'PUT' : 'GET',
    headers: { 'content-type': 'application/json', ...(options.authorized ? { 'oai-authenticated-user-id': user } : {}) },
    body: options.body && JSON.stringify(options.body)
  })
  let calls = 0
  let owner
  const handle = createHandler(() => undefined, fetch, async (url, request) => {
    calls++
    assert.equal(url.pathname, '/rest/v1/rpc/grid_save')
    assert.equal(request.method, 'POST')
    assert.equal(request.redirect, 'manual')
    assert.equal(request.headers.apikey, env.SUPABASE_PUBLISHABLE_KEY)
    assert.equal(request.headers['x-grid-save-token'], env.SUPABASE_SAVE_TOKEN)
    assert.equal(request.headers.authorization, undefined)
    const payload = JSON.parse(request.body)
    if (payload.p_revision === 0) {
      owner = payload.p_owner
      assert.match(owner, /^[a-f\d]{64}$/)
      assert.notEqual(owner, user)
      assert.equal(payload.p_id, id)
      return Response.json([{ id, revision: 1, snapshot: payload.p_snapshot }])
    }
    assert.equal(payload.p_owner, owner)
    assert.equal(payload.p_id, id)
    assert.ok(payload.p_revision === 1 || payload.p_revision === undefined)
    return Response.json([])
  })
  assert.equal((await handle(call(''), env, true)).status, 401)
  assert.deepEqual(await (await handle(call('', { authorized: true }), {}, true)).json(), { available: false })
  assert.equal((await handle(call('', { authorized: true, body: { ...save, snapshot: { history: [PASS], decisions: [null] } } }), env, true)).status, 400)
  const inserted = await (await handle(call('', { authorized: true, body: save }), env, true)).json()
  assert.deepEqual(inserted.save, { id, revision: 1, snapshot: save.snapshot })
  const conflict = await handle(call('', { authorized: true, body: { ...save, revision: 1 } }), env, true)
  assert.equal(conflict.status, 409)
  const loaded = await (await handle(call('?id=' + id, { authorized: true }), env, true)).json()
  assert.deepEqual(loaded, { available: true, save: null })
  assert.equal(calls, 3)
})
