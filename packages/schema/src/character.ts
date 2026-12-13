// A character: the document the app saves (design/model/character.md). It holds what the
// player decided and what has happened in play, never what the rules work out (AC, speeds,
// proficiencies, the features gained), so nothing in it can go stale. It isn't bundle
// content: its id is a uuid, and no bundle refers to one.

import Type from 'typebox'
import { KeyedBy, Obj, Opt, Ref, IdOf, ClassRef, ItemRef, SpeciesRef, StateRef } from './base.ts'

const ID = '^[a-z][a-z-]*:[a-z0-9][a-z0-9/_+-]*(@[0-9]{4})?$'
const BundleCode = Type.String({ pattern: '^[a-z0-9]+(-[a-z0-9]+)*$' })

/** What a choice was answered with: an id, an option's name, a number, several of those,
 *  or a count per candidate for a pick that repeats ({"ability:int": 2, "ability:con": 1}). */
const Pick = Type.Union([
  Type.String({ minLength: 1 }),
  Type.Number(),
  Type.Array(Type.Union([Type.String({ minLength: 1 }), Type.Number()]), { minItems: 1 }),
  KeyedBy(ID, Type.Integer({ minimum: 1 }), { minProperties: 1 }),
])

/** The picks made where something was gained, by the id of the entity holding each choice and
 *  then the choice's key. A pick that is an entity with choices of its own has them beside it,
 *  under its id: Grappler taken at an Ability Score Improvement. */
const PicksDecl = KeyedBy(ID, KeyedBy('^[a-z0-9][a-z0-9-]*$', Pick, { minProperties: 1 }),
  { minProperties: 1, description: 'Picks by the id of the entity offering the choice, then the choice\'s key' })
const Picks = Ref('Picks')

const PoolsDecl = KeyedBy('^[a-z0-9][a-z0-9-]*$', Obj({
  spent: Opt(Type.Integer({ description: 'Units spent. What is left is worked out: the maximum less this, and less what it stores. Below 0 the pool is past its maximum, as a spell slot Font of Magic creates leaves it, until it next recovers in full' })),
  stored: Opt(Type.Array(Type.Union([Type.String(), Obj({ id: Type.String(), amount: Opt(Type.Number({ minimum: 0 })) })]),
    { description: 'What the pool holds: the items attuned, the spells in a spellbook, the spells stored in a Ring of Spell Storing. Each takes up 1 of the pool, or an entry\'s `amount` (the slot level a stored spell was cast with)' })),
}, 'One pool\'s saved state'), { description: 'The state of each pool, by its key: what it has spent and what it stores. A pool that has neither is left out' })
const Pools = Ref('Pools')

const InventoryEntry = Obj({
  item: Opt(ItemRef),
  name: Opt(Type.String({ minLength: 1, description: 'A thing carried that is no item in any book, by its name alone: a keepsake, a letter. An entry has this or `item`' })),
  quantity: Opt(Type.Integer({ minimum: 0 })),
  worn: Opt(Type.Boolean()),
  held: Opt(Type.Boolean()),
  chosen: Opt(Picks),
  pools: Opt(Pools),
  contents: Opt(Type.Array(Ref('InventoryEntry'))),
}, 'An item carried: its own picks, the state of its own pools (its charges spent, a spellbook\'s spells), and what is inside it')

const Level = Obj({
  hp: Type.Integer({ minimum: 1, description: 'The hit points this level\'s Hit Die gave: its maximum at the first level, afterwards the number rolled or the fixed value' }),
  chosen: Opt(Picks),
}, 'One level in a class, with the picks made there')

/** The format characters are saved in. A change to the saved shape raises it, and the engine's `readCharacter`
 *  gets a step that brings the format before up to it. */
export const CHARACTER_FORMAT = 2

const CharacterDecl = Obj({
  format: Type.Literal(CHARACTER_FORMAT),
  id: Type.String({ pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$', description: 'A uuid, not a content id' }),
  name: Type.String({ minLength: 1 }),
  bundles: Type.Array(BundleCode, { minItems: 1, description: 'The content it is built with' }),
  prefer: Opt(Type.Union([Type.Literal('2014'), Type.Literal('2024')], { description: 'Where its books have both editions of a thing, the one it uses: choices offer only that version, and rules mean it. Without one, choices offer both' })),
  rules: Opt(KeyedBy('^rule:', Type.Record(Type.String(), Type.Unknown()),
    { description: 'Optional rules turned on, each with what it tracks, in the shape its rule entity declares' })),
  abilities: KeyedBy('^ability:', Type.Integer({ minimum: 1 }), { description: 'Scores before any bonus' }),
  scoreMethod: Opt(Type.String({ pattern: '^[a-z0-9][a-z0-9-]*$', description: 'How the scores were made: the key of a method in a loaded rule\'s `abilityScores`. Without one they were set by hand, and nothing checks them' })),
  species: Opt(Obj({ species: SpeciesRef, chosen: Opt(Picks) })),
  background: Opt(Obj({ background: IdOf('background'), chosen: Opt(Picks) })),
  firstClass: Opt(ClassRef), // the class taken at character level 1: it gives saving throws and the full starting proficiencies
  classes: KeyedBy('^class:', Type.Array(Level), { description: 'Each class\'s levels in order, the first entry its level 1. The engine works out the count per class and in all (`levels.class:wizard`, `levels.total`)' }),
  chosen: Opt(Picks), // picks for choices the rules themselves offer every character: the 2024 languages
  inventory: Opt(Type.Array(Ref('InventoryEntry'))),
  currency: Opt(KeyedBy('^currency:', Type.Integer({ minimum: 0 }))),
  hp: Obj({ current: Type.Integer({ minimum: 0 }), temp: Opt(Type.Integer({ minimum: 0 })) },
    'Hit points left. A higher maximum doesn\'t heal; a lower one caps them'),
  pools: Opt(Pools),
  states: Opt(Type.Array(Obj({
    state: StateRef,
    level: Opt(Type.Integer({ minimum: 1 })),
    chosen: Opt(Picks),
  }, 'A state or condition on the character, with picks made when it was applied (Protection from Energy\'s damage type)'))),
  companions: Opt(Type.Array(Type.String(), { description: 'The ids of companions saved beside it: a familiar, a summoned creature, a mount' })),
}, 'A character, as saved: what the player decided and what has happened in play')

/** Declarations for the saved character; documents, not rules, so no field takes a choice. */
export const CharacterDecls = {
  Character: CharacterDecl,
  InventoryEntry,
  Picks: PicksDecl,
  Pools: PoolsDecl,
}

