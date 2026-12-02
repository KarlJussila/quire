import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from '@quire/engine/files'
import { workOut, newCharacter, setOrigin, addLevel, levelHp, answer, type Character } from '@quire/engine'
import { bundleDir } from '../../engine/scripts/bundles.ts'
import { sheetOf } from '../src/sheet.ts'
import { choicesOf, toggleSource, type Source } from '../src/choices.ts'

// The Choices tab arranges the choices the engine reports, under where each was gained.
const catalog = load(['core', 'srd24'].map(bundleDir))
const view = (c: Character) => { const out = workOut(catalog, c); return choicesOf(catalog, c, out, sheetOf(catalog, c, out)) }

test('a new character has a species, a background, and a class to choose', () => {
  const v = view(newCharacter(catalog, 'Test', ['core', 'srd24']))
  assert.equal(v.species.status, '1 to choose')
  assert.equal(v.background.status, '1 to choose')
  assert.ok(v.addable.some((x) => x.name === 'Wizard'))
  assert.deepEqual(v.scores.rows.map((r) => r.base), [10, 10, 10, 10, 10, 10])
  assert.equal(v.classes.length, 0)
})

test('a pick saved with its edition is the option offered without one', () => {
  let c = setOrigin(newCharacter(catalog, 'Test', ['core', 'srd24']), 'species', 'species:dragonborn')
  const ancestry = workOut(catalog, c).choices().find((ch) => ch.key === 'ancestry')!
  const red = ancestry.options.find((o) => o.name === 'Red')!
  c = answer(c, ancestry, `${red.id}@2024`)
  const v = view(c)
  const row = [...v.choiceOf].find(([, ch]) => ch.key === 'ancestry')![0]
  assert.deepEqual([...v.picksOf.get(row)!], [[red.id, 1]])
})

test('a class level carries its die, and spells to prepare go with the other spell choices', () => {
  const blank = newCharacter(catalog, 'Test', ['core', 'srd24'])
  const v = view(addLevel(blank, 'class:wizard', levelHp(catalog, blank, 'class:wizard')))
  assert.equal(v.classes[0].levels[0].die, 'd6')
  assert.equal(v.classes[0].levels[0].hp, 6)
  assert.ok(v.spells.some((ch) => ch.name === 'Prepared Wizard Spells'))
  assert.ok(!v.classes[0].levels[0].choices.some((ch) => ch.name === 'Prepared Wizard Spells'))
})

test('a source turned on brings what it needs, and one turned off takes what needs it', () => {
  const all: Source[] = [{ id: 'core', name: 'Core', kind: 'official', requires: [] }, { id: 'base', name: 'Base', kind: 'official', requires: ['core'] },
    { id: 'more', name: 'More', kind: 'official', requires: ['core', 'base'] }, { id: 'brew', name: 'Brew', kind: 'homebrew', requires: ['core'] }]
  assert.deepEqual(toggleSource(all, ['core'], 'more'), ['core', 'base', 'more'])
  assert.deepEqual(toggleSource(all, ['core', 'base', 'more', 'brew'], 'base'), ['core', 'brew'])
  assert.deepEqual(toggleSource(all, ['core', 'brew'], 'brew'), ['core'])
})
