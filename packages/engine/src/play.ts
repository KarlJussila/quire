// Play: what happens to a character as the game goes on. An event (a rest finishing, a turn starting) recovers
// the pools whose `recover` answers it and runs the character's triggered rules that answer it. Using an
// activity spends its cost, applies its outcomes to the character, and makes the events it and the rules' `emits`
// say happen. Each returns a new saved character; the rules' data says what changes, and nothing here names a rule
// (design/model/character.md "Play"). Every change play makes to a character goes through here, so the rules
// about it run: a sheet never writes hit points, pools, states, or how an item is carried itself.

import { workOut, savedPool, storedIn, storedTake, type Character, type Gained, type WorkedOut } from './character.ts'
import { setPoolState } from './edit.ts'
import { matches, type Catalog } from './load.ts'
import { fitsPattern } from './patch.ts'
import { eventTests } from './moments.ts'

type O = Record<string, unknown>
const plain = (x: unknown): x is O => typeof x === 'object' && x !== null && !Array.isArray(x)
const list = (x: unknown): unknown[] => (x === undefined ? [] : Array.isArray(x) ? x : [x])

/** Rolls dice written as text ("2d6+3") and returns the total. */
export type Roller = (dice: string) => number

export const rollDice: Roller = (dice) => {
  let total = 0
  for (const part of dice.replace(/\s/g, '').match(/[+-]?[^+-]+/g) ?? []) {
    const sign = part.startsWith('-') ? -1 : 1
    const m = /^(\d*)d(\d+)$/.exec(part.replace(/^[+-]/, ''))
    if (m) for (let i = 0; i < Number(m[1] || 1); i++) total += sign * (1 + Math.floor(Math.random() * Number(m[2])))
    else total += sign * Number(part.replace(/^[+-]/, ''))
  }
  return total
}

export interface Played {
  character: Character
  /** The activities the event makes available, as their `when` says: a short rest's spending of Hit Dice. `note` has
   *  the parts of the `when` play can't tell, for the player to judge: "if the target isn't Undead". */
  offered: { from: string; activity: string; name?: string; note?: unknown[] }[]
  /** What the rules say happens that the engine can't apply yet, for the player to do by hand. */
  left: string[]
}

/** An event a character answers: `{event: "event:rest-finished", rest: "rest:long"}`, its fields beside its id.
 *  `by` and `subject` say who did it and to whom when that wasn't the character itself: `"other"`. */
export type Happening = { event: string; by?: 'self' | 'other'; subject?: 'self' | 'other' } & O

/** Who did what a player enters by hand: damage someone else dealt is `"other"`. */
export type By = 'self' | 'other'

/** How deep events may cause each other, and how many one change may cause in all, before play stops and says so:
 *  rules that keep causing each other, or keep multiplying. */
const DEPTH = 8, EVENTS = 64

/** The pools a cost or an outcome names: a pool by its key, or every pool of a group. */
const named = (out: WorkedOut, name: string) => out.pools().filter((p) => p.key === name || p.group === name)

/** Saves what a pool of the character's or of a carried item has used, `used` counting what it stores: none spent is
 *  left out where the pool starts full. */
const setUsed = (place: O, key: string, used: number, start: number | undefined) =>
  setPoolState(place, key, { spent: used - storedTake(place, key) }, start !== undefined)

