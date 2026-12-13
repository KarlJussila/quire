// The sheet's markup, from what sheet.ts arranged. Every value shown comes from the view model; the
// only state here is the page's own: which tab is open, filters, and what is expanded.

import type { ChoicesView, ChoiceView, OptionView } from './choices.ts'
import { signed, type Sheet, type RollView, type PoolView, type SpellView, type ItemView, type AttackView, type SaveView, type ActivityView, type DamageView, type ItemToAdd } from './sheet.ts'

export interface Ui {
  tab: string
  afilt: string
  sfilt: string
  ifilt: string
  ffilt: string
  /** The Choices tab: all of them, or those still to make. */
  cfilt: string
  sq: string
  fq: string
  open: Record<string, boolean>
  /** At 0 hit points, the hit points are shown instead of the death saves, to heal. */
  hpAt0: boolean
  iq: string
  /** The kind of item being browsed to add, or all. */
  addk: string
  /** What the player has picked in an open row, such as a spell's slot and way of casting it. */
  pick: Record<string, string>
  /** For each open choice, the option whose rules it shows. */
  read: Record<string, string>
  /** A rest being taken, on a copy until it is finished: what it changes, and the Hit Dice it lets the character roll. */
  rest?: RestUi
}

export interface RestUi {
  /** The rest whose tab is open. */
  id: string; key: string
  /** Hit points before the rest and on the copy. */
  hp: { was: number; now: number; max: number }
  /** The pools of dice the rest lets the character spend one at a time (Hit Dice), a row for each size, with what each
   *  roll came to and healed. */
  dice: { from: string; activity: string; key: string; name: string; die: string; now: number; max: number; rolls: { roll: number; heal: number }[] }[]
  /** Anything else the rest offers to do. */
  offers: { from: string; activity: string; name: string }[]
  back: { name: string; was: string; now: string }[]
  left: string[]
}

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const ord = (l: number) => (l === 0 ? 'Cantrip' : `${l}${l === 1 ? 'st' : l === 2 ? 'nd' : l === 3 ? 'rd' : 'th'}`)
/** A rule's text, as the book's markdown sets it: run-in headings in bold italic, headings, tables, lists, and asides. */
const inline = (t: string) => esc(t)
  .replace(/(?:\*\*\*|_\*\*)(.+?)(?:\*\*\*|\*\*_)/g, '<b><i>$1</i></b>')
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/(^|[^\w*])[*_](?=\S)(.+?)(?<=\S)[*_](?![\w*])/g, '$1<i>$2</i>')
const para = (t: string): string => {
  const lines = t.split('\n').map((l) => l.trimEnd())
  let h = ''
  for (let i = 0; i < lines.length;) {
    const l = lines[i].trim()
    const run = (re: RegExp) => { const xs: string[] = []; while (i < lines.length && re.test(lines[i].trim())) xs.push(lines[i++].trim()); return xs }
    if (!l) { i++; continue }
    if (/^#{1,6} /.test(l)) { h += `<p class="mh">${inline(l.replace(/^#+ /, ''))}</p>`; i++; continue }
    if (l.startsWith('|')) {
      // Rows above the |---| line are the header. A cell followed straight by more pipes spans one more column for
      // each (MultiMarkdown's way), and an empty header cell under a heading lets that heading reach down through it.
      type Cell = { t: string; span: number; down: number; col: number }
      const cells = (r: string) => {
        const cs: Cell[] = []
        let col = 0
        for (const c of r.slice(1, r.endsWith('|') ? -1 : undefined).split('|')) {
          if (c === '' && cs.length) { cs[cs.length - 1].span++; col++; continue }
          cs.push({ t: c.trim(), span: 1, down: 1, col: col++ })
        }
        return cs
      }
      const all = run(/^\|/)
      const at = all.findIndex((r) => /^\|(\s*:?-+:?\s*\|)+$/.test(r))
      const head = (at > 0 ? all.slice(0, at) : all.slice(0, 1)).map(cells), body = (at > 0 ? all.slice(at + 1) : all.slice(1)).map(cells)
      for (let r = 1; r < head.length; r++) head[r] = head[r].filter((c) => {
        const above = head.slice(0, r).findLast((row) => row.some((a) => a.col === c.col))?.find((a) => a.col === c.col)
        if (c.t || c.span > 1 || !above?.t || above.span > 1) return true
        above.down++
        return false
      })
      // A column of only numbers and dashes is centered, its heading with it.
      const figure = /^([+−-]?\d+(\/\d+)?|[—–-]|\+?\d+ ft\.?|\d*d\d+)$/
      const cols = Math.max(...body.map((r) => r.reduce((n, c) => n + c.span, 0)))
      const centered = new Set([...Array(cols).keys()].filter((i) => body.every((r) => { const c = r.find((x) => x.col === i); return !c || c.span > 1 || figure.test(c.t) })))
      const tag = (k: string, c: Cell) => `<${k}${c.span === 1 && centered.has(c.col) ? ' class="n"' : ''}${c.span > 1 ? ` colspan="${c.span}"` : ''}${c.down > 1 ? ` rowspan="${c.down}"` : ''}>${inline(c.t)}</${k}>`
      h += `<div class="mtw"><table class="mt"><thead>${head.map((r) => `<tr>${r.map((c) => tag('th', c)).join('')}</tr>`).join('')}</thead><tbody>${body.map((r) => `<tr>${r.map((c) => tag('td', c)).join('')}</tr>`).join('')}</tbody></table></div>`
      continue
    }
    if (/^[-*•] /.test(l)) { h += `<ul class="ml">${run(/^[-*•] /).map((x) => `<li>${inline(x.slice(2))}</li>`).join('')}</ul>`; continue }
    if (/^\d+\. /.test(l)) { h += `<ol class="ml">${run(/^\d+\. /).map((x) => `<li>${inline(x.replace(/^\d+\. /, ''))}</li>`).join('')}</ol>`; continue }
    if (l.startsWith('>')) { h += `<div class="mq">${para(run(/^>/).map((x) => x.replace(/^> ?/, '')).join('\n'))}</div>`; continue }
    h += `<p>${inline(l)}</p>`; i++
  }
  return h
}
/** The same text without its marks, for a line or a tooltip. */
const flat = (t: string) => t.replace(/^#+ |^> ?|\*\*\*|\*\*|(?<![\w*])[*_]|[*_](?![\w*])/gm, '')
const num = (v: unknown) => (typeof v === 'number' ? v : v === undefined ? '—' : esc(v))

/** A roll: what it adds, marked when the rules about it give it advantage or disadvantage, which its title names. */
const rollBtn = (r: RollView, label: string, cls = '', under = '') => {
  const why = [r.advantage.length ? `advantage from ${r.advantage.join(', ')}` : '', r.disadvantage.length ? `disadvantage from ${r.disadvantage.join(', ')}` : ''].filter(Boolean).join(' and ')
  const mode = r.mode ? `${r.mode[0].toUpperCase()}${r.mode.slice(1)}: ${esc(r.mode === 'advantage' ? r.advantage.join(', ') : r.disadvantage.join(', '))}` : why ? `No advantage: ${esc(why)} cancel` : ''
  const marked = r.mode ? ` ${r.mode === 'advantage' ? 'adv' : 'dis'}` : ''
  const title = [mode, r.atTimes.length ? `At times: ${esc(r.atTimes.join('; '))}` : ''].filter(Boolean).join('. ')
  return `<span class="roll${marked} ${cls}"${title ? ` title="${esc(label)}. ${title}"` : ''}>${signed(r.total)}${under ? `<span class="lb">${esc(under)}</span>` : ''}</span>`
}
const dmgBtn = (d: DamageView) => /\d*d\d+/.test(d.dice) ? `<span class="roll">${esc(d.label)}</span>` : `<span>${esc(d.label)}</span>`
const pips = (p: PoolView, shape: 'pip' | 'dia' = 'pip') => {
  if (p.max > 12) return `<span class="pcount"><button class="btn quiet step" data-act="pool" data-k="${esc(p.key)}" data-n="${p.current - 1}" aria-label="Spend one ${esc(p.name)}" ${p.current < 1 ? 'disabled' : ''}>−</button><b>${p.current}</b><span class="ab">/ ${p.max}</span><button class="btn quiet step" data-act="pool" data-k="${esc(p.key)}" data-n="${p.current + 1}" aria-label="Regain one ${esc(p.name)}" ${p.current >= p.max ? 'disabled' : ''}>+</button></span>`
  let h = ''
  for (let i = 0; i < p.max; i++) h += `<button class="${shape} ${i < p.current ? '' : 'o'}" data-act="pool" data-k="${esc(p.key)}" data-n="${i < p.current && i === p.current - 1 ? i : i + 1}" aria-label="${esc(p.name)} ${i + 1}: ${i < p.current ? 'left' : 'spent'}"></button>`
  // Past its maximum (a spell slot Font of Magic made), each one more is a dashed pip; a tap spends it.
  for (let i = p.max; i < p.current; i++) h += `<button class="${shape} made" data-act="pool" data-k="${esc(p.key)}" data-n="${i}" aria-label="${esc(p.name)} ${i + 1}: made, past the maximum"></button>`
  return `<span class="pips">${h}</span>`
}
const nameBtn = (k: string, name: string, text: string, ui: Ui) => text
  ? `<button class="sname" data-act="open" data-k="${esc(k)}" aria-expanded="${!!ui.open[k]}">${esc(name)}</button>` : `<span class="nm">${esc(name)}</span>`
const textBelow = (k: string, text: string, ui: Ui) => ui.open[k] && text ? `<div class="detail rowtext">${para(text)}</div>` : ''
const poolLine = (p: PoolView) => `${pips(p)}${p.max <= 12 ? `<span class="ab">${p.current} / ${p.max}</span>` : ''}${p.recovers.length ? `<span class="ab rec">${esc(p.recovers.join(' · '))}</span>` : ''}`
// Pools of one name side by side (a multiclass character's Hit Dice) name it once.
const headPool = (p: PoolView, i = 0, all: PoolView[] = []) => `<span class="hp1" title="${esc([p.name, ...p.recovers.map((r) => r.startsWith('after ') ? `back ${r}` : `back on ${r}`)].join(' · '))}"><span class="k">${all[i - 1]?.name === p.name ? '' : esc(p.name)}${p.die ? ` ${esc(p.die)}` : ''}</span>${pips(p)}</span>`

const sunRays = Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4, c = Math.sin(a + Math.PI / 2), n = Math.sin(a), r = i % 2 ? 7.4 : 8.8
  return `<line x1="${(20 + 5.4 * c).toFixed(1)}" y1="${(20 + 5.4 * n).toFixed(1)}" x2="${(20 + r * c).toFixed(1)}" y2="${(20 + r * n).toFixed(1)}"/>` }).join('')
