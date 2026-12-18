# Characters

A character is an entity like any other: a document the app saves, checked
by the schema as the `Character` declaration
(`packages/schema/src/character.ts`; the example below is its test
fixture). It isn't bundle content, so nothing in a bundle refers to one. It
has two layers:

- **Stored:** what the player decided and what has happened in play. This
  is the saved file.
- **Worked out:** the character as the rules see it, with every effect
  applied: its AC, speeds, maximum hit points, features, spell save DC. The
  engine computes it from the stored layer and never saves it. A rule
  reading `target.ac` reads this layer.

Both layers share one set of names, since rules read them by the same paths
([roles-and-values.md](roles-and-values.md) "Values"): a stored field never
has the name of a worked-out one with a different shape. The levels taken
are stored in `classes`; the count per class is the worked-out `levels`.

## Stored: what the player decided

The stored character holds decisions and play state only. Anything the rules
can work out (AC, speeds, proficiencies, the features gained) is never
stored, so it can't go stale.

```jsonc
{
  "format": 1,
  "id": "4f9c…",                         // a uuid; not a content id
  "name": "Ilsa",
  "bundles": ["core", "srd24"],           // the content it's built with
  "prefer": "2024",                      // optional: where its books have both editions of a thing, the one it uses;
                                         // without it, choices offer both, and untagged references mean the edition in use
  "rules": {                             // optional rules turned on, with what each tracks
    "rule:experience-points": {"xp": 6500},
    "rule:renown": {"faction:harpers": 3}
  },
  "abilities": {"ability:str": 8, "ability:dex": 15, "ability:con": 14,
                "ability:int": 15, "ability:wis": 10, "ability:cha": 8},   // before any bonus
  "scoreMethod": "point-cost",           // how the scores were made; left out when set by hand
  "species": {"species": "species:elf@2024",
              "chosen": {"feature:elf/elven-lineage@2024": {"lineage": "feature:elf/elven-lineage/high-elf@2024",
                                                           "spellcasting-ability": "ability:int"}}},
  "background": {"background": "background:sage@2024",
                 "chosen": {"feature:sage/ability-scores@2024": {"ability-scores": {"ability:int": 2, "ability:con": 1}},
                            "feat:magic-initiate@2024": {"cantrips": ["spell:guidance", "spell:light"], "spell": "spell:bless",
                                                         "spellcasting-ability": "ability:int"}}},
  "firstClass": "class:wizard@2024",     // gives saving throws and the full starting proficiencies
  "classes": {                           // each class's levels in order: the first entry is its level 1
    "class:wizard@2024": [
      {"hp": 6,
       "chosen": {"feature:wizard/spellcasting@2024": {"cantrips": ["spell:fire-bolt", "spell:mage-hand", "spell:prestidigitation"]}}},
      {"hp": 4},
      {"hp": 4},
      {"hp": 4,
       "chosen": {"feature:wizard/ability-score-improvement@2024": {"feat": "feat:grappler@2024"},
                  "feat:grappler@2024": {"ability": "ability:dex"}}}
    ],
    "class:fighter@2024": [
      {"hp": 6,
       "chosen": {"feature:fighter/fighting-style@2024": {"fighting-style": "feat:archery@2024"}}}
    ]
  },
  "inventory": [
    {"item": "item:armor-of-resistance@2024", "worn": true,
     "chosen": {"item:armor-of-resistance@2024": {"base": "item:studded-leather", "resistance": "damage-type:fire"}}},
    {"item": "item:arrow@2024", "quantity": 18},
    {"item": "item:bag-of-holding@2024", "contents": [{"item": "item:rope@2024", "quantity": 1}]}
  ],
  "currency": {"currency:gp": 112, "currency:sp": 4},
  "hp": {"current": 23, "temp": 0},
  "pools": {"hit-dice": {"spent": 2}, "spell-slot-1": {"spent": 1}, "arcane-recovery": {"spent": 1},
            "attunement": {"stored": ["item:armor-of-resistance@2024"]}},
  "states": [{"state": "condition:poisoned"}, {"state": "condition:exhaustion@2024", "level": 1}]
}
```

The ids and choice keys are the corpus's, except `rule:experience-points`
and `rule:renown`, which don't exist yet.

