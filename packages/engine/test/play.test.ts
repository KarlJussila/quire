import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { load as loadDirs } from '../src/files.ts'
import { workOut, happen, use, applyOutcome, carry, attune, endAttunement, withEntity, type Character } from '../src/index.ts'
import { bundleDir } from '../scripts/bundles.ts'

// Play changes a saved character as the rules' data says: a rest's recoveries and its triggered rules.
const ilsa = JSON.parse(readFileSync(new URL('./characters/ilsa.json', import.meta.url), 'utf8')) as Character
const state = (id: string, name: string, extra: object) => ({ id, name, source: { book: 'srd24' }, ...extra })
let catalog = loadDirs((ilsa.bundles as string[]).map(bundleDir))
// A state that lowers the hit point maximum, and one like it that only its own ending ends.
catalog = withEntity(catalog, 'srd24', state('state:wasting', 'Wasting', { effects: [{ type: 'change', set: { hp: { max: { $subtract: 5 } } } }] }))
catalog = withEntity(catalog, 'srd24', state('state:withering', 'Withering', { persists: true, effects: [{ type: 'change', set: { hp: { max: { $subtract: 2 } } } }] }))

const worn: Character = { ...ilsa, hp: { current: 3 }, pools: { 'second-wind': { spent: 2 }, 'spell-slot-1': { spent: 3 }, 'hit-dice-d6': { spent: 3 }, 'misty-step': { spent: 1 } },
  states: [{ state: 'condition:exhaustion@2024', level: 2 }, { state: 'state:wasting' }, { state: 'state:withering' }] }
const pool = (c: Character, key: string) => workOut(catalog, c).pools().find((p) => p.key === key)?.current

test('a short rest recovers what recovers on one and offers its Hit Dice and Arcane Recovery', () => {
  const rest = use(catalog, worn, { from: 'rule:short-rest@2024', activity: 'take' })
  assert.equal(pool(rest.character, 'second-wind'), 1)
  assert.equal(pool(rest.character, 'spell-slot-1'), 1)
  assert.deepEqual(rest.offered.map((o) => o.activity), ['arcane-recovery', 'spend-hit-die'])
  assert.deepEqual(rest.left, [])
})

test('spending a Hit Die rolls the size picked and heals the roll and the Constitution modifier', () => {
  const rolled: string[] = []
  const spent = use(catalog, worn, { from: 'rule:short-rest@2024', activity: 'spend-hit-die', pools: { 'hit-dice': 'hit-dice-d10' } },
    (dice) => { rolled.push(dice); return 1 })
  assert.deepEqual(rolled, ['1d10'])
  assert.equal(pool(spent.character, 'hit-dice-d10'), 0)
  assert.equal(pool(spent.character, 'hit-dice-d6'), 1)
  assert.deepEqual(spent.character.hp, { current: 6 }) // 1 + 2
  assert.throws(() => use(catalog, spent.character, { from: 'rule:short-rest@2024', activity: 'spend-hit-die', pools: { 'hit-dice': 'hit-dice-d10' } }), /not enough/)
})

test('a long rest restores hit points, pools, and Hit Dice, ends what lowers the maximum, and lowers Exhaustion', () => {
  const rest = happen(catalog, worn, { event: 'event:rest-finished', rest: 'rest:long' })
  const c = rest.character
  assert.deepEqual(c.states, [{ state: 'condition:exhaustion@2024', level: 1 }, { state: 'state:withering' }])
  assert.equal(workOut(catalog, c).read('hp.max'), 34 - 2)
  assert.deepEqual(c.hp, { current: 32 })
  assert.equal(c.pools, undefined)
  assert.equal(pool(c, 'hit-dice-d6'), 4)
  assert.deepEqual(rest.left, [])
})

test('damage a player enters is taken from temporary hit points first, and healing stops at the maximum', () => {
  const hit = applyOutcome(catalog, { ...ilsa, hp: { current: 20, temp: 5 } }, { damage: { amount: 8 } })
  assert.deepEqual(hit.character.hp, { current: 17 })
  assert.deepEqual(applyOutcome(catalog, hit.character, { heal: { amount: 50 } }).character.hp, { current: 34 })
  assert.deepEqual(applyOutcome(catalog, hit.character, { damage: { amount: 40 } }).character.hp, { current: 0 })
})

test('using an activity with uses of its own spends one, and applies what it does to the character', () => {
  const rolled: string[] = []
  const used = use(catalog, { ...ilsa, hp: { current: 10 } }, { from: 'feature:fighter/second-wind@2024', activity: 'second-wind' }, (dice) => { rolled.push(dice); return 7 })
  assert.deepEqual(rolled, ['1d10+1']) // the die and the Fighter level
  assert.equal(pool(used.character, 'second-wind'), 1)
  assert.deepEqual(used.character.hp, { current: 17 })
})

