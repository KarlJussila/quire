// The Choices tab: every choice the character has made or has still to make, as the engine reports them, under where
// each was gained: the origin, the ability scores, each class's levels, and the spells. Like the sheet, this only
// arranges what the engine and the loaded content say.

import { resolve, refTo, scoreMethods, scoreCost, scoreProblems, type Catalog, type Character, type Choice, type WorkedOut, type Entity, type ScoreMethod } from '@quire/engine'
import { oneOfEach, titled, plural, broadest, isLegacy, type Sheet } from './sheet.ts'

type O = Record<string, unknown>
const plain = (v: unknown): v is O => !!v && typeof v === 'object' && !Array.isArray(v)
const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const kindOf = (id: string) => id.slice(0, id.indexOf(':'))
const ord = (l: number) => `${l}${l === 1 ? 'st' : l === 2 ? 'nd' : l === 3 ? 'rd' : 'th'}`

export interface OptionView {
  /** What picking it stores: its id, or a named option's name. */
  v: string
  name: string
  /** Its rule text, to read before picking it. */
  about?: string
  /** How many times it is picked. */
  on: number
  ok: boolean
  /** A few words under its name in a long list: a spell's school. */
  note?: string
  /** Where it falls in a long list: a spell's level. */
  group?: string
  /** Only in older-edition books, on a character using the newer rules. */
  legacy?: boolean
  /** What it is, for its title: a named option's contents (starting equipment's A or B). */
  text?: string
}
export interface ChoiceView {
  /** The choice's key in this choiceList, which the page hands back to answer it. */
  k: string
  name: string
  /** What offers it, where its name doesn't say: a feat granted by the background. */
  source?: string
  /** Under another choice whose pick gives it: a feat's own choices. */
  inner: boolean
  options: OptionView[]
  /** Each option can be picked more than once. */
  counted: boolean
  /** A long list, picked from in a searchable list rather than among words on the row. */
  long: boolean
  /** Answered by what gave it, so there is nothing to pick. */
  fixed: boolean
  /** How many are still to pick, too many picked, or optional; empty once it's answered. */
  status: string
  todo: boolean
  problems: string[]
  /** Starting equipment the picks give, ready to put in the inventory. */
  take?: string
  /** Starting equipment: the kit's choices, one per line, under one row. */
  lines?: ChoiceView[]
  /** Starting equipment: what the kit gives that isn't chosen. */
  also?: string
}
export interface LevelView { cls: string; index: number; level: number; hp: number | string; die: string; sides?: number; fixed?: number; first: boolean; last: boolean; choices: ChoiceView[] }
export interface ScoreRow { id: string; name: string; base: number; total: unknown; mod: number; bonus: number; cost?: number }
/** A bundle a character could use, as the server lists it. */
export interface Source { id: string; name: string; edition?: string; kind: string; requires: string[] }
export interface ChoicesView {
  name: string
  /** The books and homebrew the character draws on, when the server lists them. */
  sources?: ChoiceView
  /** Which edition's version of a thing both editions have it uses, when its books have both. */
  editions?: ChoiceView
  todo: number
  species: ChoiceView
  background: ChoiceView
  /** Under the species, the background, and the rest of the origin (the languages every character picks). */
  origin: { species: ChoiceView[]; background: ChoiceView[]; other: ChoiceView[] }
  scores: { methods: { key: string; name: string }[]; method?: ScoreMethod; rows: ScoreRow[]; aside: string; problems: string[] }
  classes: { id: string; name: string; die: string; levels: LevelView[] }[]
  spells: ChoiceView[]
  /** The lasting effects the character has, picked from those its books have (blessings, charms, curses), and their choices. */
  lasting: ChoiceView[]
  /** The classes a level can be added in, the character's own first. */
  addable: { id: string; name: string; legacy?: boolean }[]
  /** The engine's choice behind each key, to answer it. */
  choiceOf: Map<string, Choice>
  /** Each choice's picks, by the option each one is, and how many times. */
  picksOf: Map<string, Map<string, number>>
}

