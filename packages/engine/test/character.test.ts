import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { load as loadDirs } from '../src/files.ts'
import { workOut, withEntity, type Character, type Entity } from '../src/index.ts'
import { bundleDir } from '../scripts/bundles.ts'

// Each character here is checked by hand against the SRD; the numbers are the sheet's.
const load = (codes: string[]) => loadDirs(codes.map(bundleDir))
const character = (name: string) => JSON.parse(readFileSync(new URL(`./characters/${name}.json`, import.meta.url), 'utf8')) as Character

const ilsa = character('ilsa')
const out = workOut(load(ilsa.bundles as string[]), ilsa)

test('levels are counted per class and in all', () => {
  assert.equal(out.read('levels.class:wizard'), 4)
  assert.equal(out.read('levels.class:fighter@2024'), 1)
  assert.equal(out.read('levels.total'), 5)
})

test('features come from the species, background, classes, and picks', () => {
  const from = (id: string) => out.gained.find((g) => g.id === id)?.from
  assert.equal(from('feature:elf/elven-lineage/high-elf@2024'), 'feature:elf/elven-lineage@2024')
  assert.equal(from('feat:ability-score-improvement@2024'), 'feature:wizard/ability-score-improvement@2024')
  assert.equal(from('feature:wizard/proficiencies@2024'), 'class:wizard@2024 as the first class')
  assert.equal(from('feature:fighter/proficiencies@2024'), undefined)
  // The subclass is picked at Wizard level 3 and gives its features up to Wizard level 4.
  assert.equal(from('subclass:wizard/evoker@2024'), 'feature:wizard/wizard-subclass@2024')
  assert.ok(out.gained.some((g) => g.from === 'subclass:wizard/evoker@2024 level 3'))
  assert.ok(!out.gained.some((g) => g.from === 'subclass:wizard/evoker@2024 level 6'))
  assert.deepEqual(out.picks, [])
})

test('ability scores take the background\'s and the feat\'s increases', () => {
  // Int 15, +2 from Sage, +1 from Ability Score Improvement; Con 14, +1 from Sage; Wis 10, +1 from Ability Score Improvement.
  assert.deepEqual(out.read('abilities'), { 'ability:str': 8, 'ability:dex': 15, 'ability:con': 15, 'ability:int': 18, 'ability:wis': 11, 'ability:cha': 12 })
})

test('the core rules compute modifiers and the proficiency bonus', () => {
  assert.deepEqual(out.read('modifiers'), { 'ability:str': -1, 'ability:dex': 2, 'ability:con': 2, 'ability:int': 4, 'ability:wis': 0, 'ability:cha': 1 })
  assert.equal(out.read('proficiencyBonus'), 3)
})

test('the hit point maximum is each level\'s hit points plus the Constitution modifier', () => {
  // Wizard 6, 4, 4, 4 and Fighter 6, each +2.
  assert.equal(out.read('hp.max'), 34)
  const frail = { ...ilsa, abilities: { ...ilsa.abilities, 'ability:con': 1 }, classes: { 'class:wizard@2024': [{ hp: 6 }, { hp: 1 }, { hp: 4 }] } }
  // Constitution 1, +1 from Sage, is -4: 2, then the 2024 minimum of 1, then 1.
  assert.equal(workOut(load(ilsa.bundles as string[]), frail).read('hp.max'), 4)
})

test('armor class starts from worn armor or 10 + Dexterity, and a held shield adds 2', () => {
  const again = (inventory: unknown[]) => workOut(load(ilsa.bundles as string[]), { ...ilsa, inventory }).read('ac')
  assert.equal(out.read('ac'), 14) // studded leather, 12 + Dex 2; the shield is carried, not held
  assert.equal(again([]), 12)
  assert.equal(again([{ item: 'item:studded-leather@2024' }]), 12) // carried, not worn
  assert.equal(again([{ item: 'item:studded-leather@2024', worn: true }, { item: 'item:shield@2024', held: true }]), 16)
  assert.equal(again([{ item: 'item:half-plate@2024', worn: true }]), 17) // 15 + Dex, at most 2
  assert.equal(again([{ item: 'item:chain-mail@2024', worn: true }]), 16)
})