// A spell of the test's own that gives its caster temporary hit points equal to the slot level it is cast at.
const warded = withEntity(catalog, 'srd24', { ...catalog.entries.get('spell:mage-armor@2024')!.entity, activities: [{ key: 'cast', action: 'action:magic',
  cost: [{ resource: 'action' }], outcomes: [{ to: 'self', tempHp: { amount: 'event.slot' } }] }] })

test('casting a spell spends a slot of its level or higher, the lowest unless the player picks one', () => {
  const low = use(catalog, ilsa, { from: 'spell:magic-missile@2024', activity: 'cast' }).character
  assert.equal(pool(low, 'spell-slot-1'), 3)
  const high = use(catalog, ilsa, { from: 'spell:magic-missile@2024', activity: 'cast', pools: { 'spell-slots': 'spell-slot-2' } }).character
  assert.equal(pool(high, 'spell-slot-1'), 4)
  assert.equal(pool(high, 'spell-slot-2'), 2)
  assert.throws(() => use(catalog, ilsa, { from: 'spell:scorching-ray@2024', activity: 'cast', pools: { 'spell-slots': 'spell-slot-1' } }), /not enough/)
})

test('a spell reads the level of the slot it is cast with', () => {
  const cast = use(warded, ilsa, { from: 'spell:mage-armor@2024', activity: 'cast', pools: { 'spell-slots': 'spell-slot-2' } })
  assert.deepEqual(cast.character.hp, { current: 27, temp: 2 })
})

test('a ritual spends no slot, and a feat\'s spell can be cast once with its own use in place of one', () => {
  const ritual = use(catalog, ilsa, { from: 'spell:detect-magic@2024', activity: 'cast/ritual' }).character
  assert.equal(pool(ritual, 'spell-slot-1'), 4)
  const free = use(catalog, ilsa, { from: 'spell:bless@2024', activity: 'cast', pools: { 'spell-slots': 'bless' } }).character
  assert.equal(pool(free, 'bless'), 0)
  assert.equal(pool(free, 'spell-slot-1'), 4)
  const nextTurn = { ...free, pools: { bless: { spent: 1 } } }
  assert.throws(() => use(catalog, nextTurn, { from: 'spell:bless@2024', activity: 'cast', pools: { 'spell-slots': 'bless' } }), /no uses/)
  assert.equal(pool(use(catalog, nextTurn, { from: 'spell:bless@2024', activity: 'cast' }).character, 'spell-slot-1'), 3)
})

test('what a spell does to its target is left to the table', () => {
  const cast = use(catalog, ilsa, { from: 'spell:scorching-ray@2024', activity: 'cast' })
  assert.deepEqual(cast.character.hp, ilsa.hp)
  assert.deepEqual(cast.left, [])
})

test('a quickened spell takes a bonus action and sorcery points in place of its action, and still its slot', () => {
  const ilyra = JSON.parse(readFileSync(new URL('./characters/sorcerer-17.json', import.meta.url), 'utf8')) as Character
  const books = loadDirs((ilyra.bundles as string[]).map(bundleDir))
  const left = (c: Character, key: string) => Number(workOut(books, c).pools().find((p) => p.key === key)?.current)
  const cast = use(books, ilyra, { from: 'spell:fireball@2024', activity: 'cast/quickened-spell' }).character
  assert.equal(left(cast, 'spell-slot-3'), left(ilyra, 'spell-slot-3') - 1)
  assert.equal(left(cast, 'sorcery-points'), left(ilyra, 'sorcery-points') - 2)
  assert.equal(left(cast, 'bonus-action'), 0)
  assert.equal(left(cast, 'action'), 1)
})