/** One run of play: the character as it changes, worked out again whenever a rule reads it. */
function session(catalog: Catalog, character: Character, roll: Roller) {
  const c = structuredClone(character)
  const left: string[] = []
  let worked: WorkedOut | undefined
  const out = () => (worked ??= workOut(catalog, c))
  const changed = () => { worked = undefined }
  const idOf = (h: string | Gained) => (typeof h === 'string' ? h : h.id)
  const nameOf = (h: string | Gained) => (out().entity(idOf(h))?.name as string | undefined) ?? idOf(h)

  /** A number a rule gives, its dice rolled. */
  const number = (v: unknown, id: string | Gained, event?: O): number | undefined => {
    const x = typeof v === 'number' || (typeof v === 'string' && /^[\dd+\s-]+$/.test(v)) ? v : out().evaluate(v, id, event)
    if (typeof x === 'number') return x
    if (typeof x === 'string' && /^[\dd+\s-]+$/.test(x)) return roll(x)
    return undefined
  }
  const answers = (on: unknown, id: string | Gained, event: Happening) => out().holds(on, id, event) === true
  /** Whether a test waits for this event: a moment in it names the event. A test turning true isn't watched for. */
  const waitsFor = (t: unknown, event: Happening) => eventTests(t).some((m) => list(m.event).some((e) => matches(e as string, event.event)))
  /** A test at an event, part by part: false when a part play can tell is false, and otherwise the parts it can't tell. */
  const settle = (t: unknown, id: string | Gained, event: Happening): unknown[] | false => {
    if (plain(t) && Array.isArray(t.all)) { const parts = t.all.map((x) => settle(x, id, event)); return parts.includes(false) ? false : parts.flat() as unknown[] }
    const h = out().holds(t, id, event)
    return h === false ? false : h === undefined ? [t] : []
  }
  /** Whether the character can pay what an activity costs, as `use` checks it: each pool it names with enough left. */
  const canPay = (activity: O, key: string, id: string | Gained) => {
    const enough = (name: string, amount: unknown) => {
      const n = amount === undefined ? 1 : number(amount, id)
      return n === undefined || named(out(), name).some((p) => typeof p.current !== 'number' || p.current >= n)
    }
    return list(activity.cost).every((c) => !plain(c) || typeof c.resource !== 'string' || enough(c.resource, c.amount))
      && (!plain(activity.uses) || enough(key, 1))
  }

  /** The events the loaded rules' `emits` say an outcome or an activity causes at a moment (design/model/triggers-and-events.md
   *  "Where events come from"), with their fields: `this` (an activity's key), what it stores, and what play settled. */
  const emitted = (kind: 'outcome' | 'activity', thing: O, at: string, settled: O, by?: By): Happening[] => {
    const out_: Happening[] = []
    const fits = (where: unknown): boolean | undefined => {
      if (!plain(where)) return undefined
      if (Array.isArray(where.all)) { const xs = where.all.map(fits); return xs.includes(false) ? false : xs.includes(undefined) ? undefined : true }
      if (Array.isArray(where.any)) { const xs = where.any.map(fits); return xs.includes(true) ? true : xs.includes(undefined) ? undefined : false }
      if ('not' in where) { const x = fits(where.not); return x === undefined ? undefined : !x }
      if (plain(where.match)) return fitsPattern(thing, where.match)
      return undefined
    }
    const stored = (path: string) => path.split('.').reduce<unknown>((x, k) => (plain(x) ? x[k] : undefined), thing)
    for (const g of out().gained) for (const em of list(g.entity.emits)) {
      if (!plain(em) || !plain(em.for) || em.for.kind !== kind || em.at !== at || typeof em.event !== 'string') continue
      const covers = em.for.where === undefined ? true : fits(em.for.where)
      if (covers === undefined) { left.push(`${nameOf(g)}: whether it makes ${nameOf(em.event)} happen, which the engine can't tell`); continue }
      if (!covers || (em.when !== undefined && out().holds(em.when, g, settled) !== true)) continue
      const fields: O = {}
      for (const [k, v] of Object.entries(plain(em.fields) ? em.fields : {})) {
        const x = v === 'this' ? (kind === 'activity' ? thing.key : undefined)
          : plain(v) && typeof v.stored === 'string' ? stored(v.stored)
          : plain(v) && typeof v.settled === 'string' ? settled[v.settled] : v
        if (x !== undefined) fields[k] = x
      }
      out_.push({ event: em.event, ...fields, ...by === 'other' && { by } })
    }
    return out_
  }

  const hp = () => {
    const max = out().read('hp.max')
    const saved = (c.hp ?? {}) as { current?: number; temp?: number }
    return { max: typeof max === 'number' ? max : undefined, current: saved.current ?? (typeof max === 'number' ? max : 0), temp: saved.temp ?? 0 }
  }
  const setHp = (current: number, temp?: number) => {
    const { max, temp: had } = hp()
    const t = temp ?? had
    c.hp = { current: Math.max(0, max === undefined ? current : Math.min(max, current)), ...t > 0 && { temp: t } }
    changed()
  }

  /** Adds to a pool or a group's pools (spending less), or spends from one. With `overMax`, what is left to add once
   *  they are full goes on the last of them past its maximum, kept as a negative spend until it recovers in full. */
  const pool = (name: string, add: number, spend: number, overMax = false) => {
    const ps = named(out(), name)
    if (!ps.length) return false
    let back = add
    for (const p of ps) {
      if (back <= 0) break
      const n = overMax && p === ps[ps.length - 1] ? back : Math.min(back, p.spent - storedTake(c, p.key))
      if (n) { setUsed(c, p.key, p.spent - n, p.start); back -= n }
    }
    let due = spend
    for (const p of ps) {
      if (due <= 0 || typeof p.max !== 'number') break
      const n = Math.min(due, p.max - p.spent)
      if (n) { setUsed(c, p.key, p.spent + n, p.start); due -= n }
    }
    changed()
    return true
  }

  /** Ends a state the character has, or some levels of a stacking one: false for what isn't a state, and 'none' when
   *  the character has none of it. */
  const endState = (want: unknown, levels: number | undefined, id: string) => {
    const states = (c.states ?? []) as { state: string; level?: number }[]
    const ends = (s: { state: string }) => typeof want === 'string' ? matches(want, s.state) || matches(s.state, want)
      : plain(want) && want.kind === 'state' && out().fits(s.state, want.where, id) === true
    if (typeof want !== 'string' && !(plain(want) && want.kind === 'state')) return false
    if (!states.some(ends)) return 'none'
    const kept = states.flatMap((s) => {
      if (!ends(s)) return [s]
      if (levels === undefined) return []
      const level = (s.level ?? 1) - levels
      return level > 0 ? [{ ...s, level }] : []
    })
    if (kept.length) c.states = kept
    else delete c.states
    changed()
    return true
  }

  /** Gives the character a state. One it has already is refreshed, which leaves it as it is (how long it lasts is the
   *  table's), unless it stacks: a stacking state gains a level, a separate one another copy, each up to `maxLevel`. */
  const applyState = (want: string) => {
    const entity = out().entity(want)
    const id = entity?.id ?? want
    const states = ((c.states ?? []) as { state: string; level?: number }[]).map((s) => ({ ...s }))
    const mine = states.filter((s) => matches(id, s.state) || matches(s.state, id))
    const most = typeof entity?.maxLevel === 'number' ? entity.maxLevel : Infinity
    if (!mine.length) states.push({ state: id })
    else if (entity?.stacks === 'levels') mine[0].level = Math.min((mine[0].level ?? 1) + 1, most)
    else if (entity?.stacks === 'separate' && mine.length < most) states.push({ state: id })
    c.states = states
    changed()
  }

  /** Applies one outcome of a rule on the entity `id` to the character, or says why it can't. `by` is who caused it,
   *  where that wasn't the character. */
  const apply = (o: unknown, id: string | Gained, event?: O, by?: By) => {
    if (!plain(o)) return
    if (o.to !== 'self') return // for the target (the default) or another creature: the table plays it
    if (o.when !== undefined) {
      const holds = out().holds(o.when, id, event)
      if (holds === undefined) { left.push(`${nameOf(id)}: whether an outcome applies, which the engine can't tell`); return }
      if (!holds) { for (const x of list(o.otherwise)) apply(x, id, event, by); return }
    }
    const say = (what: string) => left.push(`${nameOf(id)}: ${what}`)
    /** Makes the events the rules say this outcome causes happen, once it has applied. */
    const applied = (settled: O = {}) => { for (const e of emitted('outcome', o, 'applied', { ...event, ...settled }, by)) happen(e) }
    if ('setHp' in o) {
      const n = number(o.setHp, id, event)
      return n === undefined ? say('the hit points it sets') : setHp(n)
    }
    if (plain(o.damage)) {
      let n = number(o.damage.amount, id, event)
      if (n === undefined) return say('the damage it deals')
      // What the character resists, is immune to, or is vulnerable to changes damage of that type.
      const type = o.damage.type
      if (typeof type === 'string') {
        const d = out().defenses()
        const has = (ids: string[]) => ids.some((x) => x === 'all' || matches(x, type) || matches(type, x))
        if (has(d.immune)) n = 0
        else { if (has(d.resist)) n = Math.floor(n / 2); if (has(d.vulnerable)) n *= 2 }
      }
      // Temporary hit points are lost first.
      const { current, temp } = hp()
      const absorbed = Math.min(temp, n)
      setHp(current - (n - absorbed), temp - absorbed)
      return applied({ amount: n, remaining: hp().current })
    }
    if (plain(o.heal)) {
      const n = number(o.heal.amount, id, event)
      if (n === undefined) return say('the hit points it restores')
      setHp(hp().current + n)
      return applied({ amount: n })
    }
    if (plain(o.tempHp)) {
      const n = number(o.tempHp.amount, id, event)
      return n === undefined ? say('the temporary hit points it gives') : setHp(hp().current, Math.max(hp().temp, n))
    }
    if (plain(o.pool) && o.pool.store === undefined) {
      const name = o.pool.key ?? o.pool.resource
      const add = o.pool.add === undefined ? 0 : number(o.pool.add, id, event)
      const spend = o.pool.spend === undefined ? 0 : number(o.pool.spend, id, event)
      if (typeof name !== 'string' || add === undefined || spend === undefined) return say('the pool it changes')
      if (!pool(name, add, spend, o.pool.overMax === true)) say(`a pool named ${name}, which the character doesn't have`)
      return
    }
    if (plain(o.endState)) {
      const levels = o.endState.levels === undefined ? undefined : number(o.endState.levels, id, event)
      const ended = endState(o.endState.state, levels, idOf(id))
      if (!ended) return say('the state it ends')
      if (ended !== 'none') applied()
      return
    }
    if (plain(o.applyState)) {
      const st = o.applyState.state
      if (typeof st !== 'string') return say(`${plain(st) && typeof st.name === 'string' ? st.name : 'its effect'} on you, which the sheet keeps only by id`)
      applyState(st)
      return applied()
    }
    // Moving is the player's to do: how far, and whether it provokes, said plainly. Tactical Shift's half speed.
    if (plain(o.move)) {
      const n = o.move.distance === undefined ? undefined : number(o.move.distance, id, event)
      const how = o.move.kind === 'move' || typeof o.move.kind !== 'string' ? 'move' : o.move.kind
      return say(`${how}${n !== undefined ? ` up to ${n} ft` : ''}${o.move.provokes === false ? ' without provoking Opportunity Attacks' : ''}`)
    }
    // An activity it lets the character take, which the player takes: Adrenaline Rush's Dash.
    if (Array.isArray(o.runs)) return say(`take ${o.runs.map((r) => plain(r) && typeof r.activity === 'string'
      ? (r.activity.includes(':') ? nameOf(r.activity) : r.activity.replace(/-/g, ' ')) : 'the activity').join(' and ')}`)
    // What the rules leave in words, said plainly.
    if (plain(o.prose) && typeof o.prose.text === 'string') return say(o.prose.text)
    say(`its ${Object.keys(o).filter((k) => !['to', 'key', 'when', 'otherwise', 'after'].includes(k)).join(', ')}`)
  }

  /** Recovers the pools that answer an event and runs the triggered rules that do. What those rules cause happens in
   *  turn, within DEPTH and EVENTS. */
  let depth = 0, events = 0, stopped = false
  const offered: Played['offered'] = []
  const happen = (event: Happening): Played['offered'] => {
    if (stopped) return []
    if (depth >= DEPTH || events >= EVENTS) {
      stopped = true
      left.push(`${nameOf(event.event)}: the rules it set off kept causing more, so play stopped there`)
      return []
    }
    depth++; events++
    try { return happening(event) } finally { depth-- }
  }
  const happening = (event: Happening): Played['offered'] => {
    const before = out()
    for (const p of before.pools()) for (const r of p.recover) {
      const id = p.from[0]
      if (!id || !answers(r.on, id, event)) continue
      if (plain(r.roll) && typeof r.roll.die === 'number' && roll(`1d${r.roll.die}`) < Number(r.roll.min)) continue
      // What it stores isn't spent, and stays.
      const n = r.amount === 'all' ? p.spent - storedTake(c, p.key) : number(r.amount, id, event)
      if (n === undefined) { left.push(`${nameOf(id)}: how much of ${p.key} it recovers`); continue }
      const now = named(out(), p.key).find((x) => x.key === p.key)
      if (now) setUsed(c, p.key, Math.max(storedTake(c, p.key), now.spent - n), now.start)
      changed()
    }
    for (const item of before.items()) {
      const { id, index } = item
      if (id === undefined || index === undefined) continue
      for (const [key, p] of Object.entries(item.pools)) for (const r of p.recover) {
        if (!answers(r.on, id, event)) continue
        if (plain(r.roll) && typeof r.roll.die === 'number' && roll(`1d${r.roll.die}`) < Number(r.roll.min)) continue
        const carried = (c.inventory as O[])[index]
        const n = r.amount === 'all' ? p.spent - storedTake(carried, key) : number(r.amount, id, event)
        if (n === undefined) { left.push(`${item.name}: how many ${key} it recovers`); continue }
        setUsed(carried, key, Math.max(storedTake(carried, key), p.spent - n), undefined)
        changed()
      }
    }
    // A triggered rule runs when the event answers its `on`; one that might, but play can't tell, is the player's.
    for (const g of before.gained) for (const eff of list(g.entity.effects)) {
      if (!plain(eff) || eff.type !== 'triggered' || !waitsFor(eff.on, event)) continue
      const open = settle(eff.when === undefined ? eff.on : { all: [eff.on, eff.when] }, g, event)
      if (!open) continue
      if (open.length) { left.push(`${nameOf(g)}: whether it applies, which play can't tell`); continue }
      for (const o of list(plain(eff.step) ? eff.step.outcomes : undefined)) apply(o, g, event)
    }
    // A state ends when an event one of its `ends` waits for happens: an Ioun Stone stops orbiting once it is put away.
    for (const s of (c.states ?? []) as { state: string }[]) {
      const ends = list(out().entity(s.state)?.ends).filter((t) => waitsFor(t, event)).map((t) => settle(t, s.state, event))
      if (ends.some((x) => x && !x.length)) apply({ to: 'self', endState: { state: s.state } }, s.state, event)
      else if (ends.some((x) => x && x.length)) left.push(`${nameOf(s.state)}: whether it ends, which play can't tell`)
    }
    const now: Played['offered'] = []
    for (const { from, activity } of out().activities()) {
      if (!waitsFor(activity.when, event)) continue
      const note = settle(activity.when, from, event)
      if (!note || !canPay(activity, activity.key as string, from)) continue
      now.push({ from: from.id, activity: activity.key as string, ...typeof activity.name === 'string' && { name: activity.name }, ...note.length && { note } })
    }
    for (const x of now) if (!offered.some((y) => y.from === x.from && y.activity === x.activity)) offered.push(x)
    return now
  }

  return { c, left, out, number, apply, happen, emitted, offered, changed, named: (name: string) => named(out(), name), hp, setHp, pool }
}

