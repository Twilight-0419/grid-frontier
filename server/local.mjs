import { createServer } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { createHandler } from './handler.mjs'

const assetsPath = new URL('../public/', import.meta.url)
const assets = new Set(await readdir(assetsPath))
const handler = createHandler(path => assets.has(path.slice(1)) ? readFile(new URL('.' + path, assetsPath)) : undefined)
const port = Number(process.env.PORT || 4173)
const origin = 'http://127.0.0.1:' + port

createServer(async (incoming, outgoing) => {
  const controller = new AbortController()
  outgoing.on('close', () => controller.abort())
  try {
    const hasBody = incoming.method !== 'GET' && incoming.method !== 'HEAD'
    const url = new URL(origin)
    const host = incoming.headers.host
    if (host === 'localhost:' + port || host === '127.0.0.1:' + port) url.host = host
    const response = await handler(new Request(url.origin + incoming.url, {
      method: incoming.method,
      headers: incoming.headers,
      body: hasBody ? Readable.toWeb(incoming) : undefined,
      duplex: 'half',
      signal: controller.signal
    }), process.env)
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing)
    else outgoing.end()
  } catch {
    if (!outgoing.headersSent) outgoing.writeHead(500)
    outgoing.end('服务暂时不可用')
  }
}).listen(port, '127.0.0.1', () => console.log('方格战线 · ' + origin))