test('Font of Magic refills a spent slot or makes one past the maximum, which a long rest takes away, and turns a slot into points', () => {
  const ilyra = JSON.parse(readFileSync(new URL('./characters/sorcerer-17.json', import.meta.url), 'utf8')) as Character
  const books = loadDirs((ilyra.bundles as string[]).map(bundleDir))
  const slot = (c: Character) => workOut(books, c).pools().find((p) => p.key === 'spell-slot-3')!
  const full = { ...ilyra, pools: {} }
  const make = (c: Character) => use(books, c, { from: 'feature:sorcerer/font-of-magic@2024', activity: 'create-spell-slot-3' }).character
  const refilled = make({ ...full, pools: { 'spell-slot-3': { spent: 1 } } })
  assert.equal(slot(refilled).current, slot(full).max)
  const made = make(full)
  assert.equal(slot(made).current, Number(slot(full).max) + 1)
  assert.equal(workOut(books, made).pools().find((p) => p.key === 'sorcery-points')?.current, 17 - 5)
  assert.equal(slot(happen(books, made, { event: 'event:rest-finished', rest: 'rest:long' }).character).current, slot(full).max)
  // A slot of the level the player picks turns into that many points, never past their maximum.
  const points = (c: Character) => workOut(books, c).pools().find((p) => p.key === 'sorcery-points')?.current
  const convert = (c: Character) => use(books, c, { from: 'feature:sorcerer/font-of-magic@2024', activity: 'convert-spell-slot', pools: { 'spell-slots': 'spell-slot-3' } }).character
  const converted = convert({ ...full, pools: { 'sorcery-points': { spent: 10 } } })
  assert.equal(points(converted), 17 - 10 + 3)
  assert.equal(slot(converted).current, Number(slot(full).max) - 1)
  assert.equal(points(convert({ ...full, pools: { 'sorcery-points': { spent: 1 } } })), 17)
})

test("a move an activity gives is the player's, said with how far: Tactical Shift's half speed", () => {
  const kara = JSON.parse(readFileSync(new URL('./characters/fighter-5.json', import.meta.url), 'utf8')) as Character
  const books = loadDirs((kara.bundles as string[]).map(bundleDir))
  const used = use(books, kara, { from: 'feature:fighter/second-wind@2024', activity: 'second-wind' }, () => 1)
  assert.deepEqual(used.left, ['Second Wind: move up to 15 ft without provoking Opportunity Attacks'])
})

// Every change play makes goes through the engine, so the rules about it run: the events an outcome causes happen.
test('a state put on the character runs what its rules say: Unconscious knocks it prone', () => {
  const out = applyOutcome(catalog, ilsa, { applyState: { state: 'condition:unconscious' } })
  assert.deepEqual(out.character.states?.map((s) => s.state), ['condition:unconscious@2024', 'condition:prone@2024'])
  const woke = applyOutcome(catalog, out.character, { endState: { state: 'condition:unconscious' } })
  assert.deepEqual(woke.character.states?.map((s) => s.state), ['condition:prone@2024'])
})

test('a state that stacks gains a level each time, up to its most', () => {
  let c: Character = ilsa
  for (let i = 0; i < 7; i++) c = applyOutcome(catalog, c, { applyState: { state: 'condition:exhaustion' } }).character
  assert.deepEqual(c.states, [{ state: 'condition:exhaustion@2024', level: 6 }])
  // One it has already and doesn't stack is left as it is.
  const prone = applyOutcome(catalog, applyOutcome(catalog, ilsa, { applyState: { state: 'condition:prone' } }).character, { applyState: { state: 'condition:prone' } })
  assert.deepEqual(prone.character.states, [{ state: 'condition:prone@2024' }])
})

// A charm that marks its wearer each time it is put on, and a mark its putting away ends.
let charmed = withEntity(catalog, 'srd24', state('state:marked', 'Marked', { stacks: 'separate',
  ends: [{ event: 'event:item-unequipped', subject: 'self', match: { item: 'item:test-charm' } }] }))
charmed = withEntity(charmed, 'srd24', { id: 'item:test-charm', name: 'Test Charm', source: { book: 'srd24' }, rarity: 'rarity:common',
  effects: [{ type: 'triggered', on: { event: 'event:item-equipped', subject: 'self', match: { item: 'this' } },
    step: { outcomes: [{ to: 'self', applyState: { state: 'state:marked' } }] } }] })

test('putting an item on makes its equipped rules happen for that copy only, and putting it away ends what ends with it', () => {
  const two = { ...ilsa, inventory: [{ item: 'item:test-charm' }, { item: 'item:test-charm' }] }
  const on = carry(charmed, two, 1, { worn: true })
  assert.deepEqual(on.character.states, [{ state: 'state:marked' }])
  assert.equal((on.character.inventory as { worn?: boolean }[])[1].worn, true)
  // Already worn, taking it up in hand too equips nothing more.
  assert.deepEqual(carry(charmed, on.character, 1, { held: true }).character.states, [{ state: 'state:marked' }])
  const off = carry(charmed, on.character, 1, { worn: false })
  assert.equal(off.character.states, undefined)
  assert.equal((off.character.inventory as { worn?: boolean }[])[1].worn, undefined)
})

