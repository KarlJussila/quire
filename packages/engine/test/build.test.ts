import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { load as loadDirs } from '../src/files.ts'
import { workOut, addLevel, levelHp, newCharacter, setOrigin, addItem, answer, changeItem, readCharacter, removeLevel, scoreMethods, rollScore, scoreCost, withEntity, resolve, type Character, type Entity } from '../src/index.ts'
import { bundleDir } from '../scripts/bundles.ts'
import { build } from '../scripts/build.ts'

// The choices the engine offers, the edits that answer them, and a character built from nothing with only those.
const load = (codes: string[]) => loadDirs(codes.map(bundleDir))
const ilsa = JSON.parse(readFileSync(new URL('./characters/ilsa.json', import.meta.url), 'utf8')) as Character
const catalog = load(ilsa.bundles as string[])
const choice = (c: Character, key: string) => workOut(catalog, c).choices().find((x) => x.key === key)!

test('a choice says who offers it, where its answer goes, how many to pick, its options, and what is wrong', () => {
  const skills = choice(ilsa, 'skills')
  assert.equal(skills.id, 'feature:wizard/proficiencies@2024')
  assert.deepEqual(skills.at, { place: ['classes', 'class:wizard@2024', 0], holder: 'feature:wizard/proficiencies@2024' })
  assert.deepEqual(skills.count, { atLeast: 2, atMost: 2 })
  assert.ok(skills.options.some((o) => o.id === 'skill:arcana' && o.ok))
  assert.deepEqual(skills.problems, [])
  // Expertise only in a skill the character is proficient in: the others are offered, and can't be picked.
  const scholar = choice(ilsa, 'scholar-skill')
  assert.ok(scholar.options.some((o) => o.id === 'skill:medicine' && !o.ok))
  assert.ok(scholar.options.some((o) => o.id === 'skill:arcana' && o.ok))
  // A background's increases: three in all, at most two to one score.
  const scores = choice(ilsa, 'ability-scores')
  assert.deepEqual([scores.count, scores.each], [{ atLeast: 3, atMost: 3 }, 2])
})

test('answering a choice writes the pick where it goes; a wrong pick, or none, is a problem of the choice', () => {
  const skills = choice(ilsa, 'skills')
  const none = answer(ilsa, skills, undefined)
  assert.deepEqual(choice(none, 'skills').problems, ['"Skill Proficiencies" isn\'t answered'])
  const wrong = answer(ilsa, skills, ['skill:arcana', 'skill:athletics'])
  assert.deepEqual(choice(wrong, 'skills').problems, ['"Skill Proficiencies": skill:athletics isn\'t one of its options'])
  const right = answer(ilsa, skills, ['skill:arcana', 'skill:history'])
  assert.deepEqual((right.classes['class:wizard@2024'][0].chosen as Record<string, unknown>)['feature:wizard/proficiencies@2024'],
    { skills: ['skill:arcana', 'skill:history'] })
  assert.deepEqual(choice(right, 'skills').problems, [])
  // The character given is left as it was.
  assert.notEqual(ilsa, right)
  assert.deepEqual(choice(ilsa, 'skills').picked, skills.picked)
})

test('a pick replaced takes its own picks with it', () => {
  const feat = choice(ilsa, 'feat')
  assert.equal(feat.picked, 'feat:ability-score-improvement@2024')
  const alert = answer(ilsa, feat, 'feat:alert@2024')
  const chosen = alert.classes['class:wizard@2024'][3].chosen as Record<string, unknown>
  assert.deepEqual(Object.keys(chosen), ['feature:wizard/ability-score-improvement@2024'])
  assert.deepEqual(workOut(catalog, alert).picks, [])
})

test('a feat is picked once, unless it can be taken more than once', () => {
  const feat = choice(ilsa, 'feat')
  // Ilsa has Archery from her Fighting Style, and Magic Initiate from her background, which can be taken again.
  assert.equal(feat.options.find((o) => o.id === 'feat:archery')?.ok, false)
  assert.equal(feat.options.find((o) => o.id === 'feat:magic-initiate')?.ok, true)
  const twice = answer(ilsa, feat, 'feat:archery@2024')
  assert.ok(workOut(catalog, twice).picks.some((p) => p.message === "is picked again, and isn't one that can be taken more than once"))
})

