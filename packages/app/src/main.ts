// The sheet in the browser: loads a character and the bundles it names, works it out with the
// engine, and draws it. A player's edit changes the saved character (hit points, spent pools,
// states, inventory, currency) and the engine works it out again; nothing here decides a rule.

import { assemble, workOut, changeItem, use, applyOutcome, type Catalog, type Character, type Bundle, type Finding, type WorkedOut, type Played } from '@quire/engine'
import { sheetOf, titled, type Sheet, type PoolView } from './sheet.ts'
import { left, right, phoneHead, phoneBody, restDialog, esc, type Ui, type RestUi } from './page.ts'

const $ = (id: string) => document.getElementById(id)!
// Up to a small laptop's width the sheet is built from the phone's pieces: on a phone held upright, one page with a head
// that stays at the top and the open tab scrolling under it; wider (a phone on its side, a tablet), two pages side by side.
const NARROW = matchMedia('(max-width:1180px)')
const PHONE = matchMedia('(max-width:640px)')
const UI_KEY = 'quire-ui'

let file = ''
let catalog: Catalog
let character: Character
let sheet: Sheet
let out: WorkedOut
const ui: Ui = { tab: 'actions', afilt: 'all', sfilt: 'all', ifilt: 'all', ffilt: 'all', sq: '', fq: '', iq: '', open: {}, pick: {}, hpAt0: false }
const kept = (u: Ui) => ({ ...u, open: {}, pick: {}, rest: undefined })
try { Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY) ?? '{}'), kept(ui)) } catch { /* the defaults */ }

const json = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, init)
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`)
  return r.status === 204 ? (undefined as T) : r.json() as Promise<T>
}

// Saving: the latest character, a moment after the last edit.
let saveTimer = 0
const save = () => {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    json(`/api/characters/${encodeURIComponent(file)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(character, null, 2) })
      .catch((e) => toast(`Not saved: ${esc((e as Error).message)}`))
  }, 400)
}

/** A plain edit of the saved character: it is worked out again, drawn, and saved. Undo puts the last one back. */
const undo: Character[] = []
const edit = (change: (c: Character) => Character, message?: string) => {
  undo.push(character)
  if (undo.length > 30) undo.shift()
  character = change(structuredClone(character))
  work()
  save()
  if (message) toast(esc(message), true)
}

function work() {
  out = workOut(catalog, character)
  sheet = sheetOf(catalog, character, out)
  if (sheet.hp.current > 0) ui.hpAt0 = false
  render()
}

function render() {
  if (ui.tab === 'character' && !PHONE.matches) ui.tab = 'actions'
  if (ui.tab === 'spells' && !sheet.spells.length) ui.tab = 'actions'
  const focus = document.activeElement?.id
  // The phone's conditions scroll sideways; a tap on one keeps them where they were scrolled to.
  const condsAt = document.getElementById('conds')?.scrollLeft ?? 0
  // Side by side, the pages scroll on their own; a redraw of the same tab keeps both where they were.
  const sameTab = document.querySelector<HTMLElement>('.book')?.dataset.tab === ui.tab
  const leftAt = document.getElementById('lin')?.scrollTop ?? 0, panelAt = document.getElementById('panel')?.scrollTop ?? 0
  const caret = (document.activeElement as HTMLInputElement | null)?.selectionStart
  const book = document.querySelector('.book') as HTMLElement
  const two = NARROW.matches && !PHONE.matches
  book.classList.toggle('phone', NARROW.matches)
  book.classList.toggle('two', two)
  // The footnote (the characters, the look) sits under the book, or with two narrow pages at the foot of the left one,
  // where a short screen has no room for a band of its own. It leaves the page before the page is drawn again.
  const foot = document.querySelector('.footnote')!
  book.after(foot)
  $('left').innerHTML = NARROW.matches ? phoneHead(sheet, ui, two) : left(sheet, ui)
  $('right').innerHTML = NARROW.matches ? phoneBody(sheet, ui, two) : right(sheet, ui)
  if (two) $('lin').append(foot)
  book.dataset.tab = ui.tab
  $('dialogHost').innerHTML = restDialog(sheet, ui)
  const conds = document.getElementById('conds')
  if (conds) conds.scrollLeft = condsAt
  if (!PHONE.matches) {
    const lin = document.getElementById('lin'), panel = document.getElementById('panel')
    if (lin) lin.scrollTop = leftAt
    if (panel && sameTab) panel.scrollTop = panelAt
  }
  if (focus) { const el = document.getElementById(focus) as HTMLInputElement | null; if (el) { el.focus(); if (caret != null && 'setSelectionRange' in el) try { el.setSelectionRange(caret, caret) } catch { /* not text */ } } }
  $('foot').innerHTML = sheet.unevaluated ? `${sheet.unevaluated} ${sheet.unevaluated === 1 ? 'rule' : 'rules'} the engine can't work out yet ${sheet.unevaluated === 1 ? 'is' : 'are'} left out of this sheet.` : ''
  try { localStorage.setItem(UI_KEY, JSON.stringify(kept(ui))) } catch { /* not kept */ }
}