test('armor imposes its Stealth disadvantage, and heavy armor slows a wearer without its Strength, unless something changes it', () => {
  const again = (item: Record<string, unknown>) => workOut(load(ilsa.bundles as string[]), { ...ilsa, inventory: [{ ...item, worn: true }] })
  const stealth = (o: ReturnType<typeof workOut>) => o.roll({ roll: 'roll:check', ability: 'ability:dex', skill: 'skill:stealth' }).disadvantage
  const chain = again({ item: 'item:chain-mail@2024' }) // Str 13; Ilsa has 8
  assert.equal(chain.read('speeds.movement-mode:walk.speed'), 20)
  assert.deepEqual(stealth(chain), ['rule:worn-armor'])
  const mithral = again({ item: 'item:mithral-armor@2024', chosen: { 'item:mithral-armor@2024': { base: 'item:chain-mail@2024' } } })
  assert.equal(mithral.read('speeds.movement-mode:walk.speed'), 30)
  assert.deepEqual(stealth(mithral), [])
  assert.equal(stealth(again({ item: 'item:studded-leather@2024' })).length, 0)
})

test('a roll adds what every rule about it adds: saving throws and skill checks', () => {
  // Proficient in Intelligence and Wisdom saves (Wizard, the first class), bonus 3.
  assert.equal(out.roll({ roll: 'roll:save', ability: 'ability:int' }).total, 7)
  assert.equal(out.roll({ roll: 'roll:save', ability: 'ability:wis' }).total, 3)
  assert.equal(out.roll({ roll: 'roll:save', ability: 'ability:dex' }).total, 2)
  // Arcana: Sage's proficiency, doubled by Scholar's expertise. History: Sage's. Perception: Keen Senses.
  assert.equal(out.roll({ roll: 'roll:check', ability: 'ability:int', skill: 'skill:arcana' }).total, 10)
  assert.equal(out.roll({ roll: 'roll:check', ability: 'ability:int', skill: 'skill:history' }).total, 7)
  assert.equal(out.roll({ roll: 'roll:check', ability: 'ability:wis', skill: 'skill:perception' }).total, 3)
  assert.equal(out.roll({ roll: 'roll:check', ability: 'ability:dex', skill: 'skill:stealth' }).total, 2)
  assert.equal(out.roll({ roll: 'roll:initiative', ability: 'ability:dex' }).total, 2)
  assert.equal(out.read('proficiencies.skill:arcana'), 2)
  assert.equal(out.read('proficiencies.language:elvish'), 1)
  assert.equal(out.read('proficiencies.group:simple-weapon'), 1)
})

test('each source of spellcasting gets its save DC and attack bonus from its ability', () => {
  // Wizard: Intelligence +4, proficiency bonus 3.
  assert.equal(out.read('spellcasting.class:wizard.ability'), 'ability:int')
  assert.equal(out.read('spellcasting.class:wizard.dc'), 15)
  assert.equal(out.read('spellcasting.class:wizard.attack'), 7)
  assert.equal(out.read('spellcasting.class:wizard.prepared'), 7)
  assert.equal(out.read('spellcasting.class:wizard.cantrips'), 4)
  assert.equal(out.read('spellcasting.class:wizard.casterLevel'), 4)
})

test('pools have a maximum from their rule and what is left after what was spent', () => {
  const spent = workOut(load(ilsa.bundles as string[]), { ...ilsa, pools: { 'second-wind': { spent: 1 } } })
  assert.equal(spent.read('pools.second-wind.max'), 2) // Fighter 1
  assert.equal(spent.read('pools.second-wind.current'), 1)
  assert.equal(out.read('pools.second-wind.current'), 2)
  assert.equal(out.read('pools.arcane-recovery.max'), 1)
})

