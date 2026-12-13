// Play: what happens to a character as the game goes on. An event (a rest finishing, a turn starting) recovers
// the pools whose `recover` answers it and runs the character's triggered rules that answer it. Using an
// activity spends its cost, applies its outcomes to the character, and makes the events it emits happen.
// Each returns a new saved character; the rules' data says what changes, and nothing here names a rule
// (design/model/character.md "Play").

import { workOut, type Character, type WorkedOut } from './character.ts'
import { matches, type Catalog } from './load.ts'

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
  /** The activities the event makes available, as their `when` says: a short rest's spending of Hit Dice. */
  offered: { from: string; activity: string; name?: string }[]
  /** What the rules say happens that the engine can't apply yet, for the player to do by hand. */
  left: string[]
}

/** An event a character answers: `{event: "event:rest-finished", rest: "rest:long"}`, its fields beside its id. */
export type Happening = { event: string } & O

/** The pools a cost or an outcome names: a pool by its key, or every pool of a group. */
const named = (out: WorkedOut, name: string) => out.pools().filter((p) => p.key === name || p.group === name)

/** The saved number of what a pool has spent, for a new count: none is kept where the pool starts full. */
const setSpent = (c: Character, key: string, spent: number, start: number | undefined) => {
  const saved = { ...(c.spent as Record<string, number> | undefined) }
  if (spent === 0 && start === undefined) delete saved[key]
  else saved[key] = spent
  if (Object.keys(saved).length) c.spent = saved
  else delete c.spent
}

