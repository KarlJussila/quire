// Reading bundles from disk: steps 1 and 2 of loading (load.ts), and a catalog
// from bundle directories. The only part of the engine that needs Node; a
// browser gets bundles already read and calls `assemble`.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { check } from '@quire/schema'
import { assemble, entityProblem, unreadOf, type Bundle, type Catalog, type Entity, type Finding, type LoadOptions, type Manifest } from './load.ts'

const jsonFiles = (dir: string): string[] =>
  !existsSync(dir) ? [] : readdirSync(dir).sort().flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? jsonFiles(p) : p.endsWith('.json') ? [p] : []
  })

/** A file's JSON. A file in a bundle is named by its path in the bundle (`dir`). */
function readJson(file: string, findings: Finding[], bundle?: string, dir?: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    findings.push({ severity: 'error', code: 'invalid-json', bundle, file: dir ? relative(dir, file) : file, message: (e as Error).message })
    return undefined
  }
}

/** Step 1 and 2: read one bundle directory, keeping only valid entities. */
export function readBundle(dir: string, findings: Finding[]): Bundle | undefined {
  const manifest = readJson(join(dir, 'bundle.json'), findings) as Manifest | undefined
  if (!manifest) return undefined
  const manifestProblems = check('Manifest', manifest)
  if (manifestProblems.length) {
    findings.push({ severity: 'error', code: 'invalid-manifest', file: join(dir, 'bundle.json'),
      message: manifestProblems.map((p) => `${p.path} ${p.message}`).join('; ') })
    return undefined
  }
  const start = findings.length
  const bundle: Bundle = { dir, manifest, entities: [], patches: [], findings: [] }
  const seen = new Set<string>()
  for (const file of jsonFiles(join(dir, 'entities'))) {
    const data = readJson(file, findings, manifest.id, dir)
    if (data === undefined) continue
    for (const entity of (Array.isArray(data) ? data : [data]) as Entity[]) {
      const problem = entityProblem(entity)
      if (problem) {
        findings.push({ severity: 'error', code: 'invalid-entity', bundle: manifest.id, file: relative(dir, file), id: entity?.id, message: problem })
        continue
      }
      if (seen.has(entity.id)) {
        findings.push({ severity: 'error', code: 'duplicate-id', bundle: manifest.id, file: relative(dir, file),
          id: entity.id, message: 'the same id appears twice in one bundle' })
        continue
      }
      seen.add(entity.id)
      bundle.entities.push({ file: relative(dir, file), entity })
    }
  }
  for (const file of jsonFiles(join(dir, 'patches'))) {
    const data = readJson(file, findings, manifest.id, dir)
    if (data === undefined) continue
    const problems = check('Patch', data)
    if (problems.length) {
      findings.push({ severity: 'error', code: 'invalid-patch-file', bundle: manifest.id, file: relative(dir, file),
        message: problems.slice(0, 5).map((p) => `${p.path || '/'} ${p.message}`).join('; ') })
      continue
    }
    bundle.patches.push({ file: relative(dir, file), data: data as Bundle['patches'][number]['data'] })
  }
  bundle.findings = findings.slice(start)
  return bundle
}

/** Loads bundle directories, in the given order, into one catalog. */
export function load(dirs: string[], options: LoadOptions = {}): Catalog {
  const unread: Finding[] = []
  const bundles: Bundle[] = []
  for (const dir of dirs) {
    const findings: Finding[] = []
    const b = readBundle(dir, findings)
    if (b) bundles.push(b)
    else unread.push(...findings)
  }
  return assemble(bundles, options, unread)
}

// An author's edit changes one bundle, and reading and checking files is most of the time a load
// takes, so a catalog is rebuilt from the bundles it already read with only the changed one new.
// The edition in use stays the catalog's.

/** The catalog with one bundle directory read again (or added, if it isn't loaded), the rest as they were read. */
export function reload(catalog: Catalog, dir: string): Catalog {
  const findings: Finding[] = []
  const fresh = readBundle(dir, findings)
  const rest = [...catalog.bundles.values()].filter((b) => b.dir !== dir && b.manifest.id !== fresh?.manifest.id)
  const at = [...catalog.bundles.values()].findIndex((b) => b.dir === dir)
  const bundles = !fresh ? rest : at < 0 ? [...rest, fresh] : [...rest.slice(0, at), fresh, ...rest.slice(at)]
  return assemble(bundles, { prefer: catalog.prefer }, [...unreadOf(catalog).filter((f) => !f.file?.startsWith(dir)), ...(fresh ? [] : findings)])
}