const sun = (cls: string) => `<g class="sun ${cls}"><circle cx="20" cy="20" r="3.2"/>${sunRays}</g>`
const seal = (p: PoolView) => { const on = p.current > 0
  return `<button class="seal ${on ? 'on' : ''}" data-act="pool" data-k="${esc(p.key)}" data-n="${on ? 0 : 1}" aria-pressed="${on}" aria-label="${esc(p.name)}" title="${esc(p.name)}${on ? '' : ': none'}"><svg viewBox="0 0 40 40" aria-hidden="true">
    <defs><radialGradient id="sealWax" cx=".34" cy=".28" r=".85"><stop offset="0" class="w0"/><stop offset=".5" class="w1"/><stop offset="1" class="w2"/></radialGradient></defs>
    <path class="wax" d="M37.2 15.9Q37.6 20.0 36.6 23.7Q35.5 27.5 33.5 30.9Q31.4 34.3 27.6 35.5Q23.8 36.6 19.9 37.1Q16.0 37.6 12.5 35.7Q9.0 33.8 6.8 30.6Q4.7 27.4 3.3 23.7Q2.0 20.0 3.3 16.3Q4.7 12.6 6.8 9.3Q8.9 6.0 12.5 4.7Q16.2 3.4 20.0 3.4Q23.8 3.3 27.5 4.7Q31.1 6.1 34.0 9.0Q36.9 11.9 37.2 15.9Z"/>
    <circle class="well" cx="20" cy="20" r="12.6"/><circle class="lip" cx="20.5" cy="20.6" r="12.6"/>${sun('shade')}${sun('lit')}</svg></button>` }

const deathSaves = ['death-save-successes', 'death-save-failures']
/** A name less the words it shares with the others at its start: "Successes" of "Death Save Successes". */
// At 0 hit points the cell's label is a switch between the death saves and the hit points, to heal.
const hpSwitch = (hp: boolean) => `<span class="k hsw" role="group" aria-label="At 0 hit points, show"><button data-act="hpAt0" data-v="" aria-pressed="${!hp}">Death Saves</button><button data-act="hpAt0" data-v="1" aria-pressed="${hp}">Hit Points</button></span>`
// Death save marks: successes in the sheet's blue, failures in red. `from` is the index of the first set given.
const savePips = (ps: PoolView[], from = 0) => ps.map((p, k) => k + from ? pips(p).replaceAll('class="pip ', 'class="pip bad ') : pips(p)).join('')
const unshared = (name: string, all: string[]) => {
  const w = name.split(' ')
  let n = 0
  while (n < w.length - 1 && all.every((x) => x.split(' ')[n] === w[n])) n++
  return w.slice(n).join(' ')
}

// Left page ---------------------------------------------------------------------------------
// Every condition is printed, faint; one that is set is ringed in red, as if circled in pen, and a tap sets or clears
// it. A condition with levels (Exhaustion) counts in marks after its name: a tap sets that level, and a tap on the
// highest set takes one back.
const condList = (s: Sheet) => [...s.conditions.filter((c) => !c.levels), ...s.conditions.filter((c) => c.levels)].map((c) => {
    if (!c.levels) { const on = s.states.some((x) => x.id === c.id)
      return `<button class="cw ${on ? 'on' : ''}" data-act="state" data-id="${esc(c.id)}" aria-pressed="${on}" title="${esc(flat(c.text))}">${esc(c.name)}</button>` }
    const at = s.states.find((x) => x.id === c.id)?.level ?? 0
    return `<span class="cw lv ${at ? 'on' : ''}"><span title="${esc(flat(c.text))}">${esc(c.name)}</span><span class="pips">${Array.from({ length: c.levels }, (_, k) => `<button class="pip bad ${k < at ? '' : 'o'}" data-act="level" data-id="${esc(c.id)}" data-n="${k + 1 === at ? k : k + 1}" aria-label="${esc(c.name)} ${k + 1}"></button>`).join('')}</span></span>` }).join('')

// A skill's proficiency as one mark: empty, half filled, filled, or (expertise) a filled dot ringed, all within one box.
// One small drawing per mark, so a ring and its dot stay concentric at any zoom. Expertise is the largest.
const profMark = (n: number) => { const [cls, title, art] = n >= 2 ? ['exp', 'Expertise', '<circle cx="5.5" cy="5.5" r="4.75" fill="none" stroke-width="1.5"/><circle cx="5.5" cy="5.5" r="2.5" stroke="none"/>']
  : n >= 1 ? ['prof', 'Proficient', '<circle cx="5.5" cy="5.5" r="4.5" stroke="none"/>']
  : n > 0 ? ['half', 'Half proficiency', '<circle cx="5.5" cy="5.5" r="3.9" fill="none" stroke-width="1.2"/><path d="M5.5 1.6a3.9 3.9 0 0 0 0 7.8z" stroke="none"/>']
  : ['', 'Not proficient', '<circle cx="5.5" cy="5.5" r="3.9" fill="none" stroke-width="1.2"/>']
  return `<svg class="pm ${cls}" viewBox="0 0 11 11" role="img" aria-label="${title}"><title>${title}</title>${art}</svg>` }
const rows = (xs: [string, string][]) => xs.map(([a, b]) => `<tr><td>${esc(a)}</td><td class="n">${b}</td></tr>`).join('')
// On the phone initiative is listed with the skills, in its place by name: it acts like one, though no rule calls it one.
const skillTable = (s: Sheet, initiative = false) => {
  const all = initiative ? [...s.skills, { id: 'initiative', name: 'Initiative', ability: s.initiativeAbility, roll: s.initiative, proficiency: s.initiativeProficiency }].sort((a, b) => a.name.localeCompare(b.name)) : s.skills
  const skills = all.map((k) => `<tr class="${k.proficiency ? 'p' : ''}"><td class="pp">${profMark(k.proficiency)}</td><td${k.id in s.passives ? ` title="Passive ${esc(k.name)} ${num(s.passives[k.id])}"` : ''}>${esc(k.name)}</td><td class="ab">${esc(k.ability)}</td><td class="n">${rollBtn(k.roll, k.name)}</td></tr>`).join('')
  return `<h2>Skills</h2><table class="rows skills"><tbody>${skills}</tbody></table>`
}
const senseRows = (s: Sheet) => rows(s.senses.map((x) => [x.name, `${num(x.range)} ft`]))
const defenseRows = (s: Sheet) => s.defenses.map((d) => `<tr><td>${esc(d.label)}</td><td>${esc(d.names.join(', '))}</td></tr>`).join('')

export function left(s: Sheet, ui: Ui): string {
  const conds = condList(s)
  const saves = deathSaves.map((k) => s.pools.find((p) => p.key === k)).filter((p) => p !== undefined)
  const dying = s.hp.max > 0 && s.hp.current <= 0 && saves.length === deathSaves.length
  const abil = s.abilities.map((a) => `<div><span class="k">${esc(a.name)}</span><span class="sc">${num(a.score)}</span><span class="cs"><span class="cv"><span class="lb">Check</span>${rollBtn(a.check, `${a.name} check`)}</span><span class="cv ${a.saveProficient ? 'p' : ''}"><span class="lb" title="${a.saveProficient ? 'Proficient' : 'Not proficient'}">${a.saveProficient ? '<span class="pd"></span>' : ''}Save</span>${rollBtn(a.save, `${a.name} save`)}</span></span></div>`).join('')
  // A rule's tracker is in view while it applies or holds something (death saves at 0 hit points); else it waits.
  const shown = s.pools.filter((p) => p.shown && !deathSaves.includes(p.key))
  return `<div class="lin" id="lin">
  <div class="top"><div class="nameln"><h1>${esc(s.name)}</h1>${s.inspiration ? seal(s.inspiration) : ''}${shown.filter((p) => !p.byRest).map(headPool).join('')}</div>${restBtns(s)}<p class="ident">${esc(s.ident)}</p>${shown.some((p) => p.byRest) ? `<div class="hpools">${shown.filter((p) => p.byRest).map(headPool).join('')}</div>` : ''}</div>
  <div class="abil">${abil}</div>
  <div class="strip">
    <div class="hpc ${s.hp.max && s.hp.current / s.hp.max <= 0.25 ? 'hp-low' : ''} ${dying ? ui.hpAt0 ? 'hp' : 'ds' : 'plain'}">
      <form class="hpx stack" data-form="hp"><button class="btn heal" name="do" value="heal" aria-label="Heal" title="Heal">+</button><input class="amt" id="hpAmt" name="amount" inputmode="numeric" pattern="[0-9]*" aria-label="Hit points to heal or lose"><button class="btn harm" name="do" value="damage" aria-label="Take damage" title="Take damage">−</button></form>
      <span class="k hl">Hit Points</span>${saves.length === deathSaves.length ? hpSwitch(ui.hpAt0) : ''}
      <div class="hpb"><div class="hpn"><span class="big" aria-label="${s.hp.current} of ${s.hp.max} hit points">${s.hp.current}</span><span class="hps">/</span><span class="big" aria-hidden="true">${s.hp.max}</span></div>
      <form class="tmp" data-form="temp"><label class="lb" for="hpTemp">Temp</label><input id="hpTemp" name="temp" inputmode="numeric" pattern="[0-9]*" value="${s.hp.temp || ''}" placeholder="0" aria-label="Temporary hit points"></form></div>
      ${saves.length === deathSaves.length ? `<div class="dsv">${saves.map((p, k) => `<div>${savePips([p], k)}<span class="k">${esc(unshared(p.name, saves.map((x) => x.name)))}</span></div>`).join('')}</div>` : ''}
    </div>
    <div><span class="k" title="Armor Class">AC</span><span class="big">${num(s.ac)}</span></div>
    <div><span class="k">Initiative</span>${rollBtn(s.initiative, 'Initiative', 'big')}</div>
    <div><span class="k">Speed</span><div>${s.speeds.slice(0, 1).map((m) => `<span class="big">${num(m.speed)}<small> ft</small></span>`).join('')}${s.speeds.slice(1).map((m) => `<span class="small">${esc(m.name)} ${num(m.speed)} ft</span>`).join('')}</div></div>
    <div><span class="k">Proficiency</span><div><span class="big">${typeof s.proficiencyBonus === 'number' ? signed(s.proficiencyBonus) : num(s.proficiencyBonus)}</span><span class="k">Bonus</span></div></div>
  </div>
  <div class="conds" id="conds" role="group" aria-label="Conditions">${conds}</div>
  ${skillTable(s)}
  ${s.senses.length || s.defenses.length ? `<div class="cols">
    ${s.senses.length ? `<div><h2>Senses</h2><table class="rows"><tbody>${senseRows(s)}</tbody></table></div>` : ''}
    ${s.defenses.length ? `<div><h2>Defenses</h2><table class="rows"><tbody>${defenseRows(s)}</tbody></table></div>` : ''}
  </div>` : ''}</div>`
}

const hpForm = (s: Sheet, id = 'hp') => `<form class="hpx" data-form="hp"><input class="amt" id="${id}Amt" name="amount" inputmode="numeric" pattern="[0-9]*" placeholder="0" aria-label="Hit points to heal or lose"><button class="btn heal" name="do" value="heal">Heal</button><button class="btn harm" name="do" value="damage">Damage</button><label class="hpf"><span class="ab">Temp</span><input id="${id}Temp" name="temp" inputmode="numeric" pattern="[0-9]*" value="${s.hp.temp}" aria-label="Temporary hit points"></label><button class="btn quiet" name="do" value="temp" aria-label="Set temporary hit points">Set</button></form>`

const restBtns = (s: Sheet) => s.rests.length ? `<span class="rests">${s.rests.map((r) => `<button class="btn quiet" data-act="rest" data-id="${esc(r.id)}" data-k="${esc(r.key)}">${esc(r.label)}</button>`).join('')}</span>` : ''