/** Applies one outcome to the character, as if a rule on the entity `from` gave it: the damage or healing a
 *  player enters, `{damage: {amount: 7, type: "damage-type:fire"}}` or `{heal: {amount: 5}}`, or a state the player
 *  puts on or takes off, `{applyState: {state: "condition:prone"}}` or `{endState: {state: "condition:prone"}}`. `by`
 *  is `"other"` for what someone else did to the character, so its rules for what it does itself don't answer it. */
export function applyOutcome(catalog: Catalog, character: Character, outcome: O, from?: string, roll: Roller = rollDice, by?: By): Played {
  const s = session(catalog, character, roll)
  s.apply({ ...outcome, to: 'self' }, from ?? s.out().gained[0]?.id ?? '', undefined, by)
  return { character: s.c, offered: s.offered, left: s.left }
}

/** What happens to a character when an event it answers happens: the pools its rules recover and its triggered rules. */
export function happen(catalog: Catalog, character: Character, event: Happening, roll: Roller = rollDice): Played {
  const s = session(catalog, character, roll)
  s.happen(event)
  return { character: s.c, offered: s.offered, left: s.left }
}

/** Attunes the character to a carried item (the entry at `index` in the inventory): its id goes into the attunement
 *  pool, and `event:attuned` happens with the item and its place. Refused when the item needs no attunement, the
 *  character isn't one its `attunement.by` allows, a copy of it is attuned already, or the pool is full. */