// The engine's dice, for what the rules roll themselves (Hit Dice on a rest, healing): what they come to is reported
// where the change is, in the rest's dialog or the notice after a use.
const die = (n: number) => 1 + Math.floor(Math.random() * n)
function dice(expr: string): number {
  let total = 0
  for (const part of expr.replace(/\s/g, '').match(/[+-]?[^+-]+/g) ?? []) {
    const sign = part.startsWith('-') ? -1 : 1
    const m = /^(\d*)d(\d+)$/.exec(part.replace(/^[+-]/, ''))
    total += sign * (m ? Array.from({ length: Number(m[1] || 1) }, () => die(Number(m[2]))).reduce((x, y) => x + y, 0) : Number(part.replace(/^[+-]/, '')))
  }
  return total
}

let toastTimer = 0
function toast(html: string, canUndo = false) {
  $('toastHost').innerHTML = `<div class="toast" role="status"><span>${html}</span>${canUndo ? '<button class="btn" data-act="undo">Undo</button>' : ''}</div>`
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { $('toastHost').innerHTML = '' }, 6500)
}

// Edits of the saved character ----------------------------------------------------------------
const setPool = (key: string, current: number) => edit((c) => {
  const p = sheet.slots.find((x) => x.pool.key === key)?.pool ?? [...sheet.pools, ...sheet.inspiration ? [sheet.inspiration] : [], ...sheet.spellPools, ...sheet.turn.flatMap((t) => t.activities.flatMap((a) => a.pool ?? [])), ...sheet.features.flatMap((g) => g.rows.flatMap((r) => r.pools)), ...sheet.spells.flatMap((s) => s.pool ?? [])].find((x) => x.key === key)
  if (!p) return c
  c.spent = { ...(c.spent as Record<string, number> | undefined), [key]: p.max - Math.max(0, Math.min(p.max, current)) }
  return c
})
type StateEntry = { state: string; level?: number }
const states = (c: Character) => (c.states ?? []) as StateEntry[]
const toggleState = (id: string) => edit((c) => {
  const had = states(c).some((s) => s.state === id)
  c.states = had ? states(c).filter((s) => s.state !== id) : [...states(c), { state: id }]
  if (!c.states.length) delete c.states
  return c
})
const setLevel = (id: string, n: number) => edit((c) => {
  const rest = states(c).filter((s) => s.state !== id)
  c.states = n > 0 ? [...rest, { state: id, level: n }] : rest
  if (!c.states.length) delete c.states
  return c
})

