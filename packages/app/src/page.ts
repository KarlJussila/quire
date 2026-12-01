// The sheet's markup, from what sheet.ts arranged. Every value shown comes from the view model; the
// only state here is the page's own: which tab is open, filters, and what is expanded.

import { signed, type Sheet, type RollView, type PoolView, type SpellView, type ItemView, type AttackView, type SaveView, type ActivityView, type DamageView } from './sheet.ts'

export interface Ui {
  tab: string
  afilt: string
  sfilt: string
  ifilt: string
  ffilt: string
  sq: string
  fq: string
  open: Record<string, boolean>
  hpOpen: boolean
  /** At 0 hit points, the hit points are shown instead of the death saves, to heal. */
  hpAt0: boolean
  adv: 'normal' | 'adv' | 'dis'
  rolls: { label: string; total: number; detail: string; crit?: boolean; fumble?: boolean }[]
  trayOpen: boolean
  iq: string
  /** What the player has picked in an open row, such as a spell's slot and way of casting it. */
  pick: Record<string, string>
  /** A rest being taken: what it will change, then what it changed and what it makes available. */
  rest?: RestUi
}

export interface RestUi {
  id: string; key: string; label: string; name: string
  done: boolean
  /** What changes, in words: "Hit Points 5 → 138". */
  changes: string[]
  left: string[]
  offered: { from: string; activity: string; name: string; pools: { key: string; die?: string; current: number }[] }[]
}

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const ord = (l: number) => (l === 0 ? 'Cantrip' : `${l}${l === 1 ? 'st' : l === 2 ? 'nd' : l === 3 ? 'rd' : 'th'}`)
const para = (t: string) => t.split(/\n+/).filter(Boolean).map((p) => `<p>${esc(p)}</p>`).join('')
const num = (v: unknown) => (typeof v === 'number' ? v : v === undefined ? '—' : esc(v))

/** A roll's button: what it adds, marked when the rules about it give it advantage or disadvantage, which name them. */
const rollBtn = (r: RollView, label: string, cls = '', under = '') => {
  const why = [r.advantage.length ? `advantage from ${r.advantage.join(', ')}` : '', r.disadvantage.length ? `disadvantage from ${r.disadvantage.join(', ')}` : ''].filter(Boolean).join(' and ')
  const mode = r.mode ? `${r.mode[0].toUpperCase()}${r.mode.slice(1)}: ${esc(r.mode === 'advantage' ? r.advantage.join(', ') : r.disadvantage.join(', '))}` : why ? `No advantage: ${esc(why)} cancel` : ''
  const marked = r.mode ? ` ${r.mode === 'advantage' ? 'adv' : 'dis'}` : ''
  return `<button class="roll${marked} ${cls}" data-act="d20" data-b="${r.total}" data-l="${esc(label)}" title="Roll ${esc(label)}${mode ? `. ${mode}` : ''}${r.atTimes.length ? `. At times: ${esc(r.atTimes.join('; '))}` : ''}">${signed(r.total)}${under ? `<span class="lb">${esc(under)}</span>` : ''}</button>`
}
const dmgBtn = (d: DamageView, label: string) => /\d*d\d+/.test(d.dice) ? `<button class="roll" data-act="dice" data-e="${esc(d.dice)}" data-l="${esc(label)}">${esc(d.label)}</button>` : `<span>${esc(d.label)}</span>`
const pips = (p: PoolView, shape: 'pip' | 'dia' = 'pip') => {
  if (p.max > 12) return `<span class="pcount"><button class="btn quiet step" data-act="pool" data-k="${esc(p.key)}" data-n="${p.current - 1}" aria-label="Spend one ${esc(p.name)}" ${p.current < 1 ? 'disabled' : ''}>−</button><b>${p.current}</b><span class="ab">/ ${p.max}</span><button class="btn quiet step" data-act="pool" data-k="${esc(p.key)}" data-n="${p.current + 1}" aria-label="Regain one ${esc(p.name)}" ${p.current >= p.max ? 'disabled' : ''}>+</button></span>`
  let h = ''
  for (let i = 0; i < p.max; i++) h += `<button class="${shape} ${i < p.current ? '' : 'o'}" data-act="pool" data-k="${esc(p.key)}" data-n="${i < p.current && i === p.current - 1 ? i : i + 1}" aria-label="${esc(p.name)} ${i + 1}: ${i < p.current ? 'left' : 'spent'}"></button>`
  return `<span class="pips">${h}</span>`
}
/** A name that opens the rules text beneath it, where there is any. */
const nameBtn = (k: string, name: string, text: string, ui: Ui) => text
  ? `<button class="sname" data-act="open" data-k="${esc(k)}" aria-expanded="${!!ui.open[k]}">${esc(name)}</button>` : `<span class="nm">${esc(name)}</span>`
const textBelow = (k: string, text: string, ui: Ui) => ui.open[k] && text ? `<div class="detail rowtext">${para(text)}</div>` : ''
const poolLine = (p: PoolView) => `${pips(p)}${p.max <= 12 ? `<span class="ab">${p.current} / ${p.max}</span>` : ''}${p.recovers.length ? `<span class="ab rec">${esc(p.recovers.join(' · '))}</span>` : ''}`
/** A pool kept in the page's head, beside the name or under the rests that spend it: its name and its pips, with when it
 * comes back said on hover. */
const headPool = (p: PoolView) => `<span class="hp1" title="${esc([p.name, ...p.recovers.map((r) => r.startsWith('after ') ? `back ${r}` : `back on ${r}`)].join(' · '))}"><span class="k">${esc(p.name)}${p.die ? ` ${esc(p.die)}` : ''}</span>${pips(p)}</span>`

/** Heroic Inspiration as a wax seal by the name: stamped in red when the character has it, only its pressed ring
 * when not. A tap stamps it or breaks it. */
const sunRays = Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4, c = Math.sin(a + Math.PI / 2), n = Math.sin(a), r = i % 2 ? 7.4 : 8.8
  return `<line x1="${(20 + 5.4 * c).toFixed(1)}" y1="${(20 + 5.4 * n).toFixed(1)}" x2="${(20 + r * c).toFixed(1)}" y2="${(20 + r * n).toFixed(1)}"/>` }).join('')