test('spell slots come from the one casting class\'s table, or the multiclass table at the summed caster level', () => {
  const slots = (o: ReturnType<typeof workOut>) => [1, 2, 3].map((n) => o.read(`pools.spell-slot-${n}.max`))
  assert.deepEqual(slots(out), [4, 3, 0]) // Wizard 4; the Fighter level isn't a caster's
  const two = workOut(load(ilsa.bundles as string[]), { ...ilsa, classes: { ...ilsa.classes, 'class:cleric@2024': [{ hp: 5 }] } })
  assert.deepEqual(slots(two), [4, 3, 2]) // Wizard 4 and Cleric 1: a level 5 spellcaster
  assert.equal(two.read('spellcasting.class:cleric.dc'), 11) // Wisdom +0, proficiency bonus 3 at level 6
})

test('an increase stops at its cap', () => {
  const capped = { ...ilsa, abilities: { ...ilsa.abilities, 'ability:int': 19 } }
  assert.equal(workOut(load(ilsa.bundles as string[]), capped).read('abilities.ability:int'), 20)
})

test('what the engine can\'t evaluate is left out and listed', () => {
  // The carrying rule slows a creature moving more than it can carry, a test still written in words.
  assert.deepEqual(out.read('speeds'), { 'movement-mode:walk': { speed: 30 } })
  assert.ok(out.unevaluated.some((n) => n.id === 'rule:carrying-capacity@2024' && n.message.includes('still in words')))
})

test('a rule applies by the edition of the bundles that ship it', () => {
  const both = workOut(load(['core', 'srd', 'srd24']), ilsa)
  const rules = both.gained.filter((g) => g.from === 'rules').map((g) => g.id)
  assert.ok(rules.includes('rule:advantage@2024'))
  assert.ok(!rules.includes('rule:advantage-and-disadvantage'), 'the 2014 rule that 2024 split in two')
  assert.ok(!rules.includes('rule:shoving'), 'a 2014 rule that 2024 dropped')
  assert.ok(rules.includes('rule:ability-checks'), 'a shared rule, from a bundle with no edition')
  assert.ok(rules.includes('rule:proficiency-bonus'), 'a rule both SRDs ship')
  assert.equal(both.read('proficiencyBonus'), 3)
})

test('a weapon gives one attack by rule, which its kind and properties change; a magic weapon adds its bonus, and an item keeps its own charges', () => {
  const carrier = { id: '7b0e9d0c-1111-4222-8333-444455556666', name: 'Carrier', bundles: ['core', 'srd24'],
    abilities: { 'ability:str': 14, 'ability:dex': 16, 'ability:con': 10, 'ability:int': 10, 'ability:wis': 10, 'ability:cha': 10 },
    classes: {}, hp: { current: 1, temp: 0 },
    inventory: [
      { item: 'item:wand-of-magic-missiles@2024', held: true, pools: { charges: { spent: 3 } } },
      { item: 'item:weapon-1', chosen: { 'item:weapon-1': { base: 'item:longsword@2024' } }, held: true },
      { item: 'item:dagger@2024' },
    ] } as unknown as Character
  const got = workOut(load(carrier.bundles as string[]), carrier)
  const line = (name: string) => {
    const a = got.attacks().find((x) => x.name === name)!
    return `${a.ability} ${a.toHit.total} ${a.damage[0].amount} ${a.damage[0].bonus.total} ${a.damage[0].type}`
  }
  // No class, so no proficiency: Strength +2 and the weapon's +1
  assert.equal(line('Weapon, +1: Attack'), 'ability:str 3 1d8 3 damage-type:slashing')
  assert.equal(line('Weapon, +1: Attack (Versatile)'), 'ability:str 3 1d10 3 damage-type:slashing')
  // A Finesse weapon uses the better of Strength and Dexterity, thrown as well
  assert.equal(line('Dagger: Attack'), 'ability:dex 3 1d4 3 damage-type:piercing')
  assert.equal(got.attacks().find((x) => x.name === 'Dagger: Attack')!.range, 'melee-or-ranged', 'Thrown changes the one attack; it adds none')
  assert.deepEqual(got.items()[0].pools, { charges: { max: 7, spent: 3, current: 4, recover: [{ on: { event: 'event:dawn' }, amount: '1d6+1' }] } })
})

