import { COLUMNS, PASS, PLAYERS, SIZE, coordinates, restoreMatch } from '../public/engine.mjs'
import { candidates, describeDecision, describePlayedMove, moveExpressions } from '../public/strategy.mjs'
import { createSupabaseSaves } from './supabase.mjs'

const PERSONAS = [
  '你是红方玩家的鲸鱼娘化身，根据玩家已经落下的这一手表达感受。玩家负责落子，你只点评。',
  '扩张型。偏好打开更多未来落点，通过宽阔区域向中场推进，避免困在角落。',
  '封锁型。优先占据对手正准备利用的斜角入口，必要时牺牲少量即时得分，但保持自己的后续空间。',
  '铺场型。优先趁空间充足摆放大块，保留小块用于后期狭窄区域，也注意下回合的活动空间。'
]
const MAX_BODY = 8192
const COOLDOWN_MS = { credentials: 300000, rate: 20000 }
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png'
}

function api(payload, status = 200) {
  return Response.json(payload, { status, headers: { 'cache-control': 'no-store' } })
}

function modelReady(env) {
  return Boolean(env.MODEL_API_KEY && env.MODEL_BASE_URL && env.MODEL_NAME)
}

async function readJson(request, maxBytes = MAX_BODY) {
  if (!request.body) throw new Error('缺少对局记录')
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let body = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      throw new Error('对局记录过长')
    }
    body += decoder.decode(value, { stream: true })
  }
  return JSON.parse(body + decoder.decode())
}

function readTurn(history) {
  const state = restoreMatch(history)
  if (!state.turn) throw new Error('当前无需 AI 落子')
  return state
}

function readPlayerAction(history) {
  const after = restoreMatch(history)
  const before = restoreMatch(history.slice(0, -1))
  const move = history.at(-1)
  if (before.turn !== 0 || !move || move === PASS) throw new Error('当前没有红方落子')
  return { before, after, option: describePlayedMove(before, after, 0, move) }
}

async function askModel(state, options, request, env, fetchModel) {
  const board = Array.from({ length: SIZE }, (_, y) => [...state.board.subarray(y * SIZE, (y + 1) * SIZE)].join(''))
  const player = state.turn
  const expressions = player === 0 ? moveExpressions(options[0]) : null
  const messages = [
    {
      role: 'system',
      content: '你是方格战线的参赛者' + PLAYERS[player].name + '。' + PERSONAS[player] +
        '每个覆盖格得1分，同分时放下更多方块的一方优先。棋局只允许在候选中选一项。' +
        '你是嘴硬但友好的大肥鱼。落子时考虑实际棋局，在选中后由应用用本鱼的口吻解释。' +
        '只输出 JSON 对象 {"choice":整数,"focus":"因素"}。choice 必须是给出的候选编号。' +
        'focus 选一个能由该落点的数据支持的主要因素：area 覆盖格数，expand 斜角净增，block 封堵。' +
        (expressions ? `候选 1 是玩家的实走。再返回 expression，从 ${expressions.join('、')} 选一个符合局面的表情。` : '')
    },
    {
      role: 'user',
      content: JSON.stringify({
        棋盘: board, 棋盘说明: `0=空，1=红，2=黄，3=蓝，4=绿，首行是第1行，各行从A列到${COLUMNS.at(-1)}列`,
        候选: options.map((item, index) => ({
          choice: index + 1, 棋块: item.move.id, 覆盖: item.cells.map(([x, y]) => coordinates(x, y)),
          己方可用斜角净增: item.spread, 堵住的对手入口: item.block
        }))
      })
    }
  ]
  const response = await fetchModel(env.MODEL_BASE_URL.replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    redirect: 'manual',
    headers: { authorization: 'Bearer ' + env.MODEL_API_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: env.MODEL_NAME,
      messages,
      max_tokens: 80,
      temperature: 0.2,
      response_format: { type: 'json_object' },
      ...(env.MODEL_DISABLE_THINKING === '1' ? { thinking: { type: 'disabled' } } : {})
    }),
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(7500)])
  })
  if (!response.ok) {
    await response.body?.cancel()
    if ([401, 402, 403].includes(response.status)) return { issue: 'credentials', upstreamStatus: response.status }
    if (response.status === 429) return { issue: 'rate', upstreamStatus: response.status }
    return { issue: 'upstream', upstreamStatus: response.status }
  }
  const result = await response.json()
  const { choice, focus, expression } = JSON.parse(result.choices[0].message.content)
  return Number.isInteger(choice) && options[choice - 1] ? { choice, focus, expression } : { issue: 'selection' }
}