const sun = (cls: string) => `<g class="sun ${cls}"><circle cx="20" cy="20" r="3.2"/>${sunRays}</g>`
const seal = (p: PoolView) => { const on = p.current > 0
  return `<button class="seal ${on ? 'on' : ''}" data-act="pool" data-k="${esc(p.key)}" data-n="${on ? 0 : 1}" aria-pressed="${on}" aria-label="${esc(p.name)}" title="${esc(p.name)}${on ? '' : ': none'}"><svg viewBox="0 0 40 40" aria-hidden="true">
    <defs><radialGradient id="sealWax" cx=".34" cy=".28" r=".85"><stop offset="0" class="w0"/><stop offset=".5" class="w1"/><stop offset="1" class="w2"/></radialGradient></defs>
    <path class="wax" d="M37.2 15.9Q37.6 20.0 36.6 23.7Q35.5 27.5 33.5 30.9Q31.4 34.3 27.6 35.5Q23.8 36.6 19.9 37.1Q16.0 37.6 12.5 35.7Q9.0 33.8 6.8 30.6Q4.7 27.4 3.3 23.7Q2.0 20.0 3.3 16.3Q4.7 12.6 6.8 9.3Q8.9 6.0 12.5 4.7Q16.2 3.4 20.0 3.4Q23.8 3.3 27.5 4.7Q31.1 6.1 34.0 9.0Q36.9 11.9 37.2 15.9Z"/>
    <circle class="well" cx="20" cy="20" r="12.6"/><circle class="lip" cx="20.5" cy="20.6" r="12.6"/>${sun('shade')}${sun('lit')}</svg></button>` }

/** The death saves' pools, successes then failures, which take the hit points' cell at 0. */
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
      return `<button class="cw ${on ? 'on' : ''}" data-act="state" data-id="${esc(c.id)}" aria-pressed="${on}" title="${esc(c.text)}">${esc(c.name)}</button>` }
    const at = s.states.find((x) => x.id === c.id)?.level ?? 0
    return `<span class="cw lv ${at ? 'on' : ''}"><span title="${esc(c.text)}">${esc(c.name)}</span><span class="pips">${Array.from({ length: c.levels }, (_, k) => `<button class="pip bad ${k < at ? '' : 'o'}" data-act="level" data-id="${esc(c.id)}" data-n="${k + 1 === at ? k : k + 1}" aria-label="${esc(c.name)} ${k + 1}"></button>`).join('')}</span></span>` }).join('')

// A skill's proficiency as one mark: empty, half filled, filled, or (expertise) a filled dot ringed, all within one box.
// One small drawing per mark, so a ring and its dot stay concentric at any zoom. Expertise is the largest.
const profMark = (n: number) => { const [cls, title, art] = n >= 2 ? ['exp', 'Expertise', '<circle cx="5.5" cy="5.5" r="4.75" fill="none" stroke-width="1.5"/><circle cx="5.5" cy="5.5" r="2.5" stroke="none"/>']
  : n >= 1 ? ['prof', 'Proficient', '<circle cx="5.5" cy="5.5" r="4.5" stroke="none"/>']
  : n > 0 ? ['half', 'Half proficiency', '<circle cx="5.5" cy="5.5" r="3.9" fill="none" stroke-width="1.2"/><path d="M5.5 1.6a3.9 3.9 0 0 0 0 7.8z" stroke="none"/>']
  : ['', 'Not proficient', '<circle cx="5.5" cy="5.5" r="3.9" fill="none" stroke-width="1.2"/>']
  return `<svg class="pm ${cls}" viewBox="0 0 11 11" role="img" aria-label="${title}"><title>${title}</title>${art}</svg>` }
const rows = (xs: [string, string][]) => xs.map(([a, b]) => `<tr><td>${esc(a)}</td><td class="n">${b}</td></tr>`).join('')
/** The skills, then the senses and defenses beside each other. */
const skillsAndMore = (s: Sheet, extra: [string, string][] = []) => {
  const skills = s.skills.map((k) => `<tr class="${k.proficiency ? 'p' : ''}"><td class="pp">${profMark(k.proficiency)}</td><td${k.id in s.passives ? ` title="Passive ${esc(k.name)} ${num(s.passives[k.id])}"` : ''}>${esc(k.name)}</td><td class="ab">${esc(k.ability)}</td><td class="n">${rollBtn(k.roll, k.name)}</td></tr>`).join('')
  const senses: [string, string][] = [...extra, ...s.senses.map((x) => [x.name, `${num(x.range)} ft`] as [string, string])]
  return `<h2>Skills</h2><table class="rows skills"><tbody>${skills}</tbody></table>
  ${senses.length || s.defenses.length ? `<div class="cols">
    ${senses.length ? `<div><h2>Senses</h2><table class="rows"><tbody>${rows(senses)}</tbody></table></div>` : ''}
    ${s.defenses.length ? `<div><h2>Defenses</h2><table class="rows"><tbody>${rows(s.defenses.map((d) => [d.label, esc(d.names.join(', '))]))}</tbody></table></div>` : ''}
  </div>` : ''}`
}