**Picks sit where they were offered.** A choice belongs to the entity that
holds it, so a pick is stored under that entity's id and the choice's key,
in the place the entity was gained: Elven Lineage's pick under the species,
a level's picks under that level. The same feature gained twice (an Ability
Score Improvement at levels 4 and 8) has its picks in two places, so
repeats need nothing special. A pick that is itself an entity with choices
has them beside it, under its own id: Grappler taken at the level 4
Ability Score Improvement keeps its ability at that level under
`feat:grappler@2024`. A choice the class level itself offers (an optional
class feature) is under the class's id at that level. One shape serves every kind, so the
engine can find every choice a character was offered and whether it was
answered.

**A lasting state's picks are stored with it.** A Blessing or Charm with a
choice keeps its picks in its `states` entry, under `chosen`, as an item
keeps its own: `{"state": "state:charm/lucky-coin", "chosen":
{"state:charm/lucky-coin": {"trick": …}}}`.

**Picks made on use aren't stored here.** Protection from Energy's damage type is
asked each time it's cast and lives on the state the cast applies, in
`states`.

**A pick is whatever the choice offers.** A choice of content (a spell, a
feat, a damage type, a lineage) stores the id. A choice of a value stores
the value, and a choice between options written in place stores the
option's name. An option with its own name and rules in the book is
content, so it's a feature with an id: Elven Lineage's pick is
`"feature:elf/elven-lineage/high-elf@2024"`. The spellcasting ability is
picked once on Elven Lineage itself, so it sits beside the lineage. A rename in the content orphans a
pick by id or by name alike, and the engine reports it like any unanswered
choice.

**Levels are kept per class**, keyed by class id like speeds, so a level's
picks sit at its class level: the Wizard's level 4 is the fourth entry
under `class:wizard@2024`. The order levels were taken across classes isn't
kept; no rule needs it except which class came first, which is
`firstClass`.

**Ability scores are stored before any bonus**, with the method that made
them: the key of a method a loaded rule gives (content-kinds.md, "Rules").
Reading the character checks the scores against it: a standard array's
scores each used once, and no more points spent than the budget, on scores
the method can buy. Rolled scores aren't checked, and without a method the
scores were set by hand, as a table can agree to anything.

**Hit points per level** are the number that level's Hit Die gave: its
maximum at the first level, afterwards the number rolled or the fixed value
the die's term gives (`hit-die:d8` gives 5). `levelHp` works that number out
for a builder adding a level. The Constitution modifier isn't in it; the hit
points rule adds that.

**Items carry their own picks.** Two suits of Armor of Resistance can resist
different types, so an inventory entry holds its item's picks, whether it's
worn or held, the state of its own pools, and what's inside it: its spent
charges (`"pools": {"charges": {"spent": 2}}`), and a spellbook's spells,
`"pools": {"spellbook": {"stored": ["spell:shield", …]}}` on the book's
entry. A Ring of Spell Storing's are the same with the slot level each takes
up (`{"id": "spell:bless", "amount": 1}`). So a Wizard with no book has
nothing to prepare from, and a second book holds its own spells. A pool that
stores the same thing twice is reported.

An item's `features` are gained while it's carried, like a species' or a
feat's. Their choices are asked on the item's entry and stored in its
`chosen`, so two copies of one item can be set up differently and each keeps
its own picks.

**A thing no book prices** (a keepsake, a letter, a trophy) is an inventory
entry with a `name` and no `item`: `{"name": "Letter from a dead colleague"}`.
It's listed with the character's items and has no rules. `items()` gives
each entry's place in the inventory as its `index`, so the sheet changes the
right one of two entries for the same item.

**Pools save what's spent and what they store, not what's left.** `pools`
has each pool's state by its key, on the character and on an item: `spent`,
and `stored`, the things it holds. The maximum is worked out and can change
(a level, a Con increase), so saving what is used keeps the two consistent;
what is left is the maximum less what is spent and what is stored. Recovery
is `spent` going down, and leaves what is stored. A spend below 0 is a pool
past its maximum, as a spell slot Font of Magic creates leaves it, until it
next recovers in full. Death saving throws are two pools of the
death-saving-throws rule, so they're saved here too, not in a field of their
own; a rule reads a count as `pools.relentless-rage.spent`.

