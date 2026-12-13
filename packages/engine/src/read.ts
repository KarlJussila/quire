// Reads a saved character: checks it against its schema, then that what it names is in the loaded
// content (design/model/character.md, "What the engine does with it"). Each problem says where it is, in
// the document and in words, so a player can find it and an app can point to it.

import { check, CHARACTER_FORMAT } from '@quire/schema'
import { resolve, type Catalog } from './load.ts'
import type { Character } from './character.ts'
import { scoreMethods, scoreProblems } from './scores.ts'

type O = Record<string, unknown>

export interface CharacterProblem {
  /** Where in the saved document, as a JSON Pointer: `/classes/class:wizard/1/hp`. */
  path: string
  /** The same place in words: "Wizard level 2, hp". */
  where: string
  message: string
}

const plain = (v: unknown): v is O => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const untagged = (id: string) => id.replace(/@\d{4}$/, '')

/** How a character saved in an older format becomes the next one: the step at index n takes format n + 1 to n + 2.
 *  A change to the saved shape raises CHARACTER_FORMAT and adds its step here. */
const upgrades: ((c: O) => O)[] = [
  // 1 to 2: each pool's saved state in one `pools` map, on the character and on an item: `spent` counts become
  // `{spent}`, what an item `holds` becomes `{stored}`, and an item marked `attuned` is stored in the attunement pool.
  (c) => {
    const pools: O = {}
    for (const [k, n] of Object.entries(plain(c.spent) ? c.spent : {})) pools[k] = { spent: n }
    const attuned: string[] = []
    const entry = (e: O) => {
      const own: O = {}
      for (const [k, n] of Object.entries(plain(e.spent) ? e.spent : {})) own[k] = { spent: n }
      for (const [k, held] of Object.entries(plain(e.holds) ? e.holds : {})) own[k] = { ...own[k] as O | undefined, stored: held }
      if (e.attuned === true && typeof e.item === 'string' && !attuned.includes(e.item)) attuned.push(e.item)
      delete e.spent; delete e.holds; delete e.attuned
      if (Object.keys(own).length) e.pools = own
      if (Array.isArray(e.contents)) e.contents.forEach((x) => plain(x) && entry(x))
    }
    if (Array.isArray(c.inventory)) c.inventory.forEach((x) => plain(x) && entry(x))
    if (attuned.length) pools.attunement = { stored: attuned }
    delete c.spent
    if (Object.keys(pools).length) c.pools = pools
    return { ...c, format: 2 }
  },
]
if (upgrades.length !== CHARACTER_FORMAT - 1) throw new Error(`format ${CHARACTER_FORMAT} needs ${CHARACTER_FORMAT - 1} upgrade steps, and there are ${upgrades.length}`)

/** A saved character, if it is one, and what is wrong with it. One that fails its schema isn't worked out. One in
 *  an older format is brought up to the current one first, and `upgradedFrom` says which it was, so it can be saved again. */
export function readCharacter(catalog: Catalog, saved: unknown): { character?: Character; problems: CharacterProblem[]; upgradedFrom?: number } {
  const format = plain(saved) ? saved.format : undefined
  if (typeof format === 'number' && format > CHARACTER_FORMAT)
    return { problems: [{ path: '/format', where: 'the character, format', message: `is ${format}, from a newer Quire than this one, which reads up to ${CHARACTER_FORMAT}` }] }
  const old = typeof format === 'number' && Number.isInteger(format) && format >= 1 && format < CHARACTER_FORMAT ? format : undefined
  const value = old ? upgrades.slice(old - 1).reduce((c, step) => step(c), structuredClone(saved) as O) : saved
  const result = readCurrent(catalog, value)
  return old ? { ...result, upgradedFrom: old } : result
}

