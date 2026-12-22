const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export async function quota(env, game, moves, step) {
  const unavailable = { issue: 'quotaUnavailable' }
  if (moves && (typeof game !== 'string' || !uuid.test(game))) return { issue: 'invalidGame' }
  try {
    const url = new URL('/rest/v1/rpc/grid_quota', env.SUPABASE_URL)
    if (url.protocol !== 'https:' || !env.SUPABASE_SAVE_TOKEN || !env.SUPABASE_PUBLISHABLE_KEY) return unavailable
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3600),
      headers: { 'content-type': 'application/json', apikey: env.SUPABASE_PUBLISHABLE_KEY,
        'x-grid-save-token': env.SUPABASE_SAVE_TOKEN },
      body: JSON.stringify(moves ? { p_game: game, p_moves: moves, p_step: step } : {})
    })
    if (!response.ok) return unavailable
    const data = await response.json()
    if (!Number.isInteger(data.remaining) || data.remaining < 0 || data.remaining > 10 ||
        ![null, 'quota', 'branch', 'repeat'].includes(data.issue)) return unavailable
    return data
  } catch {
    return unavailable
  }
}