/** One run of play: the character as it changes, worked out again whenever a rule reads it. */
function session(catalog: Catalog, character: Character, roll: Roller) {
  const c = structuredClone(character)
  const left: string[] = []
  let worked: WorkedOut | undefined
  const out = () => (worked ??= workOut(catalog, c))
  const changed = () => { worked = undefined }
  const nameOf = (id: string) => (out().entity(id)?.name as string | undefined) ?? id

  /** A number a rule gives, its dice rolled. */
  const number = (v: unknown, id: string, event?: O): number | undefined => {
    const x = typeof v === 'number' || (typeof v === 'string' && /^[\dd+\s-]+$/.test(v)) ? v : out().evaluate(v, id, event)
    if (typeof x === 'number') return x
    if (typeof x === 'string' && /^[\dd+\s-]+$/.test(x)) return roll(x)
    return undefined
  }
  const answers = (on: unknown, id: string, event: Happening) => list(on).some((t) => out().holds(t, id, event) === true)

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
      const n = overMax && p === ps[ps.length - 1] ? back : Math.min(back, p.spent)
      if (n) { setSpent(c, p.key, p.spent - n, p.start); back -= n }
    }
    let due = spend
    for (const p of ps) {
      if (due <= 0 || typeof p.max !== 'number') break
      const n = Math.min(due, p.max - p.spent)
      if (n) { setSpent(c, p.key, p.spent + n, p.start); due -= n }
    }
    changed()
    return true
  }

  /** Ends a state the character has, or some levels of a stacking one. */
  const endState = (want: unknown, levels: number | undefined, id: string) => {
    const states = (c.states ?? []) as { state: string; level?: number }[]
    const ends = (s: { state: string }) => typeof want === 'string' ? matches(want, s.state) || matches(s.state, want)
      : plain(want) && want.kind === 'state' && out().fits(s.state, want.where, id) === true
    if (typeof want !== 'string' && !(plain(want) && want.kind === 'state')) return false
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

  /** Applies one outcome of a rule on the entity `id` to the character, or says why it can't. */
  const apply = (o: unknown, id: string, event?: O) => {
    if (!plain(o)) return
    if (o.to !== 'self') return // for the target (the default) or another creature: the table plays it
    if (o.when !== undefined) {
      const holds = out().holds(o.when, id, event)
      if (holds === undefined) { left.push(`${nameOf(id)}: whether an outcome applies, which the engine can't tell`); return }
      if (!holds) { for (const x of list(o.otherwise)) apply(x, id, event); return }
    }
    const say = (what: string) => left.push(`${nameOf(id)}: ${what}`)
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
      return setHp(current - (n - absorbed), temp - absorbed)
    }
    if (plain(o.heal)) {
      const n = number(o.heal.amount, id, event)
      return n === undefined ? say('the hit points it restores') : setHp(hp().current + n)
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
      if (!endState(o.endState.state, levels, id)) say('the state it ends')
      return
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
    // A state on the character that play doesn't keep yet, and what the rules leave in words, said plainly.
    if (plain(o.applyState)) {
      const st = o.applyState.state, d = o.applyState.duration
      const span = plain(d) && typeof d.amount === 'number' && typeof d.unit === 'string' ? ` for ${d.amount} ${d.unit}${d.amount === 1 ? '' : 's'}` : ''
      return say(`${typeof st === 'string' ? nameOf(st) : 'its effect'} on you${span}, which the sheet doesn't track yet`)
    }
    if (plain(o.prose) && typeof o.prose.text === 'string') return say(o.prose.text)
    say(`its ${Object.keys(o).filter((k) => !['to', 'key', 'when', 'otherwise', 'after'].includes(k)).join(', ')}`)
  }

  /** Recovers the pools that answer an event and runs the triggered rules that do. */
  const happen = (event: Happening): Played['offered'] => {
    const before = out()
    for (const p of before.pools()) for (const r of p.recover) {
      const id = p.from[0]
      if (!id || !answers(r.on, id, event)) continue
      if (plain(r.roll) && typeof r.roll.die === 'number' && roll(`1d${r.roll.die}`) < Number(r.roll.min)) continue
      const n = r.amount === 'all' ? p.spent : number(r.amount, id, event)
      if (n === undefined) { left.push(`${nameOf(id)}: how much of ${p.key} it recovers`); continue }
      const now = named(out(), p.key).find((x) => x.key === p.key)
      if (now) setSpent(c, p.key, Math.max(0, now.spent - n), now.start)
      changed()
    }
    for (const item of before.items()) {
      const { id, index } = item
      if (id === undefined || index === undefined) continue
      for (const [key, p] of Object.entries(item.pools)) for (const r of p.recover) {
        if (!answers(r.on, id, event)) continue
        if (plain(r.roll) && typeof r.roll.die === 'number' && roll(`1d${r.roll.die}`) < Number(r.roll.min)) continue
        const n = r.amount === 'all' ? p.spent : number(r.amount, id, event)
        if (n === undefined) { left.push(`${item.name}: how many ${key} it recovers`); continue }
        const carried = (c.inventory as O[])[index]
        const spent = { ...(carried.spent as Record<string, number> | undefined), [key]: Math.max(0, p.spent - n) }
        if (!spent[key]) delete spent[key]
        if (Object.keys(spent).length) carried.spent = spent
        else delete carried.spent
        changed()
      }
    }
    for (const g of before.gained) for (const eff of list(g.entity.effects)) {
      if (!plain(eff) || eff.type !== 'triggered' || !answers(eff.on, g.id, event)) continue
      if (eff.when !== undefined && out().holds(eff.when, g.id, event) !== true) continue
      for (const o of list(plain(eff.step) ? eff.step.outcomes : undefined)) apply(o, g.id, event)
    }
    return out().activities().filter(({ from, activity }) => list(activity.when).some((t) => plain(t) && t.event !== undefined)
      && answers(activity.when, from.id, event))
      .map(({ from, activity }) => ({ from: from.id, activity: activity.key as string, ...typeof activity.name === 'string' && { name: activity.name } }))
  }

  return { c, left, out, number, apply, happen, named: (name: string) => named(out(), name), hp, setHp, pool }
}

/** Applies one outcome to the character, as if a rule on the entity `from` gave it: the damage or healing a
 *  player enters, `{damage: {amount: 7, type: "damage-type:fire"}}` or `{heal: {amount: 5}}`. */
export function applyOutcome(catalog: Catalog, character: Character, outcome: O, from?: string, roll: Roller = rollDice): Played {
  const s = session(catalog, character, roll)
  s.apply({ ...outcome, to: 'self' }, from ?? s.out().gained[0]?.id ?? '')
  return { character: s.c, offered: [], left: s.left }
}

/** What happens to a character when an event it answers happens: the pools its rules recover and its triggered rules. */
export function happen(catalog: Catalog, character: Character, event: Happening, roll: Roller = rollDice): Played {
  const s = session(catalog, character, roll)
  const offered = s.happen(event)
  return { character: s.c, offered, left: s.left }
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
  for (const o of list(activity.outcomes)) s.apply(o, at.from, event)
  const offered: Played['offered'] = []
  for (const e of list(activity.emits))
    if (plain(e) && typeof e.event === 'string' && (e.subject === undefined || e.subject === 'self'))
      offered.push(...s.happen({ event: e.event, ...plain(e.fields) && e.fields }))
  return { character: s.c, offered, left: s.left }
}