function readCurrent(catalog: Catalog, value: unknown): { character?: Character; problems: CharacterProblem[] } {
  const named = (id: string) => (resolve(catalog, id)?.entity.name as string | undefined) ?? id
  const where = (path: string) => placeWords(path.split('/').slice(1), value, named)
  const problems: CharacterProblem[] = check('Character', value).map((p) => ({ ...p, where: where(p.path) }))
  if (problems.length) return { problems }
  const c = value as Character
  const problem = (path: (string | number)[], message: string) => {
    const p = path.map((x) => `/${String(x).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')
    problems.push({ path: p, where: where(p), message })
  }
  /** An id the character names, of the kind its field takes: one the loaded bundles don't have is reported. */
  const known = (id: string, path: (string | number)[]) => {
    if (!resolve(catalog, id)) problem(path, `${id} isn't in the loaded bundles`)
  }

  ;(c.bundles as string[]).forEach((b, i) => { if (!catalog.bundles.has(b)) problem(['bundles', i], `the bundle "${b}" isn't loaded`) })
  // A score for every ability, and only for abilities there are. One a player sets by hand (a homebrew Resolve) may be left out.
  const scores = c.abilities as Record<string, number>
  for (const id of Object.keys(scores)) known(id, ['abilities', id])
  for (const { entity } of catalog.entries.values()) {
    if (!entity.id.startsWith('ability:') || entity.changedBy === 'manual' || resolve(catalog, untagged(entity.id))?.entity !== entity) continue
    if (!Object.keys(scores).some((k) => resolve(catalog, k)?.entity === entity)) problem(['abilities'], `has no score for ${entity.name}`)
  }
  // Scores made by a method are checked against it; those set by hand aren't.
  if (typeof c.scoreMethod === 'string') {
    const method = scoreMethods(catalog, c).find((m) => m.key === c.scoreMethod)
    const made = Object.entries(scores).filter(([id]) => resolve(catalog, id)?.entity.changedBy !== 'manual').map(([, n]) => n)
    if (!method) problem(['scoreMethod'], `no loaded rule gives the method "${c.scoreMethod}"`)
    else for (const message of scoreProblems(method, made)) problem(['abilities'], message)
  }
  if (plain(c.species)) known(c.species.species as string, ['species', 'species'])
  if (plain(c.background)) known(c.background.background as string, ['background', 'background'])
  const classes = Object.keys(c.classes)
  for (const id of classes) {
    known(id, ['classes', id])
    if (!c.classes[id].length) problem(['classes', id], 'has no levels')
    // A level's hit points are what its Hit Die gave, so no more than the die's sides.
    const die = resolve(catalog, resolve(catalog, id)?.entity.hitDie as string ?? '')?.entity
    const sides = die?.sides
    if (typeof sides === 'number') c.classes[id].forEach((level, i) => {
      if (typeof level.hp === 'number' && level.hp > sides) problem(['classes', id, i, 'hp'], `${level.hp} is more than a ${die!.name ?? `d${sides}`} gives`)
    })
  }
  if (c.firstClass !== undefined && !classes.some((id) => resolve(catalog, id)?.entity === resolve(catalog, c.firstClass as string)?.entity))
    problem(['firstClass'], `${c.firstClass} isn't one of the classes the character has levels in`)
  if (c.firstClass === undefined && classes.length > 1) problem([], "has levels in several classes, and doesn't say which it took first (firstClass)")
  for (const id of Object.keys((c.rules as O | undefined) ?? {})) known(id, ['rules', id])
  for (const id of Object.keys((c.currency as O | undefined) ?? {})) known(id, ['currency', id])
  ;((c.states as O[] | undefined) ?? []).forEach((s, i) => known(s.state as string, ['states', i, 'state']))
  // What a pool stores, the character's or an item's: the items attuned, a spellbook's spells.
  const stored = (place: O, at: (string | number)[]) => {
    for (const [pool, saved] of Object.entries(plain(place.pools) ? place.pools : {}))
      list(plain(saved) ? saved.stored : undefined).forEach((h, j) => { const id = plain(h) ? h.id : h; if (typeof id === 'string') known(id, [...at, 'pools', pool, 'stored', j]) })
  }
  stored(c, [])
  const items = (entries: O[], at: (string | number)[]) => entries.forEach((entry, i) => {
    if (typeof entry.item === 'string') known(entry.item, [...at, i, 'item'])
    else if (typeof entry.name !== 'string') problem([...at, i], 'names no item')
    stored(entry, [...at, i])
    if (Array.isArray(entry.contents)) items(entry.contents as O[], [...at, i, 'contents'])
  })
  items((c.inventory as O[] | undefined) ?? [], ['inventory'])
  return { character: c, problems }
}

/** A place in the document in words: the class level, item, or state it is in, then the fields below it. */
function placeWords(segs: string[], doc: unknown, named: (id: string) => string): string {
  const s = segs.map((x) => x.replace(/~1/g, '/').replace(/~0/g, '~'))
  const at = (path: string[]) => path.reduce<unknown>((v, k) => (Array.isArray(v) ? v[Number(k)] : plain(v) ? v[k] : undefined), doc)
  let head: string
  let rest: string[]
  if (s[0] === 'classes' && s[1] !== undefined) {
    head = s[2] === undefined ? named(s[1]) : `${named(s[1])} level ${Number(s[2]) + 1}`
    rest = s.slice(3)
  } else if ((s[0] === 'inventory' || s[0] === 'states') && s[1] !== undefined) {
    // An item inside another is named with what holds it: "Backpack, Rope".
    const names: string[] = []
    let i = 0
    let path: string[] = [s[0]]
    for (;;) {
      path = [...path, s[i + 1]]
      const entry = at(path)
      const id = plain(entry) ? (entry.item ?? entry.state) : undefined
      names.push(typeof id === 'string' && named(id) !== id ? named(id) : plain(entry) && typeof entry.name === 'string' ? entry.name : `${s[0] === 'states' ? 'state' : 'item'} ${Number(s[i + 1]) + 1}`)
      i += 2
      if (s[i] !== 'contents' || s[i + 1] === undefined) break
      path = [...path, 'contents']
    }
    head = names.join(', ')
    rest = s.slice(i)
    if (rest.length === 1 && (rest[0] === 'item' || rest[0] === 'state')) rest = []
  } else if (s[0] === 'species' || s[0] === 'background') {
    head = `the ${s[0]}`
    rest = s[1] === s[0] ? s.slice(2) : s.slice(1)
  } else {
    head = 'the character'
    rest = s
  }
  // A pick is named by what offers it: "Wizard level 1, Spellcasting: cantrips".
  const chosen = rest.indexOf('chosen')
  if (chosen >= 0 && rest[chosen + 1] !== undefined) {
    const picks = [rest[chosen + 1] && named(rest[chosen + 1]), ...rest.slice(chosen + 2)].filter(Boolean)
    return [head, ...counted(rest.slice(0, chosen)), picks.join(': ')].join(', ')
  }
  return [head, ...counted(rest)].join(', ')
}

/** Fields with a list's index counted from one: "bundles 3". */
const counted = (segs: string[]): string[] => segs.reduce<string[]>((out, x) => {
  if (/^\d+$/.test(x) && out.length) out[out.length - 1] += ` ${Number(x) + 1}`
  else out.push(x)
  return out
}, [])