test('what someone else did to the character answers only the rules that say so', () => {
  const healer = withEntity(catalog, 'srd24', state('state:spiteful', 'Spiteful', { effects: [{ type: 'triggered',
    on: { event: 'event:damaged', by: 'self' }, step: { outcomes: [{ to: 'self', heal: { amount: 1 } }] } }] }))
  const c = { ...ilsa, hp: { current: 20 }, states: [{ state: 'state:spiteful' }] }
  assert.deepEqual(applyOutcome(healer, c, { damage: { amount: 5 } }).character.hp, { current: 16 })
  assert.deepEqual(applyOutcome(healer, c, { damage: { amount: 5 } }, undefined, undefined, 'other').character.hp, { current: 15 })
})

// What an event offers: an activity waiting for it, when the rest of its test holds and the character can pay, noted
// with the parts play can't tell. Play doesn't say which creature an attack hit.
const living = { pool: 'any', where: { not: { match: { creatureType: ['creature-type:undead', 'creature-type:construct'] } } } }
const riders = withEntity(catalog, 'srd24', state('state:riding', 'Riding', { activities: [
  { key: 'sear', name: 'Sear', when: { event: 'event:roll-resolved', by: 'self', subject: living, match: { roll: 'roll:attack', success: true } } },
  { key: 'press', name: 'Press', uses: { max: 1, recover: [{ on: { event: 'event:rest-finished', subject: 'self', match: { rest: 'rest:long' } }, amount: 'all' }] },
    when: { all: [{ event: 'event:roll-resolved', by: 'self', subject: { pool: 'any' }, match: { roll: 'roll:attack', success: true } }, { has: 'state:riding' }] } }],
  effects: [{ type: 'triggered', on: { event: 'event:roll-resolved', by: { pool: 'enemy' }, subject: 'self', match: { roll: 'roll:attack' } },
    step: { outcomes: [{ to: 'self', tempHp: { amount: 2 } }] } }] }))
const riding = { ...ilsa, states: [{ state: 'state:riding' }] }
const hit = { event: 'event:roll-resolved', subject: 'other' as const, roll: 'roll:attack', success: true }

test('a hit offers what waits for one, noting what play can\'t tell about the creature hit', () => {
  const { offered } = happen(riders, riding, hit)
  assert.deepEqual(offered.map((o) => [o.activity, o.note?.length ?? 0]), [['sear', 1], ['press', 0]])
  assert.deepEqual(happen(riders, riding, { ...hit, success: false }).offered, [])
})

test('an activity the character can\'t pay for isn\'t offered', () => {
  const spent = { ...riding, pools: { press: { spent: 1 } } }
  assert.deepEqual(happen(riders, spent, hit).offered.map((o) => o.activity), ['sear'])
})

test('a triggered rule play can\'t tell runs by hand', () => {
  const out = happen(riders, riding, { event: 'event:roll-resolved', by: 'other', roll: 'roll:attack' })
  assert.deepEqual(out.character.hp, ilsa.hp)
  assert.deepEqual(out.left, ["Riding: whether it applies, which play can't tell"])
})

test('rules that keep causing each other stop, and say so', () => {
  const loop = withEntity(catalog, 'srd24', state('state:echo', 'Echo', { stacks: 'separate', effects: [{ type: 'triggered',
    on: { event: 'event:state-applied', subject: 'self', match: { state: 'state:echo' } }, step: { outcomes: [{ to: 'self', applyState: { state: 'state:echo' } }] } }] }))
  const out = applyOutcome(loop, ilsa, { applyState: { state: 'state:echo' } })
  assert.ok(out.left.some((l) => /kept causing more/.test(l)), out.left.join('\n'))
})

test('using an activity makes the rules\' activity-used happen', () => {
  const eager = withEntity(catalog, 'srd24', state('state:eager', 'Eager', { effects: [{ type: 'triggered',
    on: { event: 'event:activity-used', by: 'self', match: { spell: true } }, step: { outcomes: [{ to: 'self', tempHp: { amount: 3 } }] } }] }))
  const c = { ...ilsa, states: [{ state: 'state:eager' }] }
  assert.equal((use(eager, c, { from: 'spell:magic-missile@2024', activity: 'cast' }).character.hp as { temp?: number }).temp, 3)
})

// Attunement is a pool of items: attuning stores the item, the first copy carried is the one attuned, and the pool's
// maximum is the most at once.
let bonded = withEntity(charmed, 'srd24', { id: 'item:test-bond', name: 'Test Bond', source: { book: 'srd24' }, rarity: 'rarity:rare', attunement: true,
  effects: [{ type: 'triggered', on: { event: 'event:attuned', subject: 'self', match: { item: 'this' } },
    step: { outcomes: [{ to: 'self', applyState: { state: 'state:marked' } }] } },
  { type: 'forbid', restriction: ['restriction:end-attunement'], when: { has: 'this', match: { attuned: true } } }] })