test('a repeatable option picked twice in one choice asks its own choice twice', () => {
  const src = { book: 'srd24' }
  let cat = withEntity(catalog, 'srd24', { id: 'feature:workshop/copy', name: 'Copy', source: src, group: 'group:workshop-knack', repeatable: true,
    effects: [{ type: 'record', pick: { choose: { key: 'item', name: 'Copied Item', from: ['item:rope', 'item:lamp', 'item:mirror'] } } }] } as Entity)
  cat = withEntity(cat, 'srd24', { id: 'feature:workshop/mend', name: 'Mend', source: src, group: 'group:workshop-knack' } as Entity)
  cat = withEntity(cat, 'srd24', { id: 'state:workshop', name: 'Workshop', source: src, persists: true,
    features: [{ choose: { key: 'knacks', name: 'Knacks', count: 3, from: ['group:workshop-knack'] } }] } as Entity)
  const knacks = { 'feature:workshop/copy': 2, 'feature:workshop/mend': 1 }
  const c: Character = { ...ilsa, states: [{ state: 'state:workshop', chosen: { 'state:workshop': { knacks } } }] }
  const out = workOut(cat, c)
  const offered = out.choices().find((x) => x.key === 'knacks')!
  assert.deepEqual(offered.options.map((o) => [o.id, o.repeatable]), [['feature:workshop/copy', true], ['feature:workshop/mend', undefined]])
  assert.deepEqual(out.choices().find((x) => x.key === 'item')!.count, { atLeast: 2, atMost: 2 })
  assert.equal(out.picks.some((p) => p.message.includes('Knacks')), false)
  const copied = answer(c, out.choices().find((x) => x.key === 'item')!, ['item:rope', 'item:lamp'])
  assert.deepEqual(workOut(cat, copied).picks.filter((p) => p.id.startsWith('feature:workshop') || p.id === 'state:workshop'), [])
})

test('the spells a Wizard\'s levels add are a choice kept in the spellbook', () => {
  const book = choice(ilsa, 'new-spells')
  const index = (ilsa.inventory as { item: string }[]).findIndex((i) => i.item.startsWith('item:spellbook'))
  assert.deepEqual(book.at, { place: ['inventory', index], pool: 'spellbook' })
  // Six at the first Wizard level, and two at each after: four levels.
  assert.deepEqual(book.count, { atLeast: 12 })
  const short = answer(ilsa, book, (book.picked as string[]).slice(0, 10))
  assert.deepEqual(choice(short, 'new-spells').problems, ['"Spells to Add": the spellbook holds 10, and the levels gave 12'])
  // A fifth level asks for two more.
  assert.deepEqual(choice(addLevel(ilsa, 'class:wizard@2024', 4), 'new-spells').count, { atLeast: 14 })
  // Without the book, the choice names the item it needs, and has nowhere to be answered.
  const bookless = changeItem(ilsa, index, undefined)
  const needs = choice(bookless, 'new-spells')
  assert.equal(needs.at, undefined)
  assert.equal(needs.needs, 'item:spellbook')
  assert.throws(() => answer(bookless, needs, []), /isn't carried|doesn't carry/)
  assert.ok(choice(addItem(bookless, { item: 'item:spellbook@2024' }), 'new-spells').at)
})

test('a level added and removed', () => {
  const blank: Character = { ...structuredClone(ilsa), classes: {} }
  delete blank.firstClass
  const one = addLevel(blank, 'class:fighter@2024', 10)
  assert.equal(one.firstClass, 'class:fighter@2024')
  assert.equal(addLevel(one, 'class:wizard@2024', 4).firstClass, 'class:fighter@2024')
  const none = removeLevel(one, 'class:fighter@2024')
  assert.deepEqual([none.classes, none.firstClass], [{}, undefined])
  assert.throws(() => removeLevel(none, 'class:fighter@2024'))
})

