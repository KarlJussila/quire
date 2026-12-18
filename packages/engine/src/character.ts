// Working out a character (design/model/character.md): from the saved file and the loaded
// content, which entities it has gained, and what each of its fields comes to once every
// `change` effect has applied.
//
// The engine knows no content. It counts class levels, finds what the character gained by
// following `features`, `levels`, and the picks, and applies whatever those entities and the
// loaded rules say. Whatever it can't evaluate yet is not guessed at: the effect is left out
// and listed in `unevaluated`, so the list shows what the engine has still to learn.

import { resolve, matches, editionOf, refTo, preferring, type Catalog, type Entity, type Edition } from './load.ts'
import { vocabularyKinds, kindOf } from './refs.ts'
import { fitsPattern, applyPatch, patchTouches, patchAt, isBounds, within } from './patch.ts'
import { withRules } from './rules.ts'
import { eventTests } from './moments.ts'
import { BOUNDS, PATH_ROOTS } from '@quire/schema'

type O = Record<string, unknown>
const plain = (v: unknown): v is O => !!v && typeof v === 'object' && !Array.isArray(v)
const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])

/** What a choice was answered with (packages/schema/src/character.ts, Pick). */
type Picked = string | number | (string | number)[] | Record<string, number>
type Picks = Record<string, Record<string, Picked>>
interface Place { chosen?: Picks }


/** The faces of a die that bounds take in, in words: {lessThan: 2} is "a 1", {atMost: 3} "a die of 3 or lower", none
 *  "any die". Faces are counted up to a d20's. */
export function facesSaid(bounds: Record<string, unknown>): string {
  const numbers = Object.fromEntries(BOUNDS.filter((b) => typeof bounds[b] === 'number').map((b) => [b, bounds[b]]))
  const faces = Array.from({ length: 20 }, (_, k) => k + 1).filter((f) => within(f, numbers))
  return faces.length === 20 ? 'any die' : faces.length <= 2 ? `a ${faces.join(' or ')}` : faces[0] === 1 ? `a die of ${faces.at(-1)} or lower`
    : faces.at(-1) === 20 ? `a die of ${faces[0]} or higher` : `a die from ${faces[0]} to ${faces.at(-1)}`
}

/** A die-mod in words, for the note a roll carries: Luck's `reroll: {lessThan: 2, mustUse: true}` is "reroll a 1, using
 *  the new roll". The faces rerolled are bounds, as any number compared is. */
function diceSaid(how: Record<string, unknown>): string {
  const parts: string[] = []
  const r = how.reroll as Record<string, unknown> | undefined
  if (r) parts.push(`reroll ${facesSaid(r)}${r.mustUse ? ', using the new roll' : ''}`)
  if (how.maximize) parts.push('the dice count as their highest')
  if (how.extraDie) parts.push('roll one more die')
  if (typeof how.times === 'number') parts.push(`roll each die ${how.times} times and add them`)
  return parts.join('; ') || 'changes the dice'
}

export interface Character extends O, Place {
  abilities: Record<string, number>
  species?: { species: string } & Place
  background?: { background: string } & Place
  firstClass?: string
  classes: Record<string, ({ hp: 'max' | number } & Place)[]>
  states?: ({ state: string; level?: number } & Place)[]
}

export interface Gained {
  id: string
  /** What gave it: the species, the class and level, the feature that offered it. */
  from: string
  entity: Entity
  picks: Record<string, Picked>
  /** For an item, and for a rule applied to one: the item as the character carries it, and the item itself (`this`). */
  carried?: O
  item?: Entity
  /** Where in the saved character its picks are stored: the species, a class level, an item carried. */
  place?: Place
  /** How many times one choice picked it, where it can be taken more than once: its own choices are asked that many times. */
  times?: number
  /** For a feature gained from a class's or subclass's levels: that class, whose level a class-level table reads.
   *  For a spell: the class it is cast as. */
  class?: string
  /** For a spell: the spellcasting ability it is cast with, and the slot level it is cast at (its own level on the sheet). */
  ability?: string
  slot?: number
  /** For a spell: how the character has it (prepared, known, innate). */
  how?: string
  /** While a rule is being worked out: the roll it is tested against, and the key a `$at` over a kind is at. */
  event?: O
  at?: string
  /** The entry of a map a `$where: true` change is at, by its path: its own fields read in braces. */
  entry?: string
}

export interface Note { id: string; message: string }

/** A choice the character is offered, with what is picked and what is wrong with it. */
export interface Choice {
  /** The entity that offers it, and what gave that entity. */
  id: string
  from: string
  key: string
  name: string
  /** Where its answer is stored in the saved character: `at` is the path to the place, and the answer is that
   *  place's `chosen[holder][key]`, or for what a carried item's pool stores, its `pools[pool].stored`: a spellbook's
   *  spells. Absent where the giver made the pick (a feat granted with its choice made), or where the item isn't carried. */
  at?: { place: (string | number)[]; holder: string } | { place: (string | number)[]; pool: string }
  /** The item the answer is kept in, where the character doesn't carry it. */
  needs?: string
  /** How many to pick, where the engine can work it out. */
  count?: { atLeast?: number; atMost?: number }
  /** How many times one option may be picked, where it is more than once. */
  each?: number
  optional: boolean
  /** Each candidate: an entity by id, or a plain label. `ok` is false where picking it now would be a problem
   *  (the choice's own condition, or what the option requires). `repeatable` where it may be picked more than once
   *  in this choice, each time with picks of its own (an infusion learned again for another item). */
  options: { id?: string; name: string; ok: boolean; repeatable?: true }[]
  picked?: Picked
  problems: string[]
}
/** A rule that holds only at times: what it does, and the effect, whose `when` says when. */
export interface Conditional extends Note { effect: O }

/** What a roll adds to its die, from every rule that applies to it. */
export interface Roll {
  /** The ability the roll uses: the one asked for, or a better one a rule lets stand in for it. */
  ability?: string
  /** The numbers added, in all. */
  total: number
  /** Each rule's part: a number, or dice ("1d4"). */
  parts: { id: string; amount: number | string }[]
  /** The rules that give the roll advantage, and those that give it disadvantage. */
  advantage: string[]
  disadvantage: string[]
  /** How the d20 is rolled once those combine, as the loaded rules say (core's rule:combining-advantage-and-disadvantage). */
  mode?: 'advantage' | 'disadvantage'
  /** The lowest die that is a critical hit, when a rule lowers it from 20. */
  criticalMinimum?: number
  /** The least a die (each die, for damage) or the total counts as. */
  dieMinimum?: number
  totalMinimum?: number
  /** Each rule that changes how the dice are rolled: a reroll, an extra die, maximized dice. */
  dice: (O & { id: string })[]
  /** Rules that change this roll only under a condition of play the sheet can't know, each with what it does. */
  conditional: Conditional[]
}

/** An attack the character can make: what it adds to the d20, and the damage it deals. */
export interface Attack {
  /** The entity that gives the attack (a rule, for a weapon's), the activity's key, and the item it is made with. */
  id: string
  key: string
  item?: string
  name: string
  range: string
  /** The ability used: the best of those the attack may use. */
  ability?: string
  toHit: Roll
  damage: { amount: number | string; bonus: Roll; type: unknown }[] // type: a list when it is one or another by a test the sheet can't make
  /** How many attacks one use makes, where another activity of the same entity runs this one several times:
   *  Eldritch Blast's beams, Scorching Ray's rays. */
  times?: number
}

/** An activity that forces a save: who saves with what ability against what DC, and the damage on a failed save. */
export interface Save {
  id: string
  key: string
  name: string
  ability: string[]
  dc: number
  damage: { amount: number | string; bonus: Roll; type: unknown }[] // type: a list when it is one or another by a test the sheet can't make
  /** What a successful save does: half the damage, or other outcomes. */
  otherwise?: unknown
}

export interface Defenses {
  resist: string[]
  immune: string[]
  vulnerable: string[]
  /** Defenses that hold only under a condition of play the sheet can't know. */
  conditional: Conditional[]
}

/** A spell the character has, and how: always prepared, picked to be prepared, known, or cast innately. */
export interface SpellHeld {
  spell: string
  how: string
  /** The entity that gives it. */
  from: string
  ability?: string
  /** False when it doesn't count against the number prepared or known. */
  counts?: boolean
  /** The class it counts as a spell of, and the level it is cast at, when the entity giving it says. */
  countsAs?: string
  castAt?: number
}

/** A pool, as `read('pools')` has it, with what declares it: its group (spell slots), and how it is regained. */
export interface Pool {
  key: string
  max: unknown
  /** What it has used: what it has spent, and what it stores takes up. */
  spent: number
  current: unknown
  group?: string
  /** What it holds before play spends from it, where that isn't its max. */
  start?: number
  values?: O
  die?: string
  /** The entities that declare it: a `resource` effect, an activity's `uses`, or a spell's. */
  from: string[]
  recover: O[]
  /** What it stores, by id: the items attuned. */
  stored?: string[]
}

/** A pool an item carried has, such as a wand's charges: what it spent is kept with the item. */
export interface ItemPool { max: unknown; spent: number; current: unknown; recover: O[]
  /** What the carried item keeps in it, by id, for a pool that stores things: a spellbook's spells. */
  stored?: string[] }

/** A pool's saved state in a place (the character, or an item it carries): what it has spent, and what it stores. */
export const savedPool = (place: O | undefined, key: string): { spent?: number; stored?: unknown[] } => {
  const pools = place?.pools
  return plain(pools) && plain(pools[key]) ? pools[key] as { spent?: number; stored?: unknown[] } : {}
}
/** The ids a pool stores. */
export const storedIn = (place: O | undefined, key: string): string[] =>
  list(savedPool(place, key).stored).map((h) => (plain(h) ? h.id : h)).filter((h): h is string => typeof h === 'string')
/** How much of a pool what it stores takes up: 1 each, or an entry's `amount`. */
export const storedTake = (place: O | undefined, key: string): number =>
  list(savedPool(place, key).stored).reduce<number>((n, h) => n + (plain(h) && typeof h.amount === 'number' ? h.amount : 1), 0)

export interface WorkedOut {
  /** Levels per class, under the class's id with and without its edition, and `total`. */
  levels: Record<string, number>
  gained: Gained[]
  /** A field with every effect applied, by its path: "modifiers.ability:int". */
  read(path: string): unknown
  /** What a roll adds to its die: `roll({roll: "roll:save", ability: "ability:wis"})`. The fields are the
   *  roll event's (`roll`, `ability`, `skill`), and every loaded rule that changes such a roll's total applies. */
  roll(fields: O): Roll
  /** Every attack the character's items, rules, features, and spells give it. With `slot`, each spell cast with a
   *  spell slot is worked out as cast with a slot of that level, and one of a higher level is left out. */
  attacks(slot?: number): Attack[]
  /** Every activity of the character's that forces a save; `slot` as for `attacks`. */
  saves(slot?: number): Save[]
  /** Every activity the character has, its spells' among them, each as its other rules change it. A variant of one
   *  (Quickened Spell's casting) names in `variantOf` the entity whose change makes it. */
  activities(): { from: Gained; activity: O; variantOf?: string }[]
  /** Each carried item, with how it is carried and its own pools (charges), in the inventory's order. `index` is its
   *  entry's place in the character's inventory; an item one of the character's activities creates has none. A thing
   *  carried by its name alone has no `id`. */
  /** What the character carries. `attuned` is the copy of an item the attunement pool stores: the first carried. */
  items(): { id?: string; index?: number; name: string; carried: O; attuned?: true; pools: Record<string, ItemPool> }[]
  /** Every spell the character has from its `spell-access` effects, picked or given outright. */
  spells(): SpellHeld[]
  /** Every pool the character has that holds anything, with what is left of it and what declares it. */
  pools(): Pool[]
  /** A value as a rule on the entity `id` reads it, in play: `event` is the event being answered or the activity
   *  being used (`spent` holds the number rolled on each pool or group its cost spent; for a spell being cast,
   *  `ability` picks the casting and `slot` is the level of the slot spent). Undefined where it can't. */
  evaluate(v: unknown, id: string | Gained, event?: O): unknown
  /** Whether a test on the entity `id` holds, in the same way; undefined where it can't be told. A carried copy of an
   *  item is named by its `gained` entry, so a test of `this` reads that copy and not another of the same item. */
  holds(p: unknown, id: string | Gained, event?: O): boolean | undefined
  /** Whether an entity fits a filter's `where` as a rule on the entity `holder` reads it; undefined where it can't be told. */
  fits(id: string, where: unknown, holder: string): boolean | undefined
  /** An entity as the character's other entities change it: Hunter's Mark with Foe Slayer's die. */
  entity(id: string): Entity | undefined
  /** What the character resists, is immune to, and is vulnerable to: damage types and conditions by id, or "all". */
  defenses(): Defenses
  /** How the character sees: each `see` effect that applies, with its range worked out. Darkvision and the other
   *  named senses are here through their rules, beside a feature's own (Devil's Sight). */
  sight(): (O & { id: string })[]
  /** Rules that were left out because the engine can't evaluate part of them yet.
   *  A rule is listed once a read reaches it, so the list grows as fields are read. */
  unevaluated: Note[]
  /** Choices offered and not answered, and picks stored where nothing offers them. */
  picks: Note[]
  /** Every choice the character is offered now, in the order its entities were gained. */
  choices(): Choice[]
  /** The starting equipment its background, its first class, and a later class's multiclass entry give: the items and coins of the option picked,
   *  with the picks inside it made. One whose picks aren't all made is left out; its choices are in `choices`. */
  equipment(): Equipment[]
  /** Whether a level of a class can be added: one the character has, a first class, or a new class whose
   *  `multiclass.requires` and every current class's are met. True where it can't be told. */
  canAddLevel(cls: string): boolean
}

/** Starting equipment, as `equipment()` gives it: the entity that gives it, and its items (by id, as the content
 *  names them) and coins. */
export interface Equipment { id: string; items: ({ item: string; quantity: number } | { name: string; quantity: number })[]; currency: Record<string, number> }

/** Something the engine can't evaluate yet. Whatever needed it is left out and reported. */
class Unknown extends Error {}

/** Thrown when testing a change's `when` comes back to a value or a change still being worked out. Whoever started
 *  the loop catches it and solves the changes in it together. */
class RewriteCycle extends Error {
  target: string
  rewrites: string[]
  constructor(target: string, rewrites: string[]) { super('rewrite cycle'); this.target = target; this.rewrites = rewrites }
}

interface Write {
  segs: string[]
  at?: string
  /** For a change to the entries of a map that match a pattern: the pattern. */
  where?: O
  op: '$base' | '$add' | '$multiply' | '$atLeast' | '$atMost' | '$replace'
  operand: unknown
  negate?: true
  holder: Gained
  /** For an activity's pool: the activity's own `when`, read only for which option of a pick it is. */
  option?: unknown
  when: unknown
}

interface Rewrite {
  id: number
  h: Gained
  effect: O
  itemOnly: boolean
  set: O
}

const DICE = /^\d*d\d+([+-]\d+)?$/
const PATH = /^[a-z][A-Za-z]*(\.|$)/
const untagged = (id: string) => id.replace(/@\d{4}$/, '')
/** How many times the proficiency bonus counts at each level of proficiency. */
const TIMES: Record<string, number> = { proficient: 1, expertise: 2, half: 0.5 }
/** Whether a test turns on a roll or another event in play: "when you make a check related to your favored terrain". */
const inPlay = (p: unknown): boolean => plain(p) && ('event' in p || [p.all, p.any].some((x) => Array.isArray(x) && x.some(inPlay)))

/** What working out reads from a catalog over and over, kept with the catalog: the loaded entities of each kind,
 *  one version of each (the edition in use where both are loaded), and every version of each content kind but items, which a
 *  choice offers when the character prefers neither edition; the groups each entity is in, and each group's members
 *  in each of those. A catalog's entries don't change once loaded (`enableRules` makes new ones), so this never goes
 *  stale. */
interface Lookups {
  byKind: Map<string, Entity[]>; every: Map<string, Entity[]>
  groups: WeakMap<Entity, Set<string>>; members: Map<string, Entity[]>; everyMember: Map<string, Entity[]>
}
const lookupsOf = new WeakMap<Catalog['entries'], Map<string, Lookups>>()
const lookups = (catalog: Catalog): Lookups => {
  let byPrefer = lookupsOf.get(catalog.entries)
  if (!byPrefer) lookupsOf.set(catalog.entries, byPrefer = new Map())
  let out = byPrefer.get(catalog.prefer)
  if (!out) {
    const byKind = new Map<string, Entity[]>(), every = new Map<string, Entity[]>()
    const vocabulary = vocabularyKinds()
    const push = (m: Map<string, Entity[]>, kind: string, e: Entity) => { const of = m.get(kind); if (of) of.push(e); else m.set(kind, [e]) }
    for (const { entity: e } of catalog.entries.values()) {
      const kind = kindOf(e.id)
      if (resolve(catalog, untagged(e.id))?.entity === e) { push(byKind, kind, e); push(every, kind, e) }
      // An item a choice offers names a kind of thing, the same in either edition: a tool to be proficient with, a weapon to master.
      else if (!vocabulary.has(kind) && kind !== 'item' && resolve(catalog, refTo(catalog, e))?.entity === e) push(every, kind, e)
    }
    byPrefer.set(catalog.prefer, out = { byKind, every, groups: new WeakMap(), members: new Map(), everyMember: new Map() })
  }
  return out
}