export function attune(catalog: Catalog, character: Character, index: number, roll: Roller = rollDice): Played {
  const s = session(catalog, character, roll)
  const entry = (s.c.inventory as O[] | undefined)?.[index]
  if (!entry || typeof entry.item !== 'string') throw new Error(`the inventory has no item at ${index}`)
  const id = entry.item
  const g = s.out().gained.find((x) => x.from === 'inventory' && x.carried === entry)
  const name = String(g?.entity.name ?? id)
  const needs = g?.entity.attunement
  if (needs === undefined || needs === false) throw new Error(`${name} doesn't need attunement`)
  if (plain(needs) && needs.by !== undefined) {
    const may = s.out().holds(needs.by, g!)
    if (may === false) throw new Error(typeof needs.text === 'string' ? `${name}: ${needs.text}` : `${name} can't be attuned by this character`)
    if (may === undefined) s.left.push(`${name}: whether the character can attune to it, which the engine can't tell`)
  }
  const pool = s.out().pools().find((p) => p.key === 'attunement')
  if (!pool) throw new Error('the loaded rules give the character no attunement')
  if (storedIn(s.c, 'attunement').some((x) => x === id || matches(x, id) || matches(id, x))) throw new Error(`a copy of ${name} is attuned already`)
  if (typeof pool.current === 'number' && pool.current < 1) throw new Error(`the character is attuned to as many items as it can be (${String(pool.max)})`)
  setPoolState(s.c, 'attunement', { stored: [...savedPool(s.c, 'attunement').stored ?? [], id] })
  s.changed()
  s.happen({ event: 'event:attuned', item: id, index })
  return { character: s.c, offered: s.offered, left: s.left }
}