// A script that knows nothing of the content builds each class to level 20, reading the choices and writing picks.
for (const [code, tag] of [['srd', ''], ['srd24', '@2024']]) {
  test(`every ${code} class is built from nothing to level 20 with every choice answered`, () => {
    const bundles = ['core', code]
    const srd = load(bundles)
    const classes = [...srd.entries.values()].map((e) => e.entity.id).filter((id) => /^class:[^/]+$/.test(id))
    assert.equal(classes.length, 12)
    for (const cls of classes) {
      const { out, stuck } = build(srd, bundles, `species:human${tag}`, `background:acolyte${tag}`, cls, 20)
      assert.deepEqual([cls, stuck.map((c) => c.name), out.picks], [cls, [], []])
      assert.equal(out.read(`levels.${cls}`), 20)
    }
  })
}

test('a saved character is checked when read, with each problem\'s place in the document and in words', () => {
  assert.deepEqual(readCharacter(catalog, ilsa), { character: ilsa, problems: [] })
  const read = (change: (c: any) => void) => { const c = structuredClone(ilsa); change(c); return readCharacter(catalog, c) }
  // One that fails its schema isn't a character the engine can work out.
  const typo = read((c) => { c.classes['class:wizard@2024'][1].hp = '6' })
  assert.deepEqual(typo, { problems: [{ path: '/classes/class:wizard@2024/1/hp', where: 'Wizard level 2, hp', message: '"6" is text; write the number 6 without quotes' }] })
  assert.deepEqual(read((c) => { c.species.species = 'Elf' }).problems.map((p) => p.message),
    ['"Elf" isn\'t an id of kind species, written "species:" and a lowercase key'])
  // What it names has to be in the loaded content, and agree with it.
  assert.deepEqual(read((c) => { c.inventory[3].pools.spellbook.stored.push('spell:nowhere') }).problems.map((p) => [p.path, p.message]),
    [['/inventory/3/pools/spellbook/stored/14', 'spell:nowhere isn\'t in the loaded bundles']])
  assert.deepEqual(read((c) => { c.classes['class:wizard@2024'][1].hp = 9 }).problems.map((p) => p.message), ['9 is more than a d6 Hit Die gives'])
  assert.deepEqual(read((c) => { delete c.abilities['ability:str'] }).problems.map((p) => p.message), ['has no score for Strength'])
  assert.deepEqual(read((c) => { delete c.firstClass }).problems.map((p) => p.message),
    ["has levels in several classes, and doesn't say which it took first (firstClass)"])
  assert.deepEqual(read((c) => { c.bundles.push('elsewhere') }).problems.map((p) => p.where), ['the character, bundles 3'])
  // One saved by a newer Quire isn't read as if it were this one's.
  assert.deepEqual(read((c) => { c.format = 99 }).problems.map((p) => p.message), ['is 99, from a newer Quire than this one, which reads up to 2'])
  // One saved in format 1 kept spent counts, what an item held, and an `attuned` mark apart; format 2 keeps each pool's
  // state in one place, and the items attuned in the attunement pool.
  const old = read((c) => {
    c.format = 1
    c.spent = { 'spell-slot-1': 2 }
    c.inventory[3].holds = { spellbook: c.inventory[3].pools.spellbook.stored }
    delete c.inventory[3].pools
    c.inventory.push({ item: 'item:wand-of-magic-missiles@2024', attuned: true, spent: { charges: 3 } })
  })
  assert.equal(old.upgradedFrom, 1)
  assert.deepEqual(old.problems, [])
  const up = old.character!
  assert.deepEqual(up.pools, { 'spell-slot-1': { spent: 2 }, attunement: { stored: ['item:wand-of-magic-missiles@2024'] } })
  assert.equal((up.inventory as Record<string, unknown>[]).at(-1)!.attuned, undefined)
  assert.deepEqual((up.inventory as Record<string, unknown>[]).at(-1)!.pools, { charges: { spent: 3 } })
  assert.equal(((up.inventory as Record<string, any>[])[3].pools.spellbook.stored as unknown[]).length, 14)
  // A pick is placed by the entity offering it, whose id is escaped in the path.
  const pick = read((c) => { c.classes['class:wizard@2024'][0].chosen['feature:wizard/spellcasting@2024'] = {} }).problems[0]
  assert.deepEqual(pick, { path: '/classes/class:wizard@2024/0/chosen/feature:wizard~1spellcasting@2024', where: 'Wizard level 1, Spellcasting',
    message: 'is empty, and should be left out' })
})