test('a spell cast with a slot is cast with the lowest the character has of its level or higher', () => {
  // A Warlock 5 has only level 3 slots, so a level 1 Hellish Rebuke is cast at level 3
  const warlock = { ...ilsa, firstClass: 'class:warlock@2024', classes: { 'class:warlock@2024': [
    { hp: 8, chosen: { 'feature:warlock/pact-magic@2024': { prepared: ['spell:hellish-rebuke@2024'] } } }, { hp: 5 }, { hp: 5 }, { hp: 5 }, { hp: 5 }] } } as Character
  const got = workOut(load(ilsa.bundles as string[]), warlock)
  assert.equal(got.read('pools.pact-slots.values.level'), 3)
  assert.equal(got.saves().find((x) => x.id === 'spell:hellish-rebuke@2024')!.damage[0].amount, '4d10')
})

test('a roll lists its advantage, critical range, and least die, and what holds only at times', () => {
  const fighter = character('fighter-5')
  const attacks = workOut(load(fighter.bundles as string[]), fighter).attacks()
  const crit = (name: string) => attacks.find((a) => a.name === name)!.toHit.criticalMinimum
  assert.equal(crit('Longsword: Attack'), 19, 'Improved Critical')
  assert.equal(crit('Unarmed Strike: Damage'), 19, 'a weapon attack or an Unarmed Strike')

  // Taken to Rogue level 7 for Reliable Talent
  const halfling = character('rogue-5')
  const rogue = { ...halfling, classes: { 'class:rogue@2024': [...halfling.classes['class:rogue@2024'] as unknown[], { hp: 5 }, { hp: 5 }] } } as Character
  const got = workOut(load(rogue.bundles as string[]), rogue)
  const stealth = got.roll({ roll: 'roll:check', ability: 'ability:dex', skill: 'skill:stealth' })
  assert.equal(stealth.dieMinimum, 10, 'Reliable Talent, on a skill the Rogue is proficient in')
  assert.equal(got.roll({ roll: 'roll:check', ability: 'ability:str', skill: 'skill:athletics' }).dieMinimum, undefined)
  const tools = got.roll({ roll: 'roll:check', ability: 'ability:dex', tool: 'item:thieves-tools@2024' })
  assert.deepEqual([tools.total, tools.dieMinimum], [got.read('modifiers.ability:dex') as number + 3, 10], 'a tool the Rogue is proficient with')
  // Luck rerolls a natural 1, which only play shows; Brave's advantage is against being Frightened
  const save = got.roll({ roll: 'roll:save', ability: 'ability:wis' })
  assert.deepEqual(save.advantage, [])
  assert.deepEqual(save.conditional.filter((c) => !c.id.startsWith('rule:')).map((c) => c.id).sort(), ['feature:halfling/brave@2024', 'feature:halfling/luck@2024'])

  // A Barbarian at level 2 has Danger Sense's advantage on Dexterity saves outright
  const barbarian = { ...ilsa, firstClass: 'class:barbarian@2024', classes: { 'class:barbarian@2024': [{ hp: 12 }, { hp: 7 }] } } as Character
  const dex = workOut(load(ilsa.bundles as string[]), barbarian).roll({ roll: 'roll:save', ability: 'ability:dex' })
  assert.deepEqual(dex.advantage, ['feature:barbarian/danger-sense@2024'])
  assert.equal(dex.mode, 'advantage')
  // Restrained gives disadvantage on Dexterity saves; with Danger Sense's advantage, the two cancel
  const held = workOut(load(ilsa.bundles as string[]), { ...barbarian, states: [{ state: 'condition:restrained@2024' }] }).roll({ roll: 'roll:save', ability: 'ability:dex' })
  assert.deepEqual([held.advantage, held.disadvantage, held.mode], [['feature:barbarian/danger-sense@2024'], ['condition:restrained@2024'], undefined])
  // The combining is core's rule, so a table that plays "more advantage than disadvantage wins" patches it: two to one is advantage.
  const steady = { ...barbarian, bundles: ['core', 'srd24', 'more-wins'], states: [{ state: 'condition:restrained@2024' }, { state: 'state:sure-footed' }] } as Character
  const twoToOne = (bundles: string[]) => workOut(loadDirs([...['core', 'srd24'].map(bundleDir), ...bundles]), steady).roll({ roll: 'roll:save', ability: 'ability:dex' }).mode
  assert.equal(twoToOne([new URL('./fixtures/bundles/more-wins', import.meta.url).pathname]), 'advantage')
  // Not while Incapacitated, which an Unconscious creature is too
  const out = workOut(load(ilsa.bundles as string[]), { ...barbarian, states: [{ state: 'condition:unconscious@2024' }] })
  assert.deepEqual(out.roll({ roll: 'roll:save', ability: 'ability:dex' }).advantage, [])
})