// Play: the engine applies what the rules say; the sheet says what changed ------------------------
const ORD = (l: number) => `${l}${l === 1 ? 'st' : l === 2 ? 'nd' : l === 3 ? 'rd' : 'th'}`
/** Every pool on the sheet, by key, with the name the player knows it by. */
const poolsOn = (s: Sheet): Map<string, { name: string; current: number }> => {
  const m = new Map<string, { name: string; current: number }>()
  const add = (p: PoolView, name = p.name) => { if (!m.has(p.key)) m.set(p.key, { name: p.die ? `${name} (${p.die})` : name, current: p.current }) }
  for (const x of s.slots) add(x.pool, `${ORD(x.level)}-Level Spell Slots`)
  for (const p of [...s.pools, ...s.spellPools, ...s.features.flatMap((g) => g.rows.flatMap((r) => r.pools)), ...s.turn.flatMap((t) => t.activities.flatMap((a) => a.pool ?? [])), ...s.other.flatMap((a) => a.pool ?? []), ...s.spells.flatMap((x) => x.pool ?? [])]) add(p)
  for (const i of s.items) for (const p of i.pools) m.set(`${i.index}:${p.key}`, { name: `${i.name}: ${p.name}`, current: p.current })
  return m
}
type Change = { key: string; name: string; was: string; now: string }
const diff = (a: Sheet, b: Sheet): Change[] => {
  const said: Change[] = []
  const add = (key: string, name: string, was: unknown, now: unknown) => said.push({ key, name, was: String(was ?? ''), now: String(now ?? '') })
  if (a.hp.current !== b.hp.current) add('hp', 'Hit Points', a.hp.current, b.hp.current)
  if (a.hp.temp !== b.hp.temp) add('temp', 'Temporary Hit Points', a.hp.temp, b.hp.temp)
  const pa = poolsOn(a), pb = poolsOn(b)
  for (const [k, x] of pb) { const was = pa.get(k)?.current; if (was !== undefined && was !== x.current) add(k, x.name, was, x.current) }
  const st = (s: Sheet) => new Map(s.states.map((x) => [x.id, x]))
  const sa = st(a), sb = st(b)
  for (const [id, x] of sa) { const now = sb.get(id); if (!now) add(id, x.name, '', 'ended'); else if (now.level !== x.level) add(id, x.name, x.level ?? 1, now.level ?? 1) }
  for (const [id, x] of sb) if (!sa.has(id)) add(id, x.name, '', x.level)
  return said
}
/** What changed, in words: "Hit Points 18 → 38". */
const changes = (a: Sheet, b: Sheet): string[] => diff(a, b).map((x) => [x.name, x.was && `${x.was} →`, x.now].filter(Boolean).join(' '))
/** What the turn's pools spent is the table's, not the saved character's: the sheet keeps no turns. */
const withoutTurn = (c: Character) => {
  const spent = { ...(c.spent as Record<string, number> | undefined) }
  for (const t of sheet.turn) delete spent[t.key]
  if (Object.keys(spent).length) c.spent = spent; else delete c.spent
  return c
}
/** Plays something through the engine: the new character is saved, and what changed is said. */
function play(run: (c: Character) => Played, message: string): Played | undefined {
  const before = sheet
  let played: Played | undefined
  try {
    edit((c) => withoutTurn((played = run(c)).character))
  } catch (e) { toast(esc((e as Error).message)); return undefined }
  const said = changes(before, sheet)
  toast(esc([`${message}${said.length ? `: ${said.join(', ')}` : ''}.`, ...played!.left.length ? [`To do by hand: ${played!.left.join('; ')}`] : []].join(' ')), true)
  return played
}
// A rest is taken on a copy of the character, and the Hit Dice it lets the character spend are rolled on the copy one at
// a time; nothing is saved until it is finished, and closing it throws the copy away.
let draft: { id: string; key: string; label: string; from: Sheet; character: Character; out: WorkedOut; sheet: Sheet
  offered: Played['offered']; left: string[]; rolls: Record<string, { roll: number; heal: number }[]> } | undefined

/** The pools an activity's cost is paid from. */
const payers = (o: WorkedOut, from: string, activity: string) => {
  const a = o.activities().find((x) => x.from.id === from && x.activity.key === activity)?.activity
  const names = (Array.isArray(a?.cost) ? a.cost : []).flatMap((c) => (c && typeof c === 'object' && typeof (c as { resource?: unknown }).resource === 'string' ? [(c as { resource: string }).resource] : []))
  return { names, pools: o.pools().filter((p) => names.some((n) => p.key === n || p.group === n)) }
}
const count = (v: unknown) => (typeof v === 'number' ? v : 0)