export function choicesOf(catalog: Catalog, c: Character, out: WorkedOut, sheet: Sheet): ChoicesView {
  const entity = (id: string): Entity | undefined => out.entity(id) ?? resolve(catalog, id)?.entity
  // Preferring neither edition, both versions of a thing are offered.
  const both = c.prefer === undefined
  const untagged = (id: string) => id.replace(/@\d{4}$/, '')
  // Older-edition content beside the newer rules is marked, as the books mark it: every bundle that ships it is a 2014 one.
  const legacyOf = (e: Entity | undefined) => e && isLegacy(catalog, e.id) ? { legacy: true } : {}
  const aboutOf = (e: Entity | undefined) => { const t = plain(e?.text) ? e.text.formatted ?? e.text.plain : undefined
    return { ...typeof t === 'string' && t ? { about: t } : {}, ...legacyOf(e) } }
  const nameOf = (id: string) => String(entity(id)?.name ?? titled(id))
  const choiceOf = new Map<string, Choice>()
  const picksByChoice = new Map<string, Map<string, number>>()
  const choices = out.choices()
  const keyOf = (ch: Choice) => `${ch.at ? ch.at.place.join('.') : ch.needs ?? '-'}|${ch.id}|${ch.key}`

  // A named option's contents, where the content lists them: what starting equipment's A or B gives.
  const coin = (id: string) => String(entity(id)?.symbol ?? nameOf(id)).toUpperCase()
  const contents = (of: unknown): string => list(of).map((x) => {
    if (!plain(x)) return ''
    if (typeof x.currency === 'string') return `${x.amount} ${coin(x.currency)}`
    const item = x.item, n = typeof x.quantity === 'number' && x.quantity > 1 ? ` (${x.quantity})` : ''
    if (typeof item === 'string') return `${nameOf(item)}${n}`
    if (plain(item) && plain(item.choose)) return `${item.choose.name ?? 'an item'}${n}`
    if (plain(item) && typeof item.chosen === 'string') {
      const ch = choices.find((o) => o.key === item.chosen && (o.id === item.from || resolve(catalog, String(item.from))?.entity.id === o.id))
      return `the one chosen for ${ch?.name ?? titled(item.chosen)}${n}`
    }
    return ''
  }).filter(Boolean).join(', ')
  // The kit an entity gives: a class taken after the first gives its multiclass entry's.
  const kitOf = (id: string): unknown => {
    const e = entity(id)
    return e?.id.startsWith('class:') && c.firstClass && entity(String(c.firstClass)) !== e ? (e.multiclass as O | undefined)?.startingEquipment : e?.startingEquipment
  }
  const namedOptions = (ch: Choice): O[] => {
    for (const x of list(kitOf(ch.id))) if (plain(x) && plain(x.choose) && x.choose.key === ch.key) return list(x.choose.from).filter(plain)
    return []
  }
  const equipment = out.equipment()

  const picksOf = (p: Choice['picked']): Map<string, number> => {
    const m = new Map<string, number>()
    if (p === undefined) return m
    if (plain(p)) { for (const [k, n] of Object.entries(p)) m.set(k, Number(n)); return m }
    for (const x of list(p)) m.set(String(x), (m.get(String(x)) ?? 0) + 1)
    return m
  }
  const spellNote = (e: Entity | undefined) => e && kindOf(e.id) === 'spell' ? {
    group: typeof e.level === 'number' && e.level > 0 ? `${ord(e.level)} Level` : 'Cantrips',
    note: String(entity(String(e.school))?.name ?? ''),
  } : {}

  const view = (ch: Choice, inner = false): ChoiceView => {
    const k = keyOf(ch)
    choiceOf.set(k, ch)
    const named = namedOptions(ch)
    // A pick may name its option with or without the edition, so picks are matched to options by what they are.
    const picks = new Map<string, number>()
    for (const [p, n] of picksOf(ch.picked)) {
      const is = entity(p)?.id
      const o = ch.options.find((o) => o.id === p || o.name === p || (is && o.id && entity(o.id)?.id === is))
      const v = o ? o.id ?? o.name : p
      picks.set(v, (picks.get(v) ?? 0) + n)
    }
    picksByChoice.set(k, picks)
    // Options the character can't take aren't offered; one already picked still shows, so it can be taken back.
    const options: OptionView[] = ch.options.filter((o) => o.ok || picks.has(o.id ?? o.name)).map((o) => {
      const v = o.id ?? o.name, e = o.id ? entity(o.id) : undefined
      const of = named.find((n) => n.name === o.name)?.of
      return { v, name: o.name, on: picks.get(v) ?? 0, ok: o.ok, ...aboutOf(e), ...spellNote(e), ...of !== undefined && { text: contents(of) } }
    })
    // In a pick of skills, those the character is already proficient in from elsewhere say so; where every one
    // offered already is, the pick builds on them (Expertise), and nothing is marked.
    const skillOf = (v: string) => sheet.skills.find((x) => x.id === entity(v)?.id)
    const had = options.filter((o) => !o.on && (skillOf(o.v)?.proficiency ?? 0) >= 1)
    if (had.length && options.some((o) => !o.on && o.ok && skillOf(o.v) && !had.includes(o))) for (const o of had) o.note = 'Proficient'
    // Abilities come in the sheet's order rather than by name.
    const at = (v: string) => sheet.abilities.findIndex((a) => a.id === entity(v)?.id)
    if (options.every((o) => at(o.v) >= 0)) options.sort((a, b) => at(a.v) - at(b.v))
    // A pick the choice no longer offers still shows, so it can be taken back.
    for (const [v, n] of picks) if (!options.some((o) => o.v === v)) options.push({ v, name: v.includes(':') ? nameOf(v) : v, on: n, ok: false, ...spellNote(entity(v)) })
    const total = [...picks.values()].reduce((a, b) => a + b, 0)
    const { atLeast, atMost } = ch.count ?? {}
    // One that needs something the character doesn't have, such as a spellbook to add spells to, waits for it.
    const waits = !!ch.needs && !ch.at
    const status = waits ? '' : atMost !== undefined && total > atMost ? `${total - atMost} too many`
      : !total && ch.optional ? 'Optional'
      : atLeast !== undefined && total < atLeast ? `${atLeast - total} to ${ch.at && 'holds' in ch.at ? 'add' : 'choose'}` : ''
    const todo = !ch.optional && !!ch.at && atLeast !== undefined && total < atLeast
    const src = entity(ch.id)
    const sourceName = src && !['class', 'species', 'background', 'rule'].includes(kindOf(src.id)) ? String(src.name) : undefined
    return { k, name: ch.name, ...sourceName && !ch.name.includes(sourceName) && { source: sourceName }, inner, options,
      counted: (ch.each ?? 1) > 1, long: options.length > 12, fixed: !ch.at && !ch.needs || waits, status, todo, problems: status ? [] : ch.problems }
  }

  // Starting equipment is one row for what gives it, with each of its choices a line: the 2014 books' several
  // "(a) or (b)", a pick inside the option taken, or one on a line with no options (a Holy Symbol).
  const kitKeys = (id: string): Set<string> => {
    const keys = new Set<string>()
    const walk = (x: unknown): void => {
      if (Array.isArray(x)) x.forEach(walk)
      else if (plain(x)) { if (plain(x.choose) && typeof x.choose.key === 'string') keys.add(x.choose.key); Object.values(x).forEach(walk) }
    }
    walk(kitOf(id))
    return keys
  }
  const kitRow = (id: string, lines: ChoiceView[]): ChoiceView => {
    const gives = equipment.find((x) => x.id === id)
    const take = gives && [...gives.items.map((x) => `${'item' in x ? nameOf(x.item) : x.name}${x.quantity > 1 ? ` (${x.quantity})` : ''}`),
      ...Object.entries(gives.currency).map(([cur, n]) => `${n} ${coin(cur)}`)].join(', ')
    // What a line already offers isn't listed again: a choice, or a pick from a list (a Holy Symbol).
    const also = contents(list(kitOf(id)).filter((x) => !(plain(x) && (plain(x.choose) || (plain(x.item) && plain(x.item.choose))))))
    const open = lines.filter((l) => l.status).length
    const status = lines.length && lines.every((l) => l.status === 'Optional') ? 'Optional' : open ? `${open} to choose` : ''
    return { k: id, name: 'Starting Equipment', inner: false, options: [], counted: false, long: false, fixed: false, status,
      todo: lines.some((l) => l.todo), problems: lines.flatMap((l) => l.problems), lines, ...also && { also }, ...take && { take } }
  }
  const kits = new Set<string>()
  const withKits = (views: ChoiceView[]): ChoiceView[] => {
    const outList: ChoiceView[] = [], lines = new Map<string, ChoiceView[]>()
    for (const v of views) {
      const ch = choiceOf.get(v.k)!
      if (!kitKeys(ch.id).has(ch.key)) { outList.push(v); continue }
      if (!lines.has(ch.id)) { lines.set(ch.id, []); outList.push({ k: ch.id } as ChoiceView) }
      lines.get(ch.id)!.push({ ...v, inner: false })
    }
    for (const [id, ls] of lines) { kits.add(id); outList[outList.findIndex((v) => v.k === id)] = kitRow(id, ls) }
    return outList
  }

  // Where a choice was gained. One answered by what gave it has no place of its own; it goes with its giver's others.
  const placeOf = (ch: Choice): (string | number)[] => ch.at?.place ?? choices.find((o) => o.id === ch.id && o.at)?.at?.place ?? []
  const ofSpells = (ch: Choice) => ch.options.length > 0 && ch.options.every((o) => o.id && kindOf(o.id) === 'spell')
  // One with nothing to choose from yet, such as spells to prepare from an empty spellbook, goes with its giver's others.
  const isSpells = (ch: Choice) => ofSpells(ch) || (!ch.options.length && choices.some((o) => o.id === ch.id && ofSpells(o)))
  // A choice comes right after the one whose pick gives it (a feat's choices after the feat), else in the engine's order.
  const ordered = (xs: Choice[]): ChoiceView[] => {
    const picked = (ch: Choice) => new Set(picksOf(ch.picked).keys())
    const parentOf = (ch: Choice) => xs.find((p) => p !== ch && picked(p).has(ch.id))
    const outList: ChoiceView[] = []
    const add = (ch: Choice, inner: boolean) => {
      outList.push(view(ch, inner))
      for (const kid of xs.filter((x) => parentOf(x) === ch)) add(kid, true)
    }
    for (const ch of xs) if (!parentOf(ch)) add(ch, false)
    return outList
  }

  const sorted = (xs: Choice[]) => withKits(ordered(xs))
  const at = (place: (string | number)[], ...want: (string | number)[]) => want.every((w, i) => place[i] === w) && place.length === want.length
  const spellChoices = choices.filter((ch) => isSpells(ch) && (placeOf(ch)[0] === 'classes' || placeOf(ch)[0] === 'inventory'))
  const rest = choices.filter((ch) => !spellChoices.includes(ch))

  // The species and background themselves, picked like any choice.
  const originPick = (what: 'species' | 'background'): ChoiceView => {
    const now = (c[what] as O | undefined)?.[what] as string | undefined
    const nowEntity = now ? entity(now) : undefined
    const options = oneOfEach(catalog, what, both).map((e) => ({ v: refTo(catalog, e), name: String(e.name), on: nowEntity === e ? 1 : 0, ok: true, ...aboutOf(e) }))
    if (now && !options.some((o) => o.on)) options.push({ v: now, name: nameOf(now), on: 1, ok: false })
    return { k: what, name: titled(what), inner: false, options, counted: false, long: options.length > 12, fixed: false,
      status: now ? '' : '1 to choose', todo: !now, problems: [] }
  }

  // Ability scores: the methods the loaded rules give, and what the scores cost by the one picked.
  const methods = scoreMethods(catalog, c as unknown as O)
  const method = methods.find((m) => m.key === c.scoreMethod)
  const base = sheet.abilities.map((a) => (c.abilities as Record<string, number>)[a.id] ?? 10)
  const rows: ScoreRow[] = sheet.abilities.map((a, i) => ({ id: a.id, name: a.name, base: base[i], total: a.score, mod: a.mod,
    bonus: typeof a.score === 'number' ? a.score - base[i] : 0, ...method?.costs && { cost: method.costs[base[i]] } }))
  const cost = method?.costs ? scoreCost(method, base) : undefined
  const aside = method?.budget !== undefined && cost ? `${method.budget - cost.spent} of ${method.budget} points left` : ''

  const classes = Object.entries(c.classes).map(([cls, levels]) => {
    const e = entity(cls)
    const hitDie = entity(String(e?.hitDie ?? ''))
    const sides = typeof hitDie?.sides === 'number' ? hitDie.sides : undefined
    const die = sides ? `d${sides}` : ''
    const fixed = typeof hitDie?.fixed === 'number' ? hitDie.fixed : undefined
    return { id: cls, name: nameOf(cls), die, levels: levels.map((lv, i) => ({ cls, index: i, level: i + 1, hp: lv.hp, die, sides, fixed,
      first: cls === c.firstClass && i === 0, last: i === levels.length - 1,
      choices: sorted(rest.filter((ch) => at(placeOf(ch), 'classes', cls, i))) })) }
  })
  // The first class first, as it was taken first.
  classes.sort((a, b) => Number(b.id === c.firstClass) - Number(a.id === c.firstClass))

  // A table hands out lasting effects as play goes: every lasting state of a family (a blessing, a charm, a curse) is
  // offered, under the family's name, and each one held is followed by its own choices.
  function lastingChoices(): ChoiceView[] {
    const held = new Map(list(c.states).filter(plain).map((s) => [entity(String(s.state))?.id ?? String(s.state), String(s.state)]))
    // A prerequisite (Piety 10) is tested as the character's own entities read it; the state isn't held yet.
    const self = out.gained[0]?.id
    const options: OptionView[] = oneOfEach(catalog, 'state', both).filter((e) => e.persists === true && typeof e.isA === 'string' && e.isA.startsWith('state:') && entity(e.isA))
      .map((e) => ({ v: held.get(e.id) ?? refTo(catalog, e), name: String(e.name), on: held.has(e.id) ? 1 : 0, ok: e.requires === undefined || !self || out.holds(e.requires, self) !== false, group: plural(nameOf(broadest(catalog, e.id))), ...aboutOf(e) }))
    if (!options.length) return []
    const pick: ChoiceView = { k: 'lasting', name: 'Effects', inner: false, options, counted: false, long: true, fixed: false,
      status: held.size ? '' : 'Optional', todo: false, problems: [] }
    return [pick, ...sorted(rest.filter((ch) => placeOf(ch)[0] === 'states')).map((v) => ({ ...v, inner: true }))]
  }
  const choiceList: ChoicesView = {
    name: String(c.name),
    todo: 0,
    species: originPick('species'),
    background: originPick('background'),
    origin: {
      species: sorted(rest.filter((ch) => placeOf(ch)[0] === 'species')),
      background: sorted(rest.filter((ch) => placeOf(ch)[0] === 'background')),
      other: sorted(rest.filter((ch) => !['species', 'background', 'classes', 'states'].includes(String(placeOf(ch)[0])))),
    },
    scores: { methods: methods.map((m) => ({ key: m.key, name: m.name })), method, rows, aside, problems: method ? scoreProblems(method, base) : [] },
    classes,
    spells: ordered(spellChoices),
    lasting: lastingChoices(),
    // Not the other edition's version of a class the character has: that is the same class.
    addable: oneOfEach(catalog, 'class', both).filter((e) => !Object.keys(c.classes).some((k) => untagged(k) === untagged(e.id) && entity(k) !== e))
      .map((e) => ({ id: (Object.keys(c.classes).find((k) => entity(k) === e) ?? refTo(catalog, e)), name: String(e.name), ...legacyOf(e) }))
      .filter((x) => out.canAddLevel(x.id)).sort((a, b) => Number(b.id in c.classes) - Number(a.id in c.classes)),
    choiceOf,
    picksOf: picksByChoice,
  }
  // A kit with nothing to choose is a row too, so it can be put in the inventory: the background's, or a class's.
  for (const g of equipment) if (!kits.has(g.id)) {
    const row = kitRow(g.id, [])
    if (entity(g.id) === entity(String((c.background as O | undefined)?.background ?? ''))) choiceList.origin.background.push(row)
    else classes.find((x) => entity(x.id) === entity(g.id))?.levels[0]?.choices.push(row)
  }
  const all = [choiceList.species, choiceList.background, ...choiceList.origin.species, ...choiceList.origin.background, ...choiceList.origin.other,
    ...classes.flatMap((x) => x.levels.flatMap((l) => l.choices)), ...choiceList.spells, ...choiceList.lasting]
  choiceList.todo = all.filter((x) => x.todo).length + (Object.keys(c.classes).length ? 0 : 1)
  return choiceList
}