**Attunement is a pool of items.** The attunement rule declares a pool,
`{type: "resource", key: "attunement", max: 3}`, and a rule that lets the
character attune to more raises its `max` (`{set: {pools: {attunement: {max:
{$add: 1}}}}}`). Attuning stores the item's id in it, and the first carried
copy of that item is the one attuned: a test's `{has: "this", match:
{attuned: true}}` is true of that copy, worked out, not saved on the
item.

**Hit points store what's left.** A higher maximum doesn't heal: putting on
an Amulet of Health raises the maximum, and current hit points stay where
they are. A lower maximum caps them, so the engine shows the smaller of the
stored number and the maximum, and writes it back the next time hit points
change.

**Optional rules bring their own fields.** Experience points, renown, and
piety are optional rules, so the Character kind has no field for them.
`rules` lists the optional rules turned on, by rule id, and each holds what
that rule tracks, in a shape the rule entity declares; the checker rejects
an entry for a rule that isn't loaded. An optional rule that extends an
existing field stores there instead: a homebrew Resolve score is an ability,
so it goes in `abilities` once its rule is on. The character is worked out
with its optional rules applied: their changes to other entities hold, and
what a rule that is off `defines` doesn't exist for it.

## Worked out: what the rules compute

The worked-out layer has the Creature kind's fields, so rules read a
character and a monster the same way: `size`, `creatureType`, `speeds`,
`senses`, `abilities` (with every bonus), `ac`, `hp.max` beside the stored
current hit points, `languages`, `effects`, and `activities`. It adds what
only a character has:

| Field | Holds |
|---|---|
| `levels` | levels per class, keyed by class id, and `total` (counted by the engine) |
| `modifiers` | each ability's modifier, keyed by ability id |
| `proficiencyBonus` | from the total level |
| `spellcasting` | per class, and per other source of spellcasting (a feat or trait that names its own ability): ability, `dc`, `attack`, `mod`, prepared and known spells; for a 2024 Wizard, a Wizard prepares from what its spellbook item holds |
| `pools` | every pool's `max` and `current` (`current` is `max` minus `spent`; a pool the character has never spent from holds its `start` where it declares one, so death saves begin empty) |
| `proficiencies` | skills, saves, tools, weapons, armor, languages, with their level |
| `features` | everything gained, each with where it came from (`grantedBy` reads this) |
| `masteries` | the kinds of weapon whose mastery property the character can use, keyed by item id; a Weapon Mastery feature sets each from its choice |
| `attunement` | slots used and the maximum |

`passives` (by skill, 10 plus what the rules add to that check),
`carryingCapacity`, `speeds`, and `senses` are fields a rule computes, as the
ones above are. A character's resistances, immunities, and vulnerabilities
are its `defense` effects that apply; the engine lists them, with the ones
that hold only at times set apart.
How it sees is its `see` effects that apply, each with its range: a sense's
rule gives one for a creature with that sense (darkvision), and a feature
can give its own (Devil's Sight). Each class level gives a Hit Die of the
class's size, in a pool for that size (`hit-dice-d10`); each is in the
`hit-dice` group, which a rest and a cost name.
`pools()` lists the pools that hold anything, each with what is left, the
entities that declare it, its `group` (spell slots), its `start` where it
isn't full before play spends from it, and its `recover` entries, so a sheet
can tell the turn's pools (those refilled at the start of the character's
turn) from the rest without knowing their names. An item's own pools
(`items()`) list their `recover` entries too.

Three things are worked out on request and aren't fields. **A roll**
(`roll({roll, ability, skill, tool, attack})`) is what every loaded rule adds to
that roll's die, with the best ability an `ability-substitute` allows, and
the rest of what the rules say about it: the rules that give it advantage
or disadvantage (`roll-mod`) and the `mode` they come to, which core's `rule:combining-advantage-and-disadvantage` sets (both cancel), its critical range, the least its die or
total counts as (a `change` of the event's `criticalMinimum`, `die`, or
`total`), and the `die-mod`s that reroll, add, or maximize dice. The sheet's
roll says only what kind of roll it is (its `roll`, `ability`, `skill`,
`attack`, `spell`, and `slot`), so a rule that tests what only play shows,
such as the natural die or what a save is against, is listed as holding at
times, with what it does and the effect itself, whose `when` a sheet puts
into words: Luck's reroll of a natural 1, Brave's advantage
against being Frightened, Natural Explorer's expertise on a check about the
favored terrain.
**The activities** are every activity the character's entities, rules,
and spells give it, each with the changes other entities make to it or
to the entity that gives it (a `change` whose `of` is a filter of
activities, or names an entity: [effects.md](effects.md) "Changing
things"); a change with a `variant` adds the changed activity beside the
original, keyed `<its key>/<the variant>`, and names in `variantOf` the
entity whose change it is (Quickened Spell's casting names Quickened
Spell), so a sheet can name it and group it. A spell's activities are
listed once for each spellcasting ability it is cast with, at the lowest
level of spell slot the character has of its level or higher (a Warlock's
are all one level), or at its own level when it isn't cast with a slot, along with those of a state it puts on the caster (Produce Flame's
hurl), each rule of a zone it makes (Spirit Guardians' save), and a step
that follows its own (`then`). **The attacks** are the activities delivered by an attack, each with
its roll and its damage worked out ([activities.md](activities.md), "What
an attack adds to its roll"), and how many attacks one use makes when
another activity runs it several times (Eldritch Blast's beams). **The
saves** are the activities that force a save, each with its DC and damage.
A spell's DC is that of the source it is cast through: a class's
Spellcasting, or the entity whose `spell-access` names its own ability (Magic
Initiate), which is a source of spellcasting with an entry in
`spellcasting` like a class's. A variant that changes nothing either list
shows (Distant Spell's range) isn't listed beside its original, nor are two
parts of one entity that show alike (Moonbeam's save when it appears and
its save for entering). A damage that is one type or another by a test the
sheet can't make lists both (Spirit Guardians' radiant or necrotic).

Each worked-out field is computed by a loaded rule, so homebrew and optional
rules change it as data, except `levels`: the engine counts the stored
`classes` itself, before any rule runs, because the levels decide which
features the character has. The table is what the core rules compute, not a
list the schema keeps ([roles-and-values.md](roles-and-values.md), "What a
path can read"). A monster's printed AC or proficiency bonus is its stored
value instead.

## What the engine does with it

- **Read the character** (`readCharacter`, `packages/engine/src/read.ts`):
  check it against its schema, then that what it names is in the loaded
  content. A bundle it lists that isn't loaded, an id the bundles don't
  have (its species, a class, an item, a spell a book holds), an ability
  with no score, a level's hit points above its Hit Die, and several
  classes with no `firstClass` are each reported. Each problem has its
  path in the document as a JSON Pointer, and the same place in words
  ("Wizard level 2, hp"). One that fails its schema isn't worked out.
  Nothing empty is saved: a holder with no picks, or a `chosen` with
  none, is left out.
- **Bring an older format up to date.** `format` is the version of the
  saved shape (`CHARACTER_FORMAT` in the schema). A change to the shape
  raises it and adds one step to `readCharacter`'s upgrades, which takes the
  format before to the new one; a character saved in any older format runs
  through the steps in order before it is checked, and the app saves it
  again in the new one. A character from a newer format than the engine
  reads is reported, not guessed at.
- **Work out the character** from the stored layer and its content, applying
  every effect, whenever anything changes. The target is per
  keystroke. With about 40 books loaded (about 10,000
  entities), a whole sheet, choices included, takes about 17 ms for a
  typical test character and about 60 ms for the slowest (25 November
  2026). Loading that corpus takes 2 to 5 seconds, once.
- **Check the picks.** Every choice offered and unanswered is reported, and
  every pick that no longer qualifies is flagged ([choices.md](choices.md),
  "A pick that stops qualifying").
- **Write back** only what the player decides or what happens at the
  table, each change through the engine and never written by a sheet itself.
  Building or correcting the character is a plain edit that returns a new
  character, which no rule answers (`packages/engine/src/edit.ts`):
  `newCharacter`, with every ability the loaded rules define at 10 and
  nothing else chosen; `setOrigin`, which sets or clears the species or
  background and drops the old one's picks; `answer` a choice the
  worked-out character offers ([choices.md](choices.md), "The choices a
  builder reads"); `addLevel` (with `levelHp` for its hit points),
  `setLevelHp`, and `removeLevel`, with `keepHp` raising the hit points left
  when an edit raises the maximum; `addItem` and `changeItem` for what is
  carried and how many; `setLasting` for a state the table granted for good
  (a Blessing, a Charm); and the corrections a player makes when the sheet
  is wrong, `correctPool` and `correctTempHp`, which spend, recover, and
  cause nothing. `unsaved` leaves out what a turn's pools spent, which the
  table keeps and the saved character doesn't. Everything that happens in
  play, hit points, pools spent, states, and putting an item on or away, is
  Play's.
- **Play** (`packages/engine/src/play.ts`): what happens to the character
  as the game goes on, from the rules' data, so a sheet only asks for it.
  `happen(catalog, character, {event, ...fields})` answers an event about
  the character: each pool, the character's or a carried item's, whose
  `recover` the event answers is refilled by its amount (a `roll` there is a
  recharge, rolled first), and each `triggered` effect of the character's
  that answers it applies its outcomes for `self`. `use(catalog, character,
  {from, activity, pools?})` uses an activity: it pays the cost from the
  pools it names (`pools` picks a pool of a group by its key, such as which
  size of Hit Die; otherwise the first with enough left), applies the
  outcomes for `self`, and makes each event the activity `emits` about the
  character happen. A rest is the rest rule's own activity: taking a long
  rest emits `event:rest-finished` with `rest: rest:long`, and the long rest
  rule's triggered outcomes restore the hit points, end the states that
  lower the maximum or an ability, and return the Hit Dice, while
  Exhaustion's own rule ends a level of it.

  Casting a spell is using its `cast` activity, with `ability` picking the
  casting when the spell is cast with more than one. A spell of level 1 or
  higher held any way but innately has a spell slot in its casting's cost
  even where the spell's data leaves it out, so a rule can take it away
  (the Ritual rule's variant): the slot is one of the spell's level or
  higher, the lowest the character has unless `pools` picks one, and the
  level of the slot spent is the event's `slot`, which `"event.slot"` reads. A
  spell whose giver gives it `uses` spends one when it is cast innately,
  and one held otherwise (Magic Initiate's) spends one in place of the slot
  when `pools` picks the spell's pool for `spell-slots`.

  The outcomes play applies are `setHp`, `damage` (halved, doubled, or
  stopped by the character's defenses, and taken from temporary hit points
  first), `heal`, `tempHp`, `pool` (adding to a pool or a group's pools, or
  spending), `applyState` (a state by id: one the character has is left as
  it is, unless it stacks, when it gains a level or another copy up to its
  `maxLevel`), and `endState` (by id, or a state filter, and by levels for a
  stacking state), each with its `when` and `otherwise`.
  `applyOutcome(catalog, character, outcome, from?, roll?, by?)` applies one
  a player enters: damage taken, healing, a condition put on or taken off.
  `by: "other"` says someone else did it, so a rule about what the
  character does itself doesn't answer it. `carry(catalog, character, index,
  {worn?, held?})` puts on, takes up, or puts away a carried item: one that
  comes to be worn or held from neither is equipped, and one that comes to
  be neither is unequipped, and that event happens with the `item` and its
  `index` in the inventory, so `{item: "this"}` answers only for the copy
  moved. `attune(catalog, character, index)` stores a carried item in the
  attunement pool and makes `event:attuned` happen; it refuses an item that
  needs no attunement, one whose `attunement.by` the character fails, a
  second copy of one attuned, and a full pool. `endAttunement` takes it out,
  unless one of the item's own rules forbids `restriction:end-attunement`.

  What the rules say an outcome or an activity causes happens too: the
  loaded rules' `emits` for an outcome at `applied` (`state-applied`,
  `damaged`, `healed`) and for an activity at `started` (`activity-used`),
  once its costs are paid ([triggers-and-events.md](triggers-and-events.md),
  "Where events come from"). Play rolls no attack or save, so the moments
  `rolled`, `resolved`, and `applying` don't happen in it. Each event runs
  through `happen` in turn, and a state the character has ends when an event
  its `ends` names happens. Events causing events stop eight deep, or at 64
  from one change, and play says so. Dice are rolled by the caller's roller (`rollDice` by
  default), so a sheet shows each roll. A pool of dice spent as a cost is
  rolled as it is spent, and `"event.spent.<pool>"` reads the number
  rolled: a Hit Die's roll in the short rest's healing. Each returns the new
  character, the activities the event made available (those whose `when`
  has a moment it answers, each with the parts of its `when` play can't
  tell: [triggers-and-events.md](triggers-and-events.md), "What an event
  offers"), and what
  the rules say happens that play can't apply yet, for the player to do by
  hand. Outcomes for another creature are the table's to play. The engine
  reads a rule's value or test in play with `evaluate(v, id, event)`,
  `holds(test, id, event)`, and `fits(entity, where, holder)` on the worked-out character.

## Companions, content, and forms

- **Companions and summons are entities of their own** (a familiar, a
  summoned creature, a mount), with their own hit points and states. Either
  side can refer to the other: a character's `companions` lists ids, and a
  companion names whoever controls it.
- **The content list lives on the character** until there are campaigns.
- **No history.** A level entry doesn't record when it was taken.
- **Changing form** (Wild Shape, Polymorph) isn't modelled yet.