const carrying = { ...ilsa, inventory: ['amulet-of-health', 'amulet-of-health', 'ring-of-protection', 'cloak-of-protection', 'bracers-of-defense', 'holy-avenger']
  .map((x) => ({ item: `item:${x}@2024`, worn: true })) }

test('attuning stores the item in the attunement pool, one copy of it, up to the most the pool holds', () => {
  const con = (c: Character) => workOut(bonded, c).read('abilities.ability:con')
  const one = attune(bonded, carrying, 1).character
  assert.deepEqual(one.pools, { attunement: { stored: ['item:amulet-of-health@2024'] } })
  assert.equal(con(one), 19)
  // The first copy carried is the one attuned, whichever was picked.
  assert.deepEqual(workOut(bonded, one).items().filter((i) => i.attuned).map((i) => i.index), [0])
  assert.throws(() => attune(bonded, one, 0), /attuned already/)
  const three = attune(bonded, attune(bonded, one, 2).character, 3).character
  assert.throws(() => attune(bonded, three, 4), /as many items as it can be \(3\)/)
  const freed = endAttunement(bonded, three, 0).character
  assert.notEqual(con(freed), 19)
  assert.deepEqual(attune(bonded, freed, 4).character.pools, { attunement: { stored: ['item:ring-of-protection@2024', 'item:cloak-of-protection@2024', 'item:bracers-of-defense@2024'] } })
  assert.throws(() => attune(bonded, carrying, 5), /Requires Attunement by a Paladin/)
  assert.throws(() => attune(bonded, carrying, 0 + 6), /no item/)
})

test('attuning makes its rules happen, and a cursed item won\'t let go', () => {
  const c = { ...ilsa, inventory: [{ item: 'item:test-bond' }] }
  const on = attune(bonded, c, 0)
  assert.deepEqual(on.character.states, [{ state: 'state:marked' }])
  assert.throws(() => endAttunement(bonded, on.character, 0), /won't let/)
})

test('a rule can raise the most items attuned at once', () => {
  const more = withEntity(bonded, 'srd24', state('state:attuned-more', 'Attuned More', { effects: [{ type: 'change', set: { pools: { attunement: { max: { $add: 1 } } } } }] }))
  const c = { ...carrying, states: [{ state: 'state:attuned-more' }] }
  const four = [0, 2, 3, 4].reduce((x, i) => attune(more, x, i).character, c as Character)
  assert.equal(workOut(more, four).items().filter((i) => i.attuned).length, 4)
})

test('an item that changes itself once attuned changes when it is attuned', () => {
  const c = { ...ilsa, inventory: [{ item: 'item:energy-bow@2024', held: true, chosen: { 'item:energy-bow@2024': { base: 'item:longbow' } } }] }
  const damage = (x: Character) => workOut(catalog, x).attacks().find((a) => a.name === 'Energy Bow: Attack')?.damage[0].type
  assert.equal(damage(c), 'damage-type:piercing')
  assert.equal(damage(attune(catalog, c, 0).character), 'damage-type:force')
})


test("a change to an item can hold at a worked-out value: a sword's damage turns radiant at half hit points", () => {
  const bloodSword = state('item:test-blood-sword', 'Blood Sword', {
    group: ['group:martial-melee-weapon', 'group:sword'],
    weapon: { properties: [], damage: { amount: '1d8', type: 'damage-type:slashing' } },
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'hp.current', atMost: { times: 'hp.max', by: 0.5 } },
      set: { weapon: { damage: { type: 'damage-type:radiant' } } },
    }],
  })
  const cat = withEntity(catalog, 'srd24', bloodSword)
  assert.deepEqual(cat.findings.filter((f) => f.id === 'item:test-blood-sword'), [])
  const damage = (hpCurrent: number) =>
    workOut(cat, { ...ilsa, hp: { current: hpCurrent }, inventory: [{ item: 'item:test-blood-sword', held: true }] })
      .attacks().find((a) => a.name === 'Blood Sword: Attack')?.damage[0].type
  assert.equal(damage(34), 'damage-type:slashing')
  assert.equal(damage(17), 'damage-type:radiant')
})