test('the methods for making ability scores come from the rules, and a character made by one is checked against it', () => {
  const methods = scoreMethods(catalog, ilsa)
  assert.deepEqual(methods.map((m) => m.name), ['Standard Array', 'Random Generation', 'Point Cost'])
  const [array, random, points] = methods
  // Four d6, keeping the highest three.
  const faces = [1, 6, 4, 5]
  assert.equal(rollScore(random, () => faces.shift()!), 15)
  assert.deepEqual(scoreCost(points, [15, 14, 13, 12, 10, 8]), { spent: 27, unbought: [] })
  const read = (method: string, scores: number[]) => {
    const c = structuredClone(ilsa)
    c.scoreMethod = method
    Object.keys(c.abilities).forEach((id, i) => { c.abilities[id] = scores[i] })
    return readCharacter(catalog, c).problems.map((p) => `${p.where}: ${p.message}`)
  }
  assert.deepEqual(read(array.key, [8, 15, 14, 13, 10, 12]), [])
  assert.deepEqual(read(array.key, [8, 15, 14, 15, 10, 12]), ["the character, abilities: are 15, 15, 14, 12, 10, 8, not Standard Array's 15, 14, 13, 12, 10, 8"])
  assert.deepEqual(read(points.key, [8, 15, 15, 13, 10, 8]), [])
  assert.deepEqual(read(points.key, [8, 15, 15, 15, 10, 8]), ["the character, abilities: cost 29 points, 2 more than Point Cost's 27"])
  assert.deepEqual(read(points.key, [16, 8, 8, 8, 8, 8]), ["the character, abilities: 16 can't be bought with Point Cost, which buys 8 to 15"])
  // Rolled scores are the dice's, and set by hand they are whatever the table agreed.
  assert.deepEqual(read(random.key, [18, 3, 3, 3, 3, 3]), [])
  assert.deepEqual(read('arrays', [8, 8, 8, 8, 8, 8]), ['the character, scoreMethod: no loaded rule gives the method "arrays"'])
})

test('starting equipment is a choice of the first class and the background, with the picks inside the option taken', () => {
  const { character: cleric } = build(catalog, ['core', 'srd24'], 'species:human@2024', 'background:acolyte@2024', 'class:cleric@2024', 1)
  const offered = (c: Character, key: string, from: string) => workOut(catalog, c).choices().find((x) => x.key === key && x.id === from)!
  const kit = offered(cleric, 'equipment', 'class:cleric@2024')
  assert.deepEqual([kit.optional, kit.options.map((o) => o.name), kit.at], [true, ['A', 'B'], { place: ['classes', 'class:cleric@2024', 0], holder: 'class:cleric@2024' }])
  assert.deepEqual(workOut(catalog, cleric).equipment(), [])
  // A's Holy Symbol is a pick of its own, asked only once A is taken.
  assert.equal(offered(cleric, 'holy-symbol', 'class:cleric@2024'), undefined)
  let c = answer(cleric, kit, 'A')
  const symbol = offered(c, 'holy-symbol', 'class:cleric@2024')
  assert.deepEqual(symbol.options.map((o) => o.name), ['Amulet', 'Emblem', 'Reliquary'])
  assert.deepEqual(workOut(catalog, c).equipment(), [])
  c = answer(c, symbol, 'item:emblem')
  c = answer(c, offered(c, 'equipment', 'background:acolyte@2024'), 'B')
  assert.deepEqual(workOut(catalog, c).equipment(), [
    { id: 'background:acolyte@2024', items: [], currency: { 'currency:gp': 50 } },
    { id: 'class:cleric@2024', currency: { 'currency:gp': 7 }, items: [
      { item: 'item:chain-shirt', quantity: 1 }, { item: 'item:shield', quantity: 1 }, { item: 'item:mace', quantity: 1 },
      { item: 'item:emblem', quantity: 1 }, { item: 'item:priests-pack', quantity: 1 }] },
  ])
  // The Monk's tool is the one picked for its proficiency.
  const { character: monk } = build(catalog, ['core', 'srd24'], 'species:human@2024', 'background:acolyte@2024', 'class:monk@2024', 1)
  const tool = workOut(catalog, monk).gained.find((g) => g.id === 'feature:monk/proficiencies@2024')!.picks.tools
  const taken = answer(monk, offered(monk, 'equipment', 'class:monk@2024'), 'A')
  assert.ok(workOut(catalog, taken).equipment()[0].items.some((i) => 'item' in i && i.item === tool))
})