/** The copy, changed: worked out again. */
function redraft(character: Character) {
  const d = draft!
  d.character = withoutTurn(character)
  d.out = workOut(catalog, d.character)
  d.sheet = sheetOf(catalog, d.character, d.out)
}
/** What the rest's dialog shows of the copy. */
function restView() {
  const d = draft!
  const dice: RestUi['dice'] = [], offers: RestUi['offers'] = []
  for (const o of d.offered) {
    const rolled = payers(d.out, o.from, o.activity).pools.filter((p) => p.die)
    if (!rolled.length) { offers.push({ from: o.from, activity: o.activity, name: o.name ?? titled(o.activity) }); continue }
    for (const p of rolled) dice.push({ from: o.from, activity: o.activity, key: p.key, name: poolsOn(d.sheet).get(p.key)?.name.replace(/ \(d\d+\)$/, '') ?? titled(p.group ?? p.key), die: p.die!, now: count(p.current), max: count(p.max), rolls: d.rolls[p.key] ?? [] })
  }
  const shown = new Set(['hp', ...dice.map((x) => x.key)])
  ui.rest = { id: d.id, key: d.key, hp: { was: d.from.hp.current, now: d.sheet.hp.current, max: d.sheet.hp.max }, dice, offers,
    back: diff(d.from, d.sheet).filter((x) => !shown.has(x.key)), left: d.left }
}

function openRest(id?: string, key?: string) {
  const r = sheet.rests.find((x) => x.id === id && x.key === key) ?? sheet.rests[0]
  if (!r) return
  let played: Played
  try { played = use(catalog, character, { from: r.id, activity: r.key }, dice) } catch (e) { toast(esc((e as Error).message)); return }
  draft = { id: r.id, key: r.key, label: r.label, from: sheet, character, out, sheet, offered: played.offered, left: played.left, rolls: {} }
  redraft(played.character)
  restView()
  render()
  ;(document.querySelector('.dialog .go') as HTMLElement | null)?.focus()
}
/** One more Hit Die (or whatever else the rest offers), spent on the copy: what it rolled and healed is kept to show. */
function offer(from: string, activity: string, pool?: string) {
  const d = draft
  if (!d) return
  let roll = 0
  const roller = (x: string) => { const n = dice(x); roll += n; return n }
  let played: Played
  try {
    played = use(catalog, d.character, { from, activity, ...pool && { pools: Object.fromEntries(payers(d.out, from, activity).names.map((n) => [n, pool])) } }, roller)
  } catch (e) { toast(esc((e as Error).message)); return }
  const was = d.sheet.hp.current
  d.left = [...d.left, ...played.left]
  redraft(played.character)
  if (pool) d.rolls[pool] = [...d.rolls[pool] ?? [], { roll, heal: d.sheet.hp.current - was }]
  restView()
  render()
}
/** The rest finished: the copy is saved, and what it changed is said, with Undo. */
function takeRest() {
  const d = draft
  if (!d) return
  draft = undefined
  ui.rest = undefined
  const before = sheet
  edit(() => structuredClone(d.character))
  const said = changes(before, sheet)
  toast(esc([`${d.label} taken${said.length ? `: ${said.join(', ')}` : ''}.`, ...d.left.length ? [`To do by hand: ${d.left.join('; ')}`] : []].join(' ')), true)
}
const closeRest = () => { draft = undefined; ui.rest = undefined; render() }