test("a spell's attacks and saves use the numbers of what it is cast through, and a spell run several times says so", () => {
  const sorcerer = character('sorcerer-17')
  const got = workOut(load(sorcerer.bundles as string[]), sorcerer)
  const fireBolt = got.attacks().find((a) => a.id === 'spell:fire-bolt@2024')!
  assert.deepEqual([fireBolt.ability, fireBolt.toHit.total, fireBolt.damage[0].amount, fireBolt.damage[0].bonus.total], ['ability:cha', 11, '4d10', 0],
    'the Sorcerer\'s Charisma to hit, the cantrip\'s dice at level 17, and no modifier on the damage')
  assert.equal(got.attacks().find((a) => a.id === 'spell:scorching-ray@2024')!.times, 3, 'three rays from a level 2 slot')
  // Distant Spell's longer range is a variant the sheet shows no differently, so it isn't listed twice
  assert.equal(got.attacks().filter((a) => a.id === 'spell:fire-bolt@2024').length, 1)
  const fireball = got.saves().find((s) => s.id === 'spell:fireball@2024')!
  assert.deepEqual([fireball.dc, fireball.ability, fireball.damage[0].amount, fireball.otherwise], [19, ['ability:dex'], '8d6', 'half'])
  // Worked out with a higher slot: a 5th-level Fireball's 10d6 and six rays; a spell above the slot can't be cast with it
  assert.equal(got.saves(5).find((s) => s.id === 'spell:fireball@2024')!.damage[0].amount, '10d6')
  assert.equal(got.attacks(5).find((a) => a.id === 'spell:scorching-ray@2024')!.times, 6)
  assert.equal(got.saves(2).some((s) => s.id === 'spell:fireball@2024'), false)
  // Sacred Flame from Magic Initiate, with Wisdom picked as its spellcasting ability
  assert.equal(got.saves().find((s) => s.id === 'spell:sacred-flame@2024')!.dc, 15)
})

test('a change can name an entity: a spell\'s own values, or an activity it adds a variant of', () => {
  const base = { format: 2, id: 'x', name: 'x', bundles: ['core', 'srd24'],
    abilities: { 'ability:str': 10, 'ability:dex': 16, 'ability:con': 14, 'ability:int': 10, 'ability:wis': 16, 'ability:cha': 8 } }
  const levels = (n: number) => Array.from({ length: n }, () => ({ hp: 6 }))
  const cat = load(base.bundles)
  const ranger = workOut(cat, { ...base, firstClass: 'class:ranger@2024', classes: { 'class:ranger@2024': levels(20) } } as Character)
  assert.equal((ranger.entity('spell:hunters-mark@2024')!.values as Record<string, number>)['damage-die'], 10, "Foe Slayer's d10 for Hunter's Mark")
  const monk = workOut(cat, { ...base, firstClass: 'class:monk@2024', classes: { 'class:monk@2024': levels(6) } } as Character)
  const unarmed = monk.attacks().filter((a) => a.name.startsWith('Unarmed Strike'))
  assert.ok(unarmed.some((a) => a.damage[0].type === 'damage-type:force'), "Empowered Strikes' Force damage, beside the Bludgeoning")
  assert.ok(unarmed.some((a) => a.damage[0].type === 'damage-type:bludgeoning'))
})

