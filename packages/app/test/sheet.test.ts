import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { load } from '@quire/engine/files'
import { workOut, type Character } from '@quire/engine'
import { bundleDir } from '../../engine/scripts/bundles.ts'
import { sheetOf, itemsToAdd } from '../src/sheet.ts'

// The sheet shows what the engine works out, under the content's own names.
const character = JSON.parse(readFileSync(new URL('../../engine/test/characters/sorcerer-17.json', import.meta.url), 'utf8')) as Character
const catalog = load((character.bundles as string[]).map(bundleDir))
const sheet = sheetOf(catalog, character, workOut(catalog, character))

test('the sheet carries the engine\'s numbers', () => {
  assert.equal(sheet.hp.max, 138)
  assert.equal(sheet.ac, 17)
  assert.deepEqual(sheet.abilities.map((a) => a.abbr), ['Str', 'Dex', 'Con', 'Int', 'Wis', 'Cha'])
  assert.equal(sheet.abilities.find((a) => a.abbr === 'Cha')?.save.total, 11)
  assert.equal(sheet.skills.find((s) => s.name === 'Deception')?.roll.total, 11)
})

test('slots sit with their spell levels, and spells are not actions', () => {
  assert.deepEqual(sheet.slots.map((s) => [s.level, s.pool.max]), [[1, 4], [2, 3], [3, 3], [4, 3], [5, 2], [6, 1], [7, 1], [8, 1], [9, 1]])
  assert.ok(sheet.turn.every((t) => t.activities.every((a) => !a.id.startsWith('spell:'))))
  assert.ok(sheet.spells.some((s) => s.name === 'Fireball' && s.level === 3 && s.dc?.dc === 19))
})

test('pools that start empty are empty until play fills them', () => {
  const pool = (name: string) => sheet.pools.find((p) => p.name === name)
  assert.deepEqual([pool('Death Save Failures')?.current, pool('Hit Dice')?.current, pool('Hit Dice')?.die], [0, 17, 'd6'])
})

test('the turn\'s pools come from the rules, named from their keys', () => {
  assert.deepEqual(sheet.turn.map((t) => t.name), ['Action', 'Bonus Action', 'Reaction', 'Movement'])
})

test('items to add are one of each, filed under their broadest group, with older editions marked', () => {
  const both = load(['core', 'srd24', 'srd'].map(bundleDir))
  const items = itemsToAdd(both)
  const named = (n: string) => items.filter((i) => i.name === n)
  assert.equal(named('Longsword').length, 1)
  assert.equal(named('Longsword')[0].kind, 'Weapon')
  assert.equal(named('Longsword')[0].legacy, false)
  assert.equal(named('Rope, Hempen (50 feet)')[0].legacy, true)
  assert.equal(itemsToAdd(load(['core', 'srd'].map(bundleDir))).some((i) => i.legacy), false)
})
