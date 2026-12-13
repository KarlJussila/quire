// Changes to a saved character, each a plain edit that returns a new character. The engine then works the
// character out again (design/model/character.md). These are building a character and correcting one: nothing here
// happens in play, so no rule answers them. What happens in play (damage, a state, putting an item on) is play.ts.

import { workOut, savedPool, storedTake, type Character, type Choice } from './character.ts'
import { resolve, type Catalog } from './load.ts'
import { CHARACTER_FORMAT } from '@quire/schema'
import type { Roller } from './play.ts'

type O = Record<string, unknown>
type Picked = NonNullable<Choice['picked']>

const copy = (c: Character): Character => structuredClone(c)

/** Writes a pool's saved state in a place (the character, or an item it carries): `spent`, `stored`, or both. One
 *  spent from nothing and storing nothing is left out, unless `keepZero` (a pool that starts less than full, whose 0
 *  spent says it was filled). */
export function setPoolState(place: O, key: string, change: { spent?: number; stored?: unknown[] }, keepZero = false) {
  const now = { ...savedPool(place, key), ...change }
  if (now.spent === 0 && !keepZero) delete now.spent
  if (now.spent === undefined) delete now.spent
  if (!now.stored?.length) delete now.stored
  const pools = { ...(place.pools as O | undefined) }
  if (Object.keys(now).length) pools[key] = now
  else delete pools[key]
  if (Object.keys(pools).length) place.pools = pools
  else delete place.pools
}

/** The place in the saved character a path names: the character itself, its species or background, a class level, a state, an item. */
const placeAt = (c: Character, path: (string | number)[]): O => {
  let at: unknown = c
  for (const seg of path) at = Array.isArray(at) ? at[Number(seg)] : (at as O | undefined)?.[seg]
  if (at === null || typeof at !== 'object') throw new Error(`the character has nothing at ${path.join('.')}`)
  return at as O
}

/** Answers a choice, or clears its answer with `undefined`. A choice the giver answered has nowhere to store one,
 *  nor one kept in an item the character doesn't carry (`choice.needs`, added with `addItem`). */
export function answer(c: Character, choice: Pick<Choice, 'at' | 'key' | 'needs'>, picked: Picked | undefined): Character {
  if (!choice.at) throw new Error(choice.needs ? `"${choice.key}" is kept in ${choice.needs}, which the character doesn't carry`
    : `"${choice.key}" was answered by what gave it, and has no pick of its own`)
  const out = copy(c)
  const place = placeAt(out, choice.at.place)
  // What an item's pool stores is a list of ids, kept in the item: a spellbook's spells.
  if ('pool' in choice.at) {
    setPoolState(place, choice.at.pool, { stored: picked === undefined ? undefined : idsIn(picked) })
    return out
  }
  const chosen = (place.chosen ??= {}) as Record<string, Record<string, Picked>>
  const mine = (chosen[choice.at.holder] ??= {})
  const before = idsIn(mine[choice.key])
  if (picked === undefined) delete mine[choice.key]
  else mine[choice.key] = picked
  if (!Object.keys(mine).length) delete chosen[choice.at.holder]
  // An entity no longer picked takes its own picks with it, and theirs, unless something else there still picks it.
  const drop = (ids: string[]) => {
    for (const id of ids) {
      if (!chosen[id] || Object.values(chosen).some((picks) => Object.values(picks).some((p) => idsIn(p).includes(id)))) continue
      const inner = Object.values(chosen[id]).flatMap(idsIn)
      delete chosen[id]
      drop(inner)
    }
  }
  drop(before.filter((id) => !idsIn(picked).includes(id)))
  if (!Object.keys(chosen).length) delete place.chosen
  return out
}

/** The ids a pick names. */
const idsIn = (p: Picked | undefined): string[] => p === undefined ? []
  : typeof p === 'object' && !Array.isArray(p) ? Object.keys(p) : [p].flat().filter((x): x is string => typeof x === 'string')

/** A new character built with `bundles`: no species, background, or class yet, and a 10 in each ability the loaded rules have. */
export function newCharacter(catalog: Catalog, name: string, bundles: string[]): Character {
  const abilities: Record<string, number> = {}
  for (const { entity } of catalog.entries.values()) if (entity.id.startsWith('ability:')) abilities[entity.id.replace(/@\d{4}$/, '')] = 10
  return { format: CHARACTER_FORMAT, id: crypto.randomUUID(), name, bundles, abilities, classes: {}, hp: { current: 0 } } as Character
}

/** Sets the species or background, or clears it with `undefined`. The picks made for the one before go with it. */
export function setOrigin(c: Character, what: 'species' | 'background', id: string | undefined): Character {
  const out = copy(c)
  if (id === undefined) delete out[what]
  else if ((out[what] as O | undefined)?.[what] !== id) (out as O)[what] = { [what]: id }
  return out
}

