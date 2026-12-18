// What the sheet shows, from a worked-out character. This only reads and arranges what the engine
// reports: every number, every list, and every name comes from the engine or the loaded content.
// Nothing here knows a rule, a class, or a piece of content.

import { resolve, refTo, splitMoment, type Catalog, type Character, type WorkedOut, type Roll, type Pool, type Entity } from '@quire/engine'

type O = Record<string, unknown>
const plain = (v: unknown): v is O => !!v && typeof v === 'object' && !Array.isArray(v)
const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const kindOf = (id: string) => id.slice(0, id.indexOf(':'))

const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with'])
/** A key's words, for a field or pool that has no entity to name it: "bonus-action" is "Bonus Action". */
/** A family's name for several of it: Charm, Charms. */
export const plural = (name: string) => /s$/.test(name) ? name : `${name}s`

/** The broadest thing an id belongs to, by following `isA`: Simple Weapon up to Weapon, a werewolf's curse up to Curse. */
export function broadest(catalog: Catalog, id: string): string {
  let g = id
  for (let i = 0; i < 10; i++) { const up = list(resolve(catalog, g)?.entity.isA)[0]; if (typeof up !== 'string') break; g = up }
  return g
}
export const titled = (key: string) => key.replace(/^[a-z-]+:/, '').replace(/@\d{4}$/, '').split(/[-/]/).filter(Boolean)
  .map((w, i) => (i && SMALL.has(w) ? w : w[0].toUpperCase() + w.slice(1))).join(' ')
export const signed = (n: number) => (n < 0 ? `−${-n}` : `+${n}`)

/** One loaded version of each entity of a kind, the edition in use where both are loaded: vocabulary in its printed
 *  order where it has one (the abilities), else by name; coins by value. */
export function oneOfEach(catalog: Catalog, kind: string, both = false): Entity[] {
  const seen = new Set<Entity>()
  for (const { entity: e } of catalog.entries.values()) {
    if (kindOf(e.id) !== kind) continue
    const kept = resolve(catalog, both ? refTo(catalog, e) : e.id.replace(/@\d{4}$/, ''))?.entity
    if (kept) seen.add(kept)
  }
  const rank = (e: Entity) => typeof e.order === 'number' ? e.order : typeof e.cp === 'number' ? e.cp : 0
  return [...seen].sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)))
}

/** An item the character's books have, to add to the inventory: what it is, the broad kind it is filed under (Weapon,
 *  Wondrous Item), and its price or rarity and weight. */
/** Whether an entry is only in 2014 books when the character also uses 2024 ones, so it is marked Legacy where it is offered. */
export function isLegacy(catalog: Catalog, id: string): boolean {
  const shipped = catalog.prefer === '2024' ? catalog.entries.get(id)?.bundles : undefined
  return !!shipped?.length && shipped.every((b) => catalog.bundles.get(b)?.manifest.edition === '2014')
}

export interface ItemToAdd { id: string; name: string; type: string; kind: string; note: string; text: string; legacy: boolean }
const itemLists = new WeakMap<Catalog, Map<boolean, ItemToAdd[]>>()
/** `both`: both editions' versions of an item, where the character prefers neither. */
export function itemsToAdd(catalog: Catalog, both = false): ItemToAdd[] {
  let lists = itemLists.get(catalog)
  if (!lists) itemLists.set(catalog, lists = new Map())
  const cached = lists.get(both)
  if (cached) return cached
  const name = (id: unknown) => typeof id === 'string' ? String(resolve(catalog, id)?.entity.name ?? titled(id)) : ''
  const first = (x: unknown) => (Array.isArray(x) ? x[0] : x) as unknown
  const made = oneOfEach(catalog, 'item', both).map((e) => {
    // Filed under its broadest group: a Longsword under Weapon.
    const g = typeof first(e.group) === 'string' ? broadest(catalog, first(e.group) as string) : undefined
    const cost = e.cost as { amount?: unknown; currency?: unknown } | undefined
    const price = cost && typeof cost.amount === 'number' ? `${cost.amount} ${String(resolve(catalog, String(cost.currency))?.entity.symbol ?? '').toUpperCase()}`.trim() : ''
    const note = [e.rarity ? name(e.rarity) : price, typeof e.weight === 'number' && e.weight ? `${e.weight} lb` : ''].filter(Boolean).join(' · ')
    const text = (e.text as { formatted?: unknown; plain?: unknown } | undefined)?.formatted ?? (e.text as { plain?: unknown } | undefined)?.plain
    return { id: refTo(catalog, e), name: String(e.name), type: name(first(e.group)), kind: name(g) || 'Other', note, text: typeof text === 'string' ? text : '', legacy: isLegacy(catalog, e.id) }
  })
  lists.set(both, made)
  return made
}

export interface RollView { total: number; mode?: Roll['mode']; advantage: string[]; disadvantage: string[]; atTimes: string[] }
export interface PoolView { key: string; name: string; max: number; current: number; die?: string; recovers: string[]; from: string[]
  /** For a pool that holds things (a spellbook): their names, and what they are, as "17 Spells". */
  holds?: { ids: string[]; names: string[]; count: string }
  /** For the rules' own pools: whether it belongs in view now (marked, spent by an activity, or a rule of it applies now). */
  shown?: boolean
  /** A rule of it applies now (death saves at 0 hit points), so it is kept in view wherever the player is. */
  now?: boolean
  /** A rest's own activity spends it (Hit Dice), so it sits with the rests. */
  byRest?: boolean }
export interface DamageView { dice: string; type: string; label: string }
export interface AttackView { id: string; key: string; name: string; source: string; range: string; hit: RollView; damage: DamageView[]; times?: number
  /** The weapon's mastery property, where the character has mastered the weapon. */
  mastery?: { name: string; text: string }
  /** An attack every creature can make, with no item of its own: an unarmed strike, an improvised weapon. */
  basic: boolean
  /** The activity's own name, where what makes it makes more than one attack. */
  variant?: string; text: string }
export interface SaveView { id: string; key: string; name: string; source: string; dc: number; ability: string; damage: DamageView[]; half: boolean; text: string }
export interface ActivityView { id: string; key: string; name: string; source: string; costs: string[]; pool?: PoolView; text?: string; time?: string
  /** The pools other than its own that using it spends, by a set amount: Font of Magic's Sorcery Points. */
  spends: { pool: PoolView; amount: number }[]
  /** A cost the player pays from one of a group's pools, which they pick: Font of Magic's spell slot, any level. */
  pays?: { resource: string; pools: { pool: PoolView; level?: number }[] }
  /** What it gives the one using it, as the engine works it out: Second Wind's "Regain 1d10+5 Hit Points". */
  does?: string }
