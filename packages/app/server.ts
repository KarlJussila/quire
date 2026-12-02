// Local mode: one process serves the sheet, the engine as browser modules, the bundles a character
// names, and the character files in one folder, which it reads and writes. The engine runs in the
// browser; this only reads and writes files.
//
// The characters API: GET /api/characters lists them; POST there adds one and answers with its file name;
// GET, PUT, and DELETE /api/characters/<file> read, save, and delete one.
// GET /api/sources lists every bundle found, from its manifest, for a character to choose its books from.
//
// Usage, from the folder bundles are found from (see engine/scripts/bundles.ts):
//   node quire/packages/app/server.ts [characters-folder] [--port 4173] [--host 127.0.0.1]
// --host sets the address it listens on: this computer's alone by default, or another, such as a private network's,
// to open the sheet from a phone.
// The characters folder defaults to ./characters.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync, renameSync } from 'node:fs'
import { join, resolve, extname, dirname, sep } from 'node:path'
import { createRequire, stripTypeScriptTypes } from 'node:module'
import { gzipSync } from 'node:zlib'
import { readBundle } from '@quire/engine/files'
import type { Bundle, Finding } from '@quire/engine'
import { bundleDir, bundleRoots } from '../engine/scripts/bundles.ts'

const args = process.argv.slice(2)
const portAt = args.indexOf('--port')
const port = portAt < 0 ? 4173 : Number(args[portAt + 1])
const hostAt = args.indexOf('--host')
const host = hostAt < 0 ? '127.0.0.1' : args[hostAt + 1]
const folder = resolve(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port' && args[i - 1] !== '--host') ?? 'characters')
if (!existsSync(folder)) mkdirSync(folder, { recursive: true })

const packages = resolve(import.meta.dirname, '..')
// Browser code is served from these folders only, by their path under packages/.
const served = ['app/src', 'engine/src', 'schema/src', 'render/src']
const typebox = dirname(createRequire(join(packages, 'schema/package.json')).resolve('typebox'))

// Bare imports in the browser: the workspace packages by their source, typebox by its ESM build.
const typeboxExports = JSON.parse(readFileSync(join(typebox, '../package.json'), 'utf8')).exports as Record<string, { import: string }>
const importMap = `<script type="importmap">${JSON.stringify({ imports: {
  '@quire/engine': '/src/engine/src/index.ts',
  '@quire/schema': '/src/schema/src/index.ts',
  '@quire/render': '/src/render/src/index.ts',
  ...Object.fromEntries(Object.entries(typeboxExports).map(([k, v]) => [k === '.' ? 'typebox' : `typebox/${k.slice(2)}`, `/typebox/${v.import.replace(/^\.\/build\//, '')}`])),
} })}</script>`

const types: Record<string, string> = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.ts': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' }

/** Each bundle as read, once per run: reading and checking files is most of what loading takes. */
const bundles = new Map<string, Bundle | Finding[]>()
const bundleOf = (code: string): Bundle | Finding[] => {
  if (!bundles.has(code)) {
    const findings: Finding[] = []
    bundles.set(code, readBundle(bundleDir(code), findings) ?? findings)
  }
  return bundles.get(code)!
}

/** A character file's path, for a name that is only a file name. */
const characterFile = (name: string): string | undefined =>
  /^[\w.-]+$/.test(name) && !name.startsWith('.') ? join(folder, `${name}.json`) : undefined

const send = (req: IncomingMessage, res: ServerResponse, status: number, body: string | Buffer, type = 'text/plain') => {
  const big = body.length > 20_000 && /\bgzip\b/.test(String(req.headers['accept-encoding']))
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', ...big && { 'content-encoding': 'gzip' } })
  res.end(big ? gzipSync(body) : body)
}

/** A file under a root, never above it. */
const inside = (root: string, rest: string): string | undefined => {
  const p = resolve(root, rest)
  return p.startsWith(root + sep) && existsSync(p) && statSync(p).isFile() ? p : undefined
}

const body = (req: IncomingMessage): Promise<string> => new Promise((ok, fail) => {
  const parts: Buffer[] = []
  req.on('data', (c: Buffer) => parts.push(c)).on('end', () => ok(Buffer.concat(parts).toString('utf8'))).on('error', fail)
})

createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = decodeURIComponent(url.pathname)

    if (path === '/') return send(req, res, 200, readFileSync(join(packages, 'app/src/index.html'), 'utf8').replace('<!--importmap-->', importMap), types['.html'])

    // Every bundle a character could use, from its manifest: the Choices tab's sources.
    if (path === '/api/sources') {
      const seen = new Set<string>()
      const list = bundleRoots.flatMap((root) => existsSync(root) ? readdirSync(root) : []).filter((code) => !seen.has(code) && seen.add(code)).flatMap((code) => {
        try {
          const m = JSON.parse(readFileSync(join(bundleDir(code), 'bundle.json'), 'utf8'))
          return [{ id: String(m.id ?? code), name: String(m.name ?? code), ...m.edition && { edition: String(m.edition) }, kind: String(m.kind ?? ''),
            requires: (Array.isArray(m.requires) ? m.requires : []).filter((r: { optional?: unknown }) => !r.optional).map((r: { bundle?: unknown }) => r.bundle).filter((x: unknown): x is string => typeof x === 'string') }]
        } catch { return [] }
      })
      return send(req, res, 200, JSON.stringify(list), types['.json'])
    }

    if (path === '/api/bundles') {
      const codes = (url.searchParams.get('codes') ?? '').split(',').filter(Boolean)
      const read = codes.map((code) => { try { return bundleOf(code) } catch (e) { return [{ severity: 'error', code: 'invalid-manifest', message: (e as Error).message }] } })
      return send(req, res, 200, JSON.stringify({ bundles: read.filter((b) => !Array.isArray(b)), findings: read.filter(Array.isArray).flat() }), types['.json'])
    }

    // A new character gets a file named from its name, with a number added where that name is taken.
    if (path === '/api/characters' && req.method === 'POST') {
      const text = await body(req)
      const stem = String(JSON.parse(text).name ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^\w.-]+/g, '-').replace(/^[-.]+|-+$/g, '') || 'character'
      let file = stem
      for (let n = 2; existsSync(join(folder, `${file}.json`)); n++) file = `${stem}-${n}`
      writeFileSync(join(folder, `${file}.json`), text.endsWith('\n') ? text : `${text}\n`)
      return send(req, res, 201, JSON.stringify({ file }), types['.json'])
    }

    if (path === '/api/characters') {
      const list = readdirSync(folder).filter((f) => f.endsWith('.json') && !f.endsWith('.expected.json')).map((f) => {
        const file = f.slice(0, -5)
        try { return { file, name: JSON.parse(readFileSync(join(folder, f), 'utf8')).name ?? file } } catch { return { file, name: file } }
      }).sort((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file))
      return send(req, res, 200, JSON.stringify(list), types['.json'])
    }

    if (path.startsWith('/api/characters/')) {
      const file = characterFile(path.slice('/api/characters/'.length))
      if (!file) return send(req, res, 400, 'not a character name')
      // A deleted character is moved aside into .deleted, where it can be got back by hand.
      if (req.method === 'DELETE') {
        if (!existsSync(file)) return send(req, res, 404, 'no such character')
        const aside = join(folder, '.deleted')
        mkdirSync(aside, { recursive: true })
        renameSync(file, join(aside, `${path.slice('/api/characters/'.length)}-${Date.now()}.json`))
        return send(req, res, 204, '')
      }
      if (req.method === 'PUT') {
        const text = await body(req)
        JSON.parse(text)
        writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`)
        return send(req, res, 204, '')
      }
      return existsSync(file) ? send(req, res, 200, readFileSync(file), types['.json']) : send(req, res, 404, 'no such character')
    }

    if (path.startsWith('/typebox/')) {
      const file = inside(typebox, path.slice('/typebox/'.length))
      if (file) return send(req, res, 200, readFileSync(file), types['.mjs'])
    }

    if (path.startsWith('/src/')) {
      const rest = path.slice('/src/'.length)
      const file = served.some((s) => rest.startsWith(`${s}/`)) ? inside(packages, rest) : undefined
      if (file) {
        const ext = extname(file)
        const text = readFileSync(file, 'utf8')
        return send(req, res, 200, ext === '.ts' ? stripTypeScriptTypes(text) : text, types[ext] ?? 'application/octet-stream')
      }
    }

    send(req, res, 404, 'not found')
  } catch (e) {
    send(req, res, 500, (e as Error).message)
  }
}).listen(port, host, () => console.log(`Quire: http://${host}:${port}/  (characters in ${folder})`))