test("a spell's zone lists its save, and a spell that adds the caster's modifier reads the casting's", () => {
  const cleric = character('cleric-5-2014')
  const got = workOut(load(cleric.bundles as string[]), cleric)
  const guardians = got.saves().filter((s) => s.id === 'spell:spirit-guardians')
  assert.equal(guardians.length, 1)
  assert.deepEqual([guardians[0].dc, guardians[0].damage[0].amount, guardians[0].damage[0].type], [15, '3d8', ['damage-type:necrotic', 'damage-type:radiant']],
    'radiant, or necrotic for an evil caster, which the sheet can\'t tell')
  const weapon = got.attacks().filter((a) => a.id === 'spell:spiritual-weapon')
  assert.equal(weapon.length, 1, 'the attack when cast and the one each later turn show alike')
  assert.deepEqual([weapon[0].toHit.total, weapon[0].damage[0].amount], [7, '1d8+4'])
})

test('a proficiency only on some rolls is listed on them: expertise on checks a feature names', () => {
  const ranger = { format: 2, id: 'x', name: 'x', bundles: ['core', 'srd'], firstClass: 'class:ranger',
    abilities: { 'ability:str': 10, 'ability:dex': 16, 'ability:con': 14, 'ability:int': 10, 'ability:wis': 16, 'ability:cha': 8 },
    classes: { 'class:ranger': [{ hp: 10, chosen: { 'feature:ranger/proficiencies': { skills: ['skill:perception', 'skill:stealth', 'skill:survival'] } } }] } } as unknown as Character
  const got = workOut(load(ranger.bundles as string[]), ranger)
  const check = (skill: string, ability: string) => got.roll({ roll: 'roll:check', ability, skill })
  const explorer = (skill: string, ability: string) => check(skill, ability).conditional
    .filter((c) => c.id === 'feature:ranger/natural-explorer').map(({ id, message, effect }) => ({ id, message, level: effect.level }))
  assert.equal(check('skill:perception', 'ability:wis').total, 5, 'Wisdom and the proficiency bonus, with no expertise on the sheet')
  assert.deepEqual(explorer('skill:perception', 'ability:wis'), [{ id: 'feature:ranger/natural-explorer', message: 'expertise', level: 'expertise' }],
    'on a check about the favored terrain, with the effect that says when')
  assert.deepEqual(explorer('skill:stealth', 'ability:dex'), [], 'a Dexterity check')
  assert.deepEqual(explorer('skill:nature', 'ability:int'), [], 'a skill the ranger isn\'t proficient in')
})

// Ilsa's High Elf lineage, with rules added to it: Dex 15, Int 18, proficiency bonus +3, proficient in History.
const elf = (effects: unknown[]) => {
  const e = load(ilsa.bundles as string[])
  const lineage = e.entries.get('feature:elf/elven-lineage/high-elf@2024')!
  return workOut(withEntity(e, lineage.bundle, { ...lineage.entity, effects: [...(lineage.entity.effects as unknown[] ?? []), ...effects] } as Entity), ilsa)
}
const onRoll = (match: Record<string, unknown>) => ({ event: 'event:roll-made', by: 'self', match })

test('initiative is a Dexterity check by its term, and a rule can let another ability stand in', () => {
  assert.deepEqual((({ total, ability }) => [total, ability])(out.roll({ roll: 'roll:initiative' })), [2, 'ability:dex'])
  const int = elf([{ type: 'ability-substitute', for: onRoll({ roll: 'roll:initiative' }), use: 'ability:int' }]).roll({ roll: 'roll:initiative' })
  assert.deepEqual([int.total, int.ability], [4, 'ability:int'])
})