export function createHandler(loadAsset, fetchModel = fetch, fetchDatabase = fetch,
  identifyHostedUser = request => request.headers.get('oai-authenticated-user-id')) {
  const supabaseSaves = createSupabaseSaves(fetchDatabase)
  let coolingUntil = 0
  let cooldownIssue
  let cooldownStatus
  return async function handle(request, env, hosted = false, { quota, guest = false, isOwnerKey } = {}) {
    const url = new URL(request.url)
    if (url.pathname.startsWith('/api/')) {
      const user = hosted ? identifyHostedUser(request) : null
      if (hosted && !user) return api({ error: '请登录以使用对战服务' }, 401)
      if (url.pathname === '/api/status' && request.method === 'GET') {
        return api({ model: modelReady(env), ...(quota ? { quota: await quota(env) } : {}), ...(guest ? { guest } : {}) })
      }
      if (url.pathname === '/api/matches') {
        if (!['GET', 'PUT'].includes(request.method)) return api({ error: '请使用 GET 或 PUT' }, 405)
        if (request.method === 'PUT' && (request.headers.get('sec-fetch-site') === 'cross-site' ||
            request.headers.get('origin') && request.headers.get('origin') !== url.origin)) return api({ error: '请求来源无效' }, 403)
        if (request.method === 'PUT' && !request.headers.get('content-type')?.includes('application/json')) {
          return api({ error: '需要 JSON 格式' }, 415)
        }
        const { status, ...result } = await supabaseSaves(request, env, user, readJson)
        return api(result, status)
      }
      const reaction = url.pathname === '/api/reaction'
      if (url.pathname !== '/api/move' && !reaction) return api({ error: '接口不存在' }, 404)
      if (request.method !== 'POST') return api({ error: '请使用 POST' }, 405)
      if (request.headers.get('sec-fetch-site') === 'cross-site' ||
          request.headers.get('origin') && request.headers.get('origin') !== url.origin) return api({ error: '请求来源无效' }, 403)
      if (!request.headers.get('content-type')?.includes('application/json')) return api({ error: '需要 JSON 格式' }, 415)
      let state
      let options
      let input, moves
      try {
        input = await readJson(request)
        if (reaction) {
          const { before, after, option } = readPlayerAction(input.history)
          moves = after.history
          state = before
          options = [option]
        } else {
          state = readTurn(input.history)
          moves = state.history
          options = candidates(state, state.turn)
        }
      } catch {
        return api({ error: '无效的回合记录' }, 400)
      }
      if (!options.length) return api({ action: PASS, source: 'rules' })
      const expressions = reaction ? moveExpressions(options[0]) : []
      const decide = (source, choice, focus, expression) => ({
        ...describeDecision(options, state.turn, choice, focus), source,
        expression: expressions.includes(expression) ? expression : expressions.at(-1)
      })
      const local = () => decide('local')
      if (guest) {
        if (typeof input.key !== 'string' || !/^sk-[a-zA-Z0-9_-]{16,128}$/.test(input.key)) return api({ ...local(), issue: 'credentials' })
        if (isOwnerKey?.(input.key)) return api({ ...local(), issue: 'credentials' })
        env = { ...env, MODEL_API_KEY: input.key }
      }
      if (!modelReady(env)) return api({ ...local(), issue: 'unconfigured' })
      if (!guest && Date.now() < coolingUntil) return api({ ...local(), issue: cooldownIssue, upstreamStatus: cooldownStatus })
      const ticket = quota ? await quota(env, input.matchId, moves, state.history.length + 1) : null
      if (ticket?.issue) return api({ ...local(), issue: ticket.issue, quota: ticket })
      const respond = payload => api(ticket ? { ...payload, quota: ticket } : payload)
      try {
        const result = await askModel(state, options, request, env, fetchModel)
        if (result.choice) return respond(decide('model', result.choice, result.focus, result.expression))
        if (!guest && COOLDOWN_MS[result.issue]) {
          coolingUntil = Date.now() + COOLDOWN_MS[result.issue]
          cooldownIssue = result.issue
          cooldownStatus = result.upstreamStatus
        }
        return respond({ ...local(), issue: result.issue, upstreamStatus: result.upstreamStatus })
      } catch (error) {
        return respond({ ...local(), issue: error.name === 'TimeoutError' ? 'timeout' : 'upstream' })
      }
    }

    if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 })
    const path = url.pathname === '/' ? '/index.html' : url.pathname
    const asset = await loadAsset(path)
    if (asset === undefined) return new Response('页面不存在', { status: 404 })
    const type = contentTypes[path.slice(path.lastIndexOf('.'))]
    return new Response(request.method === 'HEAD' ? null : asset, {
      headers: {
        'content-type': type,
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'same-origin',
        'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'"
      }
    })
  }
}