/** Ends the character's attunement to a carried item: its id leaves the attunement pool. Refused while one of its own
 *  rules forbids it (a cursed item's). */
export function endAttunement(catalog: Catalog, character: Character, index: number, roll: Roller = rollDice): Played {
  const s = session(catalog, character, roll)
  const entry = (s.c.inventory as O[] | undefined)?.[index]
  if (!entry || typeof entry.item !== 'string') throw new Error(`the inventory has no item at ${index}`)
  const item = s.out().items().find((x) => x.carried === entry)
  if (!item?.attuned) throw new Error(`the character isn't attuned to ${item?.name ?? entry.item}`)
  const g = s.out().gained.find((x) => x.from === 'inventory' && x.carried === entry)!
  const forbids = list(g.entity.effects).some((e) => plain(e) && e.type === 'forbid' && list(e.restriction).includes('restriction:end-attunement')
    && (e.when === undefined || s.out().holds(e.when, g) !== false))
  if (forbids) throw new Error(`${item.name} won't let the character end its attunement`)
  const stored = [...savedPool(s.c, 'attunement').stored ?? []]
  const at = stored.findIndex((x) => typeof x === 'string' && (x === entry.item || matches(x, entry.item as string) || matches(entry.item as string, x)))
  stored.splice(at, 1)
  setPoolState(s.c, 'attunement', { stored })
  s.changed()
  return { character: s.c, offered: s.offered, left: s.left }
}

