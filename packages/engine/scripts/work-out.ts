// Works out a saved character against the bundles it names and prints its sheet.
// Usage: node scripts/work-out.ts <character.json> [path...]
// With paths, prints only those fields.

import { readFileSync } from 'node:fs'
import { load } from '../src/files.ts'
import { readCharacter, workOut, type Character, type Conditional, type Roll } from '../src/index.ts'
import { bundleDir } from './bundles.ts'
import { renderer } from '../../render/src/index.ts'

const [file, ...paths] = process.argv.slice(2)
const character = JSON.parse(readFileSync(file, 'utf8')) as Character
const catalog = load((character.bundles as string[]).map(bundleDir))
const read = readCharacter(catalog, character)
for (const p of read.problems) console.error(`invalid: ${p.where}: ${p.message} (${p.path})`)
if (!read.character) process.exit(1)
const out = workOut(catalog, character)
// Each rule that holds only at times, once, to say in words at the end when it holds.
const english = renderer((id: string) => (out.entity(id)?.name as string | undefined) ?? id)
const atTimes = new Map<string, Conditional>()
const seen = (c: Conditional) => { atTimes.set(`${c.id} ${JSON.stringify(c.effect)}`, c); return c }
const show = (label: string, v: unknown) => console.log(`${label}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
const signed = (n: number) => (n < 0 ? `${n}` : `+${n}`)
// What a roll has besides its bonus. A rule every creature has (a `rule:`) isn't the character's own, so it's left out.
const notes = (r: Roll) => {
  const n = [
    ...r.advantage.map((id) => `advantage (${id})`), ...r.disadvantage.map((id) => `disadvantage (${id})`),
    ...(r.criticalMinimum ?? 20) >= 20 ? [] : [`critical on ${r.criticalMinimum} or higher`],
    ...r.dieMinimum === undefined ? [] : [`a die counts as at least ${r.dieMinimum}`],
    ...r.totalMinimum === undefined ? [] : [`a total of at least ${r.totalMinimum}`],
    ...r.dice.map(({ id, ...how }) => `${Object.keys(how).join(', ')} (${id})`),
    ...r.conditional.filter((c) => !c.id.startsWith('rule:')).map((c) => `at times ${seen(c).message} (${c.id})`),
  ]
  return n.length ? ` [${n.join('; ')}]` : ''
}

console.log(`${character.name}: level ${out.levels.total}`)
if (paths.length) for (const p of paths) show(p, out.read(p))
else {
  for (const p of ['abilities', 'modifiers', 'proficiencyBonus', 'hp.max', 'ac', 'speeds', 'senses', 'passives', 'size', 'carryingCapacity', 'attunementSlots']) show(p, out.read(p))
  const of = (kind: string) => [...catalog.entries.values()].map((e) => e.entity).filter((e) => e.id.startsWith(`${kind}:`) && !e.id.includes('@'))
  show('saving throws', of('ability').map((a) => { const r = out.roll({ roll: 'roll:save', ability: a.id }); return `${a.name} ${signed(r.total)}${notes(r)}` }).join(', '))
  show('skills', of('skill').map((s) => { const r = out.roll({ roll: 'roll:check', ability: s.ability, skill: s.id }); return `${s.name} ${signed(r.total)}${notes(r)}` }).join(', '))
  const init = out.roll({ roll: 'roll:initiative', ability: 'ability:dex' })
  show('initiative', `${signed(init.total)}${notes(init)}`)
  show('items', out.items().map((i) => `${i.name}${['worn', 'held', 'attuned'].filter((k) => i.carried[k]).map((k) => ` (${k})`).join('')}${Object.entries(i.pools).map(([k, p]) => `, ${k} ${p.current}/${p.max}`).join('')}`).join('; '))
  const damageText = (ds: { amount: unknown; bonus: Roll; type: unknown }[]) => ds.map((d) => `${d.amount}${d.bonus.total ? signed(d.bonus.total) : ''} ${typeof d.type === 'string' ? d.type.split(':')[1] : Array.isArray(d.type) ? d.type.map((t) => String(t).split(':')[1]).join(' or ') : 'of a type picked when used'}${notes(d.bonus)}`).join(' + ')
  console.log('attacks')
  for (const a of out.attacks()) console.log(`  ${a.name}${a.times ? ` ×${a.times}` : ''} (${a.range}${a.ability ? `, ${a.ability.split(':')[1]}` : ''}): ${signed(a.toHit.total)} to hit${notes(a.toHit)}, ${damageText(a.damage)}`)
  console.log('saves')
  for (const s of out.saves()) console.log(`  ${s.name}: DC ${s.dc} ${s.ability.map((a) => a.split(':')[1]).join(' or ')}${s.damage.length ? `, ${damageText(s.damage)}` : ''}${s.otherwise === 'half' ? ', half on a success' : ''}`)
  show('sight', out.sight().map(({ id, range, ...how }) => `${id}${range === undefined ? '' : ` to ${range} ft`}: ${Object.entries(how).map(([k, v]) => (v === true ? k : `${k} ${JSON.stringify(v)}`)).join(', ')}`).join('; '))
  const d = out.defenses()
  show('defenses', `resists ${d.resist.join(', ') || 'nothing'}; immune to ${d.immune.join(', ') || 'nothing'}; vulnerable to ${d.vulnerable.join(', ') || 'nothing'}${d.conditional.filter((n) => !n.id.startsWith("rule:")).map((n) => `; ${seen(n).message} at times (${n.id})`).join("")}`)
  show('masteries', Object.keys((out.read('masteries') ?? {}) as object).join(', '))
  show('spellcasting', out.read('spellcasting'))
  const held = out.spells()
  for (const how of [...new Set(held.map((h) => h.how))]) show(`spells ${how}`, held.filter((h) => h.how === how).map((h) => h.spell.split(':')[1]).join(', '))
  const pools = (out.read('pools') ?? {}) as Record<string, { max?: unknown }>
  show('pools', Object.entries(pools).filter(([, p]) => p.max !== 0 && p.max !== undefined).map(([k, p]) => `${k} ${p.max}`).join(', '))
  show('proficiencies', out.read('proficiencies'))
  console.log('at times')
  for (const c of atTimes.values()) {
    let said: string
    try { said = english.effect(c.effect) } catch { said = JSON.stringify(c.effect.when) }
    console.log(`  ${c.id}: ${said}`)
  }
  console.log(`\ngained ${out.gained.filter((g) => !g.from.startsWith('rules')).length} entities and ${out.gained.filter((g) => g.from.startsWith('rules')).length} rules`)
  for (const g of out.gained.filter((g) => !g.from.startsWith('rules'))) console.log(`  ${g.id}  (${g.from})`)
}
console.log(`\npicks: ${out.picks.length}`)
for (const n of out.picks) console.log(`  ${n.id}: ${n.message}`)
console.log(`\nleft out, ${out.unevaluated.length}:`)
for (const n of out.unevaluated) console.log(`  ${n.id}: ${n.message}`)