test('proficiency in initiative counts as a check\'s proficiency does: Alert, and expertise', () => {
  const alert = load(ilsa.bundles as string[]).entries.get('feat:alert@2024')!.entity.effects as unknown[]
  assert.equal(elf(alert.filter((x) => (x as { type: string }).type === 'proficiency')).roll({ roll: 'roll:initiative' }).total, 5, 'Dexterity and the proficiency bonus')
  assert.equal(elf([{ type: 'proficiency', in: ['roll:initiative'], level: 'expertise' }]).roll({ roll: 'roll:initiative' }).total, 8)
})

test('a proficiency only on some rolls counts on the ones it names, through the rules that read proficiency', () => {
  const history = (c: ReturnType<typeof elf>, ability: string) => c.roll({ roll: 'roll:check', ability, skill: 'skill:history' }).total
  const expert = elf([{ type: 'proficiency', in: ['skill:history'], level: 'expertise', when: onRoll({ roll: 'roll:check', ability: 'ability:int' }) }])
  assert.deepEqual([history(expert, 'ability:int'), history(expert, 'ability:wis')], [10, 3], 'expertise on Intelligence checks only')
  const tool = elf([{ type: 'proficiency', in: ['tool:calligraphers-supplies'], when: onRoll({ roll: 'roll:check', ability: 'ability:int' }) }])
  assert.equal(tool.roll({ roll: 'roll:check', ability: 'ability:int', tool: 'tool:calligraphers-supplies' }).total, 7, 'a tool, as a skill')
  const daylight = elf([{ type: 'proficiency', in: ['roll:initiative'], when: { all: [onRoll({ roll: 'roll:initiative' }), { prose: { text: 'In daylight' } }] } }])
  const init = daylight.roll({ roll: 'roll:initiative' })
  assert.equal(init.total, 2, 'not on the sheet, which can\'t tell')
  assert.deepEqual(init.conditional.filter((c) => !c.id.startsWith('rule:')).map((c) => c.message), ['proficiency'], 'listed for the table')
})

test('a filter of activities by a spell prepared: a prepared Ritual spell can be cast as one', () => {
  const wizard = character('wizard-5')
  const got = workOut(load(wizard.bundles as string[]), wizard)
  const casts = (spell: string) => got.activities().filter((a) => a.from.id === spell).map((a) => [a.activity.key, a.activity.time])
  assert.deepEqual(casts('spell:detect-magic@2024'), [['cast', undefined], ['cast/ritual', { amount: 10, unit: 'minute' }]], '10 minutes longer as a Ritual')
  assert.deepEqual(casts('spell:fireball@2024'), [['cast', undefined]], 'not a Ritual spell')
  assert.ok(!got.unevaluated.some((n) => /filter of activities/.test(n.message)))
})

test('a spell a feature adds to a class list can be picked from that list', () => {
  // The Fiend adds Burning Hands to the Warlock list, so a Fiend Warlock can learn it
  const warlock = { ...ilsa, firstClass: 'class:warlock', bundles: ['core', 'srd'], classes: { 'class:warlock': [
    { hp: 8, chosen: { 'feature:warlock/otherworldly-patron': { subclass: 'subclass:warlock/the-fiend' },
      'feature:warlock/pact-magic': { known: ['spell:burning-hands'] } } }] } } as Character
  const picks = (c: Character) => workOut(load(['core', 'srd']), c).picks.filter((p) => p.message.includes('burning-hands'))
  assert.deepEqual(picks(warlock), [])
  const none = { ...warlock, classes: { 'class:warlock': [{ hp: 8, chosen: { 'feature:warlock/pact-magic': { known: ['spell:burning-hands'] } } }] } } as Character
  assert.equal(picks(none).length, 1, 'without the patron it is not a Warlock spell')
})