test('a new level\'s hit points: the Hit Die\'s most at first level, then its fixed value or a roll', () => {
  const none = { ...structuredClone(ilsa), classes: {} }
  assert.equal(levelHp(catalog, none, 'class:wizard@2024'), 6)
  assert.equal(levelHp(catalog, ilsa, 'class:fighter@2024'), 6)
  assert.equal(levelHp(catalog, ilsa, 'class:wizard@2024', (dice) => (assert.equal(dice, '1d6'), 3)), 3)
})

test('a new character reads with no problems, and a new species or background drops the old one\'s picks', () => {
  const fresh = newCharacter(catalog, 'New', ilsa.bundles as string[])
  assert.deepEqual(readCharacter(catalog, fresh).problems, [])
  assert.equal(Object.keys(fresh.abilities).length, 6)
  const sage = ilsa.background as { background: string; chosen?: unknown }
  assert.ok(sage.chosen)
  assert.deepEqual(setOrigin(ilsa, 'background', sage.background).background, ilsa.background)
  assert.deepEqual(setOrigin(ilsa, 'background', 'background:acolyte@2024').background, { background: 'background:acolyte@2024' })
  assert.equal(setOrigin(ilsa, 'species', undefined).species, undefined)
})

test('carrying a thing is not having it: a carried longbow can still be picked for Weapon Mastery', () => {
  const srd = load(['core', 'srd24'])
  const blank = newCharacter(srd, 'Test', ['core', 'srd24'])
  const c = addItem(addLevel(blank, 'class:ranger', levelHp(srd, blank, 'class:ranger')), { item: 'item:longbow' })
  const mastery = workOut(srd, c).choices().find((x) => x.key === 'mastery')!
  assert.ok(mastery.options.some((o) => o.id === 'item:longbow' && o.ok))
})

test('a new class is open when its multiclass requirement and every current class\'s are met', () => {
  const srd = load(['core', 'srd24'])
  const blank = newCharacter(srd, 'Test', ['core', 'srd24'])
  const wizard = addLevel(blank, 'class:wizard', levelHp(srd, blank, 'class:wizard'))
  assert.ok(workOut(srd, blank).canAddLevel('class:fighter'))
  assert.ok(!workOut(srd, wizard).canAddLevel('class:fighter'))
  const sharp = { ...wizard, abilities: { ...wizard.abilities, 'ability:int': 13, 'ability:str': 13 } } as Character
  assert.ok(workOut(srd, sharp).canAddLevel('class:fighter'))
  assert.ok(!workOut(srd, sharp).canAddLevel('class:monk'))
})

test('a choice whose options depend on another pick comes after it, and before that pick lists what the rest of its filter allows', () => {
  const srd = load(['core', 'srd24'])
  let c = setOrigin(newCharacter(srd, 'Test', ['core', 'srd24']), 'species', 'species:human@2024')
  c = answer(c, workOut(srd, c).choices().find((x) => x.options.some((o) => o.id === 'feat:magic-initiate'))!, 'feat:magic-initiate')
  const keys = workOut(srd, c).choices().map((x) => x.key)
  assert.ok(keys.indexOf('class') < keys.indexOf('cantrips'))
  const cantrips = workOut(srd, c).choices().find((x) => x.key === 'cantrips')!
  assert.ok(cantrips.options.length > 0 && cantrips.options.every((o) => (srd.entries.get(o.id!)?.entity.level ?? 0) === 0))
})

test('a prerequisite can ask for something that fits a filter: a Warlock cantrip that deals damage', () => {
  const srd = load(['core', 'srd24'])
  const blank = newCharacter(srd, 'Test', ['core', 'srd24'])
  let c = addLevel(blank, 'class:warlock', levelHp(srd, blank, 'class:warlock'))
  c = addLevel(c, 'class:warlock', 5)
  const spear = (cantrips: string[]) => {
    const x = answer(c, workOut(srd, c).choices().find((ch) => ch.key === 'cantrips' && ch.id.includes('warlock'))!, cantrips)
    return workOut(srd, x).choices().find((ch) => ch.options.some((o) => o.id === 'feature:warlock/eldritch-spear'))!.options.find((o) => o.id === 'feature:warlock/eldritch-spear')!.ok
  }
  assert.equal(spear(['spell:mage-hand', 'spell:prestidigitation']), false)
  assert.equal(spear(['spell:eldritch-blast', 'spell:mage-hand']), true)
})