test('a change\'s condition can read what another field of the same item works out', () => {
  // Worn Armor reads armor.strength to compute walking speed; this armor conditionally clears
  // armor.stealthDisadvantage based on walking speed. Different fields, so no cycle.
  const quietMail = state('item:test-quiet-mail', 'Quiet Mail', {
    group: 'group:heavy-armor',
    armor: { ac: 16, strength: 13, stealthDisadvantage: true },
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'speeds.movement-mode:walk.speed', atLeast: 30 },
      set: { armor: { stealthDisadvantage: false } },
    }],
  })
  const cat = withEntity(catalog, 'srd24', quietMail)
  assert.deepEqual(cat.findings.filter((f) => f.id === 'item:test-quiet-mail'), [])
  const weak = workOut(cat, { ...ilsa, abilities: { ...ilsa.abilities, 'ability:str': 10 }, inventory: [{ item: 'item:test-quiet-mail', worn: true }] })
  assert.equal(weak.read('speeds.movement-mode:walk.speed'), 20)
  assert.equal((weak.entity('item:test-quiet-mail') as { armor?: { stealthDisadvantage?: boolean } })?.armor?.stealthDisadvantage, true)
  assert.deepEqual(weak.unevaluated.filter((u) => u.id === 'item:test-quiet-mail'), [])

  const strong = workOut(cat, { ...ilsa, abilities: { ...ilsa.abilities, 'ability:str': 14 }, inventory: [{ item: 'item:test-quiet-mail', worn: true }] })
  assert.equal(strong.read('speeds.movement-mode:walk.speed'), 30)
  assert.equal((strong.entity('item:test-quiet-mail') as { armor?: { stealthDisadvantage?: boolean } })?.armor?.stealthDisadvantage, false)
  assert.deepEqual(strong.unevaluated.filter((u) => u.id === 'item:test-quiet-mail'), [])
})

test('a change can make an item fit another rule\'s filter', () => {
  const blade = state('item:test-chain-blade', 'Chain Blade', {
    group: ['group:martial-melee-weapon', 'group:sword'],
    weapon: { properties: [], damage: { amount: '1d8', type: 'damage-type:slashing' } },
    values: { lit: 0 },
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'hp.current', atMost: { times: 'hp.max', by: 0.5 } },
      set: { values: { lit: 1 } },
    }],
  })
  const flare = state('state:test-lit-flare', 'Lit Flare', {
    effects: [{
      type: 'change',
      of: { kind: 'item', where: { match: { values: { lit: 1 } } } },
      set: { weapon: { damage: { type: 'damage-type:fire' } } },
    }],
  })
  const cat = withEntity(withEntity(catalog, 'srd24', blade), 'srd24', flare)
  assert.deepEqual(cat.findings.filter((f) => f.id === 'item:test-chain-blade' || f.id === 'state:test-lit-flare'), [])
  const damage = (hpCurrent: number) =>
    workOut(cat, { ...ilsa, hp: { current: hpCurrent }, states: [{ state: 'state:test-lit-flare' }], inventory: [{ item: 'item:test-chain-blade', held: true }] })
      .attacks().find((a) => a.name === 'Chain Blade: Attack')?.damage[0].type
  assert.equal(damage(34), 'damage-type:slashing')
  assert.equal(damage(10), 'damage-type:fire')
})

test('a change can give an item an effect only at times', () => {
  // Rewriting effects to add walk speed while bloodied does not create a cycle with hp.max.
  const rush = state('item:test-blood-boots', 'Blood Boots', {
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'hp.current', atMost: { times: 'hp.max', by: 0.5 } },
      set: { effects: { $append: [{ type: 'change', set: { speeds: { 'movement-mode:walk': { speed: { $add: 10 } } } } }] } },
    }],
  })
  const cat = withEntity(catalog, 'srd24', rush)
  assert.deepEqual(cat.findings.filter((f) => f.id === 'item:test-blood-boots'), [])
  const healthy = workOut(cat, { ...ilsa, hp: { current: 34 }, inventory: [{ item: 'item:test-blood-boots', worn: true }] })
  assert.equal(healthy.read('speeds.movement-mode:walk.speed'), 30)
  const bloodied = workOut(cat, { ...ilsa, hp: { current: 15 }, inventory: [{ item: 'item:test-blood-boots', worn: true }] })
  assert.equal(bloodied.read('speeds.movement-mode:walk.speed'), 40)
  assert.deepEqual(bloodied.unevaluated.filter((u) => u.id === 'item:test-blood-boots'), [])
})