/** Puts on, takes up, or puts away a carried item (the entry at `index` in the inventory): `worn` and `held` as given.
 *  An item that comes to be worn or held from neither is equipped, and one that comes to be neither is unequipped,
 *  and those events happen to the character with the item and its place in the inventory. */
export function carry(catalog: Catalog, character: Character, index: number, how: { worn?: boolean; held?: boolean }, roll: Roller = rollDice): Played {
  const s = session(catalog, character, roll)
  const entry = (s.c.inventory as O[] | undefined)?.[index]
  if (!entry) throw new Error(`the inventory has no entry ${index}`)
  const was = !!(entry.worn || entry.held)
  for (const k of ['worn', 'held'] as const) if (how[k] !== undefined) { if (how[k]) entry[k] = true; else delete entry[k] }
  s.changed()
  const now = !!(entry.worn || entry.held)
  if (was !== now && typeof entry.item === 'string') s.happen({ event: now ? 'event:item-equipped' : 'event:item-unequipped', item: entry.item, index })
  return { character: s.c, offered: s.offered, left: s.left }
}

/** Uses one of the character's activities: pays its cost, applies its outcomes to the character, and makes the
 *  events it emits about the character happen. `pools` picks which pool pays a cost that names a group
 *  (a Hit Die's size, a spell slot's level), by the group; without it the first pool with enough left pays.
 *  A spell's activity is on the spell, and `ability` picks which of its castings when it has several. */
