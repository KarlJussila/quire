import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('characters are listed, added under a file name from their name, saved, and deleted aside', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'quire-characters-'))
  const port = 4300 + Math.floor(Math.random() * 600)
  const server = spawn(process.execPath, [join(import.meta.dirname, '../server.ts'), folder, '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] })
  t.after(() => server.kill())
  await new Promise((ok) => server.stdout!.once('data', ok))
  const api = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}/api/characters${path}`, init)
  const add = async (name: string) => (await (await api('', { method: 'POST', body: JSON.stringify({ name }) })).json()).file
  assert.equal(await add('Hilde Stonebrow'), 'hilde-stonebrow')
  assert.equal(await add('Hilde Stonebrow'), 'hilde-stonebrow-2')
  assert.equal(await add('Ýrsa'), 'yrsa')
  assert.deepEqual((await (await api('')).json()).map((c: { file: string }) => c.file), ['hilde-stonebrow', 'hilde-stonebrow-2', 'yrsa'])
  assert.equal((await api('/hilde-stonebrow-2', { method: 'DELETE' })).status, 204)
  assert.ok(!existsSync(join(folder, 'hilde-stonebrow-2.json')))
  assert.equal(readdirSync(join(folder, '.deleted')).length, 1)
  assert.equal((await api('/hilde-stonebrow-2')).status, 404)
})