// Events --------------------------------------------------------------------------------------
document.addEventListener('click', (e) => {
  let el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')
  // A tap anywhere else on an item's or a feature's row opens it, as its name does.
  if (!el && !(e.target as HTMLElement).closest('a, input, label, select, textarea')) el = (e.target as HTMLElement).closest('.it, .fr')?.querySelector<HTMLElement>('.fname') ?? null
  if (!el || (el as HTMLButtonElement).disabled) return
  const d = el.dataset
  // A row opened or cast from stays where it was, clear of the bars stuck at the top.
  const anchor = d.act === 'open' && d.k ? `[data-act="open"][data-k="${CSS.escape(d.k)}"]`
    : d.act === 'cast' && d.from ? (document.querySelector(`[data-act="open"][data-k="s:${CSS.escape(d.from)}"]`) ? `[data-act="open"][data-k="s:${CSS.escape(d.from)}"]` : undefined) : undefined
  const was = anchor ? document.querySelector(anchor)?.getBoundingClientRect().top : undefined
  queueMicrotask(() => { if (anchor && was !== undefined) keepInView(anchor, was) })
  switch (d.act) {
    case 'tab': goTab(d.t!); break
    case 'filt': (ui as unknown as Record<string, string>)[d.g!] = d.v!; render(); break
    case 'goSpells': ui.sfilt = d.f!; ui.sq = ''; delete tabScroll.spells; goTab('spells'); break
    case 'open': ui.open[d.k!] = !ui.open[d.k!]; render(); break
    case 'pick': ui.pick[d.k!] = d.v!; render(); break
    case 'theme': chooseTheme(d.v!); break
    // From the bar: the conditions on the character, opened where they are kept.
    case 'hpAt0': ui.hpAt0 = !!d.v; render(); break
    case 'hpq': hpType(d.v as 'damage' | 'heal'); break
    case 'pool': setPool(d.k!, Number(d.n)); break
    case 'state': if (el.tagName !== 'INPUT') toggleState(d.id!); break
    case 'level': setLevel(d.id!, Number(d.n)); break
    case 'equip': {
      const i = sheet.items[Number(d.i)]
      const on = !(i.worn || i.held)
      edit((c) => changeItem(c, Number(d.i), on ? { held: true } : { worn: undefined, held: undefined }), `${i.name} ${on ? 'equipped' : 'unequipped'}`)
      break
    }
    case 'attune': {
      const i = sheet.items[Number(d.i)]
      edit((c) => changeItem(c, Number(d.i), { attuned: i.attuned ? undefined : true }), `${i.attuned ? 'Ended attunement to' : 'Attuned to'} ${i.name}`)
      break
    }
    case 'qty': edit((c) => changeItem(c, Number(d.i), { quantity: Number(d.n) })); break
    case 'remove': { const i = sheet.items[Number(d.i)]; edit((c) => changeItem(c, Number(d.i), undefined), `Removed ${i.name}`); break }
    case 'rest': openRest(d.id, d.k); break
    case 'restTake': takeRest(); break
    case 'restClose': closeRest(); break
    case 'offer': offer(d.from!, d.a!, d.pool); break
    case 'use': { const a = [...sheet.turn.flatMap((t) => t.activities), ...sheet.other].find((x) => x.id === d.from && x.key === d.a); play((c) => use(catalog, c, { from: d.from!, activity: d.a! }, dice), a?.name ?? 'Used'); break }
    case 'cast': play((c) => use(catalog, c, { from: d.from!, activity: d.a!, ...d.ab && { ability: d.ab }, ...d.pool && { pools: { 'spell-slots': d.pool } } }, dice), `Cast ${d.n}`); break
    case 'undo': { const was = undo.pop(); if (was) { character = was; work(); save(); $('toastHost').innerHTML = '' } break }
  }
})
document.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement
  if (t.dataset.act === 'state') toggleState(t.dataset.id!)
  if (t.id === 'hpTemp') { const n = Math.max(0, Math.floor(Number(t.value) || 0)); if (n !== sheet.hp.temp) play((c) => applyOutcome(catalog, { ...c, hp: { ...(c.hp as object), temp: 0 } }, { tempHp: { amount: n } }), n ? `${n} temporary hit points` : 'No temporary hit points') }
  if (t.dataset.cur) { const id = t.dataset.cur, n = Math.max(0, Math.floor(Number(t.value) || 0)); edit((c) => { const cur = { ...(c.currency as Record<string, number> | undefined) }; if (n) cur[id] = n; else delete cur[id]; c.currency = cur; if (!Object.keys(cur).length) delete c.currency; return c }) }
})
document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement
  // The phone's hit points: Enter applies what was typed, as leaving the field does.
  if (form.dataset.form === 'hpq') { e.preventDefault(); (form.querySelector('input') as HTMLInputElement).blur(); return }
  // Temporary hit points are set where they are shown: Enter or leaving the field sets them.
  if (form.dataset.form === 'temp') { e.preventDefault(); (form.querySelector('input') as HTMLInputElement).blur(); return }
  if (form.dataset.form !== 'hp') return
  e.preventDefault()
  const data = new FormData(form)
  const how = ((e as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? 'damage'
  const n = Math.max(0, Math.floor(Number(data.get(how === 'temp' ? 'temp' : 'amount')) || 0))
  if (how === 'temp') play((c) => applyOutcome(catalog, { ...c, hp: { ...(c.hp as object), temp: 0 } }, { tempHp: { amount: n } }), n ? `${n} temporary hit points` : 'No temporary hit points')
  else if (n) play((c) => applyOutcome(catalog, c, how === 'heal' ? { heal: { amount: n } } : { damage: { amount: n } }), how === 'heal' ? `Healed ${n}` : `Took ${n} damage`)
})
document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement
  if (t.id === 'spellFind') { ui.sq = t.value; render() }
  if (t.id === 'findFeature') { ui.fq = t.value; render() }
  if (t.id === 'itemFind') { ui.iq = t.value; render() }
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (e.target as HTMLElement).id === 'hpIn') { hpCancel = true; (e.target as HTMLElement).blur(); return }
  if (e.key === 'Escape' && ui.rest) closeRest()
})