export function restDialog(s: Sheet, ui: Ui): string {
  const r = ui.rest
  if (!r) return ''
  const tabs = s.rests.map((x) => x.id === r.id && x.key === r.key
    ? `<button role="tab" aria-selected="true" class="on"><span>${esc(x.label)}</span></button>`
    : `<button role="tab" aria-selected="false" data-act="rest" data-id="${esc(x.id)}" data-k="${esc(x.key)}"><span>${esc(x.label)}</span></button>`).join('')
  const pct = (n: number) => (r.hp.max ? Math.max(0, Math.min(100, (n / r.hp.max) * 100)) : 0)
  const low = Math.min(r.hp.was, r.hp.now), gain = r.hp.now - r.hp.was
  const hp = `<div class="rhp"><span class="k">Hit Points</span><span class="gauge"><i style="width:${pct(low)}%"></i>${gain > 0 ? `<i class="gain" style="width:${pct(r.hp.now) - pct(low)}%"></i>` : ''}</span>
    <span class="n">${r.hp.now}<small> / ${r.hp.max}</small>${gain > 0 ? `<span class="up">+${gain}</span>` : ''}</span></div>`
  // A pool's pips run ten to a row at most, and past ten split into rows as even as they come: 17 is 9 and 8.
  const dice = r.dice.map((d) => {
    const per = Math.ceil(d.max / Math.max(1, Math.ceil(d.max / 10)))
    return `<div class="rdice"><div><div class="t"><span class="k">${esc(d.name)}</span><b>${esc(d.die)}</b><span class="c">${d.now} of ${d.max}</span></div>
      <span class="rpips" style="grid-template-columns:repeat(${per},18px)">${Array.from({ length: d.max }, (_, k) => `<i class="pip static${k < d.now ? '' : ' o'}"></i>`).join('')}</span></div>
      <button class="btn" data-act="offer" data-from="${esc(d.from)}" data-a="${esc(d.activity)}" data-pool="${esc(d.key)}" ${d.now ? '' : 'disabled'}>Roll ${esc(d.die)}</button>
      ${d.rolls.length ? `<div class="rlog">${d.rolls.map((x) => `<span>Rolled ${x.roll}, <b>+${x.heal}</b></span>`).join('')}</div>` : ''}</div>`
  }).join('')
  const offers = r.offers.map((o) => `<div class="rdice"><span>${esc(o.name)}</span><button class="btn" data-act="offer" data-from="${esc(o.from)}" data-a="${esc(o.activity)}">${esc(o.name)}</button></div>`).join('')
  const rows = (xs: RestUi['back']) => `<ul class="chg">${xs.map((x) => `<li><span>${esc(x.name)}</span><span>${x.was ? `<span class="was">${esc(x.was)} →</span> ` : ''}${esc(x.now)}</span></li>`).join('')}</ul>`
  const take = s.rests.find((x) => x.id === r.id && x.key === r.key)?.name ?? 'Rest'
  return `<div class="scrim" data-act="restClose"></div><div class="dialog rest" role="dialog" aria-modal="true" aria-label="Rest">
  <div class="rtabs"><div role="tablist">${tabs}</div><button class="x" data-act="restClose" aria-label="Close">×</button></div>
  ${hp}${dice || offers ? `<div class="rspend">${dice}${offers}</div>` : ''}
  ${r.back.length ? `<p class="rk">${dice || offers ? 'Also comes back' : 'Comes back'}</p>${rows(r.back)}` : ''}
  ${r.left.length ? `<p class="rk">By hand</p>${rows(r.left.map((x) => ({ name: x, was: '', now: '' })))}` : ''}
  <button class="btn go" data-act="restTake">${esc(take)}</button></div>`
}

// Right page --------------------------------------------------------------------------------
/** A row of filters, each with a shorter label for the phone where it has one. */
const filt = (group: string, cur: string, opts: ([string, string] | [string, string, string])[], cls = '') =>
  `<div class="filt ${cls}" role="group" aria-label="Show">${opts.map(([v, l, short]) => `<button data-act="filt" data-g="${group}" data-v="${esc(v)}" aria-pressed="${cur === v}"${short ? ` aria-label="${esc(l)}"` : ''}>${short ? `<span class="lf">${esc(l)}</span><span class="sf" aria-hidden="true">${esc(short)}</span>` : esc(l)}</button>`).join('')}</div>`

const attackRow = (a: AttackView, ui: Ui, shared: string[] = []) => {
  const k = `a:${a.id}:${a.key}:${a.name}`, label = a.variant ? `${a.name}, ${a.variant}` : a.name
  const text = a.mastery ? `${a.text}\n\n***Mastery: ${a.mastery.name}.*** ${a.mastery.text}` : a.text
  return `<div class="acts row"><span>${nameBtn(k, a.name, text, ui)}${a.variant && a.variant.toLowerCase() !== a.range.toLowerCase() ? ` <span class="var">${esc(a.variant)}</span>` : ''}${a.mastery ? `<span class="mast" title="${esc(flat(a.mastery.text))}">Mastery: ${esc(a.mastery.name)}</span>` : ''}${a.times ? ` ×${a.times}` : ''}${a.source && a.source !== a.name ? `<span class="sub">${esc(a.source)}</span>` : ''}</span><span class="rng">${esc(a.range)}</span><span>${rollBtn(a.hit, `${label} attack`, 'hit')}</span><span>${a.damage.map((d) => dmgBtn(d)).join(' + ')}</span><span class="nts note">${esc(a.hit.atTimes.filter((n) => !shared.includes(n)).join('; '))}</span></div>${textBelow(k, text, ui)}`
}
const saveRow = (v: SaveView, ui: Ui) => {
  const k = `v:${v.id}:${v.key}`
  return `<div class="acts row"><span>${nameBtn(k, v.name, v.text, ui)}${v.source && v.source !== v.name ? `<span class="sub">${esc(v.source)}</span>` : ''}</span><span class="rng"></span><span class="hit">DC ${v.dc}</span><span>${v.damage.map((d) => dmgBtn(d)).join(' + ')}<span class="sub">${esc(v.ability)} save${v.half ? ', half on a success' : ''}</span></span><span class="nts"></span></div>${textBelow(k, v.text, ui)}`
}
/** Whether what using it spends is there to spend: its own uses, and enough of each pool it draws on. */
const usable = (a: ActivityView) => (a.pool ? a.pool.current > 0 : true) && a.spends.every((x) => x.pool.current >= x.amount)
/** For a cost paid from one of a group's pools, a button for each: a spell slot by its level, spent from the one picked. */
const payBtns = (a: ActivityView) => {
  if (!a.pays) return ''
  const label = (x: NonNullable<ActivityView['pays']>['pools'][number]) => x.level === undefined ? x.pool.name
    : a.pays!.pools.filter((y) => y.level === x.level).length > 1 ? `${ord(x.level)} · ${slotName(x.pool)}` : ord(x.level)
  return a.pays.pools.map((x) => `<button class="btn quiet usebtn way" data-act="use" data-from="${esc(a.id)}" data-a="${esc(a.key)}" data-res="${esc(a.pays!.resource)}" data-pool="${esc(x.pool.key)}" aria-label="${esc(`${a.name}: ${x.pool.name}`)}" ${usable(a) && x.pool.current > 0 ? '' : 'disabled'}>${esc(label(x))}</button>`).join('')
}
const activityRow = (a: ActivityView, ui: Ui, timed = false) => {
  const k = `x:${a.id}:${a.key}`
  // A pool it spends that isn't its own says how much is left after the cost: "1 Luck Point · 2 left".
  const when = [...timed && a.time ? [a.time] : [], ...a.costs, ...a.spends.map((x) => `${x.pool.current} left`), ...a.pool?.recovers.map((r) => `Back ${r.startsWith('after ') ? r : `on ${r}`}`) ?? []]
  const mid = a.pays ? `<span class="span wayb"><span class="nts">${esc(when.join(' · '))}</span>${payBtns(a)}</span>` : `<span class="rng nts span">${esc(when.join(' · '))}</span>`
  return `<div class="acts row${a.pays ? ' wayrow' : ''}"><span>${nameBtn(k, a.name, a.text ?? '', ui)}${!a.name.startsWith(a.source) ? `<span class="sub">${esc(a.source)}</span>` : ''}${a.does ? `<span class="does">${esc(a.does)}</span>` : ''}</span>${mid}<span class="use">${a.pool ? pips(a.pool) : ''}${a.pays ? '' : `<button class="btn quiet usebtn" data-act="use" data-from="${esc(a.id)}" data-a="${esc(a.key)}" ${usable(a) ? '' : 'disabled'}>Use</button>`}</span></div>${textBelow(k, a.text ?? '', ui)}`
}

/** Two or more ways of using one feature that spend one pool and whose names differ only in the middle
 *  ("Creating a 1st-Level Spell Slot", "Creating a 2nd-Level Spell Slot") are one row: a button for each by the words
 *  that differ, with its cost, under the words they share, and the pool they spend. The feature's ways of paying from
 *  a pool the player picks (turning a spell slot into points) join the row as a line of their own. */
const spendGroup = (xs: ActivityView[], ui: Ui, timed: boolean): { row: string; rest: ActivityView[] } | undefined => {
  const byPool = new Map<string, ActivityView[]>()
  for (const a of xs) if (!a.pool && !a.pays && a.spends.length === 1) (byPool.get(a.spends[0].pool.key) ?? byPool.set(a.spends[0].pool.key, []).get(a.spends[0].pool.key)!).push(a)
  const ys = [...byPool.values()].sort((a, b) => b.length - a.length)[0]
  if (!ys || ys.length < 2) return undefined
  const words = ys.map((a) => a.name.split(' '))
  const shared = (at: (w: string[], i: number) => string) => {
    let n = 0
    while (words.every((w) => n < w.length - 1 && at(w, n) === at(words[0], n))) n++
    return n
  }
  const pre = shared((w, i) => w[i]), suf = shared((w, i) => w[w.length - 1 - i])
  if (!pre && !suf || words.some((w) => w.length - pre - suf < 1)) return undefined
  const a0 = ys[0], pool = a0.spends[0].pool, k = `x:${a0.id}:${a0.key}`
  const head = [...words[0].slice(0, pre), ...words[0].slice(words[0].length - suf)].join(' ')
  const btns = ys.map((a, i) => { const amount = a.spends[0].amount, part = words[i].slice(pre, words[i].length - suf).join(' ')
    return `<button class="btn quiet usebtn way" data-act="use" data-from="${esc(a.id)}" data-a="${esc(a.key)}" aria-label="${esc(`${a.name}, ${a.costs.join(', ')}`)}" ${usable(a) ? '' : 'disabled'}>${esc(part)}<span class="cost">${amount}</span></button>` }).join('')
  const picks = xs.filter((a) => a.pays && !a.pool)
  const line = (label: string, time: string | undefined, body: string) => `<span class="wl"><span class="wk">${esc(label)}${time ? ` · ${esc(time)}` : ''}</span>${body}</span>`
  const time = (as: ActivityView[]) => timed && as.every((a) => a.time === as[0].time) ? as[0].time : undefined
  const row = `<div class="acts row wayrow"><span>${nameBtn(k, a0.source, a0.text ?? '', ui)}</span><span class="span wayb">${line(head, time(ys), btns)}${picks.map((a) => line(a.name, time([a]), payBtns(a))).join('')}</span><span class="use"><span class="ab">${esc(pool.name)}</span>${pips(pool)}</span></div>${textBelow(k, a0.text ?? '', ui)}`
  return { row, rest: xs.filter((a) => !ys.includes(a) && !picks.includes(a)) }
}