/** Adds a level in a class, with the hit points its Hit Die gave. A character's first level makes it the first class. */
export function addLevel(c: Character, cls: string, hp: number): Character {
  const out = copy(c)
  const total = Object.values(out.classes).reduce((n, levels) => n + levels.length, 0)
  if (total === 0) out.firstClass = cls
  ;(out.classes[cls] ??= []).push({ hp })
  return out
}

/** The hit points a new level in a class gives: its Hit Die's most at the character's first level; after that, the
 *  die rolled with `roll`, or its fixed value without. */
export function levelHp(catalog: Catalog, c: Character, cls: string, roll?: Roller): number {
  const die = resolve(catalog, resolve(catalog, cls)?.entity.hitDie as string ?? '')?.entity
  const sides = die?.sides
  if (typeof sides !== 'number') throw new Error(`${cls} has no Hit Die the loaded bundles define`)
  if (!Object.values(c.classes).some((levels) => levels.length)) return sides
  return roll ? roll(`1d${sides}`) : typeof die!.fixed === 'number' ? die!.fixed : Math.floor(sides / 2) + 1
}

/** Removes a class's last level, with the picks made there. */
export function removeLevel(c: Character, cls: string): Character {
  const out = copy(c)
  const levels = out.classes[cls]
  if (!levels?.length) throw new Error(`the character has no level in ${cls}`)
  levels.pop()
  if (!levels.length) {
    delete out.classes[cls]
    if (out.firstClass === cls) delete out.firstClass
  }
  return out
}

/** Adds an item to the inventory, as carried. */
export function addItem(c: Character, entry: ({ item: string } | { name: string }) & O): Character {
  const out = copy(c)
  ;((out.inventory ??= []) as O[]).push(structuredClone(entry))
  return out
}

/** Changes an inventory entry (how many, its picks), or removes it with `undefined`. Putting it on or away, and
 *  attuning to it, are play's (`carry`, `attune`). */
export function changeItem(c: Character, index: number, change: O | undefined): Character {
  const out = copy(c)
  const inventory = (out.inventory ?? []) as O[]
  if (!inventory[index]) throw new Error(`the inventory has no entry ${index}`)
  if (change === undefined) inventory.splice(index, 1)
  else for (const [k, v] of Object.entries(change)) { if (v === undefined) delete inventory[index][k]; else inventory[index][k] = v }
  return out
}

/** Gives the character a lasting state the table granted, a Blessing or a Charm, or takes it away: part of building
 *  the character, so nothing answers it as it would a state put on in play. */
export function setLasting(c: Character, state: string, on: boolean): Character {
  const out = copy(c)
  const states = (out.states ?? []).filter((s) => s.state !== state)
  if (on) states.push({ state })
  if (states.length) out.states = states
  else delete out.states
  return out
}

/** A build edit that raises the hit point maximum raises the hit points left with it, as gaining a level does, and
 *  one that lowers it keeps them within it. */
export function keepHp(catalog: Catalog, before: Character, after: Character): Character {
  const maxOf = (x: Character) => { const m = workOut(catalog, x).read('hp.max'); return typeof m === 'number' ? m : 0 }
  const was = maxOf(before), now = maxOf(after)
  const out = copy(after)
  const hp = (out.hp ?? { current: 0 }) as { current: number; temp?: number }
  if (now > was) out.hp = { ...hp, current: hp.current + now - was }
  else if (hp.current > now) out.hp = { ...hp, current: now }
  return out
}

/** Corrects a pool the player says is wrong to `current` left, up to its maximum (or what it has past it). A
 *  correction, not a use: nothing is spent or recovered, so nothing answers it. */
export function correctPool(catalog: Catalog, c: Character, key: string, current: number): Character {
  const p = workOut(catalog, c).pools().find((x) => x.key === key)
  if (!p || typeof p.max !== 'number') throw new Error(`the character has no pool ${key} with a maximum`)
  const out = copy(c)
  const used = p.max - Math.max(0, Math.min(Math.max(p.max, Number(p.current)), current))
  setPoolState(out, key, { spent: used - storedTake(out, key) }, p.start !== undefined)
  return out
}

/** Corrects the temporary hit points the player says the character has. Gaining them is play (`tempHp`, which keeps
 *  the higher); this sets them lower, or clears them. */
export function correctTempHp(c: Character, temp: number): Character {
  const out = copy(c)
  const hp = (out.hp ?? { current: 0 }) as { current: number; temp?: number }
  out.hp = { current: hp.current, ...temp > 0 && { temp } }
  return out
}

/** Sets the hit points a class level gave: the `i`th level taken in `cls`, rolled or taken as the average. */
export function setLevelHp(c: Character, cls: string, i: number, hp: number): Character {
  const out = copy(c)
  const level = out.classes[cls]?.[i]
  if (!level) throw new Error(`the character has no level ${i + 1} in ${cls}`)
  level.hp = hp
  return out
}

/** Leaves out what pools the table keeps track of and the saved character doesn't: what a turn's action spent. */
export function unsaved(c: Character, keys: string[]): Character {
  const out = copy(c)
  for (const k of keys) setPoolState(out, k, { spent: undefined })
  return out
}