export function workOut(catalog: Catalog, character: Character): WorkedOut {
  // The optional rules the character's table has on change what is loaded: their overrides, and what the others define.
  // So does the edition it prefers, where books of both are loaded.
  catalog = preferring(withRules(catalog, Object.keys((character.rules as O | undefined) ?? {})), character.prefer as Edition | undefined)
  // Preferring neither, a choice offers both editions' versions of a thing.
  const both = character.prefer === undefined
  const unevaluated: Note[] = []
  const picks: Note[] = []
  const gained: Gained[] = []
  // The changes the character's entities make to other entities, resolved lazily per field path.
  const rewrites: Rewrite[] = []
  const entityChanges: { h: Gained; effect: O }[] = []
  const carriedIds = new WeakMap<O, number>()
  let nextCarriedId = 0
  const carriedIdOf = (c: O | undefined): string => {
    if (!c) return ''
    let id = carriedIds.get(c)
    if (id === undefined) carriedIds.set(c, id = nextCarriedId++)
    return `@${id}`
  }
  const rawEntities = new WeakMap<Entity, Entity>()
  const rawOf = (e: Entity): Entity => rawEntities.get(e) ?? e
  const entityKey = (e: Entity, carried?: O) => `${rawOf(e).id}${carriedIdOf(carried)}`
  const rawField = (e: Entity, segs: string[]): unknown => segs.reduce<unknown>((at, s) => (plain(at) ? at[s] : undefined), rawOf(e))
  let memo = new Map<string, unknown>()
  let reading = new Set<string>()
  let fieldMemo = new Map<string, unknown>()
  let readingFields = new Set<string>()
  let rewriteMemo = new Map<string, boolean>()
  let evaluatingRewrites = new Set<string>()
  let rewriteOverride: Map<string, boolean> | undefined
  const contradictoryRewrites = new Set<string>()
  const rewriteByKey = new Map<string, { r: Rewrite; target: Entity; carried?: O }>()
  /** Fast structural pre-filter: whether a rewrite could possibly target `(e, carried)` without evaluating `where` or `when`. */
  const couldTarget = (r: Rewrite, e: Entity, carried?: O): boolean => {
    const raw = rawOf(e)
    if (r.itemOnly) return carried !== undefined && raw.id.startsWith('item:')
    const of = r.effect.of
    if (of === 'this') return raw.id === rawOf(r.h.entity).id && (r.h.carried === undefined || carried === r.h.carried)
    if (typeof of === 'string') return matches(of, raw.id)
    if (plain(of) && typeof of.kind === 'string' && of.kind !== 'activity' && of.kind !== 'item') return raw.id.startsWith(`${of.kind}:`)
    return false
  }
  const skip = (id: string, message: string) => {
    if (!unevaluated.some((n) => n.id === id && n.message === message)) unevaluated.push({ id, message })
  }

  // Levels: counted from the stored classes before any rule runs, since they decide
  // which features the character has.
  const levels: Record<string, number> = { total: 0 }
  /** Each stored class level, as its class and its index in that class. */
  const levelOf = new Map<unknown, { cls: string; i: number }>()
  for (const [id, taken] of Object.entries(character.classes)) {
    levels[id] = levels[untagged(id)] = taken.length
    levels.total += taken.length
    taken.forEach((level, i) => levelOf.set(level, { cls: id, i }))
  }
  // While a choice's options and picks are tested, the class level it was made at: a pick stands as the character
  // stood then, so Resilient's saving throw is still a fair pick once a later Monk level gives every saving throw.
  // Only that class's later levels are left out, since the saved character doesn't say how classes interleave. A
  // choice whose count grows with level (a Bard's Expertise) gets picks at later levels too, so it is tested as the
  // character stands.
  let choiceAt: { cls: string; i: number } | undefined
  const asOf = <T>(g: Gained, choose: O, f: () => T): T => {
    const was = choiceAt
    const fixed = (n: unknown) => n === undefined || typeof n === 'number'
    choiceAt = fixed(choose.count) || (plain(choose.count) && Object.values(choose.count).every(fixed)) ? levelOf.get(g.place) : undefined
    try { return f() } finally { choiceAt = was }
  }

  const known = lookups(catalog)
  /** The groups an entity is in, each with the groups that one is a kind of: light armor is armor. */
  const groupsOf = (e: Entity, carried?: O): Set<string> => {
    const raw = rawOf(e)
    const live = rawEntities.has(e) || rewrites.some((r) => couldTarget(r, raw, carried) && patchTouches(r.set, ['group']))
    if (!live) {
      const cached = known.groups.get(raw)
      if (cached) return cached
    }
    const out = new Set<string>()
    const add = (g: unknown) => {
      if (typeof g !== 'string' || out.has(g)) return
      out.add(g)
      list(resolve(catalog, g)?.entity.isA).forEach(add)
    }
    const group = rawEntities.has(e) ? e.group : live ? readField(raw, ['group'], carried) : raw.group
    list(group).forEach(add)
    if (!live) known.groups.set(raw, out)
    return out
  }

  /** Whether an entity passes a filter's `where`, by its own stored fields and groups. */
  /** A pattern with each bound that is a value worked out for the holder: "of a level you have spell slots for". */
  let looseBounds = false
  // The entity whose requirement is being tested, which doesn't count toward it.
  let requiring: Entity | undefined
  const bounded = (pattern: unknown, holder: Gained | undefined): unknown => {
    if (!plain(pattern)) return pattern
    // A pick stands in for itself: "from the spell list you chose"
    const key = plain(pattern.choose) ? pattern.choose.key : typeof pattern.chosen === 'string' && Object.keys(pattern).length === 1 ? pattern.chosen : undefined
    if (typeof key === 'string' && holder) {
      if (holder.picks[key] !== undefined) return holder.picks[key]
      // Listing a choice's options before the pick it depends on: any of that pick's options, so the rest of the filter still holds.
      if (!looseBounds) throw new Unknown(`the pick "${key}", which isn't answered`)
      return plain(pattern.choose) && list(pattern.choose.from).every((x) => typeof x === 'string') ? list(pattern.choose.from) : true
    }
    return Object.fromEntries(Object.entries(pattern).map(([k, v]) => [k,
      isBounds(pattern) && typeof v !== 'number' && holder ? candidateBound(v, holder) : bounded(v, holder)]))
  }
  /** A filter's bound, worked out for the holder. A path with no role reads the candidate, as in any test, which only
   *  the candidate shows: "of a level you have spell slots for" bounds by "self.…". */
  const candidateBound = (v: unknown, holder: Gained): number => {
    if (typeof v === 'string' && PATH.test(v) && !/^(self|event)\./.test(v)) throw new Unknown(`a bound \`${v}\` read from each candidate`)
    return number(v, holder)
  }
  /** A spell with the lists the character's rules add it to: a spell a patron adds to the Warlock list is a Warlock spell for them. */
  let listing = false
  // The rules that add spells to lists, read lazily so conditional rewrites of `effects` are seen.
  const spellListsNow = () => gained.flatMap((g) => effectsOf(g)
    .filter((eff): eff is O => plain(eff) && eff.type === 'spell-list').map((eff) => ({ g, eff })))
  const listed = (e: Entity): Entity => {
    if (!e.id.startsWith('spell:') || listing) return e
    listing = true
    try {
      const extra = new Set<string>()
      // A class's list is the one its own edition's spells give, and the edition in use stands in for each: the 2024
      // Cure Wounds is on the Artificer list because the 2014 one is.
      const other = catalog.entries.get(e.id.endsWith('@2024') ? untagged(e.id) : `${e.id}@2024`)?.entity
      if (other) for (const l of list(other.lists)) {
        const owner = typeof l === 'string' ? resolve(catalog, l)?.entity : undefined
        if (owner && editionOf(owner.id) === editionOf(other.id)) extra.add(l as string)
      }
      for (const { g, eff } of spellListsNow()) {
        const named = Array.isArray(eff.spells) ? eff.spells.some((x) => typeof x === 'string' && (matches(x, e.id) || matches(e.id, x))) : candidateFits(e, eff.spells, g)
        if (!named) continue
        // "spellcasting": every list of a class the character casts spells from
        if (eff.list === 'spellcasting') { for (const c of Object.keys((read('spellcasting') ?? {}) as O)) if (c.startsWith('class:')) extra.add(c) }
        else if (typeof eff.list === 'string') extra.add(eff.list)
      }
      return extra.size ? { ...e, lists: [...new Set([...list(e.lists) as string[], ...extra])] } : e
    } finally { listing = false }
  }
  /** A change's `set` at a field's path: `abilities.ability:str` is `set.abilities["ability:str"]`. */
  const at = (set: unknown, path: string): unknown => path.split('.').reduce<unknown>((x, k) => (plain(x) ? x[k] : undefined), set)
  /** Whether a number operator can only lower the number it edits. */
  const lowers = (op: unknown): boolean => plain(op) && (op.$subtract !== undefined || op.$atMost !== undefined
    || (typeof op.$multiply === 'number' && op.$multiply < 1)
    || (typeof op.$add === 'number' && op.$add < 0) || (plain(op.$add) && typeof op.$add.times === 'number' && op.$add.times < 0))
  const candidateFits = (e: Entity, where: unknown, holder?: Gained, carried?: O): boolean => {
    if (!plain(where)) throw new Unknown(`the filter ${JSON.stringify(where)}`)
    if (Array.isArray(where.all)) return where.all.every((w) => candidateFits(e, w, holder, carried))
    if (Array.isArray(where.any)) return where.any.some((w) => candidateFits(e, w, holder, carried))
    if ('not' in where) return !candidateFits(e, where.not, holder, carried)
    // `for` a class or subclass: the group's options its `availableTo` names it in, or every one that names none.
    if ('group' in where) return list(where.group).some((g) => groupsOf(e).has(g as string))
      && (where.for === undefined || e.availableTo === undefined || list(e.availableTo).some((a) => typeof a === 'string' && list(where.for).some((f) => typeof f === 'string' && (matches(f, a) || matches(a, f)))))
    if (plain(where.match)) return fitsEntity(e, bounded(where.match, holder) as O, carried)
    if ('is' in where && typeof where.is === 'string') return matches(where.is, e.id)
    // One of the picks of another choice: a Wizard prepares from the spells in the spellbook
    if (plain(where.is) && typeof where.is.chosen === 'string' && holder) {
      const from = holder.picks[where.is.chosen]
      return (plain(from) ? Object.keys(from) : list(from)).some((id) => typeof id === 'string' && (matches(id, e.id) || matches(e.id, id)))
    }
    // Stored in a pool of the character's or of something carried: an item attuned, a spell in the spellbook
    if (typeof where.stored === 'string') {
      const key = where.stored
      return [character as O, ...(character.inventory as O[] | undefined) ?? []].some((place) => storedIn(place, key)
        .some((id) => matches(id, e.id) || matches(e.id, id)))
    }
    // A state whose own changes lower one of these fields, and which general rules may end: a long rest's restoration.
    if (Array.isArray(where.lowers)) return e.persists !== true && list(readField(e, ['effects'], carried)).some((eff) => plain(eff) && eff.type === 'change'
      && eff.of === undefined && (where.lowers as unknown[]).some((path) => typeof path === 'string' && lowers(at(eff.set, path))))
    // What the candidate's own activities do: "a cantrip that deals damage", "one with an attack roll".
    if ('dealsDamage' in where) return deals(readField(e, ['activities'], carried), where.dealsDamage === true ? undefined : list(where.dealsDamage) as string[])
    if (plain(where.activity) && where.activity.kind === 'activity') {
      const self: Gained = { id: e.id, from: 'candidate', entity: e, picks: {}, ...carried && { carried } }
      return list(readField(e, ['activities'], carried)).some((a) => plain(a) && activityFits(self, a, (where.activity as O).where, holder ?? self))
    }
    // "One you don't have yet" in a choice doesn't count what the choosing entity itself gave: a feat it was picked for.
    if (where.has === 'candidate' && holder && Object.keys(where).length === 1)
      return e.id.startsWith('spell:') ? spells().some((h) => h.from !== holder.id && (matches(e.id, h.spell) || matches(h.spell, e.id)))
        : gained.some((g) => g.from !== holder.entity.id && (matches(e.id, g.id) || groupsOf(g.entity).has(e.id)))
    // A test of the character about the candidate: "a skill you are proficient in", "a spell you have".
    for (const k of ['proficient', 'has'])
      if (where[k] === 'candidate' && holder) return test({ ...where, [k]: e.id }, holder)
    // A test of the character and not of the candidate: "a form with a Fly Speed, from level 8".
    if ('compare' in where && holder) return test(where, holder)
    throw new Unknown(`a filter by {${Object.keys(where).join(', ')}}`)
  }

  // What the character has gained -------------------------------------------------------

  /** Every choice the character was offered, checked once everything is gained: answered, with the right number of picks, each one an option. */
  /** `self` stands for the holder in the choice's own tests, when only the choosing effect's writes are left out. */
  const asked: { g: Gained; choose: O; when?: unknown; self?: Gained }[] = []
  const used = new Map<Place, Set<string>>()
  /** What was gained because a choice picked it, and the entity whose choice it was. */
  const byPick = new Map<Gained, Gained>()
  /** The picks the giver made: a feat granted with its choice answered. */
  const given = new Map<Gained, Set<string>>()
  const picksFor = (place: Place, id: string): Record<string, Picked> => {
    const key = Object.keys(place.chosen ?? {}).find((k) => k === id || matches(k, id) || matches(id, k))
    if (key === undefined) return {}
    used.set(place, (used.get(place) ?? new Set()).add(key))
    return place.chosen![key]
  }

  const gain = (ref: string, place: Place, from: string, preset: Record<string, Picked> = {}, cls?: string) => {
    const entity = resolve(catalog, ref)?.entity
    if (!entity) { skip(ref, `isn't in the loaded bundles (from ${from})`); return }
    const mine: Gained = { id: entity.id, from, entity, picks: { ...preset, ...picksFor(place, entity.id) }, place, ...cls && { class: cls } }
    if (Object.keys(preset).length) given.set(mine, new Set(Object.keys(preset)))
    gained.push(mine)
    // A subspecies has everything its parent has, less the parent's features it replaces.
    if (entity.id.startsWith('species:') && typeof entity.parent === 'string') {
      const before = gained.length
      gain(entity.parent, place, entity.id)
      const replaced = list(entity.replaces) as string[]
      for (let i = gained.length - 1; i >= before; i--) if (replaced.some((r) => matches(r, gained[i].id))) gained.splice(i, 1)
    }
    // A subclass gives its features by the level of its class, each with the picks made at that level.
    if (entity.id.startsWith('subclass:') && typeof entity.class === 'string') {
      const taken = Object.entries(character.classes).find(([c]) => matches(entity.class as string, c))?.[1] ?? []
      taken.forEach((level, i) => levelParts(entity, level, i, entity.class as string))
    }
    for (const part of list(entity.features)) grant(part, place, mine, entity.id, cls)
  }
  /** One part of what an entity gives: an id, a feat with some picks made, or a choice of them, answered in the holder's picks. */
  const grant = (part: unknown, place: Place, holder: Gained, from: string, cls?: string) => {
    if (typeof part === 'string') gain(part, place, from, {}, cls)
    else if (plain(part) && typeof part.feat === 'string') gain(part.feat, place, from, (part.chosen ?? {}) as Record<string, Picked>, cls)
    else if (plain(part) && plain(part.choose)) {
      const answer = holder.picks[part.choose.key as string]
      asked.push({ g: holder, choose: part.choose })
      for (const picked of plain(answer) ? Object.keys(answer) : list(answer))
        if (typeof picked === 'string' && picked.includes(':')) {
          const at = gained.length
          gain(picked, place, from, {}, cls)
          if (!gained[at]) continue
          byPick.set(gained[at], holder)
          const times = plain(answer) ? answer[picked] : 1
          if (typeof times === 'number' && times > 1) gained[at].times = times
        }
    } else skip(holder.id, `a part the engine doesn't read yet: ${JSON.stringify(part).slice(0, 80)}`)
  }
  /** What a class or subclass gives at one level. A choice there (an optional class feature) is answered under its id in that level's picks. */
  const levelParts = (entity: Entity, level: Place, i: number, cls: string) => {
    const from = `${entity.id} level ${i + 1}`
    const holder: Gained = { id: entity.id, from, entity, picks: picksFor(level, entity.id), place: level, class: cls }
    for (const f of list((entity.levels as O | undefined)?.[String(i + 1)])) grant(f, level, holder, from, cls)
  }

  if (character.species) gain(character.species.species, character.species, 'species')
  if (character.background) gain(character.background.background, character.background, 'background')
  /** What gives starting equipment: the background, and a class at its first level, where its picks are. */
  const outfitters = gained.filter((g) => g.from === 'background' && g.place === character.background && g.entity.startingEquipment !== undefined)
  for (const [id, taken] of Object.entries(character.classes)) {
    const cls = resolve(catalog, id)?.entity
    if (!cls) { skip(id, "isn't in the loaded bundles"); continue }
    gained.push({ id: cls.id, from: 'classes', entity: cls, picks: {} })
    if (character.firstClass && matches(character.firstClass, cls.id)) {
      for (const f of list(cls.firstClass)) gain(f as string, taken[0], `${cls.id} as the first class`, {}, cls.id)
      if (cls.startingEquipment !== undefined && taken[0])
        outfitters.push({ id: cls.id, from: `${cls.id} as the first class`, entity: cls, picks: picksFor(taken[0], cls.id), place: taken[0], class: cls.id })
    }
    // A class taken after the first gives what its multiclass entry lists instead of its starting proficiencies and kit.
    else if (character.firstClass) {
      const later = cls.multiclass as O | undefined
      for (const f of list(later?.features)) gain(f as string, taken[0], `${cls.id} as a later class`, {}, cls.id)
      if (later?.startingEquipment !== undefined && taken[0])
        outfitters.push({ id: cls.id, from: `${cls.id} as a later class`, entity: { ...cls, startingEquipment: later.startingEquipment }, picks: picksFor(taken[0], cls.id), place: taken[0], class: cls.id })
    }
    taken.forEach((level, i) => levelParts(cls, level, i, cls.id))
  }
  // An optional feature taken in place of another (an optional class feature's `replaces`) removes it, with what it gave and asked.
  const replaced = gained.flatMap((g) => g.id.startsWith('feature:') && typeof g.entity.replaces === 'string' ? [g.entity.replaces] : [])
  const gone = (g: Gained): boolean => replaced.some((r) => matches(r, g.id)) || gained.some((x) => x !== g && x.id === g.from && gone(x))
  const dropped = new Set(gained.filter(gone))
  for (let i = gained.length - 1; i >= 0; i--) if (dropped.has(gained[i])) gained.splice(i, 1)
  for (let i = asked.length - 1; i >= 0; i--) if (dropped.has(asked[i].g)) asked.splice(i, 1)
  for (const s of character.states ?? []) gain(s.state, s, 'states')
  // A state brings the states it implies, and the one it is a kind of: Unconscious is Incapacitated too.
  for (let i = 0; i < gained.length; i++) {
    const g = gained[i]
    if (!g.from.startsWith('states') && !g.from.startsWith('implied by')) continue
    for (const r of [...list(g.entity.implies), ...list(g.entity.isA)])
      if (typeof r === 'string' && /^(state|condition):/.test(r) && !gained.some((x) => matches(r, x.id))) gain(r, {}, `implied by ${g.id}`)
  }

  // Items: each with its base item's fields, groups, and rules under its own (a magic armor's armor).
  // What is inside a container isn't applied.
  /** A magic item made from a base item is also that item: a +1 longsword is a longsword. */
  const kinds = new Map<string, string[]>()
  const itemOf = (ref: string, chosen: Record<string, Picked>): Entity | undefined => {
    const entity = resolve(catalog, ref)?.entity
    if (!entity) return undefined
    const b = entity.base
    const baseRef = typeof b === 'string' ? b : plain(b) && typeof b.item === 'string' ? b.item : plain(b) && plain(b.choose) ? chosen[b.choose.key as string] : undefined
    const base = typeof baseRef === 'string' ? itemOf(baseRef, chosen) : undefined
    if (!base) return entity
    kinds.set(entity.id, [entity.id, ...(kinds.get(base.id) ?? [base.id])])
    return { ...base, ...entity, group: [...list(base.group), ...list(entity.group)],
      effects: [...list(base.effects), ...list(entity.effects)], activities: [...list(base.activities), ...list(entity.activities)] }
  }
  const inventory = ((character.inventory as (O & Place)[] | undefined) ?? [])
  for (const carried of inventory) {
    if (typeof carried.item !== 'string') continue
    const mine = picksFor(carried, carried.item as string)
    const item = itemOf(carried.item as string, mine)
    if (!item) { skip(carried.item as string, "isn't in the loaded bundles (from inventory)"); continue }
    const held: Gained = { id: item.id, from: 'inventory', entity: item, picks: mine, place: carried, carried, item }
    gained.push(held)
    for (const part of list(item.features)) grant(part, carried, held, item.id)
  }
  // The copies attuned: for each item the attunement pool stores, the first copy carried.
  const attunedTo = new Set<O>()
  for (const id of storedIn(character, 'attunement')) {
    const copy = inventory.find((c) => typeof c.item === 'string' && !attunedTo.has(c) && (c.item === id || matches(id, c.item)))
    if (copy) attunedTo.add(copy)
  }
  /** How an item is carried, as a test's `match` reads it: the saved `worn` and `held`, and whether it is `attuned`. */
  const carriedAs = (carried: O | undefined): O | undefined => carried && (attunedTo.has(carried) ? { ...carried, attuned: true } : carried)
  // A weapon one of the character's own activities creates is on the sheet as one carried: a Warlock's pact weapon.
  for (const g of [...gained]) {
    if (g.from === 'inventory') continue
    for (const a of list(g.entity.activities))
      for (const o of list(plain(a) ? a.outcomes : undefined)) {
        const ref = plain(o) && plain(o.create) ? o.create.item : undefined
        const item = typeof ref === 'string' ? itemOf(ref, {}) : undefined
        if (item?.weapon === undefined || gained.some((x) => x.from === 'inventory' && x.id === item.id)) continue
        gained.push({ id: item.id, from: 'inventory', entity: item, picks: {}, carried: { item: item.id } as O & Place, item })
      }
  }

  // Rules: every loaded rule that isn't optional, or that the character has turned on. A rule
  // belongs to the editions of the bundles that ship it, so it applies when one of them has
  // the edition in use, or when none has an edition (the shared rules, and most homebrew).
  const on = Object.keys((character.rules as O | undefined) ?? {})
  for (const { entity, bundles } of catalog.entries.values()) {
    if (!entity.id.startsWith('rule:')) continue
    if (entity.optional && !on.some((r) => matches(r, entity.id))) continue
    const editions = bundles.map((b) => catalog.bundles.get(b)?.manifest.edition).filter((e) => e !== undefined)
    if (editions.length && !editions.includes(catalog.prefer)) continue
    // A rule for objects applies to each item its `where` picks, written as that item's own rules are.
    const to = entity.appliesTo as O | undefined
    if (to?.pool === 'object') {
      for (const g of gained.filter((g) => g.from === 'inventory'))
        if (to.where === undefined || candidateFits(g.entity, to.where)) gained.push({ id: entity.id, from: `rules, for ${g.id}`, entity, picks: {}, carried: g.carried, item: g.item })
      continue
    }
    gained.push({ id: entity.id, from: 'rules', entity, picks: picksFor(character, entity.id), place: character })
  }

  for (const place of [character as Place, character.species, character.background, ...Object.values(character.classes).flat(), ...(character.states ?? []), ...inventory])
    for (const key of Object.keys(place?.chosen ?? {}))
      if (!used.get(place!)?.has(key)) picks.push({ id: key, message: 'has picks stored where the character never gained it' })

  /** Expands an effects list: unwraps self-including zones and resolves chosen effect sets. */
  const expandEffects = (g: Gained, raw: unknown, recordAsked = false): O[] => {
    const out: O[] = []
    const add = (effects: unknown) => {
      for (const e of list(effects)) {
        if (!plain(e)) continue
        // A zone around the character that takes it in gives it the zone's effects, with itself as their source.
        if (e.type === 'zone' && e.to === undefined && plain(e.zone) && e.zone.anchor === 'self' && plain(e.zone.affects) && e.zone.affects.includeSelf === true) {
          for (const inner of list(e.zone.effects)) {
            if (!plain(inner)) continue
            const own = JSON.parse(JSON.stringify(inner).replaceAll('"source.', '"self.')) as O
            const whens = [e.when, own.when].filter((w) => w !== undefined)
            add([{ ...own, ...whens.length && { when: whens.length === 1 ? whens[0] : { all: whens } } }])
          }
        }
        if (e.type !== undefined || !plain(e.choose)) { out.push(e); continue }
        const answer = g.picks[e.choose.key as string]
        if (recordAsked) asked.push({ g, choose: e.choose })
        if (answer === undefined) continue
        for (const option of list(e.choose.from)) if (plain(option) && list(answer).includes(option.name as string)) add(option.of)
      }
    }
    add(raw)
    return out
  }
  const baseSorted = new Map<Gained, O[]>()
  const baseEffectsOf = (g: Gained): O[] => {
    const known = baseSorted.get(g)
    if (known) return known
    const out = expandEffects(g, rawOf(g.entity).effects, true)
    baseSorted.set(g, out)
    return out
  }
  /** An entity's effects, with any conditional rewrites of `effects` resolved lazily. */
  const effectsOf = (g: Gained): O[] => {
    const base = rawOf(g.entity).effects
    const raw = readField(g.entity, ['effects'], g.carried)
    return raw === base ? baseEffectsOf(g) : expandEffects(g, raw, false)
  }

  // A change to an entity, by its id or a filter, or to items applies for this character only: Foe Slayer's die for
  // Hunter's Mark, a feat's medium armor without its Stealth disadvantage. Its `when` is tested only when a
  // field it changes is read, so it can test anything worked out. A spell is changed as it is cast (`castings`), and
  // a change with a `variant` adds changed activities instead (`activities`).
  for (const h of [...gained])
    for (const effect of list(rawOf(h.entity).effects)) {
      if (!plain(effect) || effect.type !== 'change' || effect.to !== undefined || effect.of === undefined || effect.of === 'event') continue
      if (plain(effect.of) && effect.of.kind === 'activity') continue
      const itemOnly = plain(effect.of) && effect.of.kind === 'item'
      if (!itemOnly) entityChanges.push({ h, effect })
      if (effect.variant === undefined && plain(effect.set))
        rewrites.push({ id: rewrites.length, h, effect, itemOnly, set: effect.set })
    }
  // Every gathered entity and item reads its fields through the changes made to it: `g.entity.group` sees a change
  // to `group`. Code that reads deeper with `readField` tests only the changes that reach that far, so reading a
  // weapon's damage type doesn't test a change to its range.
  const entityProxies = new Map<string, Entity>()
  const liveEntity = (e: Entity, carried?: O): Entity => {
    const raw = rawOf(e)
    const key = entityKey(raw, carried)
    const existing = entityProxies.get(key)
    if (existing) return existing
    const proxy = new Proxy(raw, {
      get(target, prop, receiver) {
        if (typeof prop !== 'string' || prop === 'id') return Reflect.get(target, prop, receiver)
        return readField(target, [prop], carried)
      },
      has(target, prop) {
        if (typeof prop !== 'string' || prop === 'id') return Reflect.has(target, prop)
        return readField(target, [prop], carried) !== undefined
      },
      ownKeys(target) {
        const keys = new Set<string | symbol>(Reflect.ownKeys(target))
        for (const r of rewrites)
          if (couldTarget(r, target, carried))
            for (const k of Object.keys(r.set)) if (!k.startsWith('$')) keys.add(k)
        return [...keys]
      },
      getOwnPropertyDescriptor(target, prop) {
        if (typeof prop !== 'string' || prop === 'id') return Reflect.getOwnPropertyDescriptor(target, prop)
        const val = readField(target, [prop], carried)
        if (val === undefined && !(prop in target)) return undefined
        return { configurable: true, enumerable: true, writable: true, value: val }
      },
    })
    rawEntities.set(proxy, raw)
    entityProxies.set(key, proxy)
    return proxy
  }
  for (const g of gained) {
    g.entity = liveEntity(g.entity, g.carried)
    if (g.item) g.item = liveEntity(g.item, g.carried)
  }
  const entityFits = (of: unknown, e: Entity, h: Gained, carried?: O): boolean => {
    const raw = rawOf(e)
    if (of === 'this') return raw.id === rawOf(h.entity).id && (h.carried === undefined || carried === h.carried)
    if (typeof of === 'string') return matches(of, raw.id)
    if (plain(of) && typeof of.kind === 'string' && of.kind !== 'activity')
      return raw.id.startsWith(`${of.kind}:`) && (of.where === undefined || candidateFits(raw, of.where, h, carried))
    return false
  }

  /** Whether a change's filter and `when` hold for this target. */
  const holds = (r: Rewrite, target: Entity, carried?: O): boolean =>
    (!plain(r.effect.of) || r.effect.of.where === undefined || candidateFits(target, r.effect.of.where, r.h, carried))
    && (r.effect.when === undefined || test(r.effect.when, r.h))

  /** Changes whose conditions read what they change. Starting with all of them off, each is tested with the others as
   *  last decided, until none changes: one that holds only once it applies stays off. If they never settle, each
   *  contradicts itself and is left out. Values worked out along the way are thrown away. */
  function solveRewriteCycle(initial: string[]): void {
    const saved = { memo, reading, fieldMemo, readingFields, rewriteMemo, evaluatingRewrites, rewriteOverride }
    const cycleSet = new Set(initial)
    let assign = new Map<string, boolean>(initial.map((k) => [k, false]))
    const seen = new Set<string>()
    const sigOf = (m: Map<string, boolean>) => [...cycleSet].sort().map((k) => `${k}=${m.get(k) ? 1 : 0}`).join(',')
    const MAX_STEPS = 32
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        seen.add(sigOf(assign))
        const next = new Map<string, boolean>()
        let expanded = false
        for (const k of [...cycleSet]) {
          const entry = rewriteByKey.get(k)
          if (!entry) { next.set(k, false); continue }
          memo = new Map(); reading = new Set()
          fieldMemo = new Map(); readingFields = new Set()
          rewriteMemo = new Map(); evaluatingRewrites = new Set([k])
          rewriteOverride = assign
          try {
            next.set(k, holds(entry.r, entry.target, entry.carried))
          } catch (e) {
            if (e instanceof RewriteCycle) {
              let added = false
              for (const nk of e.rewrites) if (!cycleSet.has(nk)) { cycleSet.add(nk); assign.set(nk, false); added = true }
              if (added) { seen.clear(); expanded = true; break }
              next.set(k, false)
            } else if (e instanceof Unknown) {
              next.set(k, false)
            } else throw e
          }
        }
        if (expanded) continue
        if ([...cycleSet].every((k) => assign.get(k) === next.get(k))) {
          for (const [k, v] of assign) saved.rewriteMemo.set(k, v)
          return
        }
        if (seen.has(sigOf(next)) || step === MAX_STEPS - 1) {
          for (const k of cycleSet) {
            contradictoryRewrites.add(k)
            const entry = rewriteByKey.get(k)
            if (entry) skip(entry.r.h.id, 'its conditional change contradicts itself')
          }
          throw new Unknown('a conditional change that contradicts itself')
        }
        assign = next
      }
    } finally {
      ({ memo, reading, fieldMemo, readingFields, rewriteMemo, evaluatingRewrites, rewriteOverride } = saved)
    }
  }

  /** Whether rewrite `r` applies to `(target, carried)`, evaluated lazily with cycle detection. */
  function rewriteApplies(r: Rewrite, target: Entity, carried?: O): boolean {
    const raw = rawOf(target)
    if (!couldTarget(r, raw, carried)) return false
    const rKey = `${r.id}|${entityKey(raw, carried)}`
    rewriteByKey.set(rKey, { r, target: raw, carried })
    if (contradictoryRewrites.has(rKey)) throw new Unknown(`a contradictory change from ${r.h.id}`)
    if (rewriteOverride?.has(rKey)) return rewriteOverride.get(rKey)!
    if (rewriteMemo.has(rKey)) return rewriteMemo.get(rKey)!
    if (evaluatingRewrites.has(rKey)) throw new RewriteCycle(rKey, [...evaluatingRewrites])
    evaluatingRewrites.add(rKey)
    try {
      const ok = holds(r, raw, carried)
      rewriteMemo.set(rKey, ok)
      return ok
    } catch (e) {
      if (e instanceof RewriteCycle && e.target === rKey) {
        evaluatingRewrites.delete(rKey)
        solveRewriteCycle(e.rewrites)
        return rewriteApplies(r, target, carried)
      }
      throw e
    } finally {
      evaluatingRewrites.delete(rKey)
    }
  }

  /** Reads a single field path from `(e, carried)`, applying only rewrites whose `set` intersects `segs`. */
  function readField(e: Entity, segs: string[], carried?: O): unknown {
    const raw = rawOf(e)
    const hits = rewrites.filter((r) => couldTarget(r, raw, carried) && patchTouches(r.set, segs))
    if (!hits.length) return rawField(raw, segs)
    const fKey = `${entityKey(raw, carried)}|${segs.join('.')}`
    if (fieldMemo.has(fKey)) return fieldMemo.get(fKey)
    if (readingFields.has(fKey)) {
      if (evaluatingRewrites.size) throw new RewriteCycle(fKey, [...evaluatingRewrites])
      throw new Unknown(`\`${raw.id}.${segs.join('.')}\`, which depends on itself`)
    }
    readingFields.add(fKey)
    try {
      let val = rawField(raw, segs)
      for (const r of hits) {
        const rKey = `${r.id}|${entityKey(raw, carried)}`
        try {
          if (rewriteApplies(r, raw, carried)) val = patchAt(val, r.set, segs)
        } catch (x) {
          if (!(x instanceof Unknown)) throw x
          if (contradictoryRewrites.has(rKey)) throw x
          skip(r.h.id, `its change to ${raw.id} needs ${x.message}`)
        }
      }
      fieldMemo.set(fKey, val)
      return val
    } catch (x) {
      if (x instanceof RewriteCycle && x.target === fKey) {
        readingFields.delete(fKey)
        solveRewriteCycle(x.rewrites)
        return readField(raw, segs, carried)
      }
      throw x
    } finally {
      readingFields.delete(fKey)
    }
  }

  /** Matches a `where.match` pattern against an entity by reading only the matched field paths lazily. */
  function fitsEntity(e: Entity, pattern: O, carried?: O, prefix: string[] = []): boolean {
    return Object.entries(pattern).every(([k, p]) => {
      if (!prefix.length && k === 'lists' && e.id.startsWith('spell:')) return fitsPattern(listed(e).lists, p)
      const path = [...prefix, k]
      const raw = rawField(e, path)
      if (plain(p) && !isBounds(p) && !Array.isArray(raw)) {
        if (raw === undefined && !rewrites.some((r) => couldTarget(r, e, carried) && patchTouches(r.set, path))) return false
        return fitsEntity(e, p, carried, path)
      }
      return fitsPattern(readField(e, path, carried), p)
    })
  }

  /** An entity with every plain change the character's rules make to it, evaluated lazily. */
  function changed(e: Entity, carried?: O): Entity {
    const raw = rawOf(e)
    const hits = rewrites.filter((r) => couldTarget(r, raw, carried))
    if (!hits.length) return raw
    let out = raw
    for (const r of hits) {
      try { if (rewriteApplies(r, raw, carried)) out = applyPatch(out, r.set) as Entity } catch (x) {
        if (!(x instanceof Unknown)) throw x
        skip(r.h.id, `its change to ${raw.id} needs ${x.message}`)
      }
    }
    return out
  }
  function changedById(id: string): Entity | undefined {
    const e = resolve(catalog, id)?.entity
    return e && changed(e)
  }

  // The changes those entities make to the character's own fields ------------------------

  const writes: Write[] = []
  /** What a pick names as a key, once for each time it was picked. */
  /** The loaded entities of a kind, one version of each: the edition in use where both are loaded. */
  const ofKind = (kind: string): Entity[] => known.byKind.get(kind) ?? []
  const keysOf = (at: unknown, holder: Gained): string[] | undefined => {
    if (typeof at === 'string') return [at]
    // A filter: every entity of the kind, as "each ability"
    if (plain(at) && typeof at.kind === 'string') {
      const picked = ofKind(at.kind).filter((e) => at.where === undefined || candidateFits(e, at.where))
      return picked.map((e) => untagged(e.id))
    }
    const key = plain(at) ? (plain(at.choose) ? at.choose.key : at.chosen) : undefined
    // `from` is the entity the choice is on, where it isn't this one; `value` reads a named value off each pick:
    // the damage type of the Draconic Ancestry chosen.
    const chooser = plain(at) && typeof at.from === 'string' ? gained.find((g) => matches(at.from as string, g.id)) : holder
    const answer = typeof key === 'string' ? chooser?.picks[key] : undefined
    if (answer === undefined) return undefined
    const ids = plain(answer) ? Object.entries(answer).flatMap(([k, n]) => Array<string>(n).fill(k)) : list(answer).map(String)
    if (plain(at) && typeof at.value === 'string') {
      const name = at.value
      return ids.flatMap((id) => { const v = (resolve(catalog, id)?.entity.values as O | undefined)?.[name]; return typeof v === 'string' ? [untagged(v)] : [] })
    }
    // Without its edition, unless that would name the other version: a 2014 spell picked beside its 2024 one.
    return ids.map((id) => { const e = resolve(catalog, id)?.entity; return e ? refTo(catalog, e) : untagged(id) })
  }
  /** What a proficiency is in: each key, with the test a filter about the character leaves on it. "A skill you are
   * proficient in" is every skill, each settled when it is read, without this feature's own proficiency. */
  type Proficient = { key: string; when?: O }
  const proficientIn = (entry: unknown, holder: Gained): Proficient[] | undefined => {
    // The test may stand beside others that narrow the candidates: "a tool you are proficient with".
    const where = plain(entry) && typeof entry.kind === 'string' && plain(entry.where) ? entry.where : undefined
    const parts = where ? (Array.isArray(where.all) ? where.all : [where]) : []
    const about = parts.find((p): p is O => plain(p) && ['proficient', 'has'].some((k) => p[k] === 'candidate'))
    const asks = about && ['proficient', 'has'].find((k) => about[k] === 'candidate')
    if (about && asks) {
      const rest = parts.filter((p) => p !== about)
      return ofKind((entry as O).kind as string).filter((e) => !rest.length || candidateFits(e, { all: rest }, holder))
        .map((e) => ({ key: untagged(e.id), when: { ...about, [asks]: e.id } }))
    }
    return keysOf(entry, holder)?.map((k) => ({ key: untagged(k) }))
  }
  const flatten = (set: unknown, segs: string[], holder: Gained, when: unknown, outer: { at?: string; where?: O } = {}, into: Write[] = writes) => {
    if (!plain(set)) { into.push({ segs, op: '$replace', operand: set, holder, when, ...outer }); return }
    let heres = [segs]
    const where = plain(set.$where) ? { where: set.$where } : {}
    if ('$where' in set) heres = [[...segs, '*']]
    if ('$at' in set) {
      const keys = keysOf(set.$at, holder)
      if (into === writes && plain(set.$at) && plain(set.$at.choose)) asked.push({ g: holder, choose: set.$at.choose })
      if (!keys) return
      heres = keys.map((k) => [...segs, k])
    }
    const at = '$at' in set && plain(set.$at) && typeof set.$at.kind === 'string'
    for (const here of heres)
      for (const [k, v] of Object.entries(set)) {
        if (k === '$where' || k === '$at') continue
        const key = { ...outer, ...(at ? { at: here[here.length - 1] } : {}), ...where }
        if (k === '$subtract') into.push({ segs: here, op: '$add', operand: v, negate: true, holder, when, ...key })
        else if (k === '$base' || k === '$add' || k === '$multiply' || k === '$atLeast' || k === '$atMost' || k === '$replace')
          into.push({ segs: here, op: k, operand: v, holder, when, ...key })
        else if (k.startsWith('$')) skip(holder.id, `the operator ${k} on \`${here.join('.')}\``)
        else flatten(v, [...here, k], holder, when, key, into)
      }
  }
  /** The spellcasting ability a `spell-access` effect names, or the one picked for it. */
  const abilityOf = (effect: O, g: Gained): string | undefined => {
    const ab = effect.ability
    const pick = plain(ab) ? g.picks[(plain(ab.choose) ? ab.choose.key : ab.chosen) as string] : ab
    return typeof pick === 'string' ? pick : undefined
  }
  const collectEffectWrites = (holder: Gained, effect: O, into: Write[] = writes) => {
    if (!plain(effect) || effect.to !== undefined) return
    if (effect.type === 'change' && effect.of === undefined) flatten(effect.set, [], holder, effect.when, {}, into)
    // A pool: its maximum and whatever else it declares, under `pools` by its key. What is left of it is worked out
    // from what the saved character has spent. An item's own pools (its charges) aren't worked out yet.
    if (effect.type === 'resource' && typeof effect.key === 'string' && holder.from !== 'inventory') {
      const at = ['pools', effect.key]
      into.push({ segs: [...at, 'max'], op: '$base', operand: effect.max ?? 'unlimited', holder, when: effect.when })
      for (const f of ['die', 'dc', 'start']) if (effect[f] !== undefined) into.push({ segs: [...at, f], op: '$base', operand: effect[f], holder, when: effect.when })
      for (const [k, v] of Object.entries((effect.values as O | undefined) ?? {})) into.push({ segs: [...at, 'values', k], op: '$base', operand: v, holder, when: effect.when })
    }
    // Spells given with their own spellcasting ability are a source of spellcasting, under the entity giving them,
    // so the spellcasting rules work out its save DC and attack bonus: Magic Initiate's, a species' innate spells.
    if (effect.type === 'spell-access' && effect.ability !== undefined) {
      const ability = abilityOf(effect, holder)
      if (ability) into.push({ segs: ['spellcasting', untagged(holder.id), 'ability'], op: '$base', operand: ability, holder, when: effect.when })
    }
    // A speed or a sense an effect gives is a starting value for that field: the best one applies.
    if (effect.type === 'speed' && typeof effect.mode === 'string')
      into.push({ segs: ['speeds', effect.mode, 'speed'], op: '$base', operand: effect.speed, holder, when: effect.when })
    if (effect.type === 'sense' && typeof effect.sense === 'string')
      into.push({ segs: ['senses', effect.sense, 'range'], op: '$base', operand: effect.range, holder, when: effect.when })
    // A spell given with its own uses has a pool named after the spell, as an activity's uses are named after
    // its key. Two sources of the same free spell add up.
    if (effect.type === 'spell-access' && plain(effect.uses) && effect.uses.max !== undefined)
      for (const entry of list(effect.spells)) {
        let ids: string[] | undefined
        try { ids = keysOf(entry, holder) } catch (e) { if (!(e instanceof Unknown)) throw e }
        for (const id of ids ?? []) if (id.startsWith('spell:'))
          into.push({ segs: ['pools', id.slice('spell:'.length), 'max'], op: '$add', operand: effect.uses.max, holder, when: effect.when })
      }
    // Proficiency is a number under `proficiencies`, by what it is in: how many times the proficiency
    // bonus counts (half, once, or twice for expertise). The highest applies.
    if (effect.type === 'proficiency') {
      const times = TIMES[(effect.level as string | undefined) ?? 'proficient']
      if (times === undefined) { skip(holder.id, `a proficiency at the level "${effect.level}"`); return }
      for (const entry of list(effect.in)) {
        let keys: Proficient[] | undefined
        try { keys = proficientIn(entry, holder) } catch (e) { if (!(e instanceof Unknown)) throw e; skip(holder.id, `its proficiency needs ${e.message}`); continue }
        // "A tool you are proficient with" asks without this effect's own writes, but with the rest of the
        // entity's: a feature that gives a tool's proficiency and expertise in tools you have doubles that tool,
        // and a feat's expertise can go to the skill the feat gives.
        const chosen = plain(entry) && plain(entry.choose)
        const self = chosen || keys?.some((k) => k.when) ? { ...holder } : holder
        if (into === writes && chosen) asked.push({ g: holder, choose: (entry as O).choose as O, when: effect.when, self })
        // A proficiency only on some rolls is the roll's to list, as advantage on them is.
        if (!keys || inPlay(effect.when)) continue
        for (const { key, when } of keys) {
          const both = [effect.when, when].filter((t) => t !== undefined)
          into.push({ segs: ['proficiencies', key], op: '$atLeast', operand: times, holder: when || chosen ? self : holder, when: both.length > 1 ? { all: both } : both[0] })
        }
      }
    }
  }
  // Which character paths an effect can write, without testing its `when`, so `read()` works out an entity's
  // rewritten effects only for paths they can reach.
  const setPaths = (set: unknown, segs: string[], holder: Gained, out: string[][]) => {
    if (!plain(set)) { if (segs.length) out.push(segs); return }
    let heres = [segs]
    if ('$where' in set) heres = [[...segs, '*']]
    if ('$at' in set) {
      let keys: string[] | undefined
      try { keys = keysOf(set.$at, holder) } catch { keys = undefined }
      heres = keys?.length ? keys.map((k) => [...segs, k]) : [[...segs, '*']]
    }
    for (const here of heres)
      for (const [k, v] of Object.entries(set)) {
        if (k === '$where' || k === '$at') continue
        if (k.startsWith('$')) { if (here.length) out.push(here) }
        else setPaths(v, [...here, k], holder, out)
      }
  }
  const effectPaths = (effect: O, holder: Gained, out: string[][]) => {
    if (effect.to !== undefined) return
    if (effect.type === 'change' && effect.of === undefined) setPaths(effect.set, [], holder, out)
    if (effect.type === 'resource' && typeof effect.key === 'string' && holder.from !== 'inventory')
      out.push(['pools', effect.key, '*'])
    if (effect.type === 'spell-access') {
      if (effect.ability !== undefined) out.push(['spellcasting', untagged(holder.id), 'ability'])
      if (plain(effect.uses) && effect.uses.max !== undefined) out.push(['pools', '*', 'max'])
    }
    if (effect.type === 'speed') out.push(['speeds', typeof effect.mode === 'string' ? effect.mode : '*', 'speed'])
    if (effect.type === 'sense') out.push(['senses', typeof effect.sense === 'string' ? effect.sense : '*', 'range'])
    if (effect.type === 'proficiency') out.push(['proficiencies', '*'])
  }
  const patternMayWrite = (p: string[], segs: string[]): boolean => {
    const n = Math.min(p.length, segs.length)
    for (let i = 0; i < n; i++) if (p[i] !== '*' && p[i] !== segs[i]) return false
    return p.length >= segs.length || p[p.length - 1] === '*'
  }
  // An entity whose `effects` a rule may rewrite makes its writes when `read()` asks for a path they can reach, from
  // its effects as rewritten then, so rewrites compose and a read elsewhere never tests their conditions. The paths
  // come from its effects as each rewrite alone would leave them and as all of them in turn would.
  const dynamicEffects: { holder: Gained; patterns: string[][] }[] = []
  for (const holder of gained) {
    const base = baseEffectsOf(holder)
    const effRewrites = rewrites.filter((r) => couldTarget(r, holder.entity, holder.carried) && patchTouches(r.set, ['effects']))
    if (!effRewrites.length) {
      for (const effect of base) collectEffectWrites(holder, effect)
      continue
    }
    const raw = rawOf(holder.entity).effects
    const versions = [base]
    let all = raw
    for (const r of effRewrites) {
      versions.push(expandEffects(holder, patchAt(raw, r.set, ['effects'])))
      versions.push(expandEffects(holder, all = patchAt(all, r.set, ['effects'])))
    }
    const patterns: string[][] = []
    for (const effects of versions) for (const effect of effects) effectPaths(effect, holder, patterns)
    if (patterns.length) dynamicEffects.push({ holder, patterns })
  }

  // An activity with its own uses is a pool by the activity's key.
  const dynamicActivities: Gained[] = []
  for (const holder of gained) {
    if (holder.from === 'inventory') continue
    if (rewrites.some((r) => couldTarget(r, holder.entity, holder.carried) && patchTouches(r.set, ['activities']))) {
      dynamicActivities.push(holder)
      continue
    }
    for (const a of list(rawOf(holder.entity).activities))
      if (plain(a) && typeof a.key === 'string' && plain(a.uses))
        writes.push({ segs: ['pools', a.key, 'max'], op: '$base', operand: a.uses.max, holder, when: undefined, option: a.when })
  }

  // Each class level gives a Hit Die of the class's size, and each size is its own pool: a fighter 3 / wizard 2 has
  // 3d10 and 2d6.
  for (const holder of gained) {
    if (holder.from !== 'classes') continue
    const sides = typeof holder.entity.hitDie === 'string' ? resolve(catalog, holder.entity.hitDie)?.entity.sides : undefined
    const levels = Object.entries(character.classes).find(([c]) => matches(c, holder.id) || matches(holder.id, c))?.[1].length
    if (typeof sides !== 'number' || !levels) continue
    writes.push({ segs: ['pools', `hit-dice-d${sides}`, 'max'], op: '$add', operand: levels, holder, when: undefined })
    writes.push({ segs: ['pools', `hit-dice-d${sides}`, 'die'], op: '$base', operand: `d${sides}`, holder, when: undefined })
    // Each size is a pool of the hit-dice group, which a rest and a cost name.
    writes.push({ segs: ['pools', `hit-dice-d${sides}`, 'group'], op: '$base', operand: 'hit-dice', holder, when: undefined })
  }

  /** What a pool has used: what the saved character says it spent, or for a pool it has never spent from, what its
   *  `start` leaves unfilled (death saves start empty); and what it stores. `place` is the character or a carried item. */
  const spentOf = (key: string, max: unknown, start: unknown, place: O = character): number =>
    (savedPool(place, key).spent ?? (typeof start === 'number' && typeof max === 'number' ? Math.max(0, max - start) : 0)) + storedTake(place, key)

  // Reading a field -----------------------------------------------------------------------

  // A field nothing else stores is read from the species, and then from the species it is a kind of.
  const lineage: Entity[] = []
  for (let at = character.species?.species as unknown; typeof at === 'string' && lineage.length < 4; at = lineage[lineage.length - 1]?.parent) {
    const e = resolve(catalog, at)?.entity
    if (!e) break
    lineage.push(e)
  }
  const stored = (segs: string[]): unknown => {
    for (const from of [character, ...lineage]) {
      let at: unknown = from
      for (const s of segs) at = plain(at) ? at[s] : Array.isArray(at) ? at[Number(s)] : undefined
      // A species with several sizes offers a choice of one, answered under the species as `size`.
      if (segs.length === 1 && segs[0] === 'size' && Array.isArray(at)) {
        const g = gained.find((x) => rawOf(x.entity) === from)
        if (g && !asked.some((q) => q.g === g && q.choose.key === 'size')) asked.push({ g, choose: { key: 'size', name: 'Size', from: at } })
        const pick = g?.picks.size
        if (typeof pick === 'string' && at.some((x) => typeof x === 'string' && matches(x, pick))) return pick
      }
      if (at !== undefined) return at
    }
    return undefined
  }

  /** A ranked id, such as a size, as a number: its rank. Anything else as it is. */
  const ranked = (x: unknown): unknown => {
    const rank = typeof x === 'string' && x.includes(':') ? resolve(catalog, x)?.entity.rank : undefined
    return typeof rank === 'number' ? rank : x
  }
  const number = (v: unknown, holder: Gained): number => {
    const n = ranked(value(v, holder))
    if (n === undefined && typeof v === 'string') return 0 // a path that reads nothing counts as 0, as a missing field does for `$add`
    if (typeof n !== 'number') throw new Unknown(`a number from ${JSON.stringify(v).slice(0, 60)}`)
    return n
  }

  /** The paths a path with `*` segments stands for: one for every entry there is. */
  const expand = (path: string): string[] => {
    const segs = path.split('.')
    const star = segs.indexOf('*')
    if (star < 0) return [path]
    const at = read(segs.slice(0, star).join('.'))
    const keys = Array.isArray(at) ? at.map((_, i) => String(i)) : plain(at) ? Object.keys(at) : []
    return keys.flatMap((k) => expand([...segs.slice(0, star), k, ...segs.slice(star + 1)].join('.')))
  }
  /** The numbers a `sum`, `max`, or `min` works on: its list, or its one value worked out for every entry its `*` path reads. */
  const each = (arg: unknown, holder: Gained): number[] => {
    if (Array.isArray(arg)) return arg.map((x) => number(x, holder))
    const text = JSON.stringify(arg)
    const star = /"([^"]*\.\*[^"]*)"/.exec(text)?.[1]
    if (!star) return [number(arg, holder)]
    return expand(star).map((p) => number(JSON.parse(text.replaceAll(JSON.stringify(star), JSON.stringify(p))), holder))
  }

  /** The pools an item has of its own, by key: the most each holds, what this carried item has spent, and what is left. */
  const itemPools = (g: Gained): Record<string, ItemPool> => {
    const out: Record<string, ItemPool> = {}
    for (const effect of list(g.item ? readField(g.item, ['effects'], g.carried) : undefined)) {
      if (!plain(effect) || effect.type !== 'resource' || typeof effect.key !== 'string') continue
      const max = effect.max === undefined ? 'unlimited' : value(effect.max, g)
      const spent = spentOf(effect.key, max, effect.start === undefined ? undefined : value(effect.start, g), g.carried ?? {})
      const stored = storedIn(g.carried, effect.key)
      out[effect.key] = { max, spent, current: typeof max === 'number' ? Math.max(0, max - spent) : max, recover: list(effect.recover).filter(plain), ...stored.length && { stored } }
    }
    return out
  }

  // The proficiencies a roll has only on itself, by its event: read with the character's own, the higher counting.
  const rollProficiencies = new WeakMap<object, Record<string, number>>()
  const withRolls = (path: string, holder: Gained, v: unknown): unknown => {
    const own = holder.event && path.startsWith('proficiencies.') ? rollProficiencies.get(holder.event)?.[path.slice('proficiencies.'.length)] : undefined
    return own === undefined ? v : Math.max(typeof v === 'number' ? v : 0, own)
  }
  const thisField = (path: string, holder: Gained): unknown =>
    readField(holder.item ?? holder.entity, path.split('.').slice(1), holder.carried)
  function value(v: unknown, holder: Gained): unknown {
    if (typeof v === 'number' || typeof v === 'boolean') return v
    if (typeof v === 'string' && v.startsWith('this.')) {
      // An item's own pool: its charges, and what is left of them after what the carried item has spent.
      const pool = /^this\.pools\.([^.]+)\.(max|current|spent)$/.exec(v)
      if (pool && holder.item) {
        const of = itemPools(holder)[pool[1]]
        if (!of) throw new Unknown(`\`${v}\`, a pool ${holder.item.id} doesn't have`)
        return of[pool[2] as 'max' | 'current' | 'spent']
      }
      // A field of the entity the rule is on (for a rule applied to an item, the item). One that holds a value is worked out.
      const at = thisField(v, holder)
      if (at === undefined) throw new Unknown(`\`${v}\`, which ${(holder.item ?? holder.entity).id} doesn't have`)
      return typeof at === 'number' ? at : value(at, holder)
    }
    if (typeof v === 'string' && v.startsWith('event.')) {
      // A field of the event being handled: the damage taken, the level a level gained reaches. A spell the sheet
      // shows at a slot level is cast at it.
      const x = v.split('.').slice(1).reduce<unknown>((at, s) => (plain(at) ? at[s] : undefined), { ...holder.slot !== undefined && { slot: holder.slot }, ...holder.event })
      if (x === undefined) throw new Unknown(`\`${v}\`, which only the event shows`)
      return x
    }
    if (typeof v === 'string' && v.includes('{')) {
      // A segment in braces is a pick, a field of the roll being tested, or the key a `$at` is at
      let missing = false
      const path = v.replace(/\{([a-z0-9.-]+)\}/g, (_m, name: string) => {
        const field = name.split('.').reduce<unknown>((at, s) => (plain(at) ? at[s] : undefined), holder.event)
        const key = holder.picks[name] ?? field ?? (name === 'at' ? holder.at : undefined)
          ?? (holder.entry !== undefined ? read(`${holder.entry}.${name}`) : undefined)
        if (typeof key !== 'string') { missing = true; return '' }
        return untagged(key)
      })
      return missing ? undefined : withRolls(path, holder, read(path))
    }
    if (typeof v === 'string') return DICE.test(v) || v === 'unlimited' || !PATH.test(v) ? v : withRolls(v, holder, read(v))
    if (!plain(v)) throw new Unknown(`the value ${JSON.stringify(v)}`)
    if (typeof v.kind === 'string') return v // a filter, kept as written: the spells a class prepares from
    // The speed being moved with: a creature with one speed can only be moving with that one.
    if (v.speed === 'in-use' && (v.of === undefined || v.of === 'self')) {
      const speeds = Object.values((read('speeds') ?? {}) as Record<string, O>).map((x) => x.speed).filter((x) => typeof x === 'number' && x > 0)
      if (speeds.length !== 1) throw new Unknown('the speed being moved with, which only play knows')
      return speeds[0]
    }
    if ('sum' in v && Array.isArray(v.sum)) {
      // Dice stay dice, with the numbers added up after them: "1d6+3"
      const parts = v.sum.map((x) => ranked(value(x, holder)) ?? 0)
      const n = parts.filter((x) => typeof x === 'number').reduce<number>((a, x) => a + x, 0)
      const dice = parts.filter((x) => typeof x === 'string' && DICE.test(x))
      if (dice.length + parts.filter((x) => typeof x === 'number').length !== parts.length) throw new Unknown(`a sum of ${JSON.stringify(v.sum).slice(0, 60)}`)
      return dice.length ? dice.join('+') + (n ? (n > 0 ? '+' : '') + n : '') : n
    }
    if ('sum' in v) return each(v.sum, holder).reduce<number>((a, x) => a + x, 0)
    if (plain(v.dice)) {
      const die = value(v.dice.die, holder)
      const plus = v.dice.plus === undefined ? 0 : number(v.dice.plus, holder)
      return `${number(v.dice.count, holder)}d${String(die).replace(/^d/, '')}${plus ? (plus > 0 ? '+' : '') + plus : ''}`
    }
    if ('max' in v) return Math.max(...each(v.max, holder))
    if ('min' in v) return Math.min(...each(v.min, holder))
    if ('times' in v) return number(v.times, holder) * number(v.by, holder)
    if ('divide' in v) {
      const q = number(v.divide, holder) / (v.by as number)
      return v.round === 'up' ? Math.ceil(q) : Math.floor(q)
    }
    if ('byLevel' in v) {
      const level = typeof v.of === 'string' ? levels[untagged(v.of)] ?? 0 : levels.total
      const step = Object.keys(v.byLevel as O).map(Number).filter((l) => l <= level).sort((a, b) => b - a)[0]
      if (step === undefined) throw new Unknown(`a value by level, below its first level`)
      return value((v.byLevel as O)[String(step)], holder)
    }
    if ('if' in v) return value(test(v.if, holder) ? v.then : v.else, holder)
    if (typeof v.spellcasting === 'string') {
      // A rule reading the casting of the spell a roll is for: a spell's attack roll adds its spell attack bonus
      const spell = holder.ability === undefined ? holder.event?.spell : undefined
      const cast = typeof spell === 'string' ? castings().find((g) => g.id === spell && (holder.event?.ability === undefined || g.ability === holder.event.ability)) : undefined
      if (cast) return casting(cast, v.spellcasting)
      if (holder.ability === undefined) throw new Unknown('a number of the casting, which only a spell being cast shows')
      return casting(holder, v.spellcasting)
    }
    // How many carried things a filter picks: the weapons held, the items attuned.
    if (plain(v.count) && v.count.pool === 'object') {
      const fits = (g: Gained, w: unknown): boolean => {
        if (w === undefined) return true
        if (!plain(w)) throw new Unknown(`the filter ${JSON.stringify(w)}`)
        if (Array.isArray(w.all)) return w.all.every((x) => fits(g, x))
        if (Array.isArray(w.any)) return w.any.some((x) => fits(g, x))
        if ('not' in w) return !fits(g, w.not)
        // "one you hold": the fields the saved character keeps on it
        if (w.creature === 'self' && plain(w.where) && w.where.has === 'candidate') return w.where.match === undefined || fitsPattern(carriedAs(g.carried), w.where.match)
        return candidateFits(g.item!, w, holder, g.carried)
      }
      return gained.filter((g) => g.from === 'inventory' && g.item && fits(g, (v.count as O).where)).length
    }
    if (plain(v.bonus)) {
      // What the rules add to a roll with these fields. A skill with no ability named uses its own.
      const fields: O = Object.fromEntries(Object.entries(v.bonus).map(([k, x]) => {
        const name = typeof x === 'string' ? /^\{([a-z0-9-]+)\}$/.exec(x)?.[1] : undefined
        return [k, name === undefined ? x : holder.picks[name] ?? holder.event?.[name] ?? (name === 'at' ? holder.at : undefined)]
      }))
      if (fields.ability === undefined && typeof fields.skill === 'string') fields.ability = resolve(catalog, fields.skill)?.entity.ability
      return roll(fields).total
    }
    if (typeof v.table === 'string') {
      // A table's column at a level: the level `by` gives, or the level in the class the rule came from.
      const id = v.table.startsWith('table:') ? v.table : value(v.table, holder)
      const table = typeof id === 'string' ? resolve(catalog, id)?.entity : undefined
      if (!table) throw new Unknown(`the table ${v.table}, which isn't loaded`)
      const level = v.by !== undefined ? number(v.by, holder) : table.axis === 'character-level' ? levels.total
        : holder.class ? levels[untagged(holder.class)] ?? 0 : undefined
      if (level === undefined) throw new Unknown(`the level ${v.table} is read at`)
      const row = (table.rows as { level: number; cells: O }[]).filter((r) => r.level <= level).sort((a, b) => b.level - a.level)[0]
      // Below a table's first row, or in a column a row leaves out, there is nothing: no slots of that level yet.
      return row?.cells[(v.column as string | undefined) ?? Object.keys(row.cells)[0]] ?? 0
    }
    // A named value of the entity the rule is on, or of another, as the character's rules change it: Hunter's Mark's die
    if (typeof v.value === 'string' && !('chosen' in v)) {
      const ofG = typeof v.from === 'string' ? gained.find((g) => matches(v.from as string, g.id)) : undefined
      const of = typeof v.from === 'string' ? ofG?.entity ?? resolve(catalog, v.from)?.entity : holder.item ?? holder.entity
      const ofCarried = typeof v.from === 'string' ? ofG?.carried : holder.carried
      const x = of ? readField(of, ['values', v.value], ofCarried) : undefined
      if (x === undefined) throw new Unknown(`the value "${v.value}", which ${of?.id ?? v.from} doesn't have`)
      return typeof x === 'number' || typeof x === 'string' ? x : value(x, holder)
    }
    if ('chosen' in v && v.value === undefined && v.from === undefined) {
      const answer = holder.picks[v.chosen as string]
      if (answer === undefined) throw new Unknown(`the pick "${v.chosen}", which isn't answered`)
      return answer
    }
    throw new Unknown(`the value {${Object.keys(v).join(', ')}}`)
  }

  /** A test of the character. An `any` or `all` is settled by the parts that can be evaluated when they decide it. */
  /** A field as a test on an entity's own effect sees it: without that entity's changes to the field, so
   *  "if you already have this proficiency" doesn't count the proficiency the entity itself gives. */
  const without = (path: string, holder: Gained): unknown =>
    writes.some((w) => w.holder === holder && w.segs.join('.') === path) ? read(path, holder) : read(path)
  // The rolls the sheet makes, and what such a roll knows about itself. While `aboutRoll` is set, a test asks only
  // whether a rule is about this kind of roll, so what only play shows counts as matching.
  const sheetRolls = new WeakSet<object>()
  const sheetKnows = ['roll', 'ability', 'skill', 'attack', 'spell', 'slot']
  let aboutRoll = false
  function test(p: unknown, holder: Gained): boolean {
    if (!plain(p)) throw new Unknown(`the test ${JSON.stringify(p)}`)
    if ('all' in p || 'any' in p) {
      const all = 'all' in p
      let unknown: Unknown | undefined
      for (const part of list(all ? p.all : p.any)) {
        try { if (test(part, holder) !== all) return !all } catch (e) { if (!(e instanceof Unknown)) throw e; unknown = e }
      }
      if (unknown) throw unknown
      return all
    }
    if ('not' in p) return !test(p.not, holder)
    if ('compare' in p) {
      // A field the entity doesn't have passes no comparison: armor with no Strength requirement.
      if (typeof p.compare === 'string' && p.compare.startsWith('this.') && thisField(p.compare, holder) === undefined) return false
      if (p.equals !== undefined) return value(p.compare, holder) === p.equals
      const own = typeof p.compare === 'string' && PATH.test(p.compare) && !p.compare.includes('{') && !/^(this|event)\./.test(p.compare) ? ranked(without(p.compare, holder)) : undefined
      const n = typeof own === 'number' ? own : number(p.compare, holder)
      return within(n, Object.fromEntries(BOUNDS.filter((b) => p[b] !== undefined).map((b) => [b, number(p[b], holder)])))
    }
    if ('has' in p && (p.chosen === undefined || plain(p.chosen)) && p.source === undefined) {
      // A filter: a spell known that fits it, or anything gained of its kind that does.
      if (plain(p.has) && typeof p.has.kind === 'string') {
        const of = p.has
        if (of.kind === 'spell') return spells().some((h) => { const e = resolve(catalog, h.spell)?.entity; return !!e && (of.where === undefined || candidateFits(e, of.where, holder)) })
        return gained.some((g) => g.entity.id.startsWith(`${of.kind}:`) && (of.where === undefined || candidateFits(g.entity, of.where, holder, g.carried)))
      }
      const refs = list(p.has)
      if (refs.some((r) => typeof r !== 'string')) throw new Unknown('a test for something picked by a filter')
      // `chosen` narrows to one whose pick is this: a Hunter who chose Colossus Slayer. An unanswered pick is no pick.
      const picked = (g: Gained) => Object.entries((p.chosen ?? {}) as O).every(([key, want]) =>
        list(plain(g.picks[key]) ? Object.keys(g.picks[key] as O) : g.picks[key]).some((x) => typeof x === 'string' && typeof want === 'string' && (matches(want, x) || matches(x, want))))
      // `match` is how an item is carried: the fields the saved character keeps on it.
      // A spell is had when some effect gives it or lets the character pick it: Agonizing Blast's Eldritch Blast.
      if (p.match === undefined && p.chosen === undefined && refs.some((r) => (r as string).startsWith('spell:'))
        && spells().some((h) => refs.some((r) => matches(r as string, h.spell) || matches(h.spell, r as string)))) return true
      return gained.some((g) => rawOf(g.entity) !== (requiring && rawOf(requiring)) && picked(g) && (p.match === undefined || (g.from === 'inventory' && fitsPattern(carriedAs(g.carried), p.match)))
        && refs.some((r) => r === 'this' ? (holder.carried ? g.carried === holder.carried && g.from === 'inventory' : g.entity === holder.entity && g.from === holder.from)
          : matches(r as string, g.id) || groupsOf(g.entity).has(r as string)))
    }
    if (typeof p.proficient === 'string') {
      // Proficiency with something, or with any group it is in: a longsword is a martial weapon.
      const it = p.proficient === 'this' ? holder.item ?? holder.entity : resolve(catalog, p.proficient)?.entity
      const keys = it ? [...(kinds.get(it.id) ?? [it.id]), ...groupsOf(it)] : [p.proficient]
      const need = p.level === 'expertise' ? 2 : 1
      return keys.some((k) => ((withRolls(`proficiencies.${untagged(k)}`, holder, without(`proficiencies.${untagged(k)}`, holder)) as number | undefined) ?? 0) >= need)
    }
    if ('class' in p && typeof p.class === 'string' && p.class.startsWith('class:')) return (levels[untagged(p.class)] ?? 0) > 0
    if ('match' in p && plain(p.match) && !('event' in p)) {
      return Object.entries(p.match).every(([field, pattern]) => {
        if (plain(pattern) && !isBounds(pattern)) throw new Unknown(`a match on \`${field}\` by its parts`)
        if (isBounds(pattern)) {
          const n = ranked(without(field, holder))
          return typeof n === 'number' && within(n, Object.fromEntries(Object.entries(pattern).map(([b, x]) => [b, number(x, holder)])))
        }
        return fitsPattern(without(field, holder), pattern)
      })
    }
    if ('event' in p) {
      const event = holder.event
      if (!event) throw new Unknown('a test of what is happening in play')
      if (!list(p.event).some((e) => matches(e as string, event.event as string))) return false
      // What happens in play says who did it and to whom when it wasn't the character: damage a player enters was dealt
      // by someone else. Left out, it is the character's own. Play doesn't say which other creature, so whether it is
      // one a test names can't be told, unless the test takes any creature.
      const party = (want: unknown, have: unknown): boolean | undefined => {
        if (want === undefined) return true
        if (want === 'self') return have !== 'other'
        const pool = plain(want) && typeof want.pool === 'string' ? want : undefined
        if (have !== 'other') return pool?.includeSelf === true ? (pool.where === undefined || undefined) : false
        return pool?.pool === 'any' && pool.where === undefined ? true : undefined
      }
      const by = party(p.by, event.by), subject = party(p.subject, event.subject)
      if (by === false || subject === false) return false
      const fits = Object.entries((p.match as O | undefined) ?? {}).every(([field, pattern]) => {
        const have = event[field]
        // `this` is the entity the rule is on: for an item, the carried copy the event is about (`index` in the inventory).
        if (pattern === 'this') return typeof have === 'string' && (have === holder.entity.id || matches(have, holder.entity.id))
          && (typeof event.index !== 'number' || !holder.carried || (character.inventory as O[] | undefined)?.[event.index] === holder.carried)
        // A sheet's roll says what kind of roll it is; what the die shows and what the roll answers are play.
        if (have === undefined && sheetRolls.has(event) && !sheetKnows.includes(field)) {
          if (aboutRoll) return true
          throw new Unknown(`the roll's ${field}, which only play shows`)
        }
        if (pattern === true) return have !== undefined && have !== false
        if (plain(pattern) && field === 'attack') return plain(have) && withAttack(have, pattern, holder)
        if (isBounds(pattern)) return typeof have === 'number' && within(have, Object.fromEntries(Object.entries(pattern).map(([b, x]) => [b, number(x, holder)])))
        if (plain(pattern)) return false // a part of the roll the sheet doesn't have
        return list(pattern).some((want) => typeof want === 'string' && typeof have === 'string' ? isA(have, want) : want === have)
      })
      if (fits && (by === undefined || subject === undefined)) throw new Unknown(`which creature ${by === undefined ? 'acts' : 'it happens to'}, which play doesn't say`)
      return fits
    }
    // Play doesn't watch for a test turning true.
    if ('becomes' in p) throw new Unknown('the moment a test turns true, which play doesn\'t watch for')
    // The spell a roll or an activity is about: on the sheet, a roll's `spell`, or the spell whose activity it is.
    if ('spell' in p && Object.keys(p).length === 1) {
      const id = holder.event ? holder.event.spell : holder.id.startsWith('spell:') ? holder.id : undefined
      if (id === undefined) {
        if (holder.event && sheetRolls.has(holder.event)) return false
        throw new Unknown('the spell being cast, which only play shows')
      }
      return spellFits(id as string, p.spell, holder)
    }
    if ('prose' in p) throw new Unknown(`a test still in words: "${(p.prose as O).text}"`)
    throw new Unknown(`the test {${Object.keys(p).join(', ')}}`)
  }

  /** Whether a spell is one a test names: by id, or by a spell filter. */
  const spellFits = (id: string, want: unknown, holder: Gained): boolean => {
    if (typeof want === 'string' || Array.isArray(want)) return list(want).some((w) => typeof w === 'string' && (matches(w, id) || matches(id, w)))
    if (plain(want) && want.kind === 'spell') {
      const entity = resolve(catalog, id)?.entity
      return entity !== undefined && (want.where === undefined || candidateFits(entity, want.where, holder))
    }
    throw new Unknown(`the spell filter ${JSON.stringify(want)}`)
  }

  /** Whether the attack a roll belongs to fits a pattern: its range, what it is made by, and the item it is made with. */
  const withAttack = (attack: O, pattern: O, holder: Gained): boolean => Object.entries(pattern).every(([k, want]) => {
    // A list is any of them: an attack via a weapon or unarmed.
    if (k === 'range') return attack.range === 'melee-or-ranged' || list(want).includes(attack.range)
    if (k === 'via') return list(want).includes(attack.via)
    if (k === 'hands') return list(want).includes(attack.hands)
    if (k === 'item') {
      // The item picked in a choice: the weapon a feature picked to fight with
      if (plain(want) && (plain(want.choose) || typeof want.chosen === 'string')) return list(bounded(want, holder)).some((id) => withAttack(attack, { item: id }, holder))
      if (typeof attack.item === 'string') return want === true || want === attack.item
      const it = attack.item as Gained | undefined
      if (!it) return false
      if (want === true) return true
      if (want === 'this') return holder.carried !== undefined && it.carried === holder.carried
      if (typeof want === 'string') return (kinds.get(it.id) ?? [it.id]).some((id) => matches(want, id)) || groupsOf(it.entity).has(want)
      if (plain(want) && want.kind === 'item') return want.where === undefined || candidateFits(it.entity, want.where, holder, it.carried)
    }
    throw new Unknown(`a fact about the attack the sheet doesn't have: \`${k}\``)
  })

  /** Whether an id is another, or a kind of it: a saving throw is a D20 Test. */
  const isA = (id: string, want: string): boolean => {
    for (let at: unknown = id, n = 0; typeof at === 'string' && n < 8; at = resolve(catalog, at)?.entity.isA, n++) if (matches(want, at)) return true
    return false
  }

  /** Whether a write applies, and its operand; undefined, and a note, when either can't be evaluated. */
  const settle = (w: Write, entry?: string): unknown => {
    try {
      if (w.at !== undefined || entry !== undefined) w = { ...w, holder: { ...w.holder, at: w.at ?? entry?.split('.').pop(), entry } }
      if (w.when !== undefined && !test(w.when, w.holder)) return undefined
      // An activity that is one option of a pick has no pool when another option was picked: a Cleric whose Blessed
      // Strikes are Divine Strike has no use of Potent Spellcasting's healing. Nor does one gained at a later class
      // level: Tireless before Ranger level 10. The rest of an activity's `when` is about play, and the pool stands.
      const build = (t: unknown) => plain(t) && (('has' in t && plain(t.chosen)) || (typeof t.compare === 'string' && t.compare.startsWith('levels.')))
      if (list(plain(w.option) && 'all' in w.option ? w.option.all : w.option).some((t) => build(t) && !test(t, w.holder))) return undefined
      if (plain(w.operand) && 'upTo' in w.operand) {
        const cap = w.operand.upTo === 'maximum' ? read(['abilityMaximums', w.segs[w.segs.length - 1]].join('.')) : value(w.operand.upTo, w.holder)
        if (typeof cap !== 'number') throw new Unknown(`the cap ${JSON.stringify(w.operand.upTo)}`)
        return { amount: number(w.operand.amount, w.holder), upTo: cap }
      }
      const v = value(w.operand, w.holder)
      return w.negate ? -number(v, w.holder) : v
    } catch (e) {
      if (!(e instanceof Unknown)) throw e
      skip(w.holder.id, `its change to \`${w.segs.join('.')}\` needs ${e.message}`)
      return undefined
    }
  }

  // The numeric pipeline of design/model/effects.md, "How effects combine": the stored
  // value or the best `$base`, then adds, capped adds from the lowest cap up, multipliers, floors, ceilings,
  // and last a value set outright.
  // A change whose own `when` asks about the field it changes is asking how the field stands without it:
  // "if you already have this proficiency". `without` leaves that entity's changes out.
  const settling = new Map<string, Gained>()
  // Each holder a read leaves out, by a number of its own: a gained entity, or one effect's part of it.
  const marks = new Map<Gained, number>()
  const markOf = (g: Gained): number => marks.get(g) ?? (marks.set(g, marks.size), marks.size - 1)
  function read(path: string, without?: Gained): unknown {
    let segs = path.split('.')
    if (segs[0] === 'self') segs = segs.slice(1)
    if (PATH_ROOTS.includes(segs[0])) throw new Unknown(`a read of \`${path}\`, which isn't the character's own field`)
    if (segs.some((s) => s.startsWith('{'))) throw new Unknown(`a read of \`${path}\`, through a pick`)
    const key = segs.join('.')
    if (segs[0] === 'levels') {
      if (segs.length !== 2) return levels
      if (levels[untagged(segs[1])] !== undefined) return levels[untagged(segs[1])]
      // A state's levels: Exhaustion 2. A state held more than once, as Concentrating on two spells, counts each copy.
      return gained.filter((g) => (g.from === 'states' || g.from.startsWith('implied by')) && matches(segs[1], g.id))
        .reduce((n, g) => { const l = (g.place as { level?: unknown } | undefined)?.level; return n + (typeof l === 'number' ? l : 1) }, 0)
    }
    // What is left of a pool: its maximum less what has been spent.
    if (segs[0] === 'pools' && segs.length === 3 && (segs[2] === 'current' || segs[2] === 'spent')) {
      const max = read(`pools.${segs[1]}.max`)
      const spent = spentOf(segs[1], max, read(`pools.${segs[1]}.start`))
      return segs[2] === 'spent' ? spent : typeof max === 'number' ? Math.max(0, max - spent) : max
    }
    const mark = (without ? `${key}|${markOf(without)}` : key) + (choiceAt ? `@${choiceAt.cls}:${choiceAt.i}` : '')
    if (memo.has(mark)) return memo.get(mark)
    if (reading.has(mark)) {
      if (evaluatingRewrites.size) throw new RewriteCycle(mark, [...evaluatingRewrites])
      const asker = settling.get(key)
      if (without || !asker) throw new Unknown(`\`${key}\`, which depends on itself`)
      return read(path, asker)
    }
    reading.add(mark)
    try {
      const base = stored(segs)
      const dyn: Write[] = []
      for (const { holder, patterns } of dynamicEffects) {
        if (holder === without || !patterns.some((p) => patternMayWrite(p, segs))) continue
        for (const effect of effectsOf(holder)) collectEffectWrites(holder, effect, dyn)
      }
      if (dynamicActivities.length && patternMayWrite(['pools', '*', 'max'], segs)) {
        for (const holder of dynamicActivities) {
          if (holder === without) continue
          for (const a of list(holder.entity.activities))
            if (plain(a) && typeof a.key === 'string' && plain(a.uses))
              dyn.push({ segs: ['pools', a.key, 'max'], op: '$base', operand: a.uses.max, holder, when: undefined, option: a.when })
        }
      }
      const allWrites = dyn.length ? [...writes, ...dyn] : writes
      // A `$where: true` reaches every entry there is: one that is stored, or that a rule writes by name.
      const exists = (prefix: string[]) => stored(prefix) !== undefined
        || allWrites.some((w) => w.segs.length >= prefix.length && prefix.every((s, i) => w.segs[i] === s))
      // With a pattern, the entry's own fields have to fit it: {"slots": true} is every entry that has `slots`.
      const fits = (w: Write, i: number) => exists(segs.slice(0, i + 1)) && (!w.where
        || Object.entries(w.where).every(([k, pattern]) => fitsPattern(read([...segs.slice(0, i + 1), k].join('.')), pattern)))
      const later = (w: Write) => { const at = choiceAt && levelOf.get(w.holder.place); return !!at && at.cls === choiceAt!.cls && at.i > choiceAt!.i }
      const hits = allWrites.filter((w) => w.holder !== without && !later(w) && w.segs.length === segs.length && w.segs.every((s, i) => s === segs[i] || s === '*')
        && w.segs.every((s, i) => s !== '*' || fits(w, i)))
      const entryOf = (w: Write) => { const i = w.segs.indexOf('*'); return i < 0 ? undefined : segs.slice(0, i + 1).join('.') }
      const below = new Set(allWrites.filter((w) => w.segs.length > segs.length && segs.every((s, i) => w.segs[i] === s || w.segs[i] === '*')).map((w) => w.segs[segs.length]))
      let out: unknown
      if (plain(base) || (base === undefined && below.size)) {
        // A map: each entry it stores or a rule writes, read in turn.
        const keys = new Set([...Object.keys(plain(base) ? base : {}), ...[...below].filter((k) => k !== '*')])
        out = Object.fromEntries([...keys].map((k) => [k, read(`${key}.${k}`)]).filter(([, v]) => v !== undefined))
      } else {
        const settled = hits.map((w) => {
          const before = settling.get(key)
          settling.set(key, w.holder)
          try { return { op: w.op, v: settle(w, entryOf(w)) } }
          finally { if (before) settling.set(key, before); else settling.delete(key) }
        }).filter((s) => s.v !== undefined)
        const of = (op: Write['op']) => settled.filter((s) => s.op === op).map((s) => s.v)
        // The start: the stored value, or the highest `$base` where that is higher or nothing is stored.
        const starts = [base, ...of('$base')].filter((x) => x !== undefined)
        let n: unknown = starts.length && starts.every((x) => typeof x === 'number') ? Math.max(...(starts as number[])) : starts[0]
        const adds = of('$add')
        for (const a of adds) if (typeof a === 'number') n = ((n as number | undefined) ?? 0) + a
        const capped = adds.filter(plain) as { amount: number; upTo: number }[]
        for (const a of capped.sort((x, y) => x.upTo - y.upTo)) {
          const now = (n as number | undefined) ?? 0
          n = a.amount < 0 ? Math.min(now, Math.max(now + a.amount, a.upTo)) : Math.max(now, Math.min(now + a.amount, a.upTo))
        }
        for (const m of of('$multiply')) if (typeof n === 'number') n *= m as number
        for (const f of of('$atLeast')) n = n === undefined ? f : Math.max(n as number, f as number)
        for (const c of of('$atMost')) n = n === undefined ? c : Math.min(n as number, c as number)
        const sets = of('$replace')
        if (sets.length) {
          n = sets[sets.length - 1]
          if (new Set(sets.map((s) => JSON.stringify(s))).size > 1)
            skip(key, `is set outright to ${sets.map((s) => JSON.stringify(s)).join(' and ')}; which wins isn't decided, so the last was taken`)
        }
        out = n
      }
      memo.set(mark, out)
      return out
    } catch (e) {
      if (e instanceof RewriteCycle && e.target === mark) {
        reading.delete(mark)
        solveRewriteCycle(e.rewrites)
        return read(path, without)
      }
      throw e
    } finally {
      reading.delete(mark)
    }
  }

  // A roll: every rule about the roll event whose `when` holds for it. A `change` of its total adds to the total,
  // or sets the least it can be; a `change` of the die or the critical range, a `roll-mod`, and a `die-mod` are
  // listed. A rule whose `when` turns on play is listed as conditional, with what it does.
  // A proficiency only on some rolls counts on the rolls it names as any other does: through the rules that read
  // `proficiencies`. One that turns on play is listed where counting it would raise the total. `assumed` is
  // such a trial: the roll's own proficiencies, given.
  const rollWith = (fields: O, assumed?: Record<string, number>): Roll => {
    const event = { event: 'event:roll-made', ...fields }
    sheetRolls.add(event)
    const out: Roll = { total: 0, parts: [], advantage: [], disadvantage: [], dice: [], conditional: [], ...typeof fields.ability === 'string' && { ability: fields.ability } }
    const own: Record<string, number> = { ...assumed }
    const unsure: { g: Gained; effect: O; key: string; times: number }[] = []
    if (!assumed)
      for (const g of gained)
        for (const effect of effectsOf(g)) {
          if (!plain(effect) || effect.type !== 'proficiency' || effect.to !== undefined || !inPlay(effect.when)) continue
          const times = TIMES[(effect.level as string | undefined) ?? 'proficient']
          if (times === undefined) continue
          let holds: boolean | undefined
          try { holds = test(effect.when, { ...g, event }) } catch (e) { if (!(e instanceof Unknown)) throw e }
          if (holds === false) continue
          const keys = list(effect.in).flatMap((entry) => { try { return proficientIn(entry, g) ?? [] } catch (e) { if (!(e instanceof Unknown)) throw e; return [] } })
          for (const k of keys) {
            try { if (k.when && !test(k.when, g)) continue } catch (e) { if (!(e instanceof Unknown)) throw e }
            if (holds) own[k.key] = Math.max(own[k.key] ?? 0, times)
            else unsure.push({ g, effect, key: k.key, times })
          }
        }
    rollProficiencies.set(event, own)
    const said = (v: unknown) => (typeof v === 'number' || typeof v === 'string' && /^\d*d\d+$/.test(v) ? String(v) : 'a number')
    // What the advantage and disadvantage come to is a rule's to say, once every rule giving either is counted.
    const modes: { g: Gained; effect: O }[] = []
    for (const g of gained)
      for (const effect of effectsOf(g)) {
        if (!plain(effect) || effect.to !== undefined) continue
        const holder = { ...g, event }
        let say: string | undefined, apply: (() => void) | undefined
        if (effect.type === 'roll-mod' && (effect.mode === 'advantage' || effect.mode === 'disadvantage')) {
          const mode = effect.mode
          say = mode; apply = () => out[mode].push(g.id)
        } else if (effect.type === 'die-mod') {
          const { type, when, key, ...how } = effect
          say = diceSaid(how); apply = () => out.dice.push({ id: g.id, ...how })
        } else if (effect.type === 'change' && effect.of === 'event' && plain(effect.set) && 'mode' in effect.set) {
          modes.push({ g, effect })
        } else if (effect.type === 'change' && effect.of === 'event' && plain(effect.set)) {
          const { total, die, criticalMinimum: crit } = effect.set
          if (plain(total) && ('$add' in total || '$subtract' in total)) {
            const add = '$add' in total
            say = `${add ? 'adds' : 'subtracts'} ${said(add ? total.$add : total.$subtract)}`
            apply = () => {
              const amount = value(add ? total.$add : total.$subtract, holder) ?? 0
              if (typeof amount === 'number') { const n = add ? amount : -amount; if (n) { out.total += n; out.parts.push({ id: g.id, amount: n }) } }
              else if (typeof amount === 'string') out.parts.push({ id: g.id, amount: add ? amount : `-${amount}` })
            }
          } else if (plain(total) && '$atLeast' in total) {
            say = `a total of at least ${said(total.$atLeast)}`
            apply = () => { const n = number(total.$atLeast, holder); out.totalMinimum = Math.max(out.totalMinimum ?? n, n) }
          } else if (plain(die) && '$atLeast' in die) {
            say = `a die of at least ${said(die.$atLeast)}`
            apply = () => { const n = number(die.$atLeast, holder); out.dieMinimum = Math.max(out.dieMinimum ?? n, n) }
          } else if (plain(crit) && '$atMost' in crit) {
            say = `a critical hit on ${said(crit.$atMost)} or higher`
            apply = () => { const n = number(crit.$atMost, holder); out.criticalMinimum = Math.min(out.criticalMinimum ?? n, n) }
          }
        }
        if (!apply) continue
        try {
          if (effect.when !== undefined && !test(effect.when, holder)) continue
          apply()
        } catch (e) {
          if (!(e instanceof Unknown)) throw e
          // Left for the table when the rule is about this kind of roll at all
          aboutRoll = true
          try { if (test(rollPart(effect.when), holder)) out.conditional.push({ id: g.id, message: say!, effect }) } catch { /* not about this roll, as far as can be told */ }
          finally { aboutRoll = false }
        }
      }
    for (const u of unsure) {
      if (out.conditional.some((c) => c.id === u.g.id && c.effect === u.effect)) continue
      try { if (!test(rollPart(u.effect.when), { ...u.g, event })) continue } catch { continue }
      if (rollWith(fields, { ...own, [u.key]: Math.max(own[u.key] ?? 0, u.times) }).total > out.total)
        out.conditional.push({ id: u.g.id, message: (u.effect.level as string | undefined) ?? 'proficiency', effect: u.effect })
    }
    Object.assign(event, { advantage: out.advantage.length, disadvantage: out.disadvantage.length })
    for (const { g, effect } of modes) {
      const mode = (effect.set as O).mode
      try { if ((mode === 'advantage' || mode === 'disadvantage') && (effect.when === undefined || test(effect.when, { ...g, event }))) out.mode = mode }
      catch (e) { if (!(e instanceof Unknown)) throw e }
    }
    return out
  }
  /** The abilities a roll may use: the one it names, and any a rule lets stand in for it on such a roll. */
  const abilitiesFor = (fields: O): string[] => {
    if (typeof fields.ability !== 'string') return []
    const event = { event: 'event:roll-made', ...fields }
    const out = new Set([fields.ability])
    for (const g of gained)
      for (const effect of effectsOf(g)) {
        if (!plain(effect) || effect.type !== 'ability-substitute' || effect.to !== undefined) continue
        try {
          if (!test(effect.for, { ...g, event }) || (effect.when !== undefined && !test(effect.when, { ...g, event }))) continue
          for (const use of list(effect.use)) {
            if (use === 'spellcasting') { for (const e of Object.values((read('spellcasting') ?? {}) as Record<string, O>)) if (typeof e.ability === 'string') out.add(e.ability) }
            else out.add(use as string)
          }
        } catch (e) { if (!(e instanceof Unknown)) throw e }
      }
    return [...out]
  }
  /** A roll with the best ability it may use. A roll that names none uses its term's: Initiative, Dexterity. */
  const roll = (asked: O): Roll => {
    const own = typeof asked.ability !== 'string' && typeof asked.roll === 'string' ? resolve(catalog, asked.roll)?.entity.ability : undefined
    const fields = typeof own === 'string' ? { ...asked, ability: own } : asked
    const all = abilitiesFor(fields).map((ability) => rollWith({ ...fields, ability }))
    return all.length ? all.reduce((best, r) => (r.total > best.total ? r : best)) : rollWith(fields)
  }

  /** The item an activity's attack is made with, where it is `this` item. */
  const itemUsed = (g: Gained, a: O): Gained | undefined => {
    const atk = plain(a.delivery) ? a.delivery.attack : undefined
    return plain(atk) && atk.item === 'this' ? gained.find((i) => i.from === 'inventory' && i.carried !== undefined && i.carried === g.carried) : undefined
  }
  /** Whether an activity passes a filter's `where`. A pattern on the item an attack is made with tests the item itself. */
  const activityFits = (g: Gained, a: O, where: unknown, holder: Gained): boolean => {
    if (where === undefined) return true
    if (!plain(where)) throw new Unknown(`the filter ${JSON.stringify(where)}`)
    if (Array.isArray(where.all)) return where.all.every((w) => activityFits(g, a, w, holder))
    if (Array.isArray(where.any)) return where.any.some((w) => activityFits(g, a, w, holder))
    if ('not' in where) return !activityFits(g, a, where.not, holder)
    if (typeof where.activity === 'string') return where.activity === a.key || matches(where.activity, g.id)
    // An activity an entity gave: its own, by `"this"` or its id. For a rule applied to an item, `this` is the item.
    if (typeof where.grantedBy === 'string') return where.grantedBy !== 'this' ? matches(where.grantedBy, g.id)
      : holder.carried !== undefined && holder.entity.id.startsWith('rule:') ? g.carried === holder.carried && g.entity !== holder.entity : g.entity === holder.entity
    // A filter by the spell an activity casts passes none of a rule's or a feature's own activities.
    if ('spell' in where && !g.id.startsWith('spell:')) return false
    if ('spell' in where) return spellFits(g.id, where.spell, holder)
    if (plain(where.match)) {
      const want = ((where.match.delivery as O | undefined)?.attack as O | undefined)?.item
      if (want === undefined || typeof want === 'string' && !want.includes(':') && want !== 'this') return fitsPattern(a, where.match)
      const atk = plain(a.delivery) && plain(a.delivery.attack) ? a.delivery.attack : undefined
      if (!atk || !withAttack({ ...atk, item: itemUsed(g, a) }, { item: want }, holder)) return false
      const { item: _item, ...rest } = (where.match.delivery as O).attack as O
      return fitsPattern(a, { ...where.match, delivery: { ...(where.match.delivery as O), attack: Object.keys(rest).length ? rest : true } })
    }
    // A spell the character has prepared: a Ritual spell can be cast as one.
    if (where.prepared === true) return g.id.startsWith('spell:') && spells().some((h) => h.how === 'prepared' && (matches(h.spell, g.id) || matches(g.id, h.spell)))
    if ('dealsDamage' in where) return deals(a, where.dealsDamage === true ? undefined : list(where.dealsDamage) as string[])
    throw new Unknown(`a filter of activities by {${Object.keys(where).join(', ')}}`)
  }
  /** Whether an activity deals damage anywhere in its outcomes and the steps they lead to, of one of `types` if given.
   * A type picked when cast, or the attack's own, may be any of them. */
  const deals = (v: unknown, types?: string[]): boolean => Array.isArray(v) ? v.some((x) => deals(x, types))
    : plain(v) && (plain(v.damage) && (!types || list(v.damage.type).some((t) => typeof t !== 'string' || types.some((w) => matches(w, t))))
      || Object.entries(v).some(([k, x]) => k !== 'damage' && deals(x, types)))
  /** Every activity the character has, with the changes its other rules make to it. A change with a `variant`
   *  adds the changed activity beside the original, as another way to use it; variants don't combine with each other. */
  const activities = (slot?: number): { from: Gained; activity: O; variantOf?: string }[] => {
    const changes = gained.flatMap((h) => effectsOf(h).filter((e): e is O => plain(e) && e.type === 'change' && e.to === undefined
      && plain(e.of) && e.of.kind === 'activity').map((effect) => ({ h, effect })))
    const out: { from: Gained; activity: O; variantOf?: string }[] = []
    // What an activity gives the one using it while a state it applies lasts (Produce Flame's hurl), what a zone it
    // makes does to those in it (Spirit Guardians' save), and a step that follows its own: each as an activity of its
    // own, keyed as a form of the activity, so one that shows the same numbers isn't listed twice.
    const given = (a: unknown): unknown[] => !plain(a) ? [] : list(a.outcomes).flatMap((o) => {
      if (!plain(o)) return []
      const part = (step: unknown, key: string) => ({ ...step as O, key: `${a.key}/${key}`, ...a.name !== undefined && { name: a.name } })
      if (o.to === 'self' && plain(o.applyState) && plain(o.applyState.state)) return list(o.applyState.state.activities)
      if (plain(o.then)) return [part(o.then, 'then')]
      if (!plain(o.zone)) return []
      const rules = list(o.zone.on).filter((r): r is O => plain(r) && plain(r.step))
      return rules.map((r, i) => part(r.step, `zone${rules.length > 1 ? `-${i + 1}` : ''}`))
    })
    for (const g of [...gained, ...castings(slot)])
      for (const a of list(readField(g.entity, ['activities'], g.carried)).flatMap((x) => [x, ...given(x)])) {
        if (!plain(a)) continue
        // The activity with every plain change, then one more form for each change that adds a variant of it.
        let base = a
        const variants: { h: Gained; effect: O }[] = []
        for (const { h, effect } of changes) {
          try {
            if (!activityFits(g, a, (effect.of as O).where, h)) continue
            if (effect.when !== undefined && !test(effect.when, h)) continue
            if (typeof effect.variant === 'string') variants.push({ h, effect })
            else base = applyPatch(base, effect.set as O)
          } catch (e) {
            if (!(e instanceof Unknown)) throw e
            skip(h.id, `its change to activities needs ${e.message}`)
          }
        }
        const forms: { activity: O; variantOf?: string }[] = [{ activity: base }, ...variants.map(({ h, effect }) => ({ variantOf: h.id,
          activity: { ...applyPatch(base, effect.set as O), key: `${a.key}/${effect.variant}`, name: `${a.name ?? g.entity.name} (${h.entity.name})` } }))]
        // A change to the whole entity with a `variant` adds each activity it changes: Empowered Strikes' Force damage.
        for (const { h, effect } of entityChanges) {
          if (typeof effect.variant !== 'string') continue
          try {
            if (!entityFits(effect.of, g.entity, h, g.carried) || (effect.when !== undefined && !test(effect.when, h))) continue
            const other = list((applyPatch(changed(g.entity, g.carried), effect.set as O) as Entity).activities).find((x) => plain(x) && x.key === a.key)
            if (plain(other) && JSON.stringify(other) !== JSON.stringify(a))
              forms.push({ variantOf: h.id, activity: { ...other, key: `${a.key}/${effect.variant}`, name: `${a.name ?? g.entity.name} (${h.entity.name})` } })
          } catch (e) {
            if (!(e instanceof Unknown)) throw e
            skip(h.id, `its change to ${g.entity.id} needs ${e.message}`)
          }
        }
        for (const { activity, variantOf } of forms) out.push({ from: g, activity, ...variantOf && { variantOf } })
      }
    return out
  }

  const attacks = (slot?: number): Attack[] => {
    const out: Attack[] = []
    // Each carried weapon's attacks, for a spell made with one of them.
    const madeWith = new Map<Attack, Gained>()
    for (const { from: g, activity: a } of activities(slot)) {
        const atk = plain(a.delivery) ? a.delivery.attack : undefined
        if (!plain(atk)) continue
        try {
          const item = itemUsed(g, a)
          const spell = g.id.startsWith('spell:') ? { spell: g.id, slot: g.slot } : {}
          // A spell's attack with any weapon of a kind ("a melee weapon you hold") is each such carried weapon's
          // attack, with the damage the spell adds to it.
          if (spell.spell && atk.via === 'weapon' && plain(atk.item)) {
            const added = [...damageOf(a, g, { ...spell, attack: { range: atk.range, via: atk.via } }),
              ...list(a.effects).filter((e): e is O => plain(e) && e.type === 'damage-bonus' && (e.when === undefined || test(e.when, g)))
                .map((e) => ({ amount: value(e.amount, g) as number | string, bonus: { total: 0, parts: [], advantage: [], disadvantage: [], dice: [], conditional: [] } as Roll, type: e.damageType }))]
            for (const [w, it] of madeWith) {
              if (w.range !== atk.range || !withAttack({ item: it }, { item: atk.item }, g)) continue
              const made: Attack = { ...w, id: g.id, key: a.key as string, name: `${it.entity.name}: ${a.name ?? g.entity.name}${w.name.match(/ \([^)]*\)$/)?.[0] ?? ''}`, damage: [...w.damage, ...added] }
              if (!out.some((b) => sameForm(b, made))) out.push(made)
            }
            continue
          }
          // A spell's attack uses the ability it is cast with.
          if (spell.spell && atk.ability === undefined && atk.bonus === undefined && g.ability === undefined)
            throw new Unknown('the spellcasting ability it is cast with')
          // An attack with any item of a group (an improvised weapon) carries the group as what it is made with.
          const fields = { ability: atk.ability ?? g.ability, ...spell, attack: { range: atk.range, via: atk.via, hands: atk.hands, item: item ?? (typeof atk.item === 'string' && atk.item !== 'this' ? atk.item : undefined) } }
          // A stated bonus is the whole of it, as a stat block's is. Otherwise the rules for such a roll add up.
          const toHit: Roll = atk.bonus !== undefined ? { total: number(atk.bonus, g), parts: [], advantage: [], disadvantage: [], dice: [], conditional: [] } : roll({ roll: 'roll:attack', ...fields })
          // A spell's damage adds no ability modifier unless a rule says so.
          const ability = spell.spell ? undefined : toHit.ability
          const damage = damageOf(a, g, { ...fields, ability }, item)
          // Extra damage of its own type that an effect adds to such a damage roll: Radiant Strikes' 1d8
          const event = { event: 'event:roll-made', roll: 'roll:damage', ...fields, ability }
          for (const h of gained)
            for (const effect of effectsOf(h)) {
              if (effect.type !== 'damage-bonus' || effect.to !== undefined) continue
              try {
                if (effect.when !== undefined && !test(effect.when, { ...h, event })) continue
                damage.push({ amount: value(effect.amount, { ...h, event }) as number | string, bonus: { total: 0, parts: [], advantage: [], disadvantage: [], dice: [], conditional: [] }, type: effect.damageType })
              } catch (e) { if (!(e instanceof Unknown)) throw e }
            }
          const run = list(readField(g.entity, ['activities'], g.carried)).flatMap((x) => (plain(x) ? list(x.outcomes) : [])).flatMap((o) => (plain(o) ? list(o.runs) : []))
            .find((r): r is O => plain(r) && r.activity === a.key && r.times !== undefined)
          const times = run ? number(run.times, g) : undefined
          const made: Attack = { id: g.id, key: a.key as string, ...item && { item: item.id }, name: [item?.entity.name, a.name ?? g.entity.name].filter(Boolean).join(': '),
            range: atk.range as string, ...toHit.ability && { ability: toHit.ability }, toHit, damage, ...times !== undefined && times !== 1 && { times } }
          if (!out.some((b) => sameForm(b, made))) out.push(made)
          if (item && atk.via === 'weapon') madeWith.set(made, item)
        } catch (e) {
          if (!(e instanceof Unknown)) throw e
          skip(g.id, `its attack "${a.key}" needs ${e.message}`)
        }
      }
    return out
  }

  /** A variant that changes nothing the sheet shows of an attack or save (Distant Spell's range) isn't listed beside it. */
  const sameForm = (a: Attack | Save, b: Attack | Save): boolean => {
    if (a.id !== b.id) return false
    const { key: _a, name: an, ...x } = a
    const { key: _b, name: bn, ...y } = b
    if (JSON.stringify(x) !== JSON.stringify(y)) return false
    // A variant that shows the same as its original (Distant Spell's range), or two parts of one entity the sheet
    // shows alike (Moonbeam's save when it appears and its save for entering)
    return an === bn || !a.key.includes('/') && a.key === b.key.split('/')[0]
  }

  /** The damage an activity's outcomes deal, each with what the rules add to its roll. */
  const damageOf = (a: O, g: Gained, fields: O, item?: Gained) => list(a.outcomes).filter((o): o is O => plain(o) && plain(o.damage)).map((o) => {
    const d = o.damage as O
    // A type that is a pick, or a value of one (a Draconic Ancestry's), is the type picked.
    const typeOf = (t: unknown) => plain(t) && t.of === 'weapon' ? (item ? readField(item.entity, ['weapon', 'damage', 'type'], item.carried) : undefined)
      : plain(t) && !('of' in t) ? keysOf(t, g)?.[0] ?? t : t
    // The same amount of another type when a test the sheet can't make fails: Spirit Guardians' necrotic for an evil caster, otherwise radiant.
    const instead = o.when !== undefined ? list(o.otherwise).filter((x): x is O => plain(x) && plain(x.damage)) : []
    const types = instead.length === 1 && JSON.stringify((instead[0].damage as O).amount) === JSON.stringify(d.amount)
      ? [typeOf(d.type), typeOf((instead[0].damage as O).type)] : undefined
    return { amount: amountOf(d.amount, g), bonus: rollWith({ roll: 'roll:damage', ...fields }), type: types ?? typeOf(d.type) }
  })
  /** An outcome's amount, where a test in it reads the recipient, which the sheet doesn't know: a homebrew cantrip's "1d8 or 1d12" by whether the target is hurt. */
  const amountOf = (v: unknown, g: Gained): number | string =>
    plain(v) && 'if' in v ? [...new Set([amountOf(v.then, g), amountOf(v.else, g)])].join(' or ') : value(v, g) as number | string

  /** A number a spell is cast with (its save DC, attack bonus, or spellcasting ability modifier): its class's, or that
   *  of the class or feature whose ability it uses. */
  function casting(g: Gained, field: string): number {
    const entries = (read('spellcasting') ?? {}) as Record<string, O>
    const entry = (g.class ? entries[untagged(g.class)] : undefined) ?? entries[untagged(g.from)] ?? Object.values(entries).find((e) => e.ability === g.ability)
    if (typeof entry?.[field] !== 'number') throw new Unknown(`the spellcasting ${field} of a spell cast with ${g.ability ?? 'no spellcasting ability'}`)
    return entry[field] as number
  }
  const castingDc = (g: Gained): number => casting(g, 'dc')

  const saves = (slot?: number): Save[] => {
    const out: Save[] = []
    for (const { from: g, activity: a } of activities(slot)) {
      const save = plain(a.delivery) ? a.delivery.save : undefined
      if (!plain(save) || save.by === 'self') continue
      try {
        const dc = save.dc !== undefined ? number(save.dc, g) : castingDc(g)
        const spell = g.id.startsWith('spell:') ? { spell: g.id, slot: g.slot } : {}
        const made: Save = { id: g.id, key: a.key as string, name: (a.name ?? g.entity.name) as string, ability: list(save.ability ?? save.kind).flatMap((x) => (typeof x === 'string' ? [x] : keysOf(x, g) ?? [])), dc,
          damage: damageOf(a, g, spell), ...a.otherwise !== undefined && { otherwise: a.otherwise } }
        if (!out.some((b) => sameForm(b, made))) out.push(made)
      } catch (e) {
        if (!(e instanceof Unknown)) throw e
        skip(g.id, `its save "${a.key}" needs ${e.message}`)
      }
    }
    return out
  }

  /** Each spell the character has, once for each spellcasting ability it is cast with, as something its activities come from. */
  const castings = (at?: number): Gained[] => {
    const entries = (read('spellcasting') ?? {}) as Record<string, O>
    const out: Gained[] = []
    // A spell cast with a slot is cast with the lowest the character has of its level or higher: a Warlock's are all one level.
    const slotLevels: number[] = []
    for (const g of gained)
      for (const effect of effectsOf(g)) {
        if (effect.type !== 'resource' || effect.group !== 'spell-slots' || typeof effect.key !== 'string') continue
        const pool = read(`pools.${effect.key}`) as O | undefined
        const level = plain(pool?.values) ? pool.values.level : undefined
        if (typeof pool?.max === 'number' && pool.max > 0 && typeof level === 'number') slotLevels.push(level)
      }
    const slotFor = (level: number) => slotLevels.filter((l) => l >= level).sort((a, b) => a - b)[0] ?? level
    for (const h of spells()) {
      const found = resolve(catalog, h.spell)?.entity
      if (!found) continue
      let entity = changed(found)
      // Casting a spell of level 1 or higher spends a spell slot, unless it is cast innately: the slot is part of
      // its casting's cost even where the spell's data leaves it out, so a rule can take it away (a ritual).
      const slotCost = { resource: 'spell-slots' }
      if (typeof entity.level === 'number' && entity.level > 0 && h.how !== 'innate')
        entity = { ...entity, activities: list(entity.activities).map((a) => plain(a) && a.key === 'cast'
          && !list(a.cost).some((c) => plain(c) && c.resource === slotCost.resource) ? { ...a, cost: [...list(a.cost), slotCost] } : a) }
      // Worked out at a slot level: a spell cast with a slot is cast at it, and one above it can't be.
      const slotted = typeof entity.level === 'number' && entity.level > 0 && h.how !== 'innate' && h.castAt === undefined
      if (at !== undefined && slotted && (entity.level as number) > at) continue
      const cls = h.countsAs ?? gained.find((x) => x.id === h.from)?.class
      const ability = h.ability ?? (cls ? entries[untagged(cls)]?.ability as string | undefined : undefined)
      if (out.some((c) => c.id === entity.id && c.ability === ability)) continue
      out.push({ id: entity.id, from: h.from, entity, picks: {}, how: h.how, ...cls && { class: cls }, ...ability && { ability },
        ...typeof entity.level === 'number' && { slot: h.castAt ?? (slotted ? at ?? slotFor(entity.level as number) : entity.level) } })
    }
    return out
  }

  // What gives the grants whose condition is being tested: "unless you already know it" asks about spells from elsewhere.
  const testing = new Set<Gained>()
  const spells = (): SpellHeld[] => {
    const out: SpellHeld[] = []
    // "When you have them prepared" holds of each spell, so it is settled once every other source is in: Spell Mastery.
    const whilePrepared: [Gained, O][] = []
    const access = (g: Gained, effect: O, only?: Set<string>) => {
      if (testing.has(g)) return
      try {
        if (effect.when !== undefined && !only) {
          testing.add(g)
          try { if (!test(effect.when, g)) return } finally { testing.delete(g) }
        }
        // A list of spells or picks, or one pick by its key (Magical Secrets' {chosen}); a filter alone is every spell it fits.
        const entries = Array.isArray(effect.spells) ? effect.spells : plain(effect.spells) && 'chosen' in effect.spells ? [effect.spells] : undefined
        if (!entries) throw new Unknown('every spell a test picks')
        // The ability may be a pick (Magic Initiate's), and the level it is cast at a value.
        let ability: string | undefined, castAt: number | undefined
        ability = abilityOf(effect, g)
        try { if (effect.castAt !== undefined) castAt = number(effect.castAt, g) } catch (e) { if (!(e instanceof Unknown)) throw e }
        for (const entry of entries)
          for (const spell of keysOf(entry, g) ?? [])
            if (!only || only.has(spell))
              out.push({ spell, how: effect.how as string, from: g.id, ...ability && { ability }, ...effect.counts === false && { counts: false },
                ...typeof effect.countsAs === 'string' && { countsAs: effect.countsAs }, ...castAt !== undefined && { castAt } })
      } catch (e) {
        if (!(e instanceof Unknown)) throw e
        skip(g.id, `its spells need ${e.message}`)
      }
    }
    for (const g of gained)
      for (const effect of effectsOf(g)) {
        if (effect.type !== 'spell-access' || effect.to !== undefined) continue
        if (plain(effect.when) && effect.when.prepared === true && Object.keys(effect.when).length === 1) whilePrepared.push([g, effect])
        else access(g, effect)
      }
    const prepared = new Set(out.filter((h) => h.how === 'prepared').map((h) => h.spell))
    for (const [g, effect] of whilePrepared) access(g, effect, prepared)
    return out
  }

  const pools = (): Pool[] => {
    const all = (read('pools') ?? {}) as Record<string, O>
    const declared = new Map<string, { from: string[]; recover: O[]; group?: string }>()
    const declare = (key: string, g: Gained, recover: unknown, group?: unknown) => {
      const d = declared.get(key) ?? { from: [], recover: [] }
      if (!d.from.includes(g.id)) d.from.push(g.id)
      for (const r of list(recover)) if (plain(r) && !d.recover.some((x) => JSON.stringify(x) === JSON.stringify(r))) d.recover.push(r)
      if (typeof group === 'string') d.group = group
      declared.set(key, d)
    }
    for (const g of gained) {
      if (g.from === 'inventory') continue
      for (const effect of effectsOf(g)) {
        if (effect.to !== undefined) continue
        if (effect.type === 'resource' && typeof effect.key === 'string') declare(effect.key, g, effect.recover, effect.group)
        if (effect.type === 'spell-access' && plain(effect.uses))
          for (const entry of list(effect.spells)) {
            let ids: string[] | undefined
            try { ids = keysOf(entry, g) } catch (e) { if (!(e instanceof Unknown)) throw e }
            for (const id of ids ?? []) if (id.startsWith('spell:')) declare(id.slice('spell:'.length), g, effect.uses.recover)
          }
      }
      for (const a of list(readField(g.entity, ['activities'], g.carried))) if (plain(a) && typeof a.key === 'string' && plain(a.uses)) declare(a.key, g, a.uses.recover)
      if (g.from === 'classes') for (const key of Object.keys(all)) if (all[key].die !== undefined) declare(key, g, undefined)
    }
    return Object.entries(all).filter(([, p]) => p.max !== undefined && p.max !== 0).map(([key, p]) => {
      const d = declared.get(key) ?? { from: [], recover: [] }
      const max = p.max, spent = spentOf(key, max, p.start), stored = storedIn(character, key)
      return { key, max, spent, current: typeof max === 'number' ? Math.max(0, max - spent) : max, ...stored.length && { stored },
        ...typeof (d.group ?? p.group) === 'string' && { group: (d.group ?? p.group) as string }, ...typeof p.start === 'number' && { start: p.start }, ...plain(p.values) && { values: p.values }, ...typeof p.die === 'string' && { die: p.die }, from: d.from, recover: d.recover }
    })
  }

  const items = (): ReturnType<WorkedOut['items']> => {
    const held = gained.filter((g) => g.from === 'inventory')
    const view = (g: Gained, index?: number): ReturnType<WorkedOut['items']>[number] => {
      let pools = {}
      try { pools = itemPools(g) } catch (e) { if (!(e instanceof Unknown)) throw e; skip(g.id, `its pools need ${e.message}`) }
      return { id: g.id, ...index !== undefined && { index }, name: readField(g.entity, ['name'], g.carried) as string, carried: g.carried!, ...attunedTo.has(g.carried!) && { attuned: true as const }, pools }
    }
    return [
      ...inventory.flatMap((carried, index) => {
        const g = held.find((x) => x.carried === carried)
        return g ? [view(g, index)] : typeof carried.name === 'string' ? [{ index, name: carried.name, carried, pools: {} }] : []
      }),
      ...held.filter((g) => !inventory.includes(g.carried as O & Place)).map((g) => view(g)),
    ]
  }

  const sight = (): (O & { id: string })[] => {
    const out: (O & { id: string })[] = []
    for (const g of gained)
      for (const effect of effectsOf(g)) {
        if (effect.type !== 'see' || effect.to !== undefined) continue
        try {
          if (effect.when !== undefined && !test(effect.when, g)) continue
          const { type: _type, when: _when, range, ...rest } = effect
          // A sense's rule reads the sense's range, and a creature without the sense has none.
          const feet = range === undefined ? undefined : value(range, g)
          if (range !== undefined && feet === undefined) continue
          out.push({ id: g.id, ...(feet === undefined ? {} : { range: feet }), ...rest })
        } catch (e) { if (!(e instanceof Unknown)) throw e }
      }
    return out
  }
  const defenses = (): Defenses => {
    const out: Defenses = { resist: [], immune: [], vulnerable: [], conditional: [] }
    for (const g of gained)
      for (const effect of effectsOf(g)) {
        if (effect.type !== 'defense' || effect.to !== undefined) continue
        const each = (into: string[]) => {
          for (const k of ['resist', 'immune', 'vulnerable'] as const) {
            const what = effect[k]
            if (what === undefined) continue
            let ids: string[] | undefined
            if (plain(what)) ids = [what.except ? `all but ${list(what.except).join(', ')}` : 'all']
            else ids = list(what).flatMap((x) => keysOf(x, g) ?? [])
            for (const id of ids) if (into === out.conditional as unknown) out.conditional.push({ id: g.id, message: `${k} ${id}`, effect }); else if (!out[k].includes(id)) out[k].push(id)
          }
        }
        try {
          if (effect.when === undefined || test(effect.when, g)) each(out.resist)
        } catch (e) {
          if (!(e instanceof Unknown)) throw e
          each(out.conditional as unknown as string[])
        }
      }
    return out
  }

  /** The part of a test that is about the roll itself, with the rest dropped. */
  const rollPart = (p: unknown): unknown => {
    if (plain(p) && 'event' in p) return p
    if (plain(p) && Array.isArray(p.all)) { const parts = p.all.map(rollPart).filter((x) => x !== undefined); return parts.length ? { all: parts } : undefined }
    return undefined
  }

  // The picks: each choice offered is answered, with as many picks as it allows, each one an option it offers.
  // A part of a choice the engine can't evaluate is taken as satisfied.
  // A choice anywhere inside an effect is made when the character is built: which cantrips, which spell list they come from.
  const choicesIn = (v: unknown, g: Gained) => {
    if (Array.isArray(v)) v.forEach((x) => choicesIn(x, g))
    else if (plain(v)) {
      if (plain(v.choose) && typeof v.choose.key === 'string') {
        // A pick its options depend on comes first: the spell list before the cantrips from it.
        for (const f of list(v.choose.from)) if (plain(f) && f.where !== undefined) choicesIn(f.where, g)
        asked.push({ g, choose: v.choose })
      }
      // A choice inside a step is made each time the step runs, so the character records none: which Cunning Strike options to use on this hit.
      for (const [k, x] of Object.entries(v)) if (k !== 'outcomes' && k !== 'step') choicesIn(x, g)
    }
  }
  // An effect that doesn't apply yet offers nothing: a Mystic Arcanum of a level the Warlock hasn't reached.
  const applies = (effect: O, g: Gained): boolean => {
    if (effect.when === undefined) return true
    try { return test(effect.when, g) } catch (e) { if (!(e instanceof Unknown)) throw e; return true }
  }
  // A change with a `variant` is an optional form taken when the activity is used, so its choices are asked then too.
  for (const g of gained) for (const effect of effectsOf(g)) if (effect.to === undefined && effect.variant === undefined && applies(effect, g)) choicesIn(effect, g)
  // Starting equipment: the option picked, with the picks inside it. Only a picked option's own choices are asked.
  const outfit = (g: Gained, ask: boolean): Equipment | undefined => {
    const kit: Equipment = { id: g.id, items: [], currency: {} }
    let whole = true
    const walk = (entries: unknown) => {
      for (const e of list(entries)) {
        if (!plain(e)) continue
        if (plain(e.choose)) {
          if (ask) asked.push({ g, choose: e.choose })
          const answer = g.picks[e.choose.key as string]
          if (answer === undefined) whole = false
          for (const option of list(e.choose.from)) if (plain(option) && list(answer).includes(option.name as string)) walk(option.of)
        } else if (typeof e.currency === 'string') {
          kit.currency[untagged(e.currency)] = (kit.currency[untagged(e.currency)] ?? 0) + number(e.amount, g)
        } else if (typeof e.name === 'string') {
          kit.items.push({ name: e.name, quantity: e.quantity === undefined ? 1 : number(e.quantity, g) })
        } else {
          if (ask && plain(e.item) && plain(e.item.choose)) asked.push({ g, choose: e.item.choose })
          const ids = keysOf(e.item, g)
          if (!ids?.length) whole = false
          for (const item of ids ?? []) kit.items.push({ item, quantity: e.quantity === undefined ? 1 : number(e.quantity, g) })
        }
      }
    }
    walk(g.entity.startingEquipment)
    return whole ? kit : undefined
  }
  for (const g of outfitters) outfit(g, true)
  // What a feat, invocation, or other picked entity requires is tested against the character as it stands now, less
  // the entity itself: a feat that requires "no other feat of this group".
  const requires = (needs: unknown, g: Gained): boolean => {
    const was = requiring
    requiring = g.entity
    try { return test(needs, g) } finally { requiring = was }
  }
  // A class's requirement is for multiclassing: it applies once the character has levels in more than one.
  const several = Object.keys(character.classes).length > 1
  for (const g of gained) {
    const needs = g.entity.requires ?? (several && plain(g.entity.multiclass) ? g.entity.multiclass.requires : undefined)
    if (needs === undefined) continue
    try { if (!requires(needs, g)) picks.push({ id: g.id, message: "is picked, and the character doesn't meet what it requires" }) }
    catch (e) { if (!(e instanceof Unknown)) throw e; skip(g.id, `what it requires needs ${e.message}`) }
  }
  // A feat or option is taken once unless it says it can be taken again: a picked one the character already has.
  for (const g of byPick.keys()) {
    if (g.entity.repeatable === true || !gained.includes(g)) continue
    if (gained.some((x) => x !== g && !x.carried && x.entity === g.entity && (byPick.has(x) ? gained.indexOf(x) < gained.indexOf(g) : true)))
      picks.push({ id: g.id, message: "is picked again, and isn't one that can be taken more than once" })
  }
  // What a carried thing holds is held once: a spellbook with the same spell twice has one fewer spell than it claims.
  for (const c of inventory)
    for (const pool of Object.keys(plain(c.pools) ? c.pools : {})) {
      const ids = storedIn(c, pool)
      const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))]
      if (twice.length) picks.push({ id: c.item as string, message: `its ${pool} stores ${twice.join(', ')} more than once` })
    }
  try { read('size') } catch (e) { if (!(e instanceof Unknown)) throw e } // a species with several sizes asks for one
  const seen = new Map<Gained, Set<string>>()
  const offered: { g: Gained; choose: O; self?: Gained; problems: string[]; count?: { atLeast?: number; atMost?: number }
    store?: { at?: Choice['at']; needs?: string; picked?: Picked } }[] = []
  for (const { g, choose, when, self } of asked) {
    // A choice in an effect that doesn't apply isn't offered: a feature's second save proficiency, offered only when the character already has the first.
    if (when !== undefined && !applies({ when }, g)) continue
    const marks = seen.get(g) ?? new Set<string>()
    if (marks.has(choose.key as string)) continue
    seen.set(g, marks.add(choose.key as string))
    const one: (typeof offered)[number] = { g, choose, self, problems: [] }
    offered.push(one)
    const problem = (message: string) => { one.problems.push(message); picks.push({ id: g.id, message }) }
    try {
      const range = isBounds(choose.count) ? Object.fromEntries(Object.entries(choose.count).map(([b, x]) => [b, number(x, g)])) : undefined
      const want = range ? undefined : value(choose.count ?? 1, g)
      // A count is a whole number, so a strict bound is the next one in: more than 1 is at least 2.
      const ends = (inclusive: number | undefined, strict: number | undefined, step: number, pick: (...n: number[]) => number) =>
        [inclusive, strict === undefined ? undefined : strict + step].filter((n) => n !== undefined).reduce<number | undefined>((a, n) => a === undefined ? n : pick(a, n), undefined)
      // Each time an entity was picked asks its choices again: an option learned twice for two items asks for both.
      const times = g.times ?? 1
      const least = (range ? ends(range.atLeast, range.greaterThan, 1, Math.max) : want) as number | undefined
      const most = (range ? ends(range.atMost, range.lessThan, -1, Math.min) : want) as number | undefined
      one.count = { ...typeof least === 'number' && { atLeast: least * times }, ...typeof most === 'number' && { atMost: most * times } }
    } catch (e) { if (!(e instanceof Unknown)) throw e }
    const answer = g.picks[choose.key as string]
    if (answer === undefined) { if (choose.optional !== true) problem(`"${choose.name}" isn't answered`); continue }
    const picked = plain(answer) ? Object.entries(answer).flatMap(([k, n]) => Array<string | number>(n).fill(k)) : list(answer) as (string | number)[]
    const { atLeast: least, atMost: most } = one.count ?? {}
    if ((least !== undefined && picked.length < least) || (most !== undefined && picked.length > most))
      problem(`"${choose.name}" has ${picked.length} picked, and gives ${least === most ? least : least === undefined ? `at most ${most}` : most === undefined ? `at least ${least}` : `${least} to ${most}`}`)
    for (const p of picked) asOf(g, choose, () => {
      if (typeof p !== 'string') return
      const fits = list(choose.from).some((f) => offers(f, p, self ?? g))
      if (!fits) problem(`"${choose.name}": ${p} isn't one of its options`)
      // The choice's own condition on each pick: Expertise in a skill the character is proficient in.
      const entity = resolve(catalog, p)?.entity
      if (fits && entity && !meetsWhere(choose, entity, self ?? g)) problem(`"${choose.name}": ${p} doesn't meet the choice's condition`)
    })
  }

  // What a level gained adds to a thing carried, picked as the level is gained: the spells a Wizard writes in the
  // spellbook. Every level's picks are one list, kept in the item: it holds at least what the levels gave, and may
  // hold more (spells copied into the book), each one of the choice's options.
  for (const g of gained) for (const a of list(g.entity.activities)) {
    const moment = plain(a) ? eventTests(a.when).find((t) => t.event === 'event:level-gained') : undefined
    if (!plain(a) || !moment) continue
    const cls = plain(moment.match) && typeof moment.match.class === 'string' ? moment.match.class : undefined
    const who = plain(a.target) && plain(a.target.who) ? a.target.who : undefined
    const itemId = who?.pool === 'object' && plain(who.where) && typeof who.where.is === 'string' ? who.where.is : undefined
    for (const o of list(a.outcomes)) {
      const pool = plain(o) && o.to === 'target' && plain(o.pool) ? o.pool : undefined
      const choose = pool && plain(pool.store) && plain(pool.store.choose) ? pool.store.choose : undefined
      if (!choose || !itemId || !cls || typeof pool!.resource !== 'string') continue
      const key = pool!.resource as string
      const one: (typeof offered)[number] = { g, choose, problems: [] }
      offered.push(one)
      const problem = (message: string) => { one.problems.push(message); picks.push({ id: g.id, message }) }
      let total: number | undefined = 0
      try {
        for (let level = 1; level <= (levels[cls] ?? 0); level++)
          total += number(choose.count ?? 1, { ...g, event: { event: 'event:level-gained', class: cls, level } })
        one.count = { atLeast: total }
      } catch (e) { if (!(e instanceof Unknown)) throw e; total = undefined }
      const index = inventory.findIndex((c) => matches(itemId, c.item as string) && savedPool(c, key).stored !== undefined)
      const at = index >= 0 ? index : inventory.findIndex((c) => matches(itemId, c.item as string))
      const name = resolve(catalog, itemId)?.entity.name ?? itemId
      if (at < 0) {
        one.store = { needs: itemId }
        if (total) problem(`"${choose.name}" needs a ${String(name).toLowerCase()}, which the character doesn't carry`)
        continue
      }
      const held = storedIn(inventory[at], key)
      one.store = { at: { place: ['inventory', at], pool: key }, ...held.length && { picked: held } }
      if (total !== undefined && held.length < total) problem(`"${choose.name}": the ${String(name).toLowerCase()} holds ${held.length}, and the levels gave ${total}`)
      for (const p of held) if (!list(choose.from).some((f) => offers(f, p, g))) problem(`"${choose.name}": ${p} isn't one of its options`)
    }
  }

  /** Whether a candidate of a choice's `from` offers a pick. A part the engine can't evaluate is taken as offering it. */
  function offers(f: unknown, p: string, g: Gained): boolean {
    try {
      if (typeof f === 'string') return matches(f, p) || matches(p, f) || (resolve(catalog, p) !== undefined && groupsOf(resolve(catalog, p)!.entity).has(f))
      if (plain(f) && typeof f.kind === 'string') {
        const entity = p.startsWith(`${f.kind}:`) ? resolve(catalog, p)?.entity : undefined
        return entity !== undefined && (f.where === undefined || candidateFits(entity, f.where, g))
      }
      if (plain(f) && typeof f.name === 'string') return f.name === p
      return true
    } catch (e) { if (!(e instanceof Unknown)) throw e; return true }
  }
  function meetsWhere(choose: O, entity: Entity, g: Gained): boolean {
    try { return choose.where === undefined || candidateFits(entity, choose.where, g) } catch (e) { if (!(e instanceof Unknown)) throw e; return true }
  }

  /** Where a place is in the saved character. */
  const placePath = (place: Place | undefined): (string | number)[] | undefined => {
    if (place === undefined) return undefined
    if (place === character) return []
    if (place === character.species) return ['species']
    if (place === character.background) return ['background']
    for (const [c, taken] of Object.entries(character.classes)) { const i = taken.indexOf(place as (typeof taken)[number]); if (i >= 0) return ['classes', c, i] }
    for (const [k, all] of [['states', character.states ?? []], ['inventory', inventory]] as const) { const i = (all as Place[]).indexOf(place); if (i >= 0) return [k, i] }
    return undefined
  }
  /** The entities a group holds, by id: a choice of "a fighting style" offers each. */
  const groupMembers = (group: string, versions = false): Entity[] => {
    const [cache, of] = versions && both ? [known.everyMember, known.every] : [known.members, known.byKind]
    let out = cache.get(group)
    if (!out) cache.set(group, out = [...of.values()].flat().filter((e) => groupsOf(e).has(group)))
    return out
  }
  /** What a choice offers of a kind: every version, unless the character prefers an edition. */
  const offeredOfKind = (kind: string): Entity[] => (both ? known.every : known.byKind).get(kind) ?? []
  /** Each gained entity with where it was gained, for the choices: by then nothing more is gained. */
  let held: Map<Entity, Gained[]> | undefined
  const holding = () => {
    if (!held) {
      held = new Map()
      for (const x of gained) { const raw = rawOf(x.entity); held.set(raw, [...held.get(raw) ?? [], x]) }
    }
    return held
  }
  /** What a pick of an entity would need now: the choice's own condition, and what the entity requires. */
  const canPick = (choose: O, entity: Entity, g: Gained, self = g): boolean => {
    if (!meetsWhere(choose, entity, self)) return false
    // One the character has already, other than by this choice, unless it can be taken again. Carrying a thing isn't having it.
    if (entity.repeatable !== true && (holding().get(rawOf(entity)) ?? []).some((x) => !x.carried && byPick.get(x) !== g)) return false
    const needs = entity.requires
    if (needs === undefined) return true
    try { return requires(needs, { id: entity.id, from: g.id, entity, picks: {} }) } catch (e) { if (!(e instanceof Unknown)) throw e; return true }
  }
  const choices = (): Choice[] => offered.map(({ g, choose, self, problems, count, store }) => asOf(g, choose, () => {
    const options: Choice['options'] = []
    // An option is named as a reference names it: with no edition, unless that would name another entity.
    const add = (e: Entity) => {
      const id = refTo(catalog, e)
      if (!options.some((o) => o.id === id)) options.push({ id, name: e.name as string, ok: canPick(choose, e, g, self), ...e.repeatable === true && choose.each === undefined && { repeatable: true as const } })
    }
    for (const f of list(choose.from)) {
      if (typeof f === 'string') {
        const e = resolve(catalog, f)?.entity
        if (e && !f.startsWith('group:')) add(e)
        else if (f.startsWith('group:')) groupMembers(f, true).forEach(add)
        else options.push({ id: f, name: f, ok: true })
      } else if (plain(f) && typeof f.kind === 'string') {
        const fits = (e: Entity) => f.where === undefined || candidateFits(e, f.where, self ?? g)
        const loosely = (e: Entity) => { looseBounds = true; try { return fits(e) } finally { looseBounds = false } }
        for (const e of offeredOfKind(f.kind)) { try { if (fits(e)) add(e) } catch (x) { if (!(x instanceof Unknown)) throw x; try { if (loosely(e)) add(e) } catch (y) { if (!(y instanceof Unknown)) throw y; add(e) } } }
      } else if (plain(f) && typeof f.name === 'string') options.push({ name: f.name, ok: true })
    }
    const key = choose.key as string
    const each = choose.each !== undefined ? (() => { try { return number(choose.each, g) } catch (e) { if (!(e instanceof Unknown)) throw e; return undefined } })() : undefined
    const common = { id: g.id, from: g.from, key, name: choose.name as string, ...count && Object.keys(count).length && { count },
      ...each !== undefined && each > 1 && { each }, optional: choose.optional === true, options }
    if (store) return { ...common, ...store.at && { at: store.at }, ...store.needs && { needs: store.needs }, ...store.picked && { picked: store.picked }, problems }
    const place = given.get(g)?.has(key) ? undefined : placePath(g.place)
    const stored = place && Object.keys(g.place?.chosen ?? {}).find((k) => k === g.entity.id || matches(k, g.entity.id) || matches(g.entity.id, k))
    return { ...common, ...place && { at: { place, holder: stored ?? g.entity.id } }, ...g.picks[key] !== undefined && { picked: g.picks[key] }, problems }
  }))

  /** The entity `id` as a rule on it reads things in play: a spell as it is being cast, with the ability and the
   *  slot level the casting has. */
  const holderIn = (id: string | Gained, event?: O): Gained | undefined => {
    const g = typeof id !== 'string'
      ? gained.find((x) => x === id) ?? gained.find((x) => x.id === id.id && x.from === id.from && x.carried === id.carried)
        ?? castings().find((x) => x.id === id.id && x.ability === id.ability)
      : gained.find((x) => x.id === id || matches(id, x.id))
        ?? castings().find((x) => (x.id === id || matches(id, x.id)) && (event?.ability === undefined || x.ability === event.ability))
    if (!g || !event) return g
    return { ...g, event, ...typeof event.slot === 'number' && { slot: event.slot } }
  }

  return {
    levels, gained, unevaluated, picks, choices, roll, equipment: () => outfitters.flatMap((g) => outfit(g, false) ?? []), attacks, saves, activities: () => activities(), entity: (id) => { const g = gained.find((x) => matches(id, x.id)); return g ? changed(g.entity, g.carried) : changedById(id) }, defenses, sight, spells, items,
    evaluate: (v, id, event) => {
      const g = holderIn(id, event)
      if (!g) return undefined
      try { return value(v, g) } catch (e) { if (!(e instanceof Unknown)) throw e; return undefined }
    },
    holds: (p, id, event) => {
      const g = holderIn(id, event)
      if (!g) return undefined
      try { return test(p, g) } catch (e) { if (!(e instanceof Unknown)) throw e; return undefined }
    },
    fits: (id, where, holder) => {
      const hit = gained.find((x) => matches(id, x.id))
      const e = hit?.entity ?? resolve(catalog, id)?.entity
      const g = gained.find((x) => x.id === holder || matches(holder, x.id))
      if (!e || !g) return undefined
      try { return candidateFits(e, where, g, hit?.carried) } catch (err) { if (!(err instanceof Unknown)) throw err; return undefined }
    },
    canAddLevel: (cls) => {
      const taken = Object.keys(character.classes)
      if (!taken.length || taken.some((c) => matches(cls, c) || matches(c, cls))) return true
      const me = gained.find((g) => g.from === 'classes') ?? gained[0]
      return [cls, ...taken].every((id) => {
        const req = (resolve(catalog, id)?.entity.multiclass as O | undefined)?.requires
        if (req === undefined || !me) return true
        try { return test(req, me) } catch (e) { if (!(e instanceof Unknown)) throw e; return true }
      })
    },
    pools: () => { try { return pools() } catch (e) { if (!(e instanceof Unknown)) throw e; skip('pools', `can't be listed: they need ${e.message}`); return [] } },
    read: (path) => {
      try { return read(path) } catch (e) {
        if (!(e instanceof Unknown)) throw e
        skip(path, `can't be read: it needs ${e.message}`)
        return undefined
      }
    },
  }
}