test('a change whose condition only it would meet holds only when the condition is met without it', () => {
  const belt = state('item:test-bootstrap-belt', 'Bootstrap Belt', {
    values: { active: 0 },
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'abilities.ability:str', atLeast: 19 },
      set: {
        values: { active: 1 },
        effects: { $append: [{ type: 'change', set: { abilities: { 'ability:str': { $atLeast: 19 } } } }] },
      },
    }],
  })
  const cat = withEntity(catalog, 'srd24', belt)
  assert.deepEqual(cat.findings.filter((f) => f.id === 'item:test-bootstrap-belt'), [])
  const low = workOut(cat, { ...ilsa, abilities: { ...ilsa.abilities, 'ability:str': 10 }, inventory: [{ item: 'item:test-bootstrap-belt', worn: true }] })
  assert.equal(low.read('abilities.ability:str'), 10)
  assert.equal((low.entity('item:test-bootstrap-belt') as { values?: { active?: number } })?.values?.active, 0)
  assert.deepEqual(low.unevaluated, [])

  const high = workOut(cat, { ...ilsa, abilities: { ...ilsa.abilities, 'ability:str': 20 }, inventory: [{ item: 'item:test-bootstrap-belt', worn: true }] })
  assert.equal(high.read('abilities.ability:str'), 20)
  assert.equal((high.entity('item:test-bootstrap-belt') as { values?: { active?: number } })?.values?.active, 1)
  assert.deepEqual(high.unevaluated, [])
})

test('two changes that would each meet the other\'s condition stay off', () => {
  const gauntletA = state('item:test-gauntlet-a', 'Gauntlet A', {
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'abilities.ability:str', atLeast: 19 },
      set: { effects: { $append: [{ type: 'change', set: { abilities: { 'ability:str': { $atLeast: 19 } } } }] } },
    }],
  })
  const gauntletB = state('item:test-gauntlet-b', 'Gauntlet B', {
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'abilities.ability:str', atLeast: 19 },
      set: { effects: { $append: [{ type: 'change', set: { abilities: { 'ability:str': { $atLeast: 19 } } } }] } },
    }],
  })
  const cat = withEntity(withEntity(catalog, 'srd24', gauntletA), 'srd24', gauntletB)
  assert.deepEqual(cat.findings.filter((f) => f.id === 'item:test-gauntlet-a' || f.id === 'item:test-gauntlet-b'), [])
  const low = workOut(cat, { ...ilsa, abilities: { ...ilsa.abilities, 'ability:str': 10 }, inventory: [{ item: 'item:test-gauntlet-a', worn: true }, { item: 'item:test-gauntlet-b', worn: true }] })
  assert.equal(low.read('abilities.ability:str'), 10)
  assert.deepEqual(low.unevaluated, [])
})

test('a change that still holds once applied stays on, and one that turns itself off is left out without breaking the rest', () => {
  const steadyArmor = state('item:test-steady-armor', 'Steady Armor', {
    group: 'group:heavy-armor',
    armor: { ac: 14 },
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'ac', atMost: 15 },
      set: { armor: { ac: 15 } },
    }],
  })
  const paradoxArmor = state('item:test-paradox-armor', 'Paradox Armor', {
    group: 'group:heavy-armor',
    armor: { ac: 14 },
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'ac', atMost: 15 },
      set: { armor: { ac: 16 } },
    }],
  })
  const cat = withEntity(withEntity(catalog, 'srd24', steadyArmor), 'srd24', paradoxArmor)
  assert.deepEqual(cat.findings.filter((f) => f.id === 'item:test-steady-armor' || f.id === 'item:test-paradox-armor'), [])

  const steady = workOut(cat, { ...ilsa, inventory: [{ item: 'item:test-steady-armor', worn: true }] })
  assert.equal(steady.read('ac'), 15)
  assert.deepEqual(steady.unevaluated, [])

  const paradox = workOut(cat, { ...ilsa, inventory: [{ item: 'item:test-paradox-armor', worn: true }] })
  assert.equal(paradox.read('ac'), undefined)
  assert.ok(paradox.unevaluated.some((u) => u.id === 'item:test-paradox-armor' && /contradicts/i.test(u.message)), JSON.stringify(paradox.unevaluated))
  // Unrelated stats still work out normally.
  assert.equal(paradox.read('hp.max'), 34)
  assert.equal(paradox.read('speeds.movement-mode:walk.speed'), 30)
})