// A Fighter 1 on the SRD with the homebrew test bundle, which adds Steady Recovery and Tinker's Knack at that level.
const homebrew = loadDirs([...['core', 'srd'].map(bundleDir), new URL('./fixtures/bundles/homebrew', import.meta.url).pathname])
const brewFighter = (chosen: Record<string, unknown> = {}, inventory: unknown[] = []) => workOut(homebrew, { ...ilsa, firstClass: 'class:fighter',
  bundles: ['core', 'srd', 'homebrew'], inventory, classes: { 'class:fighter': [{ hp: 10, chosen: { 'feature:fighter/proficiencies': {
    skills: ['skill:athletics', 'skill:perception'] }, 'feature:fighter/fighting-style': { 'fighting-style': 'feature:defense' }, ...chosen } }] } } as Character)

test('an optional class feature is a pick at its level, and taking it drops the feature it replaces', () => {
  const fighter = (chosen: Record<string, unknown>) => brewFighter(chosen)
  const has = (c: ReturnType<typeof fighter>, id: string) => c.gained.some((g) => g.id === id)
  // Not taken: the class keeps Second Wind, and the choice needs no answer
  const plain = fighter({})
  assert.ok(has(plain, 'feature:fighter/second-wind') && !has(plain, 'feature:steady-recovery'))
  assert.deepEqual(plain.picks.filter((p) => p.id === 'class:fighter'), [])
  // Taken, answered under the class at that level
  const taken = fighter({ 'class:fighter': { 'steady-recovery': 'feature:steady-recovery' } })
  assert.ok(has(taken, 'feature:steady-recovery') && !has(taken, 'feature:fighter/second-wind'))
  assert.equal(taken.read('pools.second-wind.max'), undefined, 'the replaced feature gives nothing')
})

test('expertise in "a tool you are proficient with" doubles the checks with each such tool and no other', () => {
  const c = brewFighter()
  const check = (tool: string) => c.roll({ roll: 'roll:check', ability: 'ability:int', tool }).total
  const int = c.read('modifiers.ability:int') as number
  assert.equal(check('item:smiths-tools'), int + 2 * (c.read('proficiencyBonus') as number))
  assert.equal(check('item:cooks-utensils'), int)
})

test("a spell's attack with any weapon of a kind is each such carried weapon's attack, with what the spell adds", () => {
  const c = brewFighter({}, [{ item: 'item:longsword', held: true }])
  const line = (name: string) => { const a = c.attacks().find((x) => x.name === name); return a && [a.toHit.total, ...a.damage.map((d) => `${d.amount}${d.bonus.total ? `+${d.bonus.total}` : ''} ${d.type}`)] }
  const weapon = line('Longsword: Attack')
  assert.ok(weapon)
  assert.deepEqual(line('Longsword: Ringing Strike'), [...weapon, '1d6 damage-type:thunder'])
  assert.ok(line('Longsword: Ringing Strike (Versatile)'), 'the two-handed form too')
})

test('a spell granted unless the character already knows it asks about the other spells only', () => {
  const known = (c: ReturnType<typeof brewFighter>) => c.spells().map((h) => h.spell)
  assert.ok(known(brewFighter()).includes('spell:ringing-strike') && !known(brewFighter()).includes('spell:light'))
})

test('pools list what declares them and how they come back, and a pool with a start begins there', () => {
  const pool = (key: string) => out.pools().find((p) => p.key === key)
  assert.deepEqual(pool('spell-slot-1')?.group, 'spell-slots')
  assert.deepEqual(pool('spell-slot-1')?.from, ['rule:spell-slots'])
  assert.equal((pool('action')?.recover[0]?.on as { event?: string } | undefined)?.event, 'event:turn-start')
  // Death saves start empty: nothing spent means none marked, not three failures.
  assert.deepEqual([pool('death-save-failures')?.max, pool('death-save-failures')?.current], [3, 0])
  assert.equal(out.read('pools.death-save-failures.current'), 0)
  const failed = workOut(load(ilsa.bundles as string[]), { ...ilsa, pools: { 'death-save-failures': { spent: 2 } } })
  assert.equal(failed.read('pools.death-save-failures.current'), 1)
})