test('items keep their inventory entry\'s place, and a thing carried by its name alone is listed', () => {
  let c = addItem(structuredClone(ilsa), { item: 'item:no-such-thing' })
  c = addItem(c, { name: 'Letter from a dead colleague' })
  c = addItem(c, { item: 'item:dagger' })
  const items = workOut(catalog, c).items()
  const at = (c.inventory as { item?: string }[]).length
  assert.match(items.find((i) => i.index === at - 1)?.id ?? '', /^item:dagger/)
  assert.deepEqual(items.find((i) => i.name === 'Letter from a dead colleague'), { index: at - 2, name: 'Letter from a dead colleague', carried: { name: 'Letter from a dead colleague' }, pools: {} })
  assert.ok(!items.some((i) => i.index === at - 3))
  assert.deepEqual(readCharacter(catalog, addItem(structuredClone(ilsa), {} as { name: string })).problems.map((p) => p.message).filter((m) => m.includes('names no item')).length, 1)
})

test("a class's spell list is the one its own edition's spells give, and the edition in use stands in for each", () => {
  // A 2014 class whose list the 2014 Glow is on; the 2024 Glow, which doesn't name it, replaces that Glow.
  let cat = loadDirs([bundleDir('core'), ...['ed14', 'ed24'].map((b) => new URL(`./fixtures/bundles/${b}`, import.meta.url).pathname)])
  const add = (b: string, e: object) => { cat = withEntity(cat, b, { source: { book: b }, ...e } as Entity) }
  const glow = { name: 'Glow', level: 0, school: 'spell-school:evocation', components: { verbal: true } }
  add('ed14', { id: 'class:tinker', name: 'Tinker', hitDie: 'hit-die:d8', levels: { 1: ['feature:tinkering'] } })
  add('ed14', { id: 'feature:tinkering', name: 'Tinkering', effects: [{ type: 'spell-access', how: 'known',
    spells: [{ choose: { key: 'tinker-spell', name: 'Tinker Spell', from: [{ kind: 'spell', where: { match: { lists: 'class:tinker' } } }] } }] }] })
  add('ed14', { id: 'spell:glow', ...glow, lists: ['class:tinker'] })
  add('ed24', { id: 'spell:glow@2024', ...glow, lists: [] })
  const c = addLevel(newCharacter(cat, 'Tinker', ['core', 'ed14', 'ed24']), 'class:tinker', 8)
  // Preferring neither edition, both Glows are offered, the 2014 one pinned to its edition.
  assert.deepEqual(workOut(cat, c).choices().find((x) => x.key === 'tinker-spell')!.options.map((o) => o.id).sort(), ['spell:glow', 'spell:glow@2014'])
  const both = workOut(cat, c).choices().find((x) => x.key === 'tinker-spell')!
  assert.ok(workOut(cat, answer(c, both, 'spell:glow@2014')).spells().some((s) => resolve(cat, s.spell)?.entity.id === 'spell:glow'))
  const one = { ...c, prefer: '2024' }
  const pick = workOut(cat, one).choices().find((x) => x.key === 'tinker-spell')!
  assert.deepEqual(pick.options.map((o) => o.id), ['spell:glow'])
  assert.ok(workOut(cat, answer(one, pick, 'spell:glow')).spells().some((s) => resolve(cat, s.spell)?.entity.id === 'spell:glow@2024'))
})