export function left(s: Sheet, ui: Ui): string {
  const conds = condList(s)
  // At 0 hit points the death saves take the hit points' cell: at 0 there is nothing else to show there.
  const saves = deathSaves.map((k) => s.pools.find((p) => p.key === k)).filter((p) => p !== undefined)
  const dying = s.hp.current <= 0 && saves.length === deathSaves.length
  // An ability as one unit: its name, its score, and beneath it the check and the save, each a roll.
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
  ${skillsAndMore(s)}</div>`
}

const hpForm = (s: Sheet, id = 'hp') => `<form class="hpx" data-form="hp"><input class="amt" id="${id}Amt" name="amount" inputmode="numeric" pattern="[0-9]*" placeholder="0" aria-label="Hit points to heal or lose"><button class="btn heal" name="do" value="heal">Heal</button><button class="btn harm" name="do" value="damage">Damage</button><label class="hpf"><span class="ab">Temp</span><input id="${id}Temp" name="temp" inputmode="numeric" pattern="[0-9]*" value="${s.hp.temp}" aria-label="Temporary hit points"></label><button class="btn quiet" name="do" value="temp" aria-label="Set temporary hit points">Set</button></form>`

/** The rules' rests, by the rule's own name. */
const restBtns = (s: Sheet) => s.rests.length ? `<span class="rests">${s.rests.map((r) => `<button class="btn quiet" data-act="rest" data-id="${esc(r.id)}" data-k="${esc(r.key)}">${esc(r.label)}</button>`).join('')}</span>` : ''

/** A rest: what taking it will change, then what it changed and what it lets the character do now. */
export function restDialog(s: Sheet, ui: Ui): string {
  const r = ui.rest
  if (!r) return ''
  const list = (xs: string[]) => xs.length ? `<ul class="chg">${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''
  const offers = r.done ? r.offered.map((o) => `<div class="offer"><span class="k">${esc(o.name)}</span>${o.pools.length ? o.pools.map((p) => `<button class="btn" data-act="offer" data-from="${esc(o.from)}" data-a="${esc(o.activity)}" data-pool="${esc(p.key)}" ${p.current ? '' : 'disabled'}>${esc(p.die ?? 'Use')} <span class="ab">${p.current} left</span></button>`).join('') : `<button class="btn" data-act="offer" data-from="${esc(o.from)}" data-a="${esc(o.activity)}">Use</button>`}</div>`).join('') : ''
  return `<div class="scrim" data-act="restClose"></div><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="restTitle">
  <h3 id="restTitle">${esc(r.done ? `${r.label} finished` : r.label)}<button class="x" data-act="restClose" aria-label="Close">×</button></h3>
  ${r.done ? '' : `<p class="small">When it finishes:</p>`}
  ${list(r.changes) || `<p class="small">Nothing comes back on its own.</p>`}
  ${r.done ? offers : r.offered.length ? `<p class="small">Then you can spend:</p><ul class="chg">${r.offered.map((o) => `<li>${esc(o.name)}${o.pools.length ? ` <span class="ab">${esc(o.pools.map((p) => `${p.die ? `${p.die}, ` : ''}${p.current} left`).join(' · '))}</span>` : ''}</li>`).join('')}</ul>` : ''}
  ${r.left.length ? `<p class="small">To do by hand:</p>${list(r.left)}` : ''}
  <div class="foot">${r.done ? '<button class="btn" data-act="restClose">Done</button>' : `<button class="btn quiet" data-act="restClose">Cancel</button><button class="btn" data-act="restTake">${esc(r.name)}</button>`}</div></div>`
}

// Right page --------------------------------------------------------------------------------
/** A row of filters, each with a shorter label for the phone where it has one. */
const filt = (group: string, cur: string, opts: ([string, string] | [string, string, string])[], cls = '') =>
  `<div class="filt ${cls}" role="group" aria-label="Show">${opts.map(([v, l, short]) => `<button data-act="filt" data-g="${group}" data-v="${esc(v)}" aria-pressed="${cur === v}"${short ? ` aria-label="${esc(l)}"` : ''}>${short ? `<span class="lf">${esc(l)}</span><span class="sf" aria-hidden="true">${esc(short)}</span>` : esc(l)}</button>`).join('')}</div>`

const attackRow = (a: AttackView, ui: Ui, shared: string[] = []) => {
  const k = `a:${a.id}:${a.key}:${a.name}`, label = a.variant ? `${a.name}, ${a.variant}` : a.name
  const text = a.mastery ? `${a.text}\n\nMastery: ${a.mastery.name}. ${a.mastery.text}` : a.text
  return `<div class="acts row"><span>${nameBtn(k, a.name, text, ui)}${a.variant && a.variant.toLowerCase() !== a.range.toLowerCase() ? ` <span class="var">${esc(a.variant)}</span>` : ''}${a.mastery ? `<span class="mast" title="${esc(a.mastery.text)}">Mastery: ${esc(a.mastery.name)}</span>` : ''}${a.times ? ` ×${a.times}` : ''}${a.source && a.source !== a.name ? `<span class="sub">${esc(a.source)}</span>` : ''}</span><span class="rng">${esc(a.range)}</span><span>${rollBtn(a.hit, `${label} attack`, 'hit')}</span><span>${a.damage.map((d) => dmgBtn(d, `${label} damage`)).join(' + ')}</span><span class="nts note">${esc(a.hit.atTimes.filter((n) => !shared.includes(n)).join('; '))}</span></div>${textBelow(k, text, ui)}`
}
const saveRow = (v: SaveView, ui: Ui) => {
  const k = `v:${v.id}:${v.key}`
  return `<div class="acts row"><span>${nameBtn(k, v.name, v.text, ui)}${v.source && v.source !== v.name ? `<span class="sub">${esc(v.source)}</span>` : ''}</span><span class="rng"></span><span class="hit">DC ${v.dc}</span><span>${v.damage.map((d) => dmgBtn(d, `${v.name} damage`)).join(' + ')}<span class="sub">${esc(v.ability)} save${v.half ? ', half on a success' : ''}</span></span><span class="nts"></span></div>${textBelow(k, v.text, ui)}`
}
const activityRow = (a: ActivityView, ui: Ui, timed = false) => {
  const k = `x:${a.id}:${a.key}`
  const left = a.pool ? a.pool.current : 1
  const when = [...timed && a.time ? [a.time] : [], ...a.costs, ...a.pool?.recovers.map((r) => `Back ${r.startsWith('after ') ? r : `on ${r}`}`) ?? []]
  return `<div class="acts row"><span>${nameBtn(k, a.name, a.text ?? '', ui)}${!a.name.startsWith(a.source) ? `<span class="sub">${esc(a.source)}</span>` : ''}${a.does ? `<span class="does">${esc(a.does)}</span>` : ''}</span><span class="rng nts span">${esc(when.join(' · '))}</span><span class="use">${a.pool ? pips(a.pool) : ''}<button class="btn quiet usebtn" data-act="use" data-from="${esc(a.id)}" data-a="${esc(a.key)}" ${left ? '' : 'disabled'}>Use</button></span></div>${textBelow(k, a.text ?? '', ui)}`
}

/** Activities, with three or more from one feature folded under its name: Font of Magic's ways to make a slot. */
const activityRows = (as: ActivityView[], ui: Ui, timed = false) => {
  const bySource = new Map<string, ActivityView[]>()
  for (const a of as) (bySource.get(a.source) ?? bySource.set(a.source, []).get(a.source)!).push(a)
  return [...bySource].map(([source, xs]) => {
    if (xs.length < 3) return xs.map((a) => activityRow(a, ui, timed)).join('')
    const k = `g:${source}`, open = !!ui.open[k]
    return `<div class="agroup"><button class="putog" data-act="open" data-k="${esc(k)}" aria-expanded="${open}"><span class="gn">${esc(source)}</span> ${xs.length} ways</button>${open ? xs.map((a) => activityRow({ ...a, source: a.name }, ui, timed)).join('') : ''}</div>`
  }).join('')
}

export function actions(s: Sheet, ui: Ui): string {
  const f = ui.afilt
  const show = (k: string) => f === 'all' || f === k
  const limited = [...s.turn.flatMap((t) => t.activities), ...s.other].filter((a) => a.pool || a.costs.length)
  let h = `<div class="tabhead"><h3>Actions</h3>${filt('afilt', f, [['all', 'All'], ['attacks', 'Attacks'], ...s.turn.map((t) => [t.key, t.name] as [string, string]), ...s.other.length ? [['other', 'Other']] as [string, string][] : [], ...limited.length ? [['limited', 'Limited Use']] as [string, string][] : []])}</div>`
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
  for (const t of s.turn) {
    if (!show(t.key)) continue
    const rows = [...t.attacks.map((a) => attackRow(a, ui)), ...t.saves.map((v) => saveRow(v, ui)), activityRows(t.activities, ui),
      t.spells ? `<div class="acts row"><span><span class="nm">${esc(t.name)} Spells</span></span><span class="rng nts span">${t.spells} ${t.spells === 1 ? 'spell' : 'spells'} ready to cast</span><span class="use"><button class="btn quiet" data-act="goSpells" data-f="${esc(t.key)}">View on Spells</button></span></div>` : ''].join('')
    h += `<h2 class="sec">${esc(t.name)}</h2>${rows}${t.standard.length ? `<p class="std">${esc(t.standard.join(', '))}</p>` : ''}`
  }
  if (show('other') && s.other.length) h += `<h2 class="sec">Other</h2>${activityRows(s.other, ui)}`
  return h
}

/** Casting a spell. The row's button casts it the plain way with the lowest slot it can take, or with the spell's own
 *  use when no slot is left. The open row picks the way to cast it and the slot together, and says what that spends. */
const castBtn = (sp: SpellView, c: SpellView['casts'][number], label: string, pool?: string, disabled = false, cls = '') =>
  `<button class="btn quiet usebtn ${cls}" data-act="cast" data-from="${esc(sp.id)}" data-a="${esc(c.key)}" data-n="${esc(sp.name)}"${c.ability ? ` data-ab="${esc(c.ability)}"` : ''}${pool ? ` data-pool="${esc(pool)}"` : ''} ${disabled ? 'disabled' : ''}>${label}</button>`
const seg = (k: string, v: string, label: string, on: boolean) =>
  `<button class="seg ${on ? 'on' : ''}" data-act="pick" data-k="${esc(k)}" data-v="${esc(v)}" aria-pressed="${on}">${label}</button>`
const pickedRow = (x: Sheet['spellPicks'][number]['spells'][number], mark: boolean) =>
  `<li class="${mark && !x.onSheet ? 'off' : ''}"><span>${esc(x.name)}</span><span class="ab">${x.level ? ord(x.level) : 'Cantrip'}${mark && x.onSheet ? ' · Prepared' : ''}</span></li>`
const castWays = (s: Sheet, sp: SpellView, ui: Ui) => {
  const [main, ...variants] = sp.casts
  if (!main) return { row: '', more: '' }
  const slots = s.slots.filter((x) => x.level >= sp.level && x.pool.current > 0)
  const own = sp.pool && sp.pool.current > 0 ? sp.pool : undefined
  const paysWith = (c: SpellView['casts'][number]) => c.slotted
    ? [...own ? [{ key: own.key, label: 'Without a slot', words: `its own use`, left: own.current, level: sp.level }] : [],
      ...slots.map((x) => ({ key: x.pool.key, label: ord(x.level), words: `a ${ord(x.level)}-level slot`, left: x.pool.current, level: x.level }))]
    : sp.pool ? own ? [{ key: own.key, label: 'Its own use', words: 'its own use', left: own.current, level: sp.level }] : [] : undefined
  const first = paysWith(main)
  // A spell with a use of its own beside its slots asks which to spend: the row's button opens the choice.
  const row = own && main.slotted && slots.length
    ? `<button class="btn quiet usebtn" data-act="open" data-k="s:${esc(sp.id)}" aria-expanded="false">Cast…</button>`
    : castBtn(sp, main, first?.[0] && main.slotted && first[0].key !== own?.key ? `Cast <span class="lvl">${first[0].label}</span>` : 'Cast', first?.[0]?.key, !!first && !first.length)
  const way = sp.casts.find((c) => c.key === ui.pick[`w:${sp.id}`]) ?? main
  const pays = paysWith(way)
  if (!variants.length && (!pays || pays.length < 2)) return { row, more: '' }
  // What was picked, while there is some left of it; once it runs out, the player picks again.
  const picked = ui.pick[`s:${sp.id}`]
  const pay = picked ? pays?.find((o) => o.key === picked) : pays?.[0]
  // The casting picked, all in one line: what it does with the slot picked, what it spends, its range and duration.
  const up = pay ? sp.bySlot.find((b) => b.level === pay.level) : undefined
  const effect = (up?.damage ?? sp.damage).map((d) => dmgBtn(d, `${sp.name} damage`)).join(' + ')
  const times = up?.times ? `${up.times} × ` : ''
  const spend = [[way.time ?? sp.time, ...pay ? [pay.words] : pays?.length ? ['pick what to spend'] : [], ...way.costs].filter(Boolean).join(' + '),
    way.range ? `Range ${way.range}` : '', way.duration].filter(Boolean).join(' · ')
  const more = `<div class="castp">${variants.length ? `<div class="ways"><span class="k">Cast as</span>${[main, ...variants].map((c) => seg(`w:${sp.id}`, c.key, c === main ? 'Plain' : esc(c.label), c === way)).join('')}</div>` : ''}${
    pays && pays.length > 1 ? `<div class="ways"><span class="k">${way.slotted ? 'Slot' : 'With'}</span>${pays.map((o) => seg(`s:${sp.id}`, o.key, `${esc(o.label)} <span class="ab">${o.left} left</span>`, o === pay)).join('')}</div>` : ''}${
    `<div class="ways go">${castBtn(sp, way, `Cast ${esc(sp.name)}${pay && way.slotted ? pay.key === own?.key ? ' <span class="lvl">without a slot</span>' : ` <span class="lvl">${pay.label}-level slot</span>` : ''}`, pay?.key, !!pays && !pay, 'castgo')}${effect ? `<span class="eff">${times}${effect}</span>` : ''}<span class="ab">${esc(spend)}</span></div>`}</div>`
  // Open, its one Cast button is the chooser's, which casts what is picked.
  return { row: ui.open[`s:${sp.id}`] ? '' : row, more }
}

const spellRow = (s: Sheet, sp: SpellView, ui: Ui) => {
  const open = ui.open[`s:${sp.id}`]
  const ways = castWays(s, sp, ui)
  const hit = sp.hit ? rollBtn(sp.hit, `${sp.name} attack`, 'hit') : sp.dc ? `<span class="hit">DC ${sp.dc.dc} ${esc(sp.dc.ability)}</span>` : ''
  const eff = sp.damage.map((d) => dmgBtn(d, `${sp.name} damage`)).join(' + ')
  return `<div class="srow"><div class="sp"><span><button class="sname" data-act="open" data-k="s:${esc(sp.id)}" aria-expanded="${!!open}">${esc(sp.name)}</button>${sp.pool ? `<span class="sub"><span class="k">${sp.casts[0]?.slotted ? 'Without a slot' : 'Uses'}</span> ${pips(sp.pool)}</span>` : ''}</span>
   <span class="t time">${esc(sp.time)}</span><span class="t range">${esc(sp.range)}</span><span>${hit}</span><span class="c eff">${eff}</span><span class="c dur">${sp.concentration ? '<span class="tag" title="Concentration">Conc</span> ' : ''}${esc(sp.duration).replace(/(\d) /g, '$1&nbsp;')}</span><span class="act">${ways.row}</span><span class="meta">${esc([sp.time, sp.range, sp.concentration ? `Concentration, ${sp.duration}` : sp.duration].filter(Boolean).join(' · '))}</span></div>
   ${open ? `<div class="detail"><span class="meta">${esc([sp.level ? `${ord(sp.level)}-level ${sp.school}` : `${sp.school} cantrip`, sp.components, sp.how].filter(Boolean).join(' · '))}</span>${ways.more}${para(sp.text)}</div>` : ''}</div>`
}

export function spells(s: Sheet, ui: Ui): string {
  const f = ui.sfilt, q = ui.sq.trim().toLowerCase()
  const levels = [...new Set([...s.spells.map((x) => x.level), ...s.slots.map((x) => x.level)])].sort((a, b) => a - b)
  const timeKeys = [...new Set(s.spells.flatMap((x) => x.times))]
  const turnName = (k: string) => s.turn.find((t) => t.key === k)?.name ?? k
  const pass = (x: SpellView) => (!q || `${x.name} ${x.text}`.toLowerCase().includes(q)) && (f === 'all' || f === `l${x.level}` || x.times.includes(f) || (f === 'conc' && x.concentration))
  const casting = s.spellcasting.filter((c, i, all) => all.findIndex((o) => o.dc === c.dc && o.attack === c.attack && o.ability === c.ability) === i)
  // The levels on one row, which the phone shortens to numbers, and when they're cast on another.
  const levelFilt = filt('sfilt', f, [['all', 'All'], ...levels.map((l) => [`l${l}`, ord(l), l ? String(l) : ord(l)] as [string, string, string])], 'lv')
  const whenFilt = filt('sfilt', f, [...timeKeys.map((k) => [k, turnName(k), turnName(k).split(' ')[0]] as [string, string, string]), ['conc', 'Concentration', 'Conc.']], 'wh')
  let h = `<div class="tabhead"><h3>Spells</h3><div class="filts">${levelFilt}${whenFilt}</div>
  <div class="search"><label for="spellFind">Search</label><input class="line" id="spellFind" placeholder="Your spells" value="${esc(ui.sq)}" autocomplete="off"></div></div>
  <div class="tstrip">${casting.map((c) => `<div><span class="k">${esc(c.source)}</span><span class="mid w">${esc(c.ability)}</span> <span class="small cast">DC ${num(c.dc)} · Attack ${typeof c.attack === 'number' ? signed(c.attack) : num(c.attack)}</span></div>`).join('')}
   ${s.spellPools.map((p) => `<div class="grow"><span class="k">${esc(p.name)}</span><span class="spl-sp">${p.max > 12 ? '' : `<span class="mid">${p.current}<small> / ${p.max}</small></span>`}${pips(p, 'dia')}</span></div>`).join('')}</div>
  ${f === 'all' && !q && s.spellPicks.length ? (() => { const groups = s.spellPicks.map((p, i) => ({ p, k: `pk:${i}:${p.name}`, some: p.spells.some((x) => !x.onSheet) }))
    return `<div class="picks${ui.open.picks ? ' open' : ''}"><button class="putog pickhead" data-act="open" data-k="picks" aria-expanded="${!!ui.open.picks}"><span class="k">Spell Choices</span> <span class="ab">${groups.length}</span></button><span class="k pickk">Spell Choices</span><div class="pickbar">${groups.map(({ p, k, some }) => `<button class="putog" data-act="open" data-k="${esc(k)}" aria-expanded="${!!ui.open[k]}">${esc(p.name)} <span class="ab">${p.count}${p.of !== undefined ? ` / ${p.of}` : ''}${some ? ` · ${p.spells.filter((x) => x.onSheet).length} prepared` : ''}</span></button>`).join('')}</div>${groups.filter(({ k }) => ui.open[k]).map(({ p, some }) => `<div class="pickopen"><span class="k">${esc(p.name)}</span><ul class="picked">${p.spells.map((x) => pickedRow(x, some)).join('')}</ul></div>`).join('')}</div>` })() : ''}
  ${f === 'all' && !q ? s.poolUses.map((g) => { const k = `pu:${g.key}`, open = !!ui.open[k], names = [...new Set(g.uses.map((a) => a.source))]
    return `<div class="puses"><button class="putog" data-act="open" data-k="${esc(k)}" aria-expanded="${open}"><span class="k">${esc(g.name)}</span> ${esc(names.join(', '))}</button>${open ? activityRows(g.uses, ui, true) : ''}</div>` }).join('') : ''}
  <div id="spellList">`
  const hd = `<div class="sp hd"><span>Name</span><span>Time</span><span>Range</span><span>Hit / DC</span><span>Effect</span><span>Duration</span><span></span></div>`
  let any = false
  const slotLevels = s.slots.map((x) => x.level)
  for (const l of [...new Set([...levels, ...slotLevels])].sort((a, b) => a - b)) {
    const shown = s.spells.filter((x) => x.level === l && pass(x))
    const slot = s.slots.find((x) => x.level === l)
    // A level with no spells is shown, for its slots, only in the whole list.
    if (!shown.length && !(slot && (f === 'all' || f === `l${l}`) && !q)) continue
    const aside = slot ? `${pips(slot.pool)}&nbsp;${slot.pool.current} / ${slot.pool.max}` : l === 0 ? 'At will' : ''
    h += `<h2 class="${any ? 'sec' : ''}">${l ? `${ord(l)} Level` : 'Cantrips'}<span class="aside">${aside}</span></h2>${shown.length ? hd + shown.map((x) => spellRow(s, x, ui)).join('') : f === 'all' && !q ? `<p class="empty" style="padding:6px 0">No ${ord(l)}-level spells. These slots can cast lower-level spells.</p>` : ''}`
    any = true
  }
  // A search also finds what is picked but not on the sheet: a spellbook's spells that aren't prepared.
  const elsewhere = q ? s.spellPicks.flatMap((p) => p.spells.filter((x) => !x.onSheet && x.name.toLowerCase().includes(q)).map((x) => ({ ...x, where: p.name })))
    .filter((x, i, all) => all.findIndex((y) => y.id === x.id) === i) : []
  if (!s.spells.some(pass)) h += `<p class="empty">No spells ready to cast match${q ? ` “${esc(ui.sq)}”` : ' this filter'}.</p>`
  if (elsewhere.length) h += `<h2 class="sec">Not Prepared<span class="aside">${elsewhere.length}</span></h2><ul class="picked elsewhere">${elsewhere.map((x) => `<li><span>${esc(x.name)}</span><span class="ab">${x.level ? `${ord(x.level)} level` : 'Cantrip'} · in ${esc(x.where)}</span></li>`).join('')}</ul>`
  return `${h}</div>`
}

const itemRow = (i: ItemView, ui: Ui) => {
  const open = ui.open[`i:${i.index}`]
  return `<div class="it ${open ? 'open' : ''}"><button class="chk ${i.worn || i.held ? 'on' : ''}" data-act="equip" data-i="${i.index}" role="checkbox" aria-checked="${i.worn || i.held}" aria-label="Equipped: ${esc(i.name)}" title="${i.worn ? 'Worn' : i.held ? 'Held' : 'Carried'}"></button>
   <div class="iname"><span class="nmline"><button class="fname" data-act="open" data-k="i:${i.index}" aria-expanded="${!!open}">${esc(i.name)}</button></span><span class="meta-line">${i.attunable ? `<span class="attn ${i.attuned ? '' : 'off'}"><span class="dia static"></span>${i.attuned ? 'Attuned' : 'Requires Attunement'}</span>` : ''}${i.type ? `<i>${esc(i.type)}</i>` : ''}${i.brief ? `<span class="brief">${esc(i.brief)}</span>` : ''}</span></div>
   <span class="q">${i.quantity}</span><span class="w">${i.weight !== undefined ? `${Math.round(i.weight * i.quantity * 100) / 100} lb` : '—'}</span>${i.attunable ? `<span class="arow"><button class="btn ${i.attuned ? 'quiet' : ''}" data-act="attune" data-i="${i.index}">${i.attuned ? 'End Attunement' : 'Attune'}</button></span>` : ''}</div>
   ${open ? `<div class="ib">${i.facts.length ? `<dl class="facts">${i.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}${para(i.text)}${i.pools.map((p) => p.holds ? `<p><span class="k">${esc(p.name)}</span> ${esc(p.holds.count)}: ${esc(p.holds.names.join(', '))}</p>` : `<p><span class="k">${esc(p.name)}</span> ${poolLine(p)}</p>`).join('')}<div class="ibc"><span class="k">Quantity</span><span class="qty"><button data-act="qty" data-i="${i.index}" data-n="${i.quantity - 1}" aria-label="One fewer" ${i.quantity <= 1 ? 'disabled' : ''}>−</button><b>${i.quantity}</b><button data-act="qty" data-i="${i.index}" data-n="${i.quantity + 1}" aria-label="One more">+</button></span>
     <button class="btn quiet danger" data-act="remove" data-i="${i.index}">Remove</button></div></div>` : ''}`
}

export function inventory(s: Sheet, ui: Ui): string {
  const f = ui.ifilt
  const head = `<div class="ih"><span class="eqh">Equipped · Name</span><span>Qty</span><span>Weight</span></div>`
  let h = `<div class="tabhead"><h3>Inventory</h3>${filt('ifilt', f, [['all', 'All'], ['equipped', 'Equipped'], ['attune', 'Attunement']])}
  <div class="search"><label for="itemFind">Search</label><input class="line" id="itemFind" placeholder="Item name or text" value="${esc(ui.iq)}" autocomplete="off"></div></div>
  <div class="tstrip"><div><span class="k">Attunement</span><span class="mid">${s.attunement.used}<small> / ${num(s.attunement.max)}</small></span></div>
   <div><span class="k">Weight Carried</span><span class="mid">${s.carrying.weight}<small> / ${num(s.carrying.capacity)} lb</small></span></div>
   <div class="grow"><span class="k">Currency</span><span class="cur">${s.currency.map((c) => `<label><input inputmode="numeric" value="${c.amount}" data-cur="${esc(c.id)}" aria-label="${esc(c.name)}"><span class="ab">${esc(c.name)}</span></label>`).join('')}</span></div></div>`
  const q = ui.iq.trim().toLowerCase()
  const found = (i: ItemView) => !q || `${i.name} ${i.type} ${i.text}`.toLowerCase().includes(q)
  const groups: [string, ItemView[]][] = f === 'attune'
    ? [['Attuned', s.items.filter((i) => i.attuned && found(i))], ['Requires Attunement', s.items.filter((i) => i.attunable && !i.attuned && found(i))]]
    : [['Carried', s.items.filter((i) => (f !== 'equipped' || i.worn || i.held) && found(i))]]
  groups.forEach(([name, items], n) => {
    h += `<h2 class="${n ? 'sec' : ''}">${esc(name)}<span class="aside">${items.length} ${items.length === 1 ? 'item' : 'items'}</span></h2><div class="inv">${items.length ? head + items.map((i) => itemRow(i, ui)).join('') : `<p class="empty">${q ? `Nothing matches “${esc(ui.iq)}”.` : 'None.'}</p>`}</div>`
  })
  return h
}

export function features(s: Sheet, ui: Ui): string {
  const q = ui.fq.trim().toLowerCase()
  const f = ui.ffilt
  const kinds = [...new Set(s.features.map((g) => g.kind))]
  let h = `<div class="tabhead"><h3>Features</h3>${filt('ffilt', f, [['all', 'All'], ...kinds.map((k) => [k, k] as [string, string]), ...s.proficiencies.length ? [['prof', 'Proficiencies']] as [string, string][] : []])}
  <div class="search"><label for="findFeature">Search</label><input class="line" id="findFeature" placeholder="Feature name or text" value="${esc(ui.fq)}" autocomplete="off"></div></div><div id="featList">`
  // A tracker the left page keeps, such as Hit Dice, isn't repeated on the feature that gives it.
  const onLeft = new Set(s.pools.map((p) => p.key))
  let n = 0
  for (const g of s.features) {
    if (f !== 'all' && g.kind !== f) continue
    const rows = g.rows.filter((r) => !q || `${r.name} ${r.text}`.toLowerCase().includes(q))
    if (!rows.length) continue
    h += `<h2 class="${n ? 'sec' : ''}">${esc(g.group)}${g.kind !== g.group ? `<span class="aside">${esc(g.kind)}</span>` : ''}</h2><div class="fe">`
    n += rows.length
    for (const r of rows) {
      const open = ui.open[`f:${r.id}`] || (q && !r.name.toLowerCase().includes(q))
      h += `<div class="fr ${open ? 'open' : ''}"><span class="lv" title="${r.levels.length ? `Gained at level ${r.levels.join(', ')}` : ''}">${r.levels.join(', ')}</span><div><button class="fname" data-act="open" data-k="f:${esc(r.id)}" aria-expanded="${!!open}">${esc(r.name)}</button>${r.source && r.source !== g.group ? `<i>${esc(r.source)}</i>` : ''}<span class="fx">${esc(r.text.split('\n')[0].replace(/^[-*•]\s*/, '').slice(0, 160))}${r.text.length > 160 ? '…' : ''}</span></div><span class="u">${r.pools.filter((p) => !onLeft.has(p.key)).map((p) => `<span class="pl">${p.name !== r.name ? `<span class="k">${esc(p.name)}</span>` : ''}${poolLine(p)}</span>`).join('')}</span></div>${open ? `<div class="fb">${para(r.text)}</div>` : ''}`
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

export const TABS: [string, string][] = [['character', 'Abilities'], ['actions', 'Actions'], ['spells', 'Spells'], ['inventory', 'Inventory'], ['features', 'Features']]

export function right(s: Sheet, ui: Ui, narrow: boolean): string {
  const tabs = TABS.filter((t) => t[0] !== 'character' || narrow).filter((t) => t[0] !== 'spells' || s.spells.length)
  const saves = deathSaves.map((k) => s.pools.find((p) => p.key === k)).filter((p) => p !== undefined)
  const vbar = `<div class="vbar"><span class="vb"><span class="k">HP</span><b class="${s.hp.max && s.hp.current / s.hp.max <= 0.25 ? 'low' : ''}">${s.hp.current}</b>/${s.hp.max}${s.hp.temp ? ` <span class="small">+${s.hp.temp} temp</span>` : ''}</span><span class="vb"><span class="k">AC</span><b>${num(s.ac)}</b></span><span class="vb vinit"><span class="k">Initiative</span>${rollBtn(s.initiative, 'Initiative')}</span><button class="vb vcond${s.states.length ? '' : ' none'}" data-act="condGo" aria-label="Conditions: ${esc(s.states.map((x) => x.name).join(', ') || 'none')}">${s.states.length ? esc(s.states.map((x) => x.name + (x.level ? ` ${x.level}` : '')).join(', ')) : 'Conditions'}</button>${saves.length && saves.every((p) => p.now) ? `<span class="vb vnow"><span class="k">Death Saves</span>${savePips(saves)}</span>` : ''}${s.pools.filter((p) => p.now && !deathSaves.includes(p.key)).map((p) => `<span class="vb vnow"><span class="k">${esc(p.name)}</span>${pips(p)}</span>`).join('')}<span class="vbtns">${restBtns(s)}<button class="btn quiet" data-act="hpOpen" aria-expanded="${ui.hpOpen}">Hit Points</button></span></div>
  ${ui.hpOpen ? `<div class="vform">${hpForm(s, 'vhp')}${restBtns(s)}</div>` : ''}`
  const ribbons = `<nav class="ribbons" role="tablist" aria-label="Sheet sections">${tabs.map(([id, l]) => `<button role="tab" id="tab-${id}" aria-controls="panel" aria-selected="${ui.tab === id}" tabindex="${ui.tab === id ? 0 : -1}" data-act="tab" data-t="${id}">${l}</button>`).join('')}</nav>`
  const body = ({ character: () => '', actions, spells, inventory, features } as Record<string, (s: Sheet, ui: Ui) => string>)[ui.tab]?.(s, ui) ?? ''
  return `<div class="tabbar" id="tabbar">${vbar}${ribbons}</div><div id="panel" role="tabpanel" aria-labelledby="tab-${ui.tab}">${body}</div>`
}

export function tray(s: Sheet, ui: Ui): string {
  const r = ui.rolls[0]
  // On the phone, a way back to the open tab's filters and search from anywhere in its list.
  const [q, f] = ui.tab === 'spells' ? [ui.sq, ui.sfilt] : ui.tab === 'inventory' ? [ui.iq, ui.ifilt] : ui.tab === 'features' ? [ui.fq, ui.ffilt] : [undefined, undefined]
  const find = q === undefined ? '' : `<button class="find" data-act="tab" data-t="${ui.tab}">Find &amp; filter${q.trim() ? `<span class="ab"> “${esc(q.trim())}”</span>` : f !== 'all' ? '<span class="ab"> filtered</span>' : ''}</button>`
  if (!ui.trayOpen) return `${find}<button class="launch" data-act="tray" aria-expanded="false" aria-label="Show dice">${r ? `<b>${r.total}</b> ${esc(r.label)}` : 'Dice'}</button>`
  return `<header><span class="k">Dice</span><div class="adv" role="group" aria-label="Next d20 roll">${([['normal', 'Normal'], ['adv', 'Advantage'], ['dis', 'Disadvantage']] as const).map(([v, l]) => `<button data-act="adv" data-v="${v}" aria-pressed="${ui.adv === v}">${l}</button>`).join('')}</div><button class="x" data-act="tray" aria-label="Hide dice">▾</button></header>
  ${r ? `<div class="latest"><span class="tot ${r.crit ? 'crit' : ''} ${r.fumble ? 'fumble' : ''}">${r.total}</span><span class="what"><b>${esc(r.label)}${r.crit ? ' · natural 20' : ''}${r.fumble ? ' · natural 1' : ''}</b><span>${esc(r.detail)}</span></span></div>
  <ul class="hist">${ui.rolls.slice(1, 7).map((x) => `<li><span>${esc(x.label)}</span><b>${x.total}</b></li>`).join('')}</ul>` : '<p class="small" style="padding:8px 10px">Click any bonus or damage on the sheet to roll it.</p>'}`
}

// The phone ------------------------------------------------------------------------------------
// A head that stays at the top: the name, the vitals, the abilities, the conditions, and the tabs. The open tab scrolls
// beneath it. The Skills tab holds what the book's left page has below the abilities.

/** Hit points between − and +. A tap on either opens the phone's own number pad in the cell, where the typed number
 *  takes the hit points' place until it is applied or cancelled. At 0 hit points the death saves take the number's place. */
const phoneHp = (s: Sheet) => {
  const saves = deathSaves.map((k) => s.pools.find((p) => p.key === k)).filter((p) => p !== undefined)
  const dying = s.hp.current <= 0 && saves.length === deathSaves.length
  const shown = dying
    ? `<span class="k">Death Saves</span><span class="dsv">${saves.map((p, k) => `<span>${savePips([p], k)}</span>`).join('')}</span>`
    : `<span class="k">Hit Points</span><span class="hpv${s.hp.max && s.hp.current / s.hp.max <= 0.25 ? ' low' : ''}" aria-label="${s.hp.current} of ${s.hp.max} hit points">${s.hp.current}<span> / ${s.hp.max}</span></span>`
  return `<form class="phc" id="phc" data-form="hpq">
    <button type="button" class="hb harm" data-act="hpq" data-v="damage" aria-label="Take damage">−</button>
    <span class="mid">${shown}<input class="hpin" id="hpIn" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" autocomplete="off" aria-label="Amount"></span>
    <button type="button" class="hb heal" data-act="hpq" data-v="heal" aria-label="Heal">+</button>
  </form>`
}

export function phoneHead(s: Sheet, ui: Ui): string {
  // A rule's tracker that applies now (not the death saves, which take the hit points' place) stays by the name.
  const now = s.pools.filter((p) => p.now && !deathSaves.includes(p.key))
  const vitals = `<div class="pvit">${phoneHp(s)}
    <form class="pv" data-form="temp"><label class="k" for="hpTemp">Temp</label><input class="tmp" id="hpTemp" name="temp" inputmode="numeric" pattern="[0-9]*" value="${s.hp.temp || ''}" placeholder="—" aria-label="Temporary hit points"></form>
    <div class="pv"><span class="k" title="Armor Class">AC</span><b>${num(s.ac)}</b></div>
    <div class="pv"><span class="k">Initiative</span>${rollBtn(s.initiative, 'Initiative', 'big')}</div>
    <div class="pv"><span class="k">Speed</span><b>${s.speeds.slice(0, 1).map((m) => `${num(m.speed)}<small> ft</small>`).join('')}</b></div>
  </div>`
  // Each ability on a card: its name, then the check, the score, and the save, each roll labelled beneath its number.
  const abil = `<div class="pab">${s.abilities.map((a) => `<div class="au"><span class="k">${esc(a.name)}</span><div class="ar">${rollBtn(a.check, `${a.name} check`, 'cv', 'Check')}<span class="asc">${num(a.score)}</span>${rollBtn(a.save, `${a.name} save`, `cv${a.saveProficient ? ' p' : ''}`, 'Save')}</div></div>`).join('')}</div>`
  const tabs = TABS.filter((t) => t[0] !== 'spells' || s.spells.length)
  return `<div class="nameln"><h1>${esc(s.name)}</h1>${now.map(headPool).join('')}${s.inspiration ? seal(s.inspiration) : ''}</div>
  <p class="ident">${esc(s.ident)}</p>${vitals}${abil}
  <div class="conds" id="conds" role="group" aria-label="Conditions">${condList(s)}</div>
  <nav class="ptabs" role="tablist" aria-label="Sheet sections">${tabs.map(([id, l]) => `<button role="tab" id="tab-${id}" aria-controls="panel" aria-selected="${ui.tab === id}" tabindex="${ui.tab === id ? 0 : -1}" data-act="tab" data-t="${id}">${id === 'character' ? 'Skills' : l}</button>`).join('')}</nav>`
}

export function phoneBody(s: Sheet, ui: Ui): string {
  // The Skills tab: the rests and what they spend, the proficiency bonus, then the skills, senses, and defenses.
  const skills = () => {
    const shown = s.pools.filter((p) => p.shown && !p.now && !deathSaves.includes(p.key))
    return `<div class="prest">${restBtns(s)}${shown.map(headPool).join('')}</div>
    <p class="pbonus"><span>Proficiency Bonus</span><b>${typeof s.proficiencyBonus === 'number' ? signed(s.proficiencyBonus) : num(s.proficiencyBonus)}</b></p>
    ${skillsAndMore(s, s.speeds.slice(1).map((m) => [`${m.name} Speed`, `${num(m.speed)} ft`] as [string, string]))}`
  }
  const body = ({ character: skills, actions: () => actions(s, ui), spells: () => spells(s, ui), inventory: () => inventory(s, ui), features: () => features(s, ui) } as Record<string, () => string>)[ui.tab]?.() ?? ''
  return `<div id="panel" role="tabpanel" aria-labelledby="tab-${ui.tab}">${body}</div>`
}
