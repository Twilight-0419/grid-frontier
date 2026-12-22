import { mkdir, readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = new URL('../', import.meta.url)
const web = new URL('public/', root)
const entries = await Promise.all((await readdir(web)).map(async name => {
  const contents = await readFile(new URL(name, web))
  const value = JSON.stringify(contents.toString(name.endsWith('.png') ? 'base64' : 'utf8'))
  return `${JSON.stringify('/' + name)}: ${value}`
}))
const out = new URL('dist/server/', root)

await mkdir(out, { recursive: true })
await mkdir(new URL('dist/netlify/', root), { recursive: true })
await build({
  absWorkingDir: fileURLToPath(root), bundle: true, platform: 'browser', target: 'es2022',
  conditions: ['worker', 'browser'], format: 'esm', outfile: fileURLToPath(new URL('index.js', out)),
  stdin: {
    resolveDir: fileURLToPath(root),
    contents: `import { createHandler } from './server/handler.mjs';
const files = {${entries.join(',\n')}};
const handle = createHandler(path => {
  if (!Object.hasOwn(files, path)) return;
  const asset = files[path];
  if (!path.endsWith('.png') || typeof asset !== 'string') return asset;
  const binary = atob(asset);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  files[path] = bytes;
  return bytes;
});
export default { fetch(request, env) { return handle(request, env, true); } };`
  }
})