// The phone's hit points: − or + opens the phone's number pad in the cell, and the typed number shows there in place of
// the hit points. Leaving the field (the pad's Done) applies it; an empty field or Escape cancels. A tap on − or +
// while typing switches between damage and healing, or with the same one cancels, without leaving the field.
let hpCancel = false
function hpType(how: 'damage' | 'heal') {
  const cell = document.getElementById('phc'), input = document.getElementById('hpIn') as HTMLInputElement | null
  if (!cell || !input) return
  if (cell.dataset.how === how && document.activeElement === input) { hpCancel = true; input.blur(); return }
  cell.dataset.how = how
  cell.classList.add('typing')
  if (document.activeElement !== input) { input.value = ''; input.focus() }
}
// Whether a finger or button is down: a tap elsewhere ends the typing before its click lands.
let pressing = false
document.addEventListener('pointerdown', () => { pressing = true }, true)
addEventListener('pointerup', () => { pressing = false }, true)
addEventListener('pointercancel', () => { pressing = false }, true)
for (const type of ['pointerdown', 'mousedown']) document.addEventListener(type, (e) => {
  // Keeps the field focused when − or + is pressed while typing, so the press doesn't apply what was typed.
  if ((e.target as HTMLElement).closest('#phc .hb') && document.activeElement?.id === 'hpIn') e.preventDefault()
})
document.addEventListener('focusout', (e) => {
  const input = e.target as HTMLInputElement
  if (input.id !== 'hpIn') return
  const cell = document.getElementById('phc')!
  const how = cell.dataset.how, n = Math.max(0, Math.floor(Number(input.value) || 0))
  cell.classList.remove('typing')
  delete cell.dataset.how
  input.value = ''
  const cancel = hpCancel
  hpCancel = false
  if (cancel || !n || !how) return
  const apply = () => play((c) => applyOutcome(catalog, c, how === 'heal' ? { heal: { amount: n } } : { damage: { amount: n } }), how === 'heal' ? `Healed ${n}` : `Took ${n} damage`)
  if (!pressing) { apply(); return }
  // Left by a tap elsewhere: the tap does what it does first, since drawing the sheet again now would lose it.
  let done = false
  const once = () => { if (done) return; done = true; removeEventListener('click', once); setTimeout(apply) }
  addEventListener('click', once)
  setTimeout(once, 700)
})
NARROW.addEventListener('change', () => { if (sheet) render() })
PHONE.addEventListener('change', () => { if (sheet) render() })

// What scrolls: with two pages the book stays put and each page scrolls inside it; on a phone held upright, the window
// scrolls under the head that stays at the top.
const scroller = (): Element => (!PHONE.matches && document.getElementById('panel')) || document.scrollingElement!
// Each tab keeps where it was scrolled to. A tab not yet seen opens at its heading, just under what stays in view.
const tabScroll: Record<string, number> = {}
// The bottom edge of whatever stays in view above the open tab's list: the phone's head, the tab's heading where it
// stays put (a wide window), or else the top of the page's scrolling part.
function stuckBottom() {
  if (PHONE.matches) return document.querySelector('.book.phone .page.l')?.getBoundingClientRect().bottom ?? 0
  const head = document.querySelector<HTMLElement>('#panel .tabhead')
  if (head && getComputedStyle(head).position === 'sticky') return head.getBoundingClientRect().bottom
  return document.getElementById('panel')?.getBoundingClientRect().top ?? 0
}
function keepInView(sel: string, was: number) {
  const el = document.querySelector(sel)
  if (!el) return
  const now = el.getBoundingClientRect().top
  if (Math.abs(now - was) > 1) scroller().scrollBy({ top: now - was })
  const under = stuckBottom() + 8 - el.getBoundingClientRect().top
  if (under > 0) scroller().scrollBy({ top: -under })
}