/** Activities in order, a feature's ways of spending one pool gathered on one row where they read as one choice. */
const activityRows = (as: ActivityView[], ui: Ui, timed = false) => {
  const bySource = new Map<string, ActivityView[]>()
  for (const a of as) (bySource.get(a.source) ?? bySource.set(a.source, []).get(a.source)!).push(a)
  return [...bySource.values()].map((xs) => {
    const g = spendGroup(xs, ui, timed)
    return g ? g.row + g.rest.map((a) => activityRow(a, ui, timed)).join('') : xs.map((a) => activityRow(a, ui, timed)).join('')
  }).join('')
}

export function actions(s: Sheet, ui: Ui): string {
  const turns = s.turn
  // A filter for a part of the turn the character no longer has anything in shows everything.
  const f = ['all', 'attacks', 'other', 'limited', ...turns.map((t) => t.key)].includes(ui.afilt) ? ui.afilt : 'all'
  const show = (k: string) => f === 'all' || f === k
  // A way of paying from a slot the player picks that takes no time (2024's turning a slot into Sorcery Points) is shown
  // with its feature's other ways of using it, where those take a turn's action.
  const joins = s.other.filter((a) => a.pays && !a.pool && turns.some((t) => t.activities.some((x) => x.source === a.source && x.spends.length)))
  const other = s.other.filter((a) => !joins.includes(a))
  const limited = [...s.turn.flatMap((t) => t.activities), ...s.other].filter((a) => a.pool || a.costs.length)
  let h = `<div class="tabhead"><h3>Actions</h3>${filt('afilt', f, [['all', 'All'], ['attacks', 'Attacks'], ...turns.map((t) => [t.key, t.name] as [string, string]), ...other.length ? [['other', 'Other']] as [string, string][] : [], ...limited.length ? [['limited', 'Limited Use']] as [string, string][] : []])}</div>`
  // What spends something the character keeps count of, gathered under one filter: what is left to spend.
  if (f === 'limited') return `${h}<h2>Limited Use</h2>${activityRows(limited, ui, true)}`
  const weapons = s.attacks.filter((a) => !a.id.startsWith('spell:'))
  // The attacks anyone can make go after the character's own, and the phone folds them away.
  const mine = weapons.filter((a) => !a.basic), basic = weapons.filter((a) => a.basic)
  const per = s.attacksPer.map((x) => `${x.times} attacks per ${x.action} action`).join(' · ')
  // A note every attack carries (a feat's reroll) is said once under the heading rather than on each row.
  const shared = weapons.length > 1 ? weapons[0].hit.atTimes.filter((n) => weapons.every((a) => a.hit.atTimes.includes(n))) : []
  if (show('attacks') && weapons.length) h += `<h2>Attacks${per ? `<span class="aside">${esc(per)}</span>` : ''}</h2>${shared.length ? `<p class="allnote"><span class="k">Every attack</span> ${esc(shared.join('; '))}</p>` : ''}<div class="acts hd"><span>Name</span><span>Range</span><span>Hit</span><span>Damage</span><span>Notes</span></div>${mine.map((a) => attackRow(a, ui, shared)).join('')}${
    basic.length && mine.length ? `<button class="basictog" data-act="open" data-k="basicAtk" aria-expanded="${!!ui.open.basicAtk}">${ui.open.basicAtk ? 'Hide the attacks anyone can make' : `Attacks anyone can make (${basic.length})`}</button>` : ''}<div class="basic ${ui.open.basicAtk || !mine.length ? 'open' : ''}">${basic.map((a) => attackRow(a, ui, shared)).join('')}</div>`
  for (const t of turns) {
    if (!show(t.key)) continue
    const mine = joins.filter((a) => t.activities.some((x) => x.source === a.source && x.spends.length) && !turns.slice(0, turns.indexOf(t)).some((u) => u.activities.some((x) => x.source === a.source && x.spends.length)))
    const rows = [...t.attacks.map((a) => attackRow(a, ui)), ...t.saves.map((v) => saveRow(v, ui)), activityRows([...t.activities, ...mine], ui),
      t.spells ? `<div class="acts row"><span><span class="nm">${esc(t.name)} Spells</span></span><span class="rng nts span">${t.spells} ${t.spells === 1 ? 'spell' : 'spells'} ready to cast</span><span class="use"><button class="btn quiet" data-act="goSpells" data-f="${esc(t.key)}">View on Spells</button></span></div>` : ''].join('')
    h += `<h2 class="sec">${esc(t.name)}</h2>${rows}`
  }
  if (show('other') && other.length) h += `<h2 class="sec">Other</h2>${activityRows(other, ui)}`
  return h
}

/** Casting a spell. The row's Cast button casts it the plain way with a free cast while there is one, else the lowest
 *  slot it can take. Its ▾ opens a menu of every way to pay, each casting on a tap, and the variants that change the
 *  casting (Metamagic), toggled on before the way to pay is tapped. */
/** A slot pool's name without the level its section already gives: "Spell Slot 2" is "Spell Slots". */
const slotName = (p: PoolView) => p.name.replace(/ \d+$/, 's').replace(/ss$/, 's')
const castBtn = (sp: SpellView, c: SpellView['casts'][number], label: string, pool?: string, disabled = false, cls = 'btn quiet usebtn') =>
  `<button class="${cls}" data-act="cast" data-from="${esc(sp.id)}" data-a="${esc(c.key)}" data-n="${esc(sp.name)}"${c.ability ? ` data-ab="${esc(c.ability)}"` : ''}${pool ? ` data-pool="${esc(pool)}"` : ''} ${disabled ? 'disabled' : ''}>${label}</button>`
const pickedRow = (x: Sheet['spellPicks'][number]['spells'][number], mark: boolean) =>
  `<li class="${mark && !x.onSheet ? 'off' : ''}"><span>${esc(x.name)}</span><span class="ab">${x.level ? ord(x.level) : 'Cantrip'}${mark && x.onSheet ? ' · Prepared' : ''}</span></li>`
type Pay = { key?: string; label: string; left?: number; level: number; note?: string }
const castWays = (s: Sheet, sp: SpellView, ui: Ui) => {
  const [main, ...variants] = sp.casts
  if (!main) return ''
  const own = sp.pool && sp.pool.current > 0 ? sp.pool : undefined
  const slots = s.slots.filter((x) => x.level >= sp.level && x.pool.current > 0)
  // Every way to pay for a casting, cheapest first: the spell's own free cast, then each slot by level.
  const paysFor = (c: SpellView['casts'][number]): Pay[] => c.slotted
    ? [...own ? [{ key: own.key, label: 'Free cast', left: own.current, level: sp.level, note: own.recovers.join(', ') }] : [],
      ...slots.map((x) => ({ key: x.pool.key, left: x.pool.current, level: x.level,
        label: `${ord(x.level)}-level ${s.slots.filter((y) => y.level === x.level).length > 1 ? slotName(x.pool).toLowerCase().replace(/s$/, '') : 'slot'}` }))]
    : sp.pool ? own ? [{ key: own.key, label: 'Cast', left: own.current, level: sp.level, note: own.recovers.join(', ') }] : []
    : [{ label: 'Cast', level: sp.level }]
  const first = paysFor(main)[0]
  const label = first && main.slotted && first.key !== own?.key && first.level !== sp.level ? `Cast <span class="lvl">${ord(first.level)}</span>` : 'Cast'
  const plainBtn = castBtn(sp, main, label, first?.key, !first)
  if (!variants.length && paysFor(main).length < 2) return plainBtn
  const k = `m:${sp.id}`, open = !!ui.open[k]
  // A variant whose cost isn't there to spend can't be toggled on, and one that was falls back to the plain casting.
  const affords = (c: SpellView['casts'][number]) => c.spends.every((x) => x.pool.current >= x.amount)
  const way = variants.find((c) => c.key === ui.pick[`w:${sp.id}`] && affords(c)) ?? main
  // What the casting does at each level, where that changes with the slot.
  const doesAt = (level: number) => { if (!sp.bySlot.length) return ''
    const up = sp.bySlot.find((b) => b.level === level)
    return `${up?.times ? `${up.times} × ` : ''}${(up?.damage ?? sp.damage).map((d) => d.label).join(' + ')}` }
  const item = (c: SpellView['casts'][number], p: Pay) => castBtn(sp, c,
    `<span class="mn">${esc(p.label)}</span>${p.left !== undefined ? `<span class="ml">${p.left} left</span>` : ''}${p.note || doesAt(p.level) ? `<span class="mx">${esc([doesAt(p.level), p.note].filter(Boolean).join(' · '))}</span>` : ''}`, p.key, false, 'mi')
  const pays = paysFor(way)
  const families = [...new Set(variants.map((c) => c.family ?? ''))]
  const menu = open ? `<div class="cmenu" role="menu">${pays.map((p) => item(way, p)).join('') || `<span class="mi none">Nothing left to cast it with</span>`}${families.map((f) => `${f ? `<span class="cmh">${esc(f)}</span>` : '<span class="cmh"></span>'}${variants.filter((c) => (c.family ?? '') === f).map((c) =>
    `<button class="mi mt${c === way ? ' on' : ''}" data-act="pick" data-k="w:${esc(sp.id)}" data-v="${esc(c === way ? main.key : c.key)}" aria-pressed="${c === way}"${affords(c) ? '' : ' disabled'}><span class="mn">${esc(c.label)}</span><span class="ml">${esc(c.costs.join(', '))}</span>${c.time && c.time !== main.time ? `<span class="mx">${esc(c.time)}</span>` : ''}</button>`).join('')}`).join('')}</div>` : ''
  return `<span class="csplit">${plainBtn}<button class="btn quiet usebtn more" data-act="open" data-k="${esc(k)}" aria-expanded="${open}" aria-haspopup="menu" aria-label="Ways to cast ${esc(sp.name)}">▾</button>${menu}</span>`
}

const spellRow = (s: Sheet, sp: SpellView, ui: Ui) => {
  const open = ui.open[`s:${sp.id}`]
  const cast = castWays(s, sp, ui)
  const hit = sp.hit ? rollBtn(sp.hit, `${sp.name} attack`, 'hit') : sp.dc ? `<span class="hit">DC ${sp.dc.dc} ${esc(sp.dc.ability)}</span>` : ''
  const eff = sp.damage.map((d) => dmgBtn(d)).join(' + ')
  // Casts the spell gives without a slot sit beside its Cast button as pips; what they are is in the title.
  const free = sp.pool ? `<span class="free" title="${sp.casts[0]?.slotted ? `Free cast${sp.pool.max > 1 ? 's' : ''}` : 'Uses'}${sp.pool.recovers.length ? ` · ${esc(sp.pool.recovers.join(', '))}` : ''}">${pips(sp.pool)}</span>` : ''
  return `<div class="srow"><div class="sp"><span><button class="sname" data-act="open" data-k="s:${esc(sp.id)}" aria-expanded="${!!open}">${esc(sp.name)}</button></span>
   <span class="t time">${esc(sp.time)}</span><span class="t range">${esc(sp.range)}</span><span>${hit}</span><span class="c eff">${eff}</span><span class="c dur"><span class="cm"${sp.concentration ? ' title="Concentration" aria-label="Concentration">c' : '>'}</span><span>${esc(sp.concentration ? sp.duration.replace(/^up to /i, '') : sp.duration).replace(/(\d) /g, '$1&nbsp;')}</span></span><span class="act">${free}${cast}</span><span class="meta">${esc([sp.time, sp.range, sp.concentration ? `Concentration, ${sp.duration}` : sp.duration].filter(Boolean).join(' · '))}</span></div>
   ${open ? `<div class="detail"><span class="meta">${esc([sp.level ? `${ord(sp.level)}-level ${sp.school}` : `${sp.school} cantrip`, sp.components, sp.how].filter(Boolean).join(' · '))}</span>${para(sp.text)}</div>` : ''}</div>`
}

