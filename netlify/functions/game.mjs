import { createHash, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createHandler } from '../../server/handler.mjs'
import { quota } from '../../server/quota.mjs'

const privateHeaders = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex, nofollow' }
const publicDir = resolve('public')
const handle = createHandler(async path => {
  if (!/^\/[a-z0-9-]+\.(?:html|mjs|css|png)$/.test(path)) return
  try {
    return await readFile(resolve(publicDir, path.slice(1)))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}, fetch, fetch, () => 'grid-frontier-netlify-v1')

export default async function game(request) {
  const url = new URL(request.url)
  const path = url.pathname
  const asset = /^\/[a-z0-9-]+\.(mjs|css|png)$/.test(path)
  if (asset || ['/guest', '/guest/', '/guest/api/status', '/guest/api/move', '/guest/api/reaction'].includes(path)) {
    // A guest never receives the account key or database credentials, even with cached Basic auth.
    const { MODEL_NAME, MODEL_DISABLE_THINKING } = process.env
    const env = { MODEL_NAME, MODEL_DISABLE_THINKING, MODEL_BASE_URL: 'https://api.deepseek.com' }
    url.pathname = asset ? path : path.replace(/^\/guest/, '') || '/'
    const response = await handle(new Request(url, request), env, false, {
      guest: true, isOwnerKey: key => key === process.env.MODEL_API_KEY
    })
    for (const [name, value] of Object.entries(privateHeaders)) response.headers.set(name, value)
    return response
  }
  const expected = process.env.GRID_ACCESS_SHA256
  if (!/^[a-f\d]{64}$/.test(expected ?? '')) {
    return new Response('方格战线正在配置中。', { status: 503, headers: privateHeaders })
  }

  const authorization = request.headers.get('authorization') ?? ''
  const supplied = /^Basic ([A-Za-z0-9+/=]{1,256})$/i.exec(authorization)
  const digest = supplied && createHash('sha256').update(Buffer.from(supplied[1], 'base64')).digest()
  if (!digest || !timingSafeEqual(digest, Buffer.from(expected, 'hex'))) {
    return new Response('请输入游戏的用户名和访问码。', {
      status: 401,
      headers: { ...privateHeaders, 'www-authenticate': 'Basic realm="Grid Frontier", charset="UTF-8"' }
    })
  }

  const response = await handle(request, process.env, true, { quota })
  for (const [name, value] of Object.entries(privateHeaders)) response.headers.set(name, value)
  return response
}

export const config = { path: '/*' }
