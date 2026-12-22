import { restoreMatch } from '../public/engine.mjs'

const UUID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i
const COORDINATE = /^[A-T](?:[1-9]|1\d|20)$/
const SOURCES = ['rules', 'human', 'model', 'local', 'fallback']
const MAX_SAVE_BYTES = 128 * 1024

async function ownerKey(user) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(user))
  return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function validDecision(entry) {
  if (entry == null) return true
  if (!SOURCES.includes(entry.source)) return false
  if (entry.expression != null && !['calm', 'proud', 'upset'].includes(entry.expression)) return false
  const report = entry.report
  if (report == null) return true
  return typeof report.reason === 'string' && report.reason.length <= 160 &&
    Array.isArray(report.options) && report.options.length <= 6 &&
    Number.isInteger(report.choice) && report.choice > 0 && report.choice <= report.options.length &&
    report.options.every(option => typeof option?.piece === 'string' && /^[A-Z][1-5]$/.test(option.piece) &&
      typeof option.at === 'string' && COORDINATE.test(option.at) &&
      Array.isArray(option.coverage) && option.coverage.length >= 1 && option.coverage.length <= 5 &&
      option.coverage.every(at => typeof at === 'string' && COORDINATE.test(at)) &&
      Number.isSafeInteger(option.spread) && Number.isSafeInteger(option.block))
}

function validateSave({ id, revision, snapshot }) {
  if (typeof id !== 'string' || !UUID.test(id) || !Number.isInteger(revision) ||
      revision < 0 || revision >= 2147483647 || !Array.isArray(snapshot?.decisions) ||
      !Array.isArray(snapshot.history) || snapshot.history.length !== snapshot.decisions.length ||
      !snapshot.history.length || !snapshot.decisions.every(validDecision)) throw new Error('无效存档')
  const match = restoreMatch(snapshot.history)
  return { id, revision, snapshot: { history: match.history, decisions: snapshot.decisions } }
}

export function createSupabaseSaves(fetchDatabase) {
  return async function handleSave(request, env, user, readJson) {
    if (!user || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY || !env.SUPABASE_SAVE_TOKEN) return { available: false }
    let url
    try {
      url = new URL('/rest/v1/rpc/grid_save', env.SUPABASE_URL)
    } catch {
      return { error: 'Supabase 地址无效', status: 503 }
    }
    if (url.protocol !== 'https:') return { error: 'Supabase 地址必须使用 HTTPS', status: 503 }
    const owner = await ownerKey(user)
    const read = request.method === 'GET'
    let parameters
    if (read) {
      const requestedId = new URL(request.url).searchParams.get('id')
      if (requestedId !== null && !UUID.test(requestedId)) return { error: '棋局编号无效', status: 400 }
      parameters = { p_owner: owner, p_id: requestedId }
    } else {
      let save
      try {
        save = validateSave(await readJson(request, MAX_SAVE_BYTES))
      } catch {
        return { error: '无效的棋局存档', status: 400 }
      }
      parameters = { p_owner: owner, p_id: save.id, p_revision: save.revision, p_snapshot: save.snapshot }
    }
    const requestInit = {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        'x-grid-save-token': env.SUPABASE_SAVE_TOKEN
      },
      body: JSON.stringify(parameters),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(4500)]), redirect: 'manual'
    }
    try {
      const response = await fetchDatabase(url, requestInit)
      if (!response.ok) {
        await response.body?.cancel()
        return { error: '云端存档暂不可用', status: 503 }
      }
      const [saved] = await response.json()
      if (!read && !saved) return { error: '棋局已经在其他页面更新', status: 409 }
      return { available: true, save: saved ?? null }
    } catch {
      return { error: '云端存档暂不可用', status: 503 }
    }
  }
}