/** The Spells tab. With the character's choices worked out, each spell choice opens here to be picked from, so spells
 *  are prepared where they are cast. */
export function spells(s: Sheet, ui: Ui, cl?: ChoicesView): string {
  const f = ui.sfilt, q = ui.sq.trim().toLowerCase()
  const levels = [...new Set([...s.spells.map((x) => x.level), ...s.slots.map((x) => x.level)])].sort((a, b) => a - b)
  const timeKeys = [...new Set(s.spells.flatMap((x) => x.times))]
  const turnName = (k: string) => s.turn.find((t) => t.key === k)?.name ?? k
  const pass = (x: SpellView) => (!q || `${x.name} ${x.text}`.toLowerCase().includes(q)) && (f === 'all' || f === `l${x.level}` || x.times.includes(f) || (f === 'conc' && x.concentration))
  // Castings alike in all but their source (a Bard and a Warlock both on Charisma) share a line that names each class,
  // or each source when no class is among them.
  const same = (a: (typeof s.spellcasting)[number], b: (typeof s.spellcasting)[number]) => a.dc === b.dc && a.attack === b.attack && a.ability === b.ability
  const casting = s.spellcasting.filter((c, i, all) => all.findIndex((o) => same(o, c)) === i).map((c) => {
    const alike = s.spellcasting.filter((o) => same(o, c)), named = alike.some((o) => o.byClass) ? alike.filter((o) => o.byClass) : alike
    return { ...c, source: [...new Set(named.map((o) => o.source))].join(' · ') }
  })
  // The levels on one row, which the phone shortens to numbers, and when they're cast on another.
  const levelFilt = filt('sfilt', f, [['all', 'All'], ...levels.map((l) => [`l${l}`, ord(l), l ? String(l) : ord(l)] as [string, string, string])], 'lv')
  const whenFilt = filt('sfilt', f, [...timeKeys.map((k) => [k, turnName(k), turnName(k).split(' ')[0]] as [string, string, string]), ['conc', 'Concentration', 'Conc.']], 'wh')
  let h = `<div class="tabhead"><h3>Spells</h3><div class="filts">${levelFilt}${whenFilt}</div>
  <div class="search"><label for="spellFind">Search</label><input class="line" id="spellFind" placeholder="Your spells" value="${esc(ui.sq)}" autocomplete="off"></div></div>
  <div class="tstrip">${casting.map((c) => `<div><span class="k">${esc(c.source)}</span><span class="mid w">${esc(c.ability)}</span> <span class="small cast">DC ${num(c.dc)} · Attack ${typeof c.attack === 'number' ? signed(c.attack) : num(c.attack)}</span></div>`).join('')}
   ${s.spellPools.map((p) => `<div class="grow"><span class="k">${esc(p.name)}</span><span class="spl-sp">${p.max > 12 ? '' : `<span class="mid">${p.current}<small> / ${p.max}</small></span>`}${pips(p, 'dia')}</span></div>`).join('')}</div>
  ${f === 'all' && !q && cl?.spells.length ? (() => { const groups = cl.spells.filter((c) => !c.fixed || c.options.some((o) => o.on)).map((c) => ({ c, k: `sc:${c.k}`, n: c.options.reduce((a, o) => a + o.on, 0) }))
    return `<div class="picks${ui.open.picks ? ' open' : ''}"><button class="putog pickhead" data-act="open" data-k="picks" aria-expanded="${!!ui.open.picks}"><span class="k">Spell Choices</span> <span class="ab">${groups.length}</span></button><span class="k pickk">Spell Choices</span><div class="pickbar">${groups.map(({ c, k, n }) => `<button class="putog${c.todo ? ' todo' : ''}" data-act="open" data-k="${esc(k)}" aria-expanded="${!!ui.open[k]}">${esc(c.name)} <span class="ab">${n}${c.status ? ` · ${esc(c.status)}` : ''}</span></button>`).join('')}</div>${groups.filter(({ k }) => ui.open[k]).map(({ c }) => `<div class="pickopen"><span class="k">${esc(c.name)}</span>${c.fixed ? `<ul class="picked">${c.options.filter((o) => o.on).map((o) => `<li><span>${esc(o.name)}</span><span class="ab">${esc(o.group ?? '')}</span></li>`).join('')}</ul>` : picker(c, ui, 'choose')}</div>`).join('')}</div>` })()
  : f === 'all' && !q && s.spellPicks.length ? (() => { const groups = s.spellPicks.map((p, i) => ({ p, k: `pk:${i}:${p.name}`, some: p.spells.some((x) => !x.onSheet) }))
    return `<div class="picks${ui.open.picks ? ' open' : ''}"><button class="putog pickhead" data-act="open" data-k="picks" aria-expanded="${!!ui.open.picks}"><span class="k">Spell Choices</span> <span class="ab">${groups.length}</span></button><span class="k pickk">Spell Choices</span><div class="pickbar">${groups.map(({ p, k, some }) => `<button class="putog" data-act="open" data-k="${esc(k)}" aria-expanded="${!!ui.open[k]}">${esc(p.name)} <span class="ab">${p.count}${p.of !== undefined ? ` / ${p.of}` : ''}${some ? ` · ${p.spells.filter((x) => x.onSheet).length} prepared` : ''}</span></button>`).join('')}</div>${groups.filter(({ k }) => ui.open[k]).map(({ p, some }) => `<div class="pickopen"><span class="k">${esc(p.name)}</span><ul class="picked">${p.spells.map((x) => pickedRow(x, some)).join('')}</ul></div>`).join('')}</div>` })() : ''}
  ${f === 'all' && !q ? s.poolUses.map((g) => { const k = `pu:${g.key}`, open = !!ui.open[k], names = [...new Set(g.uses.map((a) => a.source))]
    return `<div class="puses"><button class="putog" data-act="open" data-k="${esc(k)}" aria-expanded="${open}"><span class="k">${esc(g.name)}</span> ${esc(names.join(', '))}</button>${open ? activityRows(g.uses, ui, true) : ''}</div>` }).join('') : ''}
  <div id="spellList">`
  const hd = `<div class="sp hd"><span>Name</span><span>Time</span><span>Range</span><span>Hit / DC</span><span>Effect</span><span class="dur"><span class="cm"></span><span>Duration</span></span><span></span></div>`
  let any = false
  const slotLevels = s.slots.map((x) => x.level)
  for (const l of [...new Set([...levels, ...slotLevels])].sort((a, b) => a - b)) {
    const shown = s.spells.filter((x) => x.level === l && pass(x))
    const slots = s.slots.filter((x) => x.level === l)
    // A level with no spells is shown, for its slots, only in the whole list.
    if (!shown.length && !(slots.length && (f === 'all' || f === `l${l}`) && !q)) continue
    // Slots of one level from two sources (spell slots and pact slots) each show, named.
    const aside = slots.length ? slots.map(({ pool }) => `${slots.length > 1 ? `<span class="k">${esc(slotName(pool))}</span>&nbsp;` : ''}${pips(pool)}&nbsp;${pool.current} / ${pool.max}`).join('&emsp;') : l === 0 ? 'At will' : ''
    h += `<h2 class="${any ? 'sec' : ''}">${l ? `${ord(l)} Level` : 'Cantrips'}<span class="aside">${aside}</span></h2>${shown.length ? hd + shown.map((x) => spellRow(s, x, ui)).join('') : ''}`
    any = true
  }
  // A search also finds what is picked but not on the sheet: a spellbook's spells that aren't prepared.
  const elsewhere = q ? s.spellPicks.flatMap((p) => p.spells.filter((x) => !x.onSheet && x.name.toLowerCase().includes(q)).map((x) => ({ ...x, where: p.name })))
    .filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i) : []
  if (!s.spells.some(pass)) h += `<p class="empty">No spells ready to cast match${q ? ` “${esc(ui.sq)}”` : ' this filter'}.</p>`
  if (elsewhere.length) h += `<h2 class="sec">Not Prepared<span class="aside">${elsewhere.length}</span></h2><ul class="picked elsewhere">${elsewhere.map((x) => `<li><span>${esc(x.name)}</span><span class="ab">${x.level ? `${ord(x.level)} level` : 'Cantrip'} · in ${esc(x.where)}</span></li>`).join('')}</ul>`
  return `${h}</div>`
}