function goTab(t: string) {
  // With two pages the list scrolls in its own page, so its top is simply 0.
  if (!PHONE.matches) {
    if (t === ui.tab) { scroller().scrollTo({ top: 0, behavior: 'smooth' }); return }
    tabScroll[ui.tab] = scroller().scrollTop
    ui.tab = t
    render()
    scroller().scrollTop = tabScroll[t] ?? 0
    return
  }
  const below = () => (document.querySelector('.book.phone .page.l')?.getBoundingClientRect().bottom ?? 0) + 8
  // The tab already open goes back to its top: its heading, filters, and search.
  if (t === ui.tab) {
    const panel = document.getElementById('panel')
    if (panel) scrollTo({ top: Math.max(0, scrollY + panel.getBoundingClientRect().top - below()), behavior: 'smooth' })
    return
  }
  tabScroll[ui.tab] = scrollY
  ui.tab = t
  render()
  if (tabScroll[t] !== undefined) { scrollTo({ top: tabScroll[t] }); return }
  const head = document.querySelector('#panel .tabhead') ?? document.getElementById('panel')
  // The tabs open the top of their page, with the ribbons and the heading in view.
  if (head && head.getBoundingClientRect().top < below()) scrollTo({ top: 0 })
}


// The page's look: Light, Dark, or the device's setting. index.html applies it before the first paint.
const THEME_KEY = 'quire-theme'
let look = 'device'
try { const t = localStorage.getItem(THEME_KEY); if (t === 'light' || t === 'dark') look = t } catch { /* the device's */ }
function renderTheme() {
  $('theme').innerHTML = ([['light', 'Light'], ['dark', 'Dark'], ['device', 'Match device']] as const)
    .map(([v, label]) => `<button data-act="theme" data-v="${v}" aria-pressed="${v === look}">${label}</button>`).join(' · ')
}
function chooseTheme(v: string) {
  look = v
  try { if (v === 'device') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, v) } catch { /* this visit only */ }
  ;(globalThis as { theme?: () => void }).theme?.()
  if (v !== 'device') document.documentElement.dataset.theme = v
  renderTheme()
}
renderTheme()

// Start -----------------------------------------------------------------------------------------
async function start() {
  const params = new URLSearchParams(location.search)
  const list = await json<{ file: string; name: string }[]>('/api/characters')
  file = params.get('c') ?? list[0]?.file ?? ''
  $('pick').innerHTML = list.map((c) => `<a href="?c=${encodeURIComponent(c.file)}" ${c.file === file ? 'aria-current="page"' : ''}>${esc(c.name)}</a>`).join(' · ')
  if (!file) { $('left').innerHTML = '<p class="empty">No characters in this folder yet.</p>'; return }
  character = await json<Character>(`/api/characters/${encodeURIComponent(file)}`)
  const t0 = performance.now()
  const read = await json<{ bundles: Bundle[]; findings: Finding[] }>(`/api/bundles?codes=${(character.bundles as string[]).map(encodeURIComponent).join(',')}`)
  const t1 = performance.now()
  catalog = assemble(read.bundles, {}, read.findings)
  const t2 = performance.now()
  work()
  console.info(`bundles ${Math.round(t1 - t0)} ms, assemble ${Math.round(t2 - t1)} ms, work out and draw ${Math.round(performance.now() - t2)} ms`)
  document.title = `${character.name} · Quire`
}
start().catch((e) => { $('left').innerHTML = `<p class="empty">Couldn't load: ${esc((e as Error).message)}</p>`; console.error(e) })