export interface SpellView {
  id: string; name: string; level: number; school: string; time: string; range: string; duration: string; concentration: boolean
  components: string; ritual: boolean; hit?: RollView; dc?: { dc: number; ability: string }; damage: DamageView[]; text: string; how: string; pool?: PoolView
  /** The pools of the turn that casting it can spend, by key, for filtering. */
  times: string[]
  /** The ways to cast it: its own casting first, then the variants rules add (a ritual, Metamagic), each by its
   *  activity's key, with the ability it is cast with where it has several, and whether it spends a spell slot. */
  casts: { key: string; label: string; ability?: string; slotted: boolean; costs: string[]; spends: ActivityView['spends']; time?: string; range: string; duration: string
    /** For a variant, the group of what gives it, to head it with: Metamagic. */
    family?: string }[]
  /** What it does cast with a higher slot, at each level where that differs from its lowest: Lightning Bolt's 10d6 with a 5th.
   *  Worked out when first read, since it works out every spell again at each slot level. */
  readonly bySlot: { level: number; damage: DamageView[]; times?: number }[]
}
export interface FeatureView { id: string; name: string; source: string; text: string; pools: PoolView[]
  /** What was picked in its choices, where those picks aren't rows of their own: Playing Cards for a tool. */
  chosen?: string
  /** The class levels it was gained at. */
  levels: number[] }
export interface ItemView {
  /** Its entry's place in the character's inventory; an item one of the character's activities creates has none. */
  index?: number; id: string; name: string; quantity: number; weight?: number; type: string; worn: boolean; held: boolean; attuned: boolean; attunable: boolean; text: string; pools: PoolView[]
  /** The item's printed statistics: its damage, properties, armor class, cost, rarity. */
  facts: [string, string][]
  /** The few of them a player reads on the row: damage and properties, armor class, charges. */
  brief: string }
export interface StateView { id: string; name: string; level?: number; text: string }

export interface Sheet {
  name: string
  ident: string
  level: number
  hp: { current: number; temp: number; max: number }
  ac: unknown
  initiative: RollView
  /** The ability initiative is a check of, and the proficiency in it, as the skills show theirs. */
  initiativeAbility: string
  initiativeProficiency: number
  speeds: { name: string; speed: unknown }[]
  proficiencyBonus: unknown
  abilities: { id: string; name: string; abbr: string; score: unknown; mod: number; check: RollView; save: RollView; saveProficient: boolean }[]
  skills: { id: string; name: string; ability: string; roll: RollView; proficiency: number }[]
  /** Passive scores by skill, shown on the skill's row when asked for rather than listed. */
  passives: Record<string, unknown>
  senses: { name: string; range: unknown }[]
  defenses: { label: string; names: string[] }[]
  proficiencies: { label: string; names: string[] }[]
  states: StateView[]
  /** Every state the character could be put in from the sheet: the loaded conditions. */
  conditions: { id: string; name: string; text: string; levels?: number }[]
  /** The rules' activities that take time and make something happen to the character: the rests. */
  rests: { id: string; key: string; name: string; label: string; text: string }[]
  /** Pools of the turn (action, bonus action, reaction), each with the activities that spend it. */
  turn: { key: string; name: string; attacks: AttackView[]; saves: SaveView[]; activities: ActivityView[]; spells: number }[]
  attacks: AttackView[]
  /** The named actions that make more than one attack: the Attack action with Extra Attack. */
  attacksPer: { action: string; times: number }[]
  /** Activities that spend no pool of the turn. */
  other: ActivityView[]
  spellcasting: { source: string; ability: string; dc: unknown; attack: unknown; byClass: boolean }[]
  slots: { level: number; pool: PoolView }[]
  /** The character's picks of spells (those prepared, a feat's), and what its items hold of them (a spellbook's):
   *  each with how many are picked of how many it may pick, and their names. */
  spellPicks: { name: string; count: number; of?: number; spells: { id: string; name: string; level: number; onSheet: boolean }[] }[]
  spells: SpellView[]
  /** Pools shown beside the spells: those a spell's casting can spend that aren't slots or the turn's. */
  spellPools: PoolView[]
  /** What a character does with what its spells spend, such as converting sorcery points, by the pool. */
  poolUses: { key: string; name: string; uses: ActivityView[] }[]
  /** The rest of the character's pools: the rules' own (hit dice, death saves). */
  pools: PoolView[]
  /** Heroic Inspiration, which the page shows as a seal by the name, where the loaded rules have it. */
  inspiration?: PoolView
  /** Features under what they came from (a species, a background, a class), feats on their own; `kind` names the
   *  kind of that root, for finding them by it. */
  features: { group: string; kind: string; rows: FeatureView[] }[]
  items: ItemView[]
  attunement: { used: number; max: unknown }
  carrying: { weight: number; capacity: unknown }
  currency: { id: string; name: string; amount: number }[]
  unevaluated: number
}