test('a pick stands as the character stood at its class level, so a later level of that class giving the same thing leaves it valid', () => {
  let cat = loadDirs([bundleDir('core'), new URL('./fixtures/bundles/ed14', import.meta.url).pathname])
  const add = (e: object) => { cat = withEntity(cat, 'ed14', { source: { book: 'ed14' }, ...e } as Entity) }
  add({ id: 'class:tinker', name: 'Tinker', hitDie: 'hit-die:d8', levels: { 1: ['feature:knack'], 2: ['feature:keen'] } })
  add({ id: 'feature:knack', name: 'Knack', effects: [{ type: 'proficiency', in: [{ choose: { key: 'skill', name: 'Knack Skill',
    from: ['skill:perception', 'skill:stealth'], where: { not: { proficient: 'candidate' } } } }] }] })
  add({ id: 'feature:keen', name: 'Keen', effects: [{ type: 'proficiency', in: ['skill:perception'] }] })
  let c = addLevel(newCharacter(cat, 'Tinker', ['core', 'ed14']), 'class:tinker', 8)
  c = answer(c, workOut(cat, c).choices().find((x) => x.key === 'skill')!, 'skill:perception')
  const knack = workOut(cat, addLevel(c, 'class:tinker', 5)).choices().find((x) => x.key === 'skill')!
  assert.deepEqual(knack.problems, [])
  assert.deepEqual(knack.options.map((o) => [o.id, o.ok]), [['skill:perception', true], ['skill:stealth', true]])
})

test('expertise in a skill you are proficient in can go to the skill the same feature gives', () => {
  let cat = loadDirs([bundleDir('core'), new URL('./fixtures/bundles/ed14', import.meta.url).pathname])
  const add = (e: object) => { cat = withEntity(cat, 'ed14', { source: { book: 'ed14' }, ...e } as Entity) }
  add({ id: 'class:tinker', name: 'Tinker', hitDie: 'hit-die:d8', levels: { 1: ['feature:prodigious'] } })
  add({ id: 'feature:prodigious', name: 'Prodigious', effects: [
    { type: 'proficiency', in: [{ choose: { key: 'skill', name: 'Skill', from: ['skill:perception', 'skill:stealth'] } }] },
    { type: 'proficiency', level: 'expertise', in: [{ choose: { key: 'expertise', name: 'Expertise', from: [{ kind: 'skill', where: { all: [
      { proficient: 'candidate' }, { not: { proficient: 'candidate', level: 'expertise' } }] } }] } }] }] })
  let c = addLevel(newCharacter(cat, 'Tinker', ['core', 'ed14']), 'class:tinker', 8)
  c = answer(c, workOut(cat, c).choices().find((x) => x.key === 'skill')!, 'skill:stealth')
  assert.deepEqual(workOut(cat, c).choices().find((x) => x.key === 'expertise')!.options.map((o) => o.id), ['skill:stealth'])
  c = answer(c, workOut(cat, c).choices().find((x) => x.key === 'expertise')!, 'skill:stealth')
  const out = workOut(cat, c)
  assert.deepEqual(out.picks, [])
  assert.equal(out.read('proficiencies.skill:stealth'), 2)
})

test('a lasting state gives its features and asks its choices, answered at the state', () => {
  let cat = loadDirs([bundleDir('core'), new URL('./fixtures/bundles/ed14', import.meta.url).pathname])
  const add = (e: object) => { cat = withEntity(cat, 'ed14', { source: { book: 'ed14' }, ...e } as Entity) }
  add({ id: 'class:tinker', name: 'Tinker', hitDie: 'hit-die:d8', levels: { 1: [] } })
  add({ id: 'state:charm/lucky-coin', name: 'Lucky Coin', isA: 'state:charm', persists: true, features: ['feature:lucky-coin/knack', { choose: {
    key: 'trick', name: 'Trick', from: ['feature:lucky-coin/flip', 'feature:lucky-coin/palm'] } }] })
  for (const k of ['knack', 'flip', 'palm']) add({ id: `feature:lucky-coin/${k}`, name: k })
  let c: Character = { ...addLevel(newCharacter(cat, 'Tinker', ['core', 'ed14']), 'class:tinker', 8), states: [{ state: 'state:charm/lucky-coin' }] }
  const trick = workOut(cat, c).choices().find((x) => x.key === 'trick')!
  assert.deepEqual(trick.at, { place: ['states', 0], holder: 'state:charm/lucky-coin' })
  c = answer(c, trick, 'feature:lucky-coin/palm')
  const ids = workOut(cat, c).gained.map((g) => g.id)
  for (const id of ['state:charm/lucky-coin', 'state:charm', 'feature:lucky-coin/knack', 'feature:lucky-coin/palm']) assert.ok(ids.includes(id), id)
  assert.ok(!ids.includes('feature:lucky-coin/flip'))
})