/** The sources as a choice: every listed bundle but the core rules, grouped by edition, with the character's on. */
export function sourcesChoice(all: Source[], on: string[]): ChoiceView {
  const options: OptionView[] = all.filter((b) => b.id !== 'core').map((b) => ({ v: b.id, name: b.name, on: on.includes(b.id) ? 1 : 0, ok: true,
    group: b.kind === 'homebrew' ? 'Homebrew' : b.edition ? `${b.edition} Rules` : '',
    ...b.requires.some((r) => r !== 'core') && { about: `Needs ${b.requires.filter((r) => r !== 'core').map((r) => all.find((x) => x.id === r)?.name ?? r).join(', ')}` } }))
  return { k: 'sources', name: 'Sources', inner: false, options, counted: false, long: true, fixed: false, status: '', todo: false, problems: [] }
}

/** Where the character's books have both editions of a thing: both versions offered, or one edition's. */
export function editionsChoice(catalog: Catalog, prefer: string | undefined): ChoiceView | undefined {
  const editions = new Set([...catalog.bundles.values()].map((b) => b.manifest.edition).filter(Boolean))
  if (editions.size < 2) return undefined
  const options: OptionView[] = [
    { v: 'both', name: 'Offer Both', on: prefer === undefined ? 1 : 0, ok: true,
      about: 'Where both editions have a thing, both versions are offered, and the 2014 one is marked Legacy.' },
    ...['2024', '2014'].map((e) => ({ v: e, name: `Prefer ${e}`, on: prefer === e ? 1 : 0, ok: true,
      about: `Where both editions have a thing, only the ${e} version is offered, and rules that name it mean that one.` }))]
  return { k: 'editions', name: 'Editions', inner: false, options, counted: false, long: false, fixed: false, status: '', todo: false, problems: [] }
}

/** The character's sources with a bundle turned on, and what it needs, or off, and what needs it. In loading order. */
export function toggleSource(all: Source[], on: string[], id: string): string[] {
  const needs = (b: string): string[] => all.find((x) => x.id === b)?.requires ?? []
  const set = new Set(on)
  if (set.has(id)) {
    const drop = new Set([id])
    for (let grew = true; grew;) { grew = false; for (const b of set) if (!drop.has(b) && needs(b).some((r) => drop.has(r))) { drop.add(b); grew = true } }
    for (const b of drop) set.delete(b)
  } else {
    const add = (b: string) => { if (set.has(b) || !all.some((x) => x.id === b)) return; set.add(b); needs(b).forEach(add) }
    add(id)
  }
  set.add('core')
  const ordered: string[] = []
  while (ordered.length < set.size) {
    const next = [...set].find((b) => !ordered.includes(b) && needs(b).every((r) => ordered.includes(r) || !set.has(r)))
    if (!next) { ordered.push(...[...set].filter((b) => !ordered.includes(b))); break }
    ordered.push(next)
  }
  return ordered
}