export function use(catalog: Catalog, character: Character, at: { from: string; activity: string; ability?: string; pools?: Record<string, string> },
  roll: Roller = rollDice): Played {
  const s = session(catalog, character, roll)
  const found = s.out().activities().find(({ from, activity }) => from.id === at.from && activity.key === at.activity
    && (at.ability === undefined || from.ability === at.ability))
  if (!found) throw new Error(`the character has no activity ${at.activity} on ${at.from}`)
  const { activity, from } = found
  const named = activity.name ?? from.entity.name ?? at.activity
  // A spell is cast with a slot of its own level or higher, and the slot's level is what it's cast at.
  const least = typeof from.slot === 'number' && typeof from.entity.level === 'number' ? from.entity.level : undefined
  const levelOf = (p: { values?: O }) => typeof p.values?.level === 'number' ? p.values.level : undefined
  const spent: Record<string, number> = {}
  let slot = from.slot
  // Uses of its own: an activity's `uses` are in the pool named after it, and a spell's (a feat's "once without
  // a spell slot") in the pool named after the spell. A spell cast innately spends one; one cast with a slot can
  // spend one in place of the slot, when the player picks it.
  const ownKey = plain(activity.uses) ? at.activity : from.id.startsWith('spell:') && at.activity.split('/')[0] === 'cast'
    ? from.id.replace(/^spell:/, '').replace(/@\d{4}$/, '') : undefined
  const own = ownKey === undefined ? undefined : s.named(ownKey).find((p) => p.key === ownKey)
  const spendOwn = () => {
    if (!own) return
    const now = s.named(own.key).find((p) => p.key === own.key)
    if (typeof now?.current === 'number' && now.current < 1) throw new Error(`no uses of ${named} left`)
    s.pool(own.key, 0, 1)
  }
  let ownSpent = false
  for (const cost of list(activity.cost)) {
    if (!plain(cost)) continue
    if (typeof cost.resource === 'string') {
      const amount = cost.amount === undefined ? 1 : s.number(cost.amount, at.from)
      if (amount === undefined) { s.left.push(`${named}: how much of ${cost.resource} it costs`); continue }
      const pick = at.pools?.[cost.resource]
      if (own && !plain(activity.uses) && pick === own.key) { spendOwn(); ownSpent = true; slot = least ?? slot; continue }
      const pays = s.named(cost.resource).filter((x) => least === undefined || levelOf(x) === undefined || levelOf(x)! >= least)
        .sort((a, b) => (levelOf(a) ?? 0) - (levelOf(b) ?? 0))
      const p = pays.find((x) => (pick === undefined || x.key === pick) && (typeof x.current !== 'number' || x.current >= amount))
      if (!p) throw new Error(`not enough ${cost.resource.replace(/-/g, ' ')} left`)
      // A pool of dice is rolled as it is spent: the number rolled is what a rule reading it gets.
      if (p.die) spent[cost.resource] = spent[p.key] = roll(`${amount}${p.die}`)
      // The level of the slot it spends is the one the spell is cast at, and what another activity's rules read as
      // `event.slot`: Font of Magic's points for a slot.
      if (levelOf(p) !== undefined && (least !== undefined || slot === undefined)) slot = levelOf(p)
      s.pool(p.key, 0, amount)
    } else if (cost.hp !== undefined) {
      const n = s.number(cost.hp, at.from)
      if (n === undefined) s.left.push(`${named}: the hit points it costs`)
      else s.setHp(s.hp().current - n)
    } else s.left.push(`${named}: a cost of ${Object.keys(cost).join(', ')}, which play doesn't pay yet`)
  }
  if (!ownSpent && (plain(activity.uses) || from.how === 'innate')) spendOwn()
  const event = { activity: at.activity, spent, ...from.id.startsWith('spell:') && { spell: from.id },
    ...from.ability !== undefined && { ability: from.ability }, ...slot !== undefined && { slot } }
  // Its costs are paid: what the rules say using an activity causes happens, then its outcomes apply.
  for (const e of s.emitted('activity', { ...activity, key: at.activity }, 'started', event)) s.happen(e)
  for (const o of list(activity.outcomes)) s.apply(o, from, event)
  for (const e of list(activity.emits))
    if (plain(e) && typeof e.event === 'string' && (e.subject === undefined || e.subject === 'self'))
      s.happen({ event: e.event, ...plain(e.fields) && e.fields })
  return { character: s.c, offered: s.offered, left: s.left }
}