test('a change can turn the speed an effect gives into another kind of speed', () => {
  const cloak = state('item:test-gliding-cloak', 'Gliding Cloak', {
    effects: [
      { key: 'grip', type: 'speed', mode: 'movement-mode:climb', speed: 40 },
      { type: 'change', of: 'this', when: { compare: 'hp.current', atMost: { times: 'hp.max', by: 0.5 } },
        set: { effects: { grip: { mode: { $replace: 'movement-mode:fly' } } } } },
    ],
  })
  const cat = withEntity(catalog, 'srd24', cloak)
  assert.deepEqual(cat.findings.filter((f) => f.id === 'item:test-gliding-cloak'), [])
  const wearing = (current: number) => workOut(cat, { ...ilsa, hp: { current }, inventory: [{ item: 'item:test-gliding-cloak', worn: true }] })
  assert.equal(wearing(34).read('speeds.movement-mode:climb.speed'), 40)
  assert.equal(wearing(34).read('speeds.movement-mode:fly.speed'), undefined)
  assert.equal(wearing(15).read('speeds.movement-mode:fly.speed'), 40)
  assert.equal(wearing(15).read('speeds.movement-mode:climb.speed'), undefined)
})

test('two rules changing the same effect both apply', () => {
  const charm = state('item:test-ward-charm', 'Ward Charm', {
    effects: [{ key: 'ward', type: 'change', set: { speeds: { 'movement-mode:walk': { speed: { $add: 5 } } } } }],
  })
  const raiseAc = state('state:test-charm-ac', 'Charm AC', {
    effects: [{
      type: 'change',
      of: 'item:test-ward-charm',
      set: { effects: { ward: { set: { $replace: { ac: { $add: 1 } } } } } },
    }],
  })
  const gateWard = state('state:test-charm-gate', 'Charm Gate', {
    effects: [{
      type: 'change',
      of: 'item:test-ward-charm',
      set: { effects: { ward: { when: { $replace: { compare: 'hp.current', atMost: { times: 'hp.max', by: 0.5 } } } } } },
    }],
  })
  const cat = withEntity(withEntity(withEntity(catalog, 'srd24', charm), 'srd24', raiseAc), 'srd24', gateWard)
  assert.deepEqual(cat.findings.filter((f) => f.id?.includes('test-ward-charm') || f.id?.includes('test-charm-')), [])
  const states = [{ state: 'state:test-charm-ac' }, { state: 'state:test-charm-gate' }]
  const healthy = workOut(cat, { ...ilsa, hp: { current: 34 }, states, inventory: [{ item: 'item:test-ward-charm', worn: true }] })
  assert.equal(healthy.read('ac'), 12)
  const bloodied = workOut(cat, { ...ilsa, hp: { current: 17 }, states, inventory: [{ item: 'item:test-ward-charm', worn: true }] })
  assert.equal(bloodied.read('ac'), 13)
})

test('a change to an item\'s groups or an activity\'s uses can hold only at times', () => {
  const token = state('item:test-shift-token', 'Shift Token', {
    group: ['group:simple-melee-weapon'],
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'hp.current', atMost: { times: 'hp.max', by: 0.5 } },
      set: { group: { $append: ['group:sword'] } },
    }],
  })
  const swordBonus = state('state:test-sword-bonus', 'Sword Bonus', {
    effects: [{
      type: 'change',
      when: { has: 'group:sword' },
      set: { ac: { $add: 2 } },
    }],
  })
  const spark = state('state:test-spark', 'Spark', {
    activities: [{ key: 'spark-bolt', name: 'Spark Bolt', uses: { max: 1, recover: [{ on: { event: 'event:rest-finished', match: { rest: 'rest:long' } }, amount: 'all' }] } }],
    effects: [{
      type: 'change',
      of: 'this',
      when: { compare: 'hp.current', atMost: { times: 'hp.max', by: 0.5 } },
      set: { activities: { 'spark-bolt': { uses: { max: 3 } } } },
    }],
  })
  const cat = withEntity(withEntity(withEntity(catalog, 'srd24', token), 'srd24', swordBonus), 'srd24', spark)
  assert.deepEqual(cat.findings.filter((f) => f.id?.includes('test-shift-token') || f.id?.includes('test-sword-bonus') || f.id?.includes('test-spark')), [])
  const states = [{ state: 'state:test-sword-bonus' }, { state: 'state:test-spark' }]
  const healthy = workOut(cat, { ...ilsa, hp: { current: 34 }, states, inventory: [{ item: 'item:test-shift-token', held: true }] })
  assert.equal(healthy.read('ac'), 12)
  assert.equal(healthy.read('pools.spark-bolt.max'), 1)
  const bloodied = workOut(cat, { ...ilsa, hp: { current: 15 }, states, inventory: [{ item: 'item:test-shift-token', held: true }] })
  assert.equal(bloodied.read('ac'), 14)
  assert.equal(bloodied.read('pools.spark-bolt.max'), 3)
})
