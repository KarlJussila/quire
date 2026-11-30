import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { load as loadDirs } from '../src/files.ts'
import { workOut, happen, use, applyOutcome, withEntity, type Character } from '../src/index.ts'
import { bundleDir } from '../scripts/bundles.ts'

// Play changes a saved character as the rules' data says: a rest's recoveries and its triggered rules.
const ilsa = JSON.parse(readFileSync(new URL('./characters/ilsa.json', import.meta.url), 'utf8')) as Character
const state = (id: string, name: string, extra: object) => ({ id, name, source: { book: 'srd24' }, ...extra })
let catalog = loadDirs((ilsa.bundles as string[]).map(bundleDir))
// A state that lowers the hit point maximum, and one like it that only its own ending ends.
catalog = withEntity(catalog, 'srd24', state('state:wasting', 'Wasting', { effects: [{ type: 'change', set: { hp: { max: { $subtract: 5 } } } }] }))
catalog = withEntity(catalog, 'srd24', state('state:withering', 'Withering', { persists: true, effects: [{ type: 'change', set: { hp: { max: { $subtract: 2 } } } }] }))

const worn: Character = { ...ilsa, hp: { current: 3 }, spent: { 'second-wind': 2, 'spell-slot-1': 3, 'hit-dice-d6': 3, 'misty-step': 1 },
  states: [{ state: 'condition:exhaustion@2024', level: 2 }, { state: 'state:wasting' }, { state: 'state:withering' }] }
const pool = (c: Character, key: string) => workOut(catalog, c).pools().find((p) => p.key === key)?.current

test('a short rest recovers what recovers on one and offers its Hit Dice', () => {
  const rest = use(catalog, worn, { from: 'rule:short-rest@2024', activity: 'take' })
  assert.equal(pool(rest.character, 'second-wind'), 1)
  assert.equal(pool(rest.character, 'spell-slot-1'), 1)
  assert.deepEqual(rest.offered.map((o) => o.activity), ['spend-hit-die'])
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
  assert.equal(c.spent, undefined)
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