export function sheetOf(catalog: Catalog, character: Character, out: WorkedOut): Sheet {
  const entity = (id: string): Entity | undefined => out.entity(id) ?? resolve(catalog, id)?.entity
  const nameOf = (id: unknown): string => typeof id !== 'string' ? '' : (entity(id)?.name as string | undefined) ?? titled(id)
  // The book's markdown where the entity has it, which the page sets as the book does.
  const textOf = (e: Entity | undefined): string => plain(e?.text) ? String(e.text.formatted ?? e.text.plain ?? '') : ''
  const ofKind = (kind: string) => oneOfEach(catalog, kind)
  const rolls: RollView[] = []
  const rollView = (r: Roll): RollView => {
    const v = { total: r.total, ...r.mode && { mode: r.mode }, advantage: r.advantage.map(nameOf), disadvantage: r.disadvantage.map(nameOf),
      atTimes: r.conditional.filter((c) => !c.id.startsWith('rule:')).map((c) => `${nameOf(c.id)}: ${c.message}`) }
    rolls.push(v)
    return v
  }

  // Pools ------------------------------------------------------------------------------
  const allPools = out.pools()
  const recoverWords = (p: Pool): string[] => p.recover.map((r) => {
    const on = plain(r.on) ? r.on : undefined
    const match = plain(on?.match) ? on.match : {}
    const m = Object.values(match).filter((v) => typeof v === 'string').map(nameOf)
    // A match on a field being there at all (an activity that casts a spell) reads as each one.
    const any = Object.entries(match).filter(([, v]) => v === true).map(([k]) => titled(k))
    return on ? (m.length ? m.join(', ') : any.length ? `after each ${any.join(' and ')}` : nameOf(on.event)) : plain(r.after) ? `after ${r.after.amount} ${r.after.unit}` : ''
  }).filter(Boolean)
  // A pool of one size of die is named without it: the die is shown beside the name.
  const poolView = (p: Pool): PoolView => ({ key: p.key, name: titled(p.die && p.key.endsWith(`-${p.die}`) ? p.key.slice(0, -p.die.length - 1) : p.key),
    max: typeof p.max === 'number' ? p.max : 0, current: typeof p.current === 'number' ? p.current : 0, ...p.die && { die: p.die }, recovers: recoverWords(p), from: p.from })
  const poolBy = new Map(allPools.map((p) => [p.key, p]))
  // The turn's pools are those refilled at the start of each of the character's turns.
  const turnKeys = allPools.filter((p) => p.recover.some((r) => plain(r.on) && r.on.event === 'event:turn-start' && r.on.subject === 'self')).map((p) => p.key)
  const slotPools = allPools.filter((p) => p.group === 'spell-slots' && typeof p.values?.level === 'number')

  // Activities -------------------------------------------------------------------------
  const isSpell = (id: string) => kindOf(id) === 'spell'
  const costKeys = (a: O): string[] => list(a.cost).flatMap((c) => plain(c) && typeof c.resource === 'string' ? [c.resource] : [])
  const costWords = (a: O): string[] => list(a.cost).flatMap((c) => {
    if (!plain(c) || typeof c.resource !== 'string' || turnKeys.includes(c.resource)) return []
    const p = poolBy.get(c.resource)
    const n = c.amount === undefined ? 1 : c.amount
    const name = p ? poolView(p).name : titled(c.resource)
    // An amount the player chooses when using it reads as its least: "1 or more Lay on Hands".
    const least = plain(n) && plain(n.choose) ? list(n.choose.from).map((f) => (plain(f) ? f.atLeast : undefined)).find((x) => typeof x === 'number') : undefined
    return [`${typeof n === 'number' ? n : least !== undefined ? `${least} or more` : 'Some'} ${n === 1 ? name.replace(/s$/, '') : name}`]
  })
  const spendsOf = (a: O): ActivityView['spends'] => list(a.cost).flatMap((c) => {
    const p = plain(c) && typeof c.resource === 'string' && c.resource !== a.key && !turnKeys.includes(c.resource) ? poolBy.get(c.resource) : undefined
    const n = plain(c) && c.amount === undefined ? 1 : plain(c) ? c.amount : undefined
    return p && typeof n === 'number' ? [{ pool: poolView(p), amount: n }] : []
  })
  const paysOf = (a: O): ActivityView['pays'] => {
    for (const c of list(a.cost)) {
      if (!plain(c) || typeof c.resource !== 'string') continue
      const ps = allPools.filter((p) => p.group === c.resource && typeof p.max === 'number' && p.max > 0)
      const level = (p: Pool) => typeof p.values?.level === 'number' ? p.values.level : undefined
      if (ps.length > 1) return { resource: c.resource, pools: ps.map((p) => ({ pool: poolView(p), ...level(p) !== undefined && { level: level(p) } })).sort((x, y) => (x.level ?? 0) - (y.level ?? 0)) }
    }
    return undefined
  }
  const activities = out.activities()
  const damageOf = (ds: { amount: unknown; bonus: Roll; type: unknown }[]): DamageView[] => ds.map((d) => {
    // A flat amount and its bonus are one number (an unarmed strike's 1 and the Strength modifier).
    const dice = typeof d.amount === 'number' ? String(d.amount + d.bonus.total) : `${d.amount}${d.bonus.total ? signed(d.bonus.total).replace('−', '-') : ''}`
    const type = typeof d.type === 'string' ? nameOf(d.type) : Array.isArray(d.type) ? d.type.map(nameOf).join(' or ') : ''
    // A type the player picks when it lands (an improvised weapon's) goes unnamed: the dice are what to roll.
    return { dice, type, label: type ? `${dice.replace('-', '−')} ${type}` : dice.replace('-', '−') }
  })
  const rangeOf = (a: O | undefined): string => {
    const r = a?.range
    if (typeof r === 'string') return titled(r)
    if (plain(r)) {
      if (typeof r.distance === 'number') return `${r.distance} ft`
      if (typeof r.normal === 'number') return `${r.normal}${typeof r.long === 'number' ? `/${r.long}` : ''} ft`
      if (r.self) return 'Self'
      if (r.touch) return 'Touch'
    }
    return ''
  }
  const sourceOf = (id: string) => nameOf(id)
  const madeBy = (a: { id: string; item?: string }) => a.item ?? a.id
  const rawAttacks = out.attacks()
  // The activity's own name: the engine names an item's attack "Longsword: Attack (Versatile)".
  const ownName = (a: { item?: string; name: string }) => a.item && a.name.startsWith(`${nameOf(a.item)}: `) ? a.name.slice(nameOf(a.item).length + 2) : a.name
  // Where one thing makes several attacks, each is told apart by the words their names don't share: Versatile, Thrown.
  const variantOf = (a: { id: string; item?: string; name: string }): string | undefined => {
    const names = rawAttacks.filter((b) => madeBy(b) === madeBy(a)).map((b) => ownName(b).split(' '))
    if (names.length < 2) return undefined
    let shared = 0
    while (names.every((n) => n[shared] !== undefined && n[shared] === names[0][shared])) shared++
    const rest = ownName(a).split(' ').slice(shared).join(' ').replace(/^[(:\s]+|[)\s]+$/g, '')
    return rest || undefined
  }
  const mastered = (out.read('masteries') ?? {}) as Record<string, unknown>
  const masteryOf = (item: string | undefined) => {
    const w = item ? entity(item)?.weapon : undefined
    if (!item || !plain(w) || typeof w.mastery !== 'string') return undefined
    if (!Object.entries(mastered).some(([k, v]) => v === true && k.replace(/@\d{4}$/, '') === item.replace(/@\d{4}$/, ''))) return undefined
    return { name: nameOf(w.mastery), text: textOf(entity(w.mastery)) }
  }
  const attacks: AttackView[] = rawAttacks.map((a) => {
    const variant = variantOf(a)
    const mastery = masteryOf(a.item)
    return { id: a.id, key: a.key, name: nameOf(madeBy(a)), ...variant && { variant }, source: a.item ? '' : sourceOf(a.id), range: titled(a.range),
      hit: rollView(a.toHit), damage: damageOf(a.damage), ...a.times && { times: a.times }, text: textOf(entity(madeBy(a))), ...mastery && { mastery },
      basic: !a.item && kindOf(a.id) === 'rule' }
  })
  // How many attacks a named action makes when it runs other activities several times: Extra Attack's.
  // A spell's own repeats (Scorching Ray's rays) aren't the action's; each count shows once.
  const attacksPer = activities.flatMap(({ from, activity }) => typeof activity.action !== 'string' || isSpell(from.id) ? [] : list(activity.outcomes).flatMap((o) =>
    plain(o) ? list(o.runs).flatMap((r) => {
      const n = plain(r) ? out.evaluate(r.times, from.id) : undefined
      return typeof n === 'number' && n > 1 ? [{ action: nameOf(activity.action), times: n }] : []
    }) : [])).filter((x, i, all) => all.findIndex((y) => y.action === x.action && y.times === x.times) === i)
  const abbr = (id: string) => { const e = entity(id); return typeof e?.abbreviation === 'string' ? e.abbreviation : nameOf(id) }
  const saves: SaveView[] = out.saves().map((s) => ({ id: s.id, key: s.key, name: s.name, source: sourceOf(s.id), dc: s.dc, ability: s.ability.map(abbr).join(' or '),
    damage: damageOf(s.damage), half: s.otherwise === 'half', text: textOf(entity(s.id)) }))
  const activityOf = (id: string, key: string) => activities.find((x) => x.from.id === id && x.activity.key === key)
  const timeOf = (id: string, key: string): string | undefined => {
    const a = activityOf(id, key)
    return a ? costKeys(a.activity).find((k) => turnKeys.includes(k)) : undefined
  }
  // The hit points an activity's outcomes give its user, with the amounts the engine works out.
  const doesOf = (id: string, a: O): string => list(a.outcomes).flatMap((o) => {
    if (!plain(o) || o.to !== 'self' || o.when !== undefined) return []
    const amount = (v: unknown) => { const n = out.evaluate(v, id); return typeof n === 'number' || typeof n === 'string' ? String(n) : undefined }
    const heal = plain(o.heal) ? amount(o.heal.amount) : undefined, temp = plain(o.tempHp) ? amount(o.tempHp.amount) : undefined
    return [...heal ? [`Regain ${heal} Hit Points`] : [], ...temp ? [`${temp} Temporary Hit Points`] : []]
  }).join(' · ')
  const activityView = (from: { id: string; entity: Entity }, a: O): ActivityView => {
    const pool = typeof a.key === 'string' ? poolBy.get(a.key) : undefined
    const t = costKeys(a).find((k) => turnKeys.includes(k))
    const source = String(from.entity.name)
    // A way of using a feature that only runs another activity (Cunning Action's Dash) is named by what it runs.
    const runs = (Array.isArray(a.outcomes) ? a.outcomes : []).flatMap((o) => plain(o) && Array.isArray(o.runs) ? o.runs : [])
    const ran = runs.length === 1 && plain(runs[0]) ? nameOf(runs[0].activity) : ''
    const named = typeof a.name === 'string' ? a.name : source
    return { id: from.id, key: String(a.key), name: ran && named === source ? ran : named, source,
      costs: costWords(a), spends: spendsOf(a), ...paysOf(a) && { pays: paysOf(a) }, ...pool && { pool: poolView(pool) }, text: textOf(from.entity), ...t && { time: titled(t) }, ...doesOf(from.id, a) && { does: doesOf(from.id, a) } }
  }
  // What the character itself does. A rule every creature has (the Dash action, mounting) is the rules' and isn't listed.
  // What can't be used now, as far as the engine can tell (a slot Font of Magic makes only at a higher level, Relentless
  // Rage while not raging), isn't listed; what it can't tell (whose turn it is, the light) is.
  const own = activities.filter(({ from, activity }) => !isSpell(from.id) && (activity.cost !== undefined || activity.uses !== undefined)
    && (activity.when === undefined || out.holds(activity.when, from.id) !== false) && !attacks.some((x) => x.id === from.id && x.key === activity.key) && !saves.some((x) => x.id === from.id && x.key === activity.key))
  const spellTimes = new Map<string, Set<string>>()
  // A spell's own casting, not a Metamagic variant of it, says when it is cast.
  for (const { from, activity } of activities) if (isSpell(from.id) && activity.key === 'cast') {
    const t = costKeys(activity).find((k) => turnKeys.includes(k))
    if (t) (spellTimes.get(from.id) ?? spellTimes.set(from.id, new Set()).get(from.id)!).add(t)
  }
  const turn = turnKeys.map((key) => {
    const here = own.filter(({ activity }) => costKeys(activity).includes(key))
    return {
      key, name: titled(key),
      attacks: attacks.filter((a) => !isSpell(a.id) && timeOf(a.id, a.key) === key),
      saves: saves.filter((s) => !isSpell(s.id) && timeOf(s.id, s.key) === key),
      activities: here.filter(({ from }) => !from.id.startsWith('rule:')).map(({ from, activity }) => activityView(from, activity)),
      spells: [...spellTimes.values()].filter((s) => s.has(key)).length,
    }
  }).filter((t) => t.attacks.length || t.saves.length || t.activities.length || t.spells)
  // A rule's activity that takes time and makes an event about the character happen: Take a Short Rest.
  const rests = activities.filter(({ from, activity }) => from.id.startsWith('rule:') && plain(activity.time) && list(activity.emits).some((e) => plain(e) && (e.subject === undefined || e.subject === 'self')))
    // The shorter first, where they are timed alike: a short rest before a long one.
    .sort((a, b) => { const ta = a.activity.time as O, tb = b.activity.time as O; return ta.unit === tb.unit ? Number(ta.amount) - Number(tb.amount) : 0 })
    .map(({ from, activity }) => ({ id: from.id, key: String(activity.key), name: typeof activity.name === 'string' ? activity.name : String(from.entity.name), label: String(from.entity.name), text: textOf(from.entity) }))
  const other = own.filter(({ from, activity }) => !from.id.startsWith('rule:') && !costKeys(activity).some((k) => turnKeys.includes(k))).map(({ from, activity }) => activityView(from, activity))

  // Spells -----------------------------------------------------------------------------
  const castOf = (e: Entity) => list(e.activities).find((a) => plain(a) && a.key === 'cast') as O | undefined
  // An amount that depends on the slot (Hunter's Mark's hours) is worked out for the spell's own level, given `cast`.
  const durationOf = (d: unknown, cast?: { id: string; slot: number }): string => {
    if (d === undefined) return ''
    if (typeof d === 'string') return titled(d)
    if (!plain(d)) return ''
    const n = typeof d.amount === 'number' || !cast ? d.amount : out.evaluate(d.amount, cast.id, { slot: cast.slot })
    return typeof n === 'number' ? `${d.upTo ? 'Up to ' : ''}${n} ${n === 1 ? String(d.unit) : `${d.unit}s`}` : ''
  }
  const timeWords = (a: O | undefined): string => {
    if (!a) return ''
    if (plain(a.time)) return durationOf(a.time)
    const t = costKeys(a).find((k) => turnKeys.includes(k))
    return t ? titled(t) : ''
  }
  const componentsOf = (c: unknown): string => !plain(c) ? '' : [c.verbal && 'V', c.somatic && 'S', c.material && `M (${plain(c.material) ? c.material.text : ''})`].filter(Boolean).join(', ')
  // Each spell's casting worked out at each slot level the character has, where the engine shows it doing more.
  const slotLevelsHeld = [...new Set(allPools.filter((p) => p.group === 'spell-slots' && typeof p.values?.level === 'number').map((p) => p.values!.level as number))].sort((a, b) => a - b)
  let atSlotMap: Map<string, SpellView['bySlot']> | undefined
  const atSlot = () => atSlotMap ??= workAtSlots()
  const workAtSlots = () => { const atSlot = new Map<string, SpellView['bySlot']>()
  for (const level of slotLevelsHeld) {
    const done = new Set<string>()
    for (const x of [...out.attacks(level), ...out.saves(level)]) {
      if (!isSpell(x.id) || x.key !== 'cast' || done.has(x.id)) continue
      done.add(x.id)
      const times = 'times' in x ? x.times : undefined
      atSlot.set(x.id, [...atSlot.get(x.id) ?? [], { level, damage: damageOf(x.damage), ...times && { times } }])
    }
  }
  return atSlot }
  const held = out.spells()
  const seenSpell = new Set<string>()
  const spells: SpellView[] = []
  for (const h of held) {
    const e = entity(h.spell)
    if (!e || seenSpell.has(e.id)) continue
    seenSpell.add(e.id)
    const cast = castOf(e)
    const atk = attacks.find((a) => a.id === e.id && a.key === 'cast')
    const sv = saves.find((s) => s.id === e.id && s.key === 'cast')
    const pool = poolBy.get(e.id.replace(/^spell:/, '').replace(/@\d{4}$/, ''))
    // The ways to cast it: its casting, and the variants other rules make of it (not the parts it leaves behind, a zone's save).
    const ways = activities.filter(({ from, activity, variantOf }) => from.id === e.id && (activity.key === 'cast' || (variantOf && String(activity.key).startsWith('cast/'))))
    const abilities = [...new Set(ways.map(({ from }) => from.ability))]
    // A variant is named for what makes it, and headed by that thing's group: Quickened Spell, under Metamagic Option.
    const casts = ways.filter(({ from }) => from.ability === abilities[0]).map(({ activity, variantOf }) => ({ key: String(activity.key),
      label: variantOf ? nameOf(variantOf) : 'Cast', ...variantOf && typeof list(entity(variantOf)?.group)[0] === 'string' && { family: nameOf(list(entity(variantOf)?.group)[0]) },
      ...abilities[0] !== undefined && { ability: abilities[0] }, slotted: costKeys(activity).includes('spell-slots'),
      // What else this way of casting spends, and when in a turn, beside the slot the player picks.
      costs: costWords({ ...activity, cost: list(activity.cost).filter((c) => !(plain(c) && c.resource === 'spell-slots')) }),
      spends: spendsOf({ ...activity, cost: list(activity.cost).filter((c) => !(plain(c) && c.resource === 'spell-slots')) }),
      ...costKeys(activity).find((k) => turnKeys.includes(k)) && { time: titled(costKeys(activity).find((k) => turnKeys.includes(k))!) },
      range: rangeOf(activity), duration: durationOf(activity.duration, { id: e.id, slot: Number(e.level ?? 0) }) }))
    spells.push({ id: e.id, name: String(e.name), level: typeof e.level === 'number' ? e.level : 0, school: nameOf(e.school), time: timeWords(cast), range: rangeOf(cast),
      duration: durationOf(cast?.duration, { id: e.id, slot: Number(e.level ?? 0) }), concentration: !!cast?.concentration, components: componentsOf(e.components), ritual: !!e.ritual,
      ...atk && { hit: atk.hit }, ...sv && { dc: { dc: sv.dc, ability: sv.ability } }, damage: atk?.damage ?? sv?.damage ?? [], text: textOf(e), how: titled(h.how),
      ...pool && { pool: poolView(pool) }, times: [...spellTimes.get(e.id) ?? []], casts,
      get bySlot() { return (atSlot().get(e.id) ?? []).filter((x) => x.level > (typeof e.level === 'number' ? e.level : 0)
        && JSON.stringify([x.damage, x.times]) !== JSON.stringify([atk?.damage ?? sv?.damage ?? [], atk?.times])) } })
  }
  spells.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
  // A class's spellcasting first, then what a species or feat gives.
  const spellcasting = Object.entries((out.read('spellcasting') ?? {}) as Record<string, O>).filter(([, s]) => s.dc !== undefined)
    .sort(([a], [b]) => Number(kindOf(b) === 'class') - Number(kindOf(a) === 'class'))
    .map(([id, s]) => ({ source: nameOf(id), ability: nameOf(s.ability), dc: s.dc, attack: s.attack, byClass: kindOf(id) === 'class' }))
  const spellCostKeys = new Set(activities.filter(({ from }) => isSpell(from.id)).flatMap(({ activity }) => costKeys(activity)))
  const spellPools = allPools.filter((p) => spellCostKeys.has(p.key) && !turnKeys.includes(p.key) && p.group !== 'spell-slots').map(poolView)
  // What else spends what spells spend, gathered by that pool on the Spells tab: with it, what the same features do
  // with spell slots; spell slots' own last, for what spends a slot and nothing a spell spends.
  const ownMoves = own.filter(({ from }) => !from.id.startsWith('rule:'))
  const byPool = spellPools.map((p) => {
    const spending = ownMoves.filter(({ activity }) => costKeys(activity).includes(p.key))
    const sources = new Set(spending.map(({ from }) => from.id))
    return { key: p.key, name: p.name, moves: ownMoves.filter(({ from, activity }) => costKeys(activity).includes(p.key) || (sources.has(from.id) && costKeys(activity).includes('spell-slots'))) }
  })
  const placed = new Set(byPool.flatMap((g) => g.moves))
  const slotMoves = ownMoves.filter((m) => !placed.has(m) && costKeys(m.activity).includes('spell-slots'))
  const poolUses = [...byPool, ...slotMoves.length ? [{ key: 'spell-slots', name: 'Spell Slots', moves: slotMoves }] : []]
    .filter((g) => g.moves.length).map((g) => ({ key: g.key, name: g.name, uses: g.moves.map(({ from, activity }) => activityView(from, activity)) }))

  // Features ---------------------------------------------------------------------------
  // Each gained entity a player reads, under what it came from at the root: the species, the background, a class.
  const roots = new Map(out.gained.map((g) => [g.id, g.from]))
  // Up through what each was gained from, to the highest one gained; a slot such as "species" is not a root.
  const rootOf = (id: string): string => {
    let at = id
    for (let i = 0; i < 20; i++) {
      const up = roots.get(at)?.split(' ')[0]
      if (!up || !up.includes(':')) return at
      if (!roots.has(up)) return up
      at = up
    }
    return at
  }
  // A state is read here only when it lasts (a blessing, a curse); Raging and Poisoned are shown where they are toggled.
  const lasting = (id: string) => /^(state|condition):/.test(id) && entity(id)?.persists === true
  const readable = out.gained.filter((g) => !g.from.startsWith('rules') && g.from !== 'inventory' && !isSpell(g.id) && textOf(g.entity)
    && (!/^(state|condition):/.test(g.id) || (g.from === 'states' && lasting(g.id))))
  // A feature that only offers a choice (Sorcerer Subclass, a Fighting Style) says how to choose, which the Choices tab
  // shows; once what it gave is on the sheet as its own row, under its name, the feature has nothing more to say there.
  const onlyChoice = (e: Entity) => Array.isArray(e.features) && e.features.length > 0 && e.features.every((f) => plain(f) && Object.keys(f).join() === 'choose')
    && Object.keys(e).every((k) => ['id', 'name', 'source', 'text', 'features', 'group', 'requires', 'repeatable', 'replaces'].includes(k))
  const answered = (id: string) => readable.some((g) => g.from.split(' ')[0] === id)
  // What a feature's choices picked, in the words the Choices tab uses: a pick counted onto an ability score is that much
  // added to it, summed over the feature's choices. A pick that is a row of its own (a subclass, a Metamagic option) is
  // read there instead, and spells on the Spells tab.
  const choiceList = out.choices()
  const chosenOf = (id: string, chs: typeof choiceList) => {
    const words = new Map<string, { n: number; adds: boolean }>()
    for (const ch of chs) {
      const picks: [string, number][] = Array.isArray(ch.picked) || typeof ch.picked === 'string' ? list(ch.picked).map((x) => [String(x), 1])
        : plain(ch.picked) ? Object.entries(ch.picked).map(([k, n]) => [k, Number(n)]) : []
      for (const [p, n] of picks) {
        const o = ch.options.find((o) => o.id === p || o.name === p || (o.id && entity(o.id)?.id === entity(p)?.id))
        const is = o?.id ?? p
        if (isSpell(is) || readable.some((g) => g.from.split(' ')[0] === id && g.entity.id === entity(is)?.id)) continue
        const word = o?.name ?? (p.includes(':') ? nameOf(p) : p), had = words.get(word)
        words.set(word, { n: (had?.n ?? 0) + n, adds: !!had?.adds || (ch.each ?? 1) > 1 && kindOf(is) === 'ability' })
      }
    }
    return [...words].map(([w, { n, adds }]) => adds ? `${w} +${n}` : n > 1 ? `${w} ×${n}` : w).join(', ')
  }
  // On a feature that also gives something outright (a class's Proficiencies), its picks are named by their choice, so
  // two skills aren't read as all it gives.
  const hasChoice = (x: unknown): boolean => Array.isArray(x) ? x.some(hasChoice) : plain(x) && ('choose' in x || Object.values(x).some(hasChoice))
  const givesOutright = (e: Entity) => [...list(e.effects), ...list(e.features)].some((x) => !hasChoice(x))
  const chosenLine = (g: { id: string; entity: Entity }) => {
    const chs = choiceList.filter((c) => c.id === g.id)
    if (!givesOutright(g.entity)) return chosenOf(g.id, chs)
    return chs.map((ch) => { const w = chosenOf(g.id, [ch]); return w && ch.name !== g.entity.name ? `${ch.name}: ${w}` : w }).filter(Boolean).join(' · ')
  }
  const groups = new Map<string, { kind: string; rows: FeatureView[] }>()
  for (const g of readable) {
    if (kindOf(g.id) === 'feature' && onlyChoice(g.entity) && answered(g.id)) continue
    const root = rootOf(g.id)
    const feat = kindOf(g.id) === 'feat'
    // A lasting effect is filed under its family's name (Charms, Curses), or under its own when it has none.
    const family = lasting(root) ? broadest(catalog, root) : root
    const label = feat ? titled(`${kindOf(g.id)}s`) : family !== root ? plural(nameOf(family)) : nameOf(root)
    const kind = feat ? label : lasting(root) ? 'Lasting Effects' : titled(kindOf(root))
    const group = groups.get(label) ?? groups.set(label, { kind, rows: [] }).get(label)!
    // A feature gained at several levels is one row, with each level; its name leaves out the level the book heads it with.
    const level = Number(/ level (\d+)$/.exec(g.from)?.[1]) || undefined
    const had = group.rows.find((r) => r.id === g.id)
    if (had) { if (level && !had.levels.includes(level)) had.levels.push(level); continue }
    const name = String(g.entity.name)
    const chosen = ['feature', 'feat'].includes(kindOf(g.id)) ? chosenLine(g) : ''
    group.rows.push({ id: g.id, name, source: g.from.includes(':') ? nameOf(g.from.split(' ')[0]) : '', text: textOf(g.entity),
      pools: allPools.filter((p) => p.from.includes(g.id)).map(poolView), levels: level ? [level] : [], ...chosen && { chosen } })
  }

  // Items ------------------------------------------------------------------------------
  const factsOf = (e: Entity | undefined): [string, string][] => {
    if (!e) return []
    const w = plain(e.weapon) ? e.weapon : undefined, a = plain(e.armor) ? e.armor : undefined
    const hurt = plain(w?.damage) ? `${w.damage.amount} ${nameOf(w.damage.type)}` : ''
    const range = plain(w?.range) && typeof w.range.normal === 'number' ? `${w.range.normal}${typeof w.range.long === 'number' ? `/${w.range.long}` : ''} ft` : ''
    const cost = plain(e.cost) && typeof e.cost.amount === 'number' ? `${e.cost.amount} ${String(entity(String(e.cost.currency))?.symbol ?? nameOf(e.cost.currency))}` : ''
    return ([
      ['Damage', hurt + (typeof w?.versatile === 'string' ? `, ${w.versatile} two-handed` : '')],
      ['Range', range],
      ['Properties', list(w?.properties).map(nameOf).join(', ')],
      ['Mastery', w?.mastery ? nameOf(w.mastery) : ''],
      ['Armor Class', typeof a?.ac === 'number' ? String(a.ac) : ''],
      ['Strength', typeof a?.strength === 'number' ? String(a.strength) : ''],
      ['Stealth', a?.stealthDisadvantage ? 'Disadvantage' : ''],
      ['Rarity', e.rarity ? nameOf(e.rarity) : ''],
      ['Cost', cost],
    ] as [string, string][]).filter(([, v]) => v)
  }

  // What a pool holds, as names in order of level where they have one, and how many of what kind.
  const heldOf = (ids: string[]): NonNullable<PoolView['holds']> => {
    const level = (id: string) => { const l = entity(id)?.level; return typeof l === 'number' ? l : 0 }
    const names = [...ids].sort((a, b) => level(a) - level(b) || nameOf(a).localeCompare(nameOf(b))).map(nameOf)
    const kinds = [...new Set(ids.map(kindOf))]
    return { ids, names, count: `${ids.length}${kinds.length === 1 ? ` ${titled(kinds[0])}${ids.length === 1 ? '' : 's'}` : ''}` }
  }
  const items: ItemView[] = out.items().map((i) => {
    const e = i.id === undefined ? undefined : entity(i.id)
    return { ...i.index !== undefined && { index: i.index }, id: i.id ?? '', name: i.name, quantity: typeof i.carried.quantity === 'number' ? i.carried.quantity : 1, ...typeof e?.weight === 'number' && { weight: e.weight },
      type: nameOf(list(e?.group)[0]) || (i.id ? titled(kindOf(i.id)) : ''), worn: !!i.carried.worn, held: !!i.carried.held, attuned: !!i.attuned,
      attunable: e?.attunement !== undefined && e.attunement !== false, text: textOf(e),
      pools: Object.entries(i.pools).map(([key, p]) => ({ key, name: titled(key), max: typeof p.max === 'number' ? p.max : 0, current: typeof p.current === 'number' ? p.current : 0, recovers: [], from: i.id ? [i.id] : [],
        ...p.stored && { holds: heldOf(p.stored) } })),
      facts: factsOf(e) }
  }).map((v) => {
    // A line to read without opening the row: what it deals, its armor class, its charges.
    const fact = (k: string) => v.facts.find(([n]) => n === k)?.[1]
    const ac = fact('Armor Class')
    const stats = [fact('Damage'), fact('Properties'), ac && `AC ${ac}`, ...v.pools.map((p) => p.holds ? `${p.name}: ${p.holds.count}` : `${p.name} ${p.current}/${p.max}`)].filter(Boolean).join(' · ')
    // Without statistics to show, the first sentence of its text.
    const brief = stats || (/^[^.\n]{1,120}[.]/.exec(v.text.trim())?.[0] ?? '')
    return { ...v, brief, type: v.type === v.name ? '' : v.type }
  })

  // Each spell picked, in order of level, and whether the sheet has it to cast: a spellbook's prepared ones.
  const bare = (id: string) => id.replace(/@\d{4}$/, '')
  const onSheet = new Set(spells.map((x) => bare(x.id)))
  const picked = (ids: string[]) => ids.map((id) => { const l = entity(id)?.level; return { id, name: nameOf(id), level: typeof l === 'number' ? l : 0, onSheet: onSheet.has(bare(id)) } })
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
  const pickedIds = (p: unknown): string[] => (Array.isArray(p) ? p : typeof p === 'string' ? [p] : plain(p) ? Object.keys(p) : []).filter((x): x is string => typeof x === 'string')
  const spellPicks: Sheet['spellPicks'] = [
    // A class's picks first, as the spellcasting strip has them.
    ...out.choices().filter((c) => !(c.at && 'holds' in c.at) && pickedIds(c.picked).some(isSpell))
      .sort((a, b) => Number(kindOf(b.from) === 'class') - Number(kindOf(a.from) === 'class')).map((c) => {
      const ids = pickedIds(c.picked), source = nameOf(c.from.split(' ')[0])
      return { name: c.name.includes(source) ? c.name : `${c.name} (${source})`, count: ids.length, ...c.count?.atMost !== undefined && { of: c.count.atMost }, spells: picked(ids) }
    }),
    ...items.flatMap((i) => i.pools.filter((p) => p.holds?.ids.some(isSpell))
      .map((p) => ({ name: p.name === i.name ? i.name : `${i.name}: ${p.name}`, count: p.holds!.ids.length, spells: picked(p.holds!.ids) }))),
  ]

  // The rest -----------------------------------------------------------------------------
  const prof = (out.read('proficiencies') ?? {}) as Record<string, number>
  const abilities = ofKind('ability').map((a) => {
    const mods = (out.read('modifiers') ?? {}) as Record<string, number>
    return { id: a.id, name: String(a.name), abbr: typeof a.abbreviation === 'string' ? a.abbreviation : String(a.name),
      score: out.read(`abilities.${a.id}`), mod: mods[a.id] ?? 0, check: rollView(out.roll({ roll: 'roll:check', ability: a.id })),
      save: rollView(out.roll({ roll: 'roll:save', ability: a.id })), saveProficient: (prof[a.id] ?? 0) > 0 }
  })
  const skills = ofKind('skill').map((s) => ({ id: s.id, name: String(s.name), ability: abilities.find((a) => a.id === s.ability)?.abbr ?? nameOf(s.ability),
    roll: rollView(out.roll({ roll: 'roll:check', ability: s.ability, skill: s.id })), proficiency: prof[s.id] ?? prof[s.id.replace(/@\d{4}$/, '')] ?? 0 }))
  const shownElsewhere = new Set(['skill', 'ability'])
  const profGroups = new Map<string, string[]>()
  for (const id of Object.keys(prof)) {
    if (shownElsewhere.has(kindOf(id)) || !prof[id]) continue
    // Under the broadest group it belongs to: Simple Weapon and a Longsword under Weapon.
    const own = kindOf(id) === 'group' ? id : list(entity(id)?.group).find((x): x is string => typeof x === 'string')
    const g = own && broadest(catalog, own)
    const label = g ? nameOf(g) : titled(kindOf(id))
    ;(profGroups.get(label) ?? profGroups.set(label, []).get(label)!).push(nameOf(id))
  }
  const d = out.defenses()
  const defenseNames = (ids: string[]) => ids.map((x) => (x === 'all' ? 'All' : nameOf(x)))
  const levels = out.levels
  const classes = Object.keys(character.classes).map((c) => {
    const sub = out.gained.find((g) => kindOf(g.id) === 'subclass' && g.entity.class !== undefined && String(g.entity.class).replace(/@\d{4}$/, '') === c.replace(/@\d{4}$/, ''))
    return `${nameOf(c)} ${levels[c] ?? character.classes[c].length}${sub ? ` (${sub.entity.name})` : ''}`
  })
  const hp = (out.read('hp') ?? {}) as O
  const states = ((character.states ?? []) as { state: string; level?: number }[]).map((s) => ({ id: s.state, name: nameOf(s.state), ...s.level !== undefined && { level: s.level }, text: textOf(entity(s.state)) }))
  // The attunement pool is the inventory's count of items attuned, not a row of pips.
  const ruled = allPools.filter((p) => p.from.every((f) => f.startsWith('rule:') || kindOf(f) === 'class') && !turnKeys.includes(p.key) && p.group !== 'spell-slots' && p.key !== 'attunement')
  const spentByUse = new Set(activities.flatMap(({ activity }) => costKeys(activity)))
  // A pool a triggered rule uses applies now while the rest of the rule's test, besides its moment, holds: while raging.
  const appliesNow = (p: Pool) => p.from.some((f) => list(entity(f)?.effects).some((eff) => {
    const rest = plain(eff) && eff.type === 'triggered' ? splitMoment(eff.on).rest : []
    return rest.length > 0 && rest.every((t) => out.holds(t, f) === true)
  }))
  const restRules = new Set(rests.map((r) => r.id))
  const spentByRest = new Set(activities.filter(({ from }) => restRules.has(from.id)).flatMap(({ activity }) => costKeys(activity)))
  const ruledView = (p: Pool): PoolView => ({ ...poolView(p), shown: (typeof p.current === 'number' && p.current > 0 && p.start !== undefined) || spentByUse.has(p.key) || (p.group !== undefined && spentByUse.has(p.group)) || appliesNow(p), ...appliesNow(p) && { now: true }, ...(spentByRest.has(p.key) || (p.group !== undefined && spentByRest.has(p.group))) && { byRest: true } })
  const currencies = ofKind('currency')
  const held$ = (character.currency ?? {}) as Record<string, number>
  const items$ = out.items()
  const weight = Math.round(items$.reduce((n, i) => { const e = i.id === undefined ? undefined : entity(i.id); const q = typeof i.carried.quantity === 'number' ? i.carried.quantity : 1; return n + (typeof e?.weight === 'number' ? e.weight * q : 0) }, 0) * 100) / 100

  const initiative = out.roll({ roll: 'roll:initiative' })
  const sheet: Sheet = {
    name: String(character.name ?? ''),
    ident: [`Level ${levels.total}`, character.species && nameOf(character.species.species), ...classes, character.background && nameOf(character.background.background)].filter(Boolean).join(' · '),
    level: levels.total,
    hp: { current: Number(hp.current ?? 0), temp: Number(hp.temp ?? 0), max: Number(hp.max ?? 0) },
    ac: out.read('ac'),
    initiative: rollView(initiative),
    initiativeAbility: abilities.find((a) => bare(a.id) === bare(initiative.ability ?? ''))?.abbr ?? '',
    initiativeProficiency: prof['roll:initiative'] ?? 0,
    speeds: Object.entries((out.read('speeds') ?? {}) as Record<string, O>).map(([m, s]) => ({ name: nameOf(m), speed: s.speed })),
    proficiencyBonus: out.read('proficiencyBonus'),
    abilities, skills,
    passives: (out.read('passives') ?? {}) as Record<string, unknown>,
    senses: Object.entries((out.read('senses') ?? {}) as Record<string, O>).map(([k, v]) => ({ name: nameOf(k), range: v.range })),
    defenses: [['Resistances', d.resist], ['Immunities', d.immune], ['Vulnerabilities', d.vulnerable]].filter(([, x]) => (x as string[]).length).map(([label, x]) => ({ label: label as string, names: defenseNames(x as string[]) })),
    proficiencies: [...profGroups].map(([label, names]) => ({ label, names: names.sort() })),
    states,
    conditions: ofKind('condition').map((c) => ({ id: c.id, name: String(c.name), text: textOf(c), ...typeof c.maxLevel === 'number' && { levels: c.maxLevel } })),
    rests, turn, attacks, other,
    spellcasting,
    spellPicks,
    slots: slotPools.map((p) => ({ level: p.values!.level as number, pool: poolView(p) })).sort((a, b) => a.level - b.level),
    spells, spellPools, poolUses,
    pools: ruled.filter((p) => p.key !== 'heroic-inspiration').map(ruledView),
    ...poolBy.has('heroic-inspiration') && { inspiration: poolView(poolBy.get('heroic-inspiration')!) },
    attacksPer,
    features: [...groups].map(([group, { kind, rows }]) => ({ group, kind, rows })),
    items,
    attunement: { used: items.filter((i) => i.attuned).length, max: poolBy.get('attunement')?.max },
    carrying: { weight, capacity: out.read('carryingCapacity') },
    currency: currencies.map((c) => ({ id: c.id, name: String(c.symbol ?? c.name), amount: held$[c.id] ?? held$[c.id.replace(/@\d{4}$/, '')] ?? 0 })),
    unevaluated: out.unevaluated.length,
  }
  // A note every roll on the sheet carries (a halfling's Luck on every d20) says nothing about any one roll; the
  // feature that gives it says it once.
  const everywhere = rolls[0]?.atTimes.filter((n) => rolls.every((r) => r.atTimes.includes(n))) ?? []
  for (const r of rolls) r.atTimes = r.atTimes.filter((n) => !everywhere.includes(n))
  return sheet
}
