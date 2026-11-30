// Builds a character from nothing, level by level, by reading the choices the engine offers and writing picks.
// It knows nothing of the content: it takes the first options that can be picked, and the fixed hit points.
// Usage: node scripts/build.ts <bundles,…> <species> <background> <class> <levels>
// Prints the saved character, and any choice it couldn't settle.

import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { load } from '../src/files.ts'
import { resolve, workOut, type Catalog, type Character, type Choice, type WorkedOut } from '../src/index.ts'
import { addItem, addLevel, answer } from '../src/edit.ts'
import { bundleDir } from './bundles.ts'

const untagged = (id: string) => id.replace(/@\d{4}$/, '')
const same = (a: string | number, b: string | number) => untagged(String(a)) === untagged(String(b))

/** The picks a choice should have: those it has that can stay, then the first options that can be picked, up to its count. */
export function fill(c: Choice): Choice['picked'] {
  const had = c.picked === undefined ? [] : typeof c.picked === 'object' && !Array.isArray(c.picked)
    ? Object.entries(c.picked).flatMap(([k, n]) => Array<string>(n).fill(k)) : [c.picked].flat()
  const ok = c.options.filter((o) => o.ok).map((o) => o.id ?? o.name)
  const want = c.count?.atLeast ?? c.count?.atMost ?? 1
  const most = c.count?.atMost ?? Math.max(want, had.length)
  const keep = had.filter((p) => ok.some((o) => same(o, p))).slice(0, most)
  for (const o of ok) if (keep.length < want && !keep.some((p) => same(o, p))) keep.push(o)
  if (!keep.length) return undefined
  return keep.length === 1 && want <= 1 ? keep[0] : keep
}

/** Answers the open choices the character has a place for, one at a time, since one pick can change what another
 *  may be, until none is left or no answer changes anything. */
export function settle(catalog: Catalog, character: Character): { character: Character; out: WorkedOut; stuck: Choice[] } {
  let out = workOut(catalog, character)
  for (let round = 0; round < 200; round++) {
    // A choice kept in an item the character doesn't carry gets the item first: the Wizard's spellbook.
    const needs = out.choices().find((c) => !c.at && c.needs && c.problems.length)?.needs
    if (needs) { character = addItem(character, { item: needs }); out = workOut(catalog, character); continue }
    const open = out.choices().filter((c) => c.at && c.problems.length)
    const next = open.map((c) => ({ c, picks: fill(c) })).find(({ c, picks }) => JSON.stringify(picks) !== JSON.stringify(c.picked))
    if (!next) return { character, out, stuck: open }
    character = answer(character, next.c, next.picks)
    out = workOut(catalog, character)
  }
  return { character, out, stuck: out.choices().filter((c) => c.problems.length) }
}

/** A character of one class built to a level: the scores 15, 14, 13, 12, 10, and 8 in the order the abilities are loaded. */
export function build(catalog: Catalog, bundles: string[], species: string, background: string, cls: string, levels: number) {
  const scores = [15, 14, 13, 12, 10, 8]
  const abilities = [...catalog.entries.values()].map((e) => e.entity).filter((e) => e.id.startsWith('ability:') && !e.optional && e.changedBy !== 'manual')
  let character: Character = {
    format: 1, id: randomUUID(), name: 'Built', bundles,
    abilities: Object.fromEntries(abilities.map((a, i) => [a.id, scores[i] ?? 10])),
    species: { species }, background: { background }, classes: {}, hp: { current: 0 },
  }
  const die = resolve(catalog, resolve(catalog, cls)?.entity.hitDie as string)?.entity.sides as number | undefined
  if (!die) throw new Error(`${cls} has no Hit Die the bundles define`)
  let result = settle(catalog, character)
  for (let level = 1; level <= levels; level++) {
    character = addLevel(result.character, cls, level === 1 ? die : die / 2 + 1)
    result = settle(catalog, character)
  }
  return result
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [codes, species, background, cls, levels] = process.argv.slice(2)
  const bundles = codes.split(',')
  const { character, out, stuck } = build(load(bundles.map(bundleDir)), bundles, species, background, cls, Number(levels))
  console.log(JSON.stringify(character, null, 2))
  for (const c of stuck) console.error(`stuck: ${c.id} "${c.name}": ${c.problems.join('; ')}`)
  for (const p of out.picks) console.error(`problem: ${p.id} ${p.message}`)
}