// An item one of the character's activities creates (a pact weapon) is shown, but isn't the player's to change.
const itemRow = (i: ItemView, ui: Ui) => {
  const k = i.index === undefined ? `i:${i.id}` : `i:${i.index}`, open = ui.open[k], mine = i.index !== undefined
  return `<div class="it ${open ? 'open' : ''}">${mine ? `<button class="chk ${i.worn || i.held ? 'on' : ''}" data-act="equip" data-i="${i.index}" role="checkbox" aria-checked="${i.worn || i.held}" aria-label="Equipped: ${esc(i.name)}" title="${i.worn ? 'Worn' : i.held ? 'Held' : 'Carried'}"></button>` : '<span></span>'}
   <div class="iname"><span class="nmline"><button class="fname" data-act="open" data-k="${esc(k)}" aria-expanded="${!!open}">${esc(i.name)}</button></span><span class="meta-line">${i.attunable ? `<span class="attn ${i.attuned ? '' : 'off'}"><span class="dia static"></span>${i.attuned ? 'Attuned' : 'Requires Attunement'}</span>` : ''}${i.type ? `<i>${esc(i.type)}</i>` : ''}${i.brief ? `<span class="brief">${esc(i.brief)}</span>` : ''}</span></div>
   <span class="q">${i.quantity}</span><span class="w">${i.weight !== undefined ? `${Math.round(i.weight * i.quantity * 100) / 100} lb` : '—'}</span>${i.attunable && mine ? `<span class="arow"><button class="btn ${i.attuned ? 'quiet' : ''}" data-act="attune" data-i="${i.index}">${i.attuned ? 'End Attunement' : 'Attune'}</button></span>` : ''}</div>
   ${open ? `<div class="ib">${i.facts.length ? `<dl class="facts">${i.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}${para(i.text)}${i.pools.map((p) => p.holds ? `<p><span class="k">${esc(p.name)}</span> ${esc(p.holds.count)}: ${esc(p.holds.names.join(', '))}</p>` : `<p><span class="k">${esc(p.name)}</span> ${poolLine(p)}</p>`).join('')}${mine ? `<div class="ibc"><span class="k">Quantity</span><span class="qty"><button data-act="qty" data-i="${i.index}" data-n="${i.quantity - 1}" aria-label="One fewer" ${i.quantity <= 1 ? 'disabled' : ''}>−</button><b>${i.quantity}</b><button data-act="qty" data-i="${i.index}" data-n="${i.quantity + 1}" aria-label="One more">+</button></span>
     <button class="btn quiet danger" data-act="remove" data-i="${i.index}">Remove</button></div>` : ''}</div>` : ''}`
}

/** Items from the character's books to add: those whose name matches the search, or, browsing, those of one kind. */
const toAdd = (add: ItemToAdd[], ui: Ui) => {
  const q = ui.iq.trim().toLowerCase(), browsing = !!ui.open.addItems
  if (!q && !browsing) return ''
  const kinds = [...new Set(add.map((i) => i.kind))].sort()
  const kind = browsing && kinds.includes(ui.addk) ? ui.addk : 'all'
  const found = add.filter((i) => (kind === 'all' || i.kind === kind) && (!q || i.name.toLowerCase().includes(q)))
    .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) || a.name.localeCompare(b.name))
  const cap = 100, shown = found.slice(0, cap)
  const row = (i: ItemToAdd) => {
    const k = `ad:${i.id}`, open = ui.open[k]
    return `<div class="it add ${open ? 'open' : ''}"><div class="iname"><span class="nmline"><button class="fname" data-act="open" data-k="${esc(k)}" aria-expanded="${!!open}">${esc(i.name)}</button>${i.legacy ? LEGACY : ''}</span><span class="meta-line">${i.type ? `<i>${esc(i.type)}</i>` : ''}${i.note ? `<span class="brief">${esc(i.note)}</span>` : ''}</span></div>
     <button class="btn quiet" data-act="addItem" data-id="${esc(i.id)}" aria-label="Add ${esc(i.name)}">Add</button></div>${open ? `<div class="ib">${para(i.text) || '<p class="empty">No description.</p>'}</div>` : ''}`
  }
  // Something no book has (a keepsake, a letter) is added by the name searched for.
  const own = q ? `<div class="it add own"><div class="iname"><span class="nmline">${esc(ui.iq.trim())}</span><span class="meta-line"><span class="brief">Your own item, by name only</span></span></div>
     <button class="btn quiet" data-act="addNamed" aria-label="Add ${esc(ui.iq.trim())} by its name">Add</button></div>` : ''
  return `<h2 class="sec">Add to Inventory<span class="aside">${found.length} ${found.length === 1 ? 'item' : 'items'}</span></h2>
  ${browsing ? filt('addk', kind, [['all', 'All'], ...kinds.map((k): [string, string] => [k, k])], 'kinds') : ''}
  <div class="inv adds">${shown.map(row).join('')}${own}${shown.length ? '' : `<p class="empty">${q ? `No ${kind === 'all' ? 'item' : esc(kind)} in this character's books matches “${esc(ui.iq)}”.` : 'None.'}</p>`}${found.length > cap ? `<p class="empty">${found.length - cap} more: search${browsing && kind === 'all' ? ' or pick a kind' : ''} to narrow.</p>` : ''}</div>`
}

export function inventory(s: Sheet, ui: Ui, add: ItemToAdd[] = []): string {
  const f = ui.ifilt
  const head = `<div class="ih"><span class="eqh">Equipped · Name</span><span>Qty</span><span>Weight</span></div>`
  let h = `<div class="tabhead"><h3>Inventory</h3>${filt('ifilt', f, [['all', 'All'], ['equipped', 'Equipped'], ['attune', 'Attunement']])}
  <div class="search"><label for="itemFind">Search</label><input class="line" id="itemFind" placeholder="Find or add an item" value="${esc(ui.iq)}" autocomplete="off">
  <button class="btn quiet" data-act="open" data-k="addItems" aria-expanded="${!!ui.open.addItems}">${ui.open.addItems ? 'Done Adding' : 'Add Items'}</button></div></div>
  <div class="tstrip"><div><span class="k">Attunement</span><span class="mid">${s.attunement.used}<small> / ${num(s.attunement.max)}</small></span></div>
   <div><span class="k">Weight Carried</span><span class="mid">${s.carrying.weight}<small> / ${num(s.carrying.capacity)} lb</small></span></div>
   <div class="grow"><span class="k">Currency</span><span class="cur">${s.currency.map((c) => `<label><input inputmode="numeric" value="${c.amount}" data-cur="${esc(c.id)}" aria-label="${esc(c.name)}"><span class="ab">${esc(c.name)}</span></label>`).join('')}</span></div></div>`
  const q = ui.iq.trim().toLowerCase()
  const found = (i: ItemView) => !q || `${i.name} ${i.type} ${i.text}`.toLowerCase().includes(q)
  const groups: [string, ItemView[]][] = f === 'attune'
    ? [['Attuned', s.items.filter((i) => i.attuned && found(i))], ['Requires Attunement', s.items.filter((i) => i.attunable && !i.attuned && found(i))]]
    : [['Carried', s.items.filter((i) => (f !== 'equipped' || i.worn || i.held) && found(i))]]
  groups.forEach(([name, items], n) => {
    h += `<h2 class="${n ? 'sec' : ''}">${esc(name)}<span class="aside">${items.length} ${items.length === 1 ? 'item' : 'items'}</span></h2><div class="inv">${items.length ? head + items.map((i) => itemRow(i, ui)).join('') : `<p class="empty">${q ? `Nothing carried matches “${esc(ui.iq)}”.` : 'None.'}</p>`}</div>`
  })
  return h + toAdd(add, ui)
}

/** A feature's whole text when it is one short paragraph, without a lead-in that repeats the name: shown on the row
 *  if it fits on one line beside the name (fitLines measures), where it leaves nothing to open. */
const oneLine = (r: { name: string; text: string }) => {
  const t = flat(r.text).trim()
  if (t.includes('\n') || t.length > 200) return ''
  return t.startsWith(`${r.name}. `) || t.startsWith(`${r.name}: `) ? t.slice(r.name.length + 2) : t
}

/** The Features tab; on the phone it also keeps the senses and defenses, which the wide sheet's left page has. */
export function features(s: Sheet, ui: Ui, traits = false): string {
  const q = ui.fq.trim().toLowerCase()
  const f = ui.ffilt
  const kinds = [...new Set(s.features.map((g) => g.kind))]
  const senses = traits ? s.senses.filter((x) => !q || x.name.toLowerCase().includes(q)) : []
  const defenses = traits ? s.defenses.filter((d) => !q || `${d.label} ${d.names.join(' ')}`.toLowerCase().includes(q)) : []
  const chips: [string, string][] = [['all', 'All'], ...traits && s.senses.length ? [['senses', 'Senses']] as [string, string][] : [], ...traits && s.defenses.length ? [['defenses', 'Defenses']] as [string, string][] : [], ...kinds.map((k) => [k, k] as [string, string]), ...s.proficiencies.length ? [['prof', 'Proficiencies']] as [string, string][] : []]
  let h = `<div class="tabhead"><h3>Features</h3>${filt('ffilt', f, chips)}
  <div class="search"><label for="findFeature">Search</label><input class="line" id="findFeature" placeholder="Feature name or text" value="${esc(ui.fq)}" autocomplete="off"></div></div><div id="featList">`
  // A tracker the left page keeps, such as Hit Dice, isn't repeated on the feature that gives it.
  const onLeft = new Set(s.pools.map((p) => p.key))
  let n = 0
  if ((f === 'all' || f === 'senses') && senses.length) {
    h += `<h2>Senses</h2><table class="rows"><tbody>${senseRows({ ...s, senses })}</tbody></table>`
    n += senses.length
  }
  if ((f === 'all' || f === 'defenses') && defenses.length) {
    h += `<h2 class="${n ? 'sec' : ''}">Defenses</h2><table class="rows pf"><tbody>${defenseRows({ ...s, defenses })}</tbody></table>`
    n += defenses.length
  }
  for (const g of s.features) {
    if (f !== 'all' && g.kind !== f) continue
    const rows = g.rows.filter((r) => !q || `${r.name} ${r.text}`.toLowerCase().includes(q))
    if (!rows.length) continue
    h += `<h2 class="${n ? 'sec' : ''}">${esc(g.group)}${g.kind !== g.group ? `<span class="aside">${esc(g.kind)}</span>` : ''}</h2><div class="fe fl">`
    n += rows.length
    for (const r of rows) {
      const open = ui.open[`f:${r.id}`] || (q && !r.name.toLowerCase().includes(q))
      h += `<div class="fr ${open ? 'open' : ''}"><div><button class="fname" data-act="open" data-k="f:${esc(r.id)}" aria-expanded="${!!open}">${esc(r.name)}</button>${r.source && r.source !== g.group && r.source !== r.name ? `<i>${esc(r.source)}</i>` : ''}${r.chosen ? `<span class="fx">${esc(r.chosen)}</span>` : oneLine(r) ? `<span class="fx one">${esc(oneLine(r))}</span>` : ''}</div><span class="u">${r.pools.filter((p) => !onLeft.has(p.key)).map((p) => `<span class="pl">${p.name !== r.name ? `<span class="k">${esc(p.name)}</span>` : ''}${poolLine(p)}</span>`).join('')}</span></div>${open ? `<div class="fb">${para(r.text)}</div>` : ''}`
    }
    h += '</div>'
  }
  // What the character is proficient with, kept here rather than on the left page: read when it matters, not in play.
  const profs = s.proficiencies.filter((p) => !q || `${p.label} ${p.names.join(' ')}`.toLowerCase().includes(q))
  if ((f === 'all' || f === 'prof') && profs.length) {
    h += `<h2 class="${n ? 'sec' : ''}">Proficiencies</h2><table class="rows pf"><tbody>${profs.map((p) => `<tr><td>${esc(p.label)}</td><td>${esc(p.names.join(', '))}</td></tr>`).join('')}</tbody></table>`
    n += profs.length
  }
  return `${h}${n ? '' : `<p class="empty">No features match “${esc(ui.fq)}”.</p>`}</div>`
}

// Choices ---------------------------------------------------------------------------------------
// Every choice the character has, under where it was gained. A short list of options is printed on the row, faint, the
// picked ones ringed as the conditions are; a long one (spells, feats) shows what is picked and opens to a list to search.

/** How many times an option is picked; a pick counted onto an ability score is that much added to it. */
const countMark = (c: ChoiceView, o: OptionView) => {
  const adds = c.counted && o.v.startsWith('ability:')
  return o.on > 1 || (o.on && adds) ? `<span class="ct">${adds ? '+' : '×'}${o.on}</span>` : ''
}
const LEGACY = ' <span class="lg">Legacy</span>'
const NOT_OPEN = 'Not open to the character as it stands.'
const tip = (o: OptionView) => o.ok ? '' : ` title="${NOT_OPEN}"`
const listOption = (c: ChoiceView, o: OptionView, act: string) =>
  `<button class="co${o.on ? ' on' : ''}${o.ok ? '' : ' no'}" data-act="${act}" data-k="${esc(c.k)}" data-v="${esc(o.v)}" aria-pressed="${!!o.on}"${tip(o)}>${profMark(o.on ? 1 : 0)}<span class="cn">${esc(o.name)}${countMark(c, o)}${o.legacy ? LEGACY : ''}</span>${o.note ? `<span class="ab">${esc(o.note)}</span>` : ''}</button>`
const optWord = (c: ChoiceView, o: OptionView, act: string) =>
  `<button class="cw${o.on ? ' on' : ''}${o.ok ? '' : ' no'}" data-act="${act}" data-k="${esc(c.k)}" data-v="${esc(o.v)}" aria-pressed="${!!o.on}"${tip(o)}>${esc(o.name)}${countMark(c, o)}${o.legacy ? LEGACY : ''}${o.note ? ` <span class="lg">${esc(o.note)}</span>` : ''}</button>`
// Spell levels in order, cantrips first; editions newest first; any other group after them.
const groupRank = (g = '') => g === 'Cantrips' ? 0 : /^\d{4} /.test(g) ? -parseInt(g) : parseInt(g) || (g ? 99 : -1e4)

// An open choice reads one option's rules at a time, in a strip under its options: the one last pointed at, tabbed to,
// or tapped (main.ts swaps it in without drawing the page again), else the first picked.
const readable = new Map<string, ChoiceView>()
/** The rules of option `v` of choice `k`, or with no `v` its first picked option's; empty when there are none. */
export function reading(k: string, v?: string) {
  const c = readable.get(k), o = c?.options.find((x) => x.about && (v === undefined ? x.on : x.v === v))
  return o ? `<span class="rk">${esc(o.name)}</span>${o.ok ? '' : `<p class="rn">${NOT_OPEN}</p>`}${para(o.about!)}` : ''
}
const strip = (c: ChoiceView, ui: Ui) => {
  if (!c.options.some((o) => o.about)) return ''
  readable.set(c.k, c)
  return `<div class="cread" data-k="${esc(c.k)}">${reading(c.k, ui.read[c.k]) || reading(c.k)}</div>`
}

const picker = (c: ChoiceView, ui: Ui, act: string, read = true) => {
  const typed = ui.pick[`q:${c.k}`] ?? '', q = typed.trim().toLowerCase()
  const shown = c.options.filter((o) => !q || o.name.toLowerCase().includes(q))
    .sort((a, b) => groupRank(a.group) - groupRank(b.group) || (a.group ?? '').localeCompare(b.group ?? '') || a.name.localeCompare(b.name))
  const groups: [string, OptionView[]][] = []
  for (const o of shown) { const g = o.group ?? ''; const last = groups[groups.length - 1]; if (last && last[0] === g) last[1].push(o); else groups.push([g, [o]]) }
  const search = c.long ? `<div class="search"><label for="cq-${esc(c.k)}">Search</label><input class="line" id="cq-${esc(c.k)}" data-q="${esc(c.k)}" value="${esc(typed)}" placeholder="${esc(c.name)}" autocomplete="off"></div>` : ''
  return `<div class="cpk">${search}
    ${groups.map(([g, os]) => `${g ? `<p class="cg">${esc(g)}</p>` : ''}<div class="cl">${os.map((o) => listOption(c, o, act)).join('')}</div>`).join('')}
    ${shown.length ? '' : `<p class="empty">Nothing matches “${esc(typed)}”.</p>`}${read ? strip(c, ui) : ''}</div>`
}

// A line of starting equipment: its lettered options with what each gives, or a pick (a Holy Symbol, the simple
// weapon option B gives) by its name.
const kitLine = (c: ChoiceView, ui: Ui, act: string) => {
  if (c.options.some((o) => o.text !== undefined))
    return `<div class="kl">${c.options.map((o) => `<span class="ko">${optWord(c, o, act)}<span class="ot">${esc(o.text)}</span></span>`).join('')}</div>`
  const open = c.long && !!ui.open[`c:${c.k}`]
  const picked = c.options.filter((o) => o.on).map((o) => `${esc(o.name)}${countMark(c, o)}`)
  const head = c.long ? `<button class="fname" data-act="open" data-k="c:${esc(c.k)}" aria-expanded="${open}">${esc(c.name)}</button>` : `<span class="kn">${esc(c.name)}</span>`
  const body = c.long ? `<span class="fx">${picked.length ? picked.join(', ') : '<i>None yet</i>'}</span>` : c.options.map((o) => optWord(c, o, act)).join('')
  return `<div class="kl pk">${head}${body}</div>${open ? picker(c, ui, act) : ''}`
}

const choiceRow = (c: ChoiceView, ui: Ui, act = 'choose', lv = '') => {
  if (c.lines) {
    const status = c.status ? `<span class="st${c.todo ? ' todo' : ''}">${esc(c.status)}</span>` : ''
    const take = c.take ? `<button class="btn quiet" data-act="takeEq" data-k="${esc(c.k)}" title="${esc(c.take)}">Add to Inventory</button>` : ''
    return `<div class="fr ch kit"><span class="lv">${lv}</span><div class="cb"><span class="cn">${esc(c.name)}</span>${
      c.lines.map((l) => kitLine(l, ui, act)).join('')}${c.also ? `<p class="kl also${c.lines.length ? '' : ' only'}">${c.lines.length ? '<span class="kn">And</span> ' : ''}${esc(c.also)}</p>` : ''}${
      c.problems.map((p) => `<p class="cprob">${esc(p)}</p>`).join('')}</div><span class="u">${status}${take}</span></div>`
  }
  // Closed, a choice shows what is picked; opened from its name, what it offers. A short one offers its options as
  // words on the row while they fit on one line (fitLines measures), and its list when they don't.
  const folds = !c.fixed && c.options.length > 0, open = folds && !!ui.open[`c:${c.k}`]
  const picked = c.options.filter((o) => o.on).map((o) => `${esc(o.name)}${countMark(c, o)}`)
  const head = folds ? `<button class="fname" data-act="open" data-k="c:${esc(c.k)}" aria-expanded="${open}">${esc(c.name)}</button>` : `<span class="cn">${esc(c.name)}</span>`
  const words = !c.long && !c.options.some((o) => o.text !== undefined)
  const body = !open ? `<span class="fx">${picked.length ? picked.join(', ') : c.options.length || c.fixed ? '<i>None yet</i>' : '<i>Nothing to choose from yet</i>'}</span>`
    : c.long ? ''
    : !words ? `<div class="copts">${c.options.map((o) => `<div>${optWord(c, o, act)}<span class="ot">${esc(o.text)}</span></div>`).join('')}</div>`
    : `<div class="opts fit">${c.options.map((o) => optWord(c, o, act)).join('')}</div>`
  const status = c.status ? `<span class="st${c.todo ? ' todo' : ''}">${esc(c.status)}</span>` : ''
  const take = c.take ? `<button class="btn quiet" data-act="takeEq" data-k="${esc(c.k)}" title="${esc(c.take)}">Add to Inventory</button>` : ''
  return `<div class="fr ch${c.inner ? ' in' : ''}${open ? ' open' : ''}"><span class="lv">${lv}</span><div class="cb">${head}${c.source ? `<i>${esc(c.source)}</i>` : ''}${body}${
    c.problems.map((p) => `<p class="cprob">${esc(p)}</p>`).join('')}</div><span class="u">${status}${take}</span></div>${
    open && c.long ? picker(c, ui, act) : open && words ? `<div class="cfall">${picker(c, ui, act, false)}</div>${strip(c, ui)}` : ''}`
}

/** Marks each opened short choice whose words don't fit on one line, so it shows its list instead, and each feature
 *  whose one line of text doesn't fit beside its name, so it shows only the name and opens to the text. */
export function fitLines() {
  for (const fx of document.querySelectorAll<HTMLElement>('.fe .fx.one')) {
    const row = fx.closest('.fr'), name = row?.querySelector<HTMLButtonElement>('.fname')
    if (!row || !name) continue
    row.classList.remove('long', 'whole')
    const fits = fx.offsetTop < name.offsetTop + name.offsetHeight / 2
    row.classList.add(fits ? 'whole' : 'long')
    name.disabled = fits
  }
  for (const opts of document.querySelectorAll<HTMLElement>('.opts.fit')) {
    const row = opts.closest('.fr')
    if (!row) continue
    row.classList.remove('wrap')
    const first = opts.firstElementChild as HTMLElement | null, last = opts.lastElementChild as HTMLElement | null
    row.classList.toggle('wrap', !!first && !!last && last.offsetTop > first.offsetTop + first.offsetHeight / 2)
  }
}

const scoreSection = (l: ChoicesView) => {
  const { method, rows, methods } = l.scores
  const arr = method?.array ? [...method.array].sort((a, b) => b - a) : undefined
  const costs = method?.costs, listed = costs ? Object.keys(costs).map(Number) : []
  const control = (r: ChoicesView['scores']['rows'][number]) => {
    if (arr) return `<span class="opts">${arr.map((v, i) => {
      const taken = rows.filter((x) => x.base === v).length, here = r.base === v && arr.indexOf(v) === i
      // A value another ability holds is faint; tapping it swaps the two.
      const elsewhere = !here && taken >= arr.filter((x) => x === v).length
      return arr.indexOf(v) === i || !here ? `<button class="cw${here ? ' on' : ''}${elsewhere ? ' used' : ''}" data-act="arr" data-ab="${esc(r.id)}" data-v="${v}" aria-pressed="${here}">${v}</button>` : ''
    }).join('')}</span>`
    if (costs) return `<span class="stp"><button class="btn quiet step" data-act="score" data-ab="${esc(r.id)}" data-n="${r.base - 1}" aria-label="Lower ${esc(r.name)}" ${r.base <= Math.min(...listed) ? 'disabled' : ''}>−</button><b>${r.base}</b><button class="btn quiet step" data-act="score" data-ab="${esc(r.id)}" data-n="${r.base + 1}" aria-label="Raise ${esc(r.name)}" ${r.base >= Math.max(...listed) ? 'disabled' : ''}>+</button></span>`
    return `<span class="stp"><input class="scin" data-score="${esc(r.id)}" value="${r.base}" inputmode="numeric" pattern="[0-9]*" aria-label="${esc(r.name)} score">${method?.roll ? `<button class="btn quiet" data-act="rollScore" data-ab="${esc(r.id)}">Roll ${esc(method.roll.dice)}</button>` : ''}</span>`
  }
  const kind = arr ? 'arr' : costs ? 'pts' : 'hand'
  return `<h2 class="sec">Ability Scores${l.scores.aside ? `<span class="aside">${esc(l.scores.aside)}</span>` : ""}</h2>
  <div class="filt meth" role="group" aria-label="How the scores are made">${[...methods, { key: '', name: 'By Hand' }].map((m) => `<button data-act="method" data-v="${esc(m.key)}" aria-pressed="${(method?.key ?? '') === m.key}">${esc(m.name)}</button>`).join('')}</div>
  <div class="scs ${kind}"><div class="sc hd"><span>Ability</span><span>Score</span>${costs ? '<span>Cost</span>' : ''}<span>Bonus</span><span>Total</span></div>
  ${rows.map((r) => `<div class="sc"><span class="nm">${esc(r.name)}</span>${control(r)}${costs ? `<span class="n" data-l="Cost">${r.cost ?? '—'}</span>` : ''}<span class="n" data-l="Bonus">${r.bonus ? signed(r.bonus) : '—'}</span><span class="tt"><b>${num(r.total)}</b><span class="ab">${signed(r.mod)}</span></span></div>`).join('')}</div>
  ${l.scores.problems.map((p) => `<p class="cprob">The scores ${esc(p)}.</p>`).join('')}`
}

export function choices(l: ChoicesView, ui: Ui): string {
  const todo = ui.cfilt === 'todo'
  const keep = (xs: ChoiceView[]) => todo ? xs.filter((x) => x.todo) : xs
  let h = `<div class="tabhead"><h3>Choices</h3>${filt('cfilt', ui.cfilt, [['all', 'All'], ['todo', l.todo ? `To Choose ${l.todo}` : 'To Choose']])}</div><div id="choiceList">`
  const origin = [
    ...todo ? [] : [`<div class="fr ch"><span class="lv"></span><div class="cb"><label class="cn" for="charName">Name</label><input class="line cname" id="charName" value="${esc(l.name)}" autocomplete="off"></div><span class="u"></span></div>`],
    ...todo || !l.sources ? [] : [choiceRow(l.sources, ui, 'source')],
    ...todo || !l.editions ? [] : [choiceRow(l.editions, ui, 'prefer')],
    ...keep([l.species]).map((c) => choiceRow(c, ui, 'origin')), ...keep(l.origin.species).map((c) => choiceRow(c, ui)),
    ...keep([l.background]).map((c) => choiceRow(c, ui, 'origin')), ...keep(l.origin.background).map((c) => choiceRow(c, ui)),
    ...keep(l.origin.other).map((c) => choiceRow(c, ui))]
  let n = 0
  if (origin.length) { h += `<h2>Origin</h2><div class="fe led nolv">${origin.join('')}</div>`; n++ }
  if (!todo || l.scores.problems.length) { h += scoreSection(l); n++ }
  for (const cls of l.classes) {
    const levels = cls.levels.map((lv) => {
      const rows = keep(lv.choices)
      if (todo && !rows.length) return ''
      const hp = `<div class="fr ch lvl"><span class="lv">${lv.level}</span><div class="cb"><span class="cn">Hit Points</span><input class="scin" data-hp="${esc(lv.cls)}|${lv.index}" value="${lv.hp}" inputmode="numeric" pattern="[0-9]*" aria-label="Hit points from ${esc(cls.name)} level ${lv.level}"><span class="hn">${esc(lv.die)}${lv.first ? ', its highest at 1st level' : ''}</span>${lv.first || !lv.sides ? '' : `<button class="btn quiet" data-act="hpRoll" data-cls="${esc(lv.cls)}" data-i="${lv.index}" data-n="${lv.sides}">Roll</button>${lv.fixed && lv.fixed !== lv.hp ? `<button class="btn quiet" data-act="hpTake" data-cls="${esc(lv.cls)}" data-i="${lv.index}" data-n="${lv.fixed}">Take ${lv.fixed}</button>` : ''}`}</div><span class="u">${lv.last && !todo ? `<button class="btn quiet danger" data-act="dropLevel" data-cls="${esc(lv.cls)}">Remove Level</button>` : ''}</span></div>`
      return hp + rows.map((c) => choiceRow(c, ui)).join('')
    }).join('')
    if (levels) { h += `<h2 class="sec">${esc(cls.name)}<span class="aside">${cls.levels.length} ${cls.levels.length === 1 ? 'level' : 'levels'} · ${esc(cls.die)} Hit Dice</span></h2><div class="fe led">${levels}</div>`; n++ }
  }
  const spells = keep(l.spells)
  if (spells.length) { h += `<h2 class="sec">Spells</h2><div class="fe led">${spells.map((c) => choiceRow(c, ui)).join('')}</div>`; n++ }
  const lasting = keep(l.lasting)
  if (lasting.length) { h += `<h2 class="sec">Lasting Effects</h2><div class="fe led">${lasting.map((c) => choiceRow(c, ui, c.k === 'lasting' ? 'lasting' : 'choose')).join('')}</div>`; n++ }
  if (!todo) h += `<h2 class="sec">Add a Level</h2><div class="opts add">${l.addable.map((x) => `<button class="cw" data-act="addLevel" data-cls="${esc(x.id)}">${esc(x.name)} ${(l.classes.find((c) => c.id === x.id)?.levels.length ?? 0) + 1}${x.legacy ? LEGACY : ''}</button>`).join('')}</div>`
  else if (!n) h += '<p class="empty">Nothing left to choose.</p>'
  return `${h}</div>`
}

export const TABS: [string, string][] = [['character', 'Abilities'], ['actions', 'Actions'], ['spells', 'Spells'], ['inventory', 'Inventory'], ['features', 'Features'], ['choices', 'Choices']]

export function right(s: Sheet, ui: Ui, choiceList?: ChoicesView, add?: ItemToAdd[]): string {
  const tabs = TABS.filter((t) => t[0] !== 'character').filter((t) => t[0] !== 'spells' || s.spells.length)
  const ribbons = `<nav class="ribbons" role="tablist" aria-label="Sheet sections">${tabs.map(([id, l]) => `<button role="tab" id="tab-${id}" aria-controls="panel" aria-selected="${ui.tab === id}" tabindex="${ui.tab === id ? 0 : -1}" data-act="tab" data-t="${id}">${l}</button>`).join('')}</nav>`
  const body = ui.tab === 'choices' && choiceList ? choices(choiceList, ui) : ({ actions, spells: (s: Sheet, ui: Ui) => spells(s, ui, choiceList), inventory: (s: Sheet, ui: Ui) => inventory(s, ui, add), features } as Record<string, (s: Sheet, ui: Ui) => string>)[ui.tab]?.(s, ui) ?? ''
  return `<div class="tabbar" id="tabbar">${ribbons}</div><div id="panel" role="tabpanel" aria-labelledby="tab-${ui.tab}">${body}</div>`
}

// The phone ------------------------------------------------------------------------------------
// A head that stays at the top: the name, the vitals, the abilities, the conditions, and the tabs. The open tab scrolls
// beneath it. Initiative is in the Skills tab rather than the head, so the head has room for every speed; the senses and
// defenses are in the Features tab; the rests are behind the campfire by the name.

/** Hit points between − and +. A tap on either opens the phone's own number pad in the cell, where the typed number
 *  takes the hit points' place until it is applied or cancelled. At 0 hit points the death saves take the number's place. */
const phoneHp = (s: Sheet) => {
  const saves = deathSaves.map((k) => s.pools.find((p) => p.key === k)).filter((p) => p !== undefined)
  const dying = s.hp.max > 0 && s.hp.current <= 0 && saves.length === deathSaves.length
  const shown = dying
    ? `<span class="k">Death Saves</span><span class="dsv">${saves.map((p, k) => `<span>${savePips([p], k)}</span>`).join('')}</span>`
    : `<span class="k">Hit Points</span><span class="hpv${s.hp.max && s.hp.current / s.hp.max <= 0.25 ? ' low' : ''}" aria-label="${s.hp.current} of ${s.hp.max} hit points">${s.hp.current}<span> / ${s.hp.max}</span></span>`
  return `<form class="phc" id="phc" data-form="hpq">
    <button type="button" class="hb harm" data-act="hpq" data-v="damage" aria-label="Take damage">−</button>
    <span class="mid">${shown}<input class="hpin" id="hpIn" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" autocomplete="off" aria-label="Amount"></span>
    <button type="button" class="hb heal" data-act="hpq" data-v="heal" aria-label="Heal">+</button>
  </form>`
}

/** The head; on two pages (a phone on its side, a tablet) the left page, with the skills under it where they fit. */
export function phoneHead(s: Sheet, ui: Ui, two = false, skillsTab = true): string {
  // A rule's tracker that applies now (not the death saves, which take the hit points' place) stays by the name.
  const now = s.pools.filter((p) => p.now && !deathSaves.includes(p.key))
  const vitals = `<div class="pvit">${phoneHp(s)}<div class="pvs">
    <form class="pv" data-form="temp"><label class="k" for="hpTemp">Temp</label><input class="tmp" id="hpTemp" name="temp" inputmode="numeric" pattern="[0-9]*" value="${s.hp.temp || ''}" placeholder="—" aria-label="Temporary hit points"></form>
    <div class="pv"><span class="k" title="Armor Class">AC</span><b>${num(s.ac)}</b></div>
    <div class="pv"><span class="k">Speed</span><b>${s.speeds.slice(0, 1).map((m) => `${num(m.speed)}<small> ft</small>`).join('')}</b>${s.speeds.slice(1).map((m) => `<span class="small">${esc(m.name)} ${num(m.speed)} ft</span>`).join('')}</div>
  </div></div>`
  const abil = `<div class="pab">${s.abilities.map((a) => `<div class="au"><span class="k">${esc(a.name)}</span><div class="ar">${rollBtn(a.check, `${a.name} check`, 'cv', 'Check')}<span class="asc">${num(a.score)}</span>${rollBtn(a.save, `${a.name} save`, `cv${a.saveProficient ? ' p' : ''}`, 'Save')}</div></div>`).join('')}</div>`
  const head = `<div class="nameln"><h1>${esc(s.name)}</h1>${now.map(headPool).join('')}${s.inspiration ? seal(s.inspiration) : ''}${s.rests.length ? campfire : ''}</div>
  <p class="ident">${esc(s.ident)}</p>${vitals}${abil}
  <div class="conds" id="conds" role="group" aria-label="Conditions">${condList(s)}</div>
  ${two ? (skillsTab ? '' : phoneSkills(s)) : ptabs(s, ui, true)}`
  return two ? `<div class="lin" id="lin">${head}</div>` : head
}

const campfire = `<button class="fire" data-act="rest" aria-label="Rest" title="Rest"><svg viewBox="0 0 24 24" aria-hidden="true">
  <path class="flame" d="M12 2.8c.6 2.7 4.3 4.5 4.3 8.3a4.3 4.3 0 0 1-8.6 0c0-2 1.1-3.3 2.1-4.2.2 1.5 1 2.5 2.2 2.8-.8-2.1-.9-4.6 0-6.9z"/>
  <path class="logs" d="M4 21l16-4.2M4 16.8L20 21"/></svg></button>`

const ptabs = (s: Sheet, ui: Ui, skills: boolean) => {
  const tabs = TABS.filter((t) => (t[0] !== 'character' || skills) && (t[0] !== 'spells' || s.spells.length))
  return `<nav class="ptabs" role="tablist" aria-label="Sheet sections">${tabs.map(([id, l]) => `<button role="tab" id="tab-${id}" aria-controls="panel" aria-selected="${ui.tab === id}" tabindex="${ui.tab === id ? 0 : -1}" data-act="tab" data-t="${id}">${id === 'character' ? 'Skills' : l}</button>`).join('')}</nav>`
}

const phoneSkills = (s: Sheet) => `<p class="pbonus"><span>Proficiency Bonus</span><b>${typeof s.proficiencyBonus === 'number' ? signed(s.proficiencyBonus) : num(s.proficiencyBonus)}</b></p>
  ${skillTable(s, true)}`

export function phoneBody(s: Sheet, ui: Ui, two = false, skillsTab = true, choiceList?: ChoicesView, add?: ItemToAdd[]): string {
  const body = ({ character: () => phoneSkills(s), actions: () => actions(s, ui), spells: () => spells(s, ui, choiceList), inventory: () => inventory(s, ui, add), features: () => features(s, ui, true), choices: () => choiceList ? choices(choiceList, ui) : '' } as Record<string, () => string>)[ui.tab]?.() ?? ''
  return `${two ? ptabs(s, ui, skillsTab) : ''}<div id="panel" role="tabpanel" aria-labelledby="tab-${ui.tab}">${body}</div>`
}
