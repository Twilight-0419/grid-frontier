import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import game from '../netlify/functions/game.mjs'
import { createHandler } from '../server/handler.mjs'
import { quota } from '../server/quota.mjs'

const credential = 'player:test-only'
const authorization = 'Basic ' + Buffer.from(credential).toString('base64')
const visit = (path, headers = {}) => game(new Request('https://example.test' + path, { headers }))

test('the independent site protects personal pages and API routes with its own login', async t => {
  const before = process.env.GRID_ACCESS_SHA256
  t.after(() => {
    if (before === undefined) delete process.env.GRID_ACCESS_SHA256
    else process.env.GRID_ACCESS_SHA256 = before
  })
  delete process.env.GRID_ACCESS_SHA256
  assert.equal((await visit('/', { authorization })).status, 503)
  process.env.GRID_ACCESS_SHA256 = createHash('sha256').update(credential).digest('hex')
  for (const path of ['/', '/api/status', '/api/matches', '/api/move', '/api/reaction']) {
    const blocked = await visit(path, { 'oai-authenticated-user-id': 'forged' })
    assert.equal(blocked.status, 401)
    assert.match(blocked.headers.get('www-authenticate'), /^Basic /)
    assert.match(blocked.headers.get('cache-control'), /no-store/)
  }
  assert.equal((await visit('/', { authorization: 'Basic d3Jvbmc=' })).status, 401)
  for (const path of ['/', '/engine.mjs', '/fish-expressions.png', '/api/status']) {
    const granted = await visit(path, { authorization })
    assert.equal(granted.status, 200)
    assert.match(granted.headers.get('cache-control'), /no-store/)
  }
  assert.equal((await visit('/.env', { authorization })).status, 404)
  assert.equal((await visit('/server/handler.mjs', { authorization })).status, 404)
})

const history = [{ id: 'V5', orientation: 0, x: 0, y: 0 }]
const matchId = crypto.randomUUID()
const post = (path, key, extra = {}) => new Request('https://example.test' + path, {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://example.test', ...extra },
  body: JSON.stringify({ history, matchId, key })
})
const env = { MODEL_NAME: 'mock', MODEL_BASE_URL: 'https://api.deepseek.com', MODEL_API_KEY: 'owner' }
const ok = () => Response.json({ choices: [{ message: { content: '{"choice":1}' } }] })

test('guest mode is public, has separate storage and cannot borrow an authenticated owner key', async () => {
  for (const path of ['/guest', '/guest/', '/app.mjs', '/fish-expressions.png']) {
    assert.equal((await visit(path)).status, 200)
  }
  assert.deepEqual(await (await visit('/guest/api/status')).json(), { model: false, guest: true })
  assert.notEqual((await visit('/guest/api/matches')).status, 200)
  const guest = await game(post('/guest/api/move', undefined, { authorization }))
  assert.equal((await guest.json()).issue, 'credentials')
  const calls = []
  const handle = createHandler(() => {}, async (_, init) => {
    calls.push(init.headers.authorization)
    return calls.length === 1 ? new Response(null, { status: 401 }) : ok()
  })
  const key = 'sk-' + 'g'.repeat(32)
  for (const path of ['/api/move', '/api/reaction']) {
    const result = await (await handle(post(path, key), env, false, { guest: true })).json()
    assert.equal(result.source, path === '/api/move' ? 'local' : 'model')
    assert.ok(!JSON.stringify(result).includes(key))
  }
  assert.deepEqual(calls, ['Bearer ' + key, 'Bearer ' + key])
})

test('one ID covers separate steps, unavailable or exhausted quota never calls the owner model', async () => {
  let calls = 0
  const handle = createHandler(() => {}, async () => { calls++; return ok() })
  const steps = []
  for (const path of ['/api/reaction', '/api/move']) {
    for (const issue of ['quota', 'quotaUnavailable', null]) {
      const result = await (await handle(post(path), env, false, {
        quota: async (_, id, moves, step) => {
          assert.equal(id, matchId)
          assert.deepEqual(moves, history)
          steps.push(step)
          return { issue, remaining: 0 }
        }
      })).json()
      assert.equal(result.source, issue ? 'local' : 'model')
    }
  }
  assert.deepEqual(steps, [1, 1, 1, 2, 2, 2])
  assert.equal(calls, 2)
  assert.equal((await quota({}, matchId, history, 1)).issue, 'quotaUnavailable')
  assert.equal((await quota({}, undefined, history, 1)).issue, 'invalidGame')
})
