// The sheet in the browser: loads a character and the bundles it names, works it out with the
// engine, and draws it. A player's edit changes the saved character (hit points, spent pools,
// states, inventory, currency) and the engine works it out again; nothing here decides a rule.

import { assemble, workOut, withRules, preferring, readCharacter, changeItem, use, applyOutcome, carry, attune, endAttunement, rollDice, setLasting, keepHp, correctPool, correctTempHp, answer, setOrigin, addLevel, levelHp, removeLevel, addItem, newCharacter, rollScore, unsaved, setLevelHp, type Catalog, type Edition, type Character, type Bundle, type Finding, type WorkedOut, type Played } from '@quire/engine'
import { sheetOf, titled, itemsToAdd, type Sheet, type PoolView } from './sheet.ts'
import { left, right, phoneHead, phoneBody, restDialog, fitLines, reading, esc, type Ui, type RestUi } from './page.ts'
import { choicesOf, sourcesChoice, editionsChoice, toggleSource, type ChoicesView, type Source } from './choices.ts'

const $ = (id: string) => document.getElementById(id)!
// Up to a small laptop's width the sheet is built from the phone's pieces: on a phone held upright, one page with a head
// that stays at the top and the open tab scrolling under it; wider (a phone on its side, a tablet), two pages side by side.
const NARROW = matchMedia('(max-width:1180px)')
const PHONE = matchMedia('(max-width:640px)')
// On two pages the skills sit under the head only where the whole list fits; on a shorter screen they are a tab.
const SHORT = matchMedia('(max-height:1160px)')
const skillsTab = () => NARROW.matches && (PHONE.matches || SHORT.matches)
const UI_KEY = 'quire-ui'

let file = ''
// What the character's books load, and that as the character's optional rules leave it.
let loaded: Catalog
let catalog: Catalog
let character: Character
let sheet: Sheet
let out: WorkedOut
// The Choices tab's arrangement, worked out only while it is open.
let choiceList: ChoicesView | undefined
// The bundles the server can give, for the Choices tab's Sources.
let sources: Source[] = []
const ui: Ui = { tab: 'actions', afilt: 'all', sfilt: 'all', ifilt: 'all', ffilt: 'all', cfilt: 'all', sq: '', fq: '', iq: '', addk: 'all', open: {}, pick: {}, read: {}, hpAt0: false }
const kept = (u: Ui) => ({ ...u, open: {}, pick: {}, read: {}, rest: undefined })
try { Object.assign(ui, kept({ ...ui, ...JSON.parse(localStorage.getItem(UI_KEY) ?? '{}') })) } catch { /* the defaults */ }

const json = async <T>(url: string, init?: RequestInit): Promise<T> => {
  const r = await fetch(url, init)
  if (!r.ok) throw new Error(`${url}: ${r.status} ${await r.text()}`)
  return r.status === 204 ? (undefined as T) : r.json() as Promise<T>
}

let saveTimer = 0
const save = () => {
  clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => {
    json(`/api/characters/${encodeURIComponent(file)}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(character, null, 2) })
      .catch((e) => toast(`Not saved: ${esc((e as Error).message)}`))
  }, 400)
}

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
  catalog = preferring(withRules(loaded, Object.keys(character.rules ?? {})), character.prefer as Edition | undefined)
  out = workOut(catalog, character)
  sheet = sheetOf(catalog, character, out)
  if (sheet.hp.current > 0) ui.hpAt0 = false
  render()
}

function render() {
  if (ui.tab === 'character' && !skillsTab()) ui.tab = 'actions'
  if (!NARROW.matches && (ui.ffilt === 'senses' || ui.ffilt === 'defenses')) ui.ffilt = 'all'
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
  choiceList = ui.tab === 'choices' || ui.tab === 'spells' ? choicesOf(catalog, character, out, sheet) : undefined
  if (choiceList && sources.length) choiceList.sources = sourcesChoice(sources, character.bundles as string[] ?? [])
  if (choiceList) choiceList.editions = editionsChoice(catalog, character.prefer as string | undefined)
  $('left').innerHTML = NARROW.matches ? phoneHead(sheet, ui, two, skillsTab()) : left(sheet, ui)
  const add = ui.tab === 'inventory' ? itemsToAdd(catalog, character.prefer === undefined) : undefined
  $('right').innerHTML = NARROW.matches ? phoneBody(sheet, ui, two, skillsTab(), choiceList, add) : right(sheet, ui, choiceList, add)
  if (two) { $('lin').append(foot); document.querySelector('.page.r .ptabs [aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }
  book.dataset.tab = ui.tab
  fitLines()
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

let toastTimer = 0
function toast(html: string, canUndo = false) {
  $('toastHost').innerHTML = `<div class="toast" role="status"><span>${html}</span>${canUndo ? '<button class="btn" data-act="undo">Undo</button>' : ''}</div>`
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { $('toastHost').innerHTML = '' }, 6500)
}

// Edits of the saved character ----------------------------------------------------------------
// A pip tapped is the player correcting a pool, not using it: nothing answers it.
const setPool = (key: string, current: number) => edit((c) => correctPool(catalog, c, key, current))
type StateEntry = { state: string; level?: number }
const states = (c: Character) => (c.states ?? []) as StateEntry[]
const stateName = (id: string) => sheet.states.find((x) => x.id === id)?.name ?? titled(id.replace(/^[^:]*:|@.*$/g, ''))
// A state put on or taken off is play: its rules answer it (Unconscious knocks the character prone).
const toggleState = (id: string) => {
  const had = states(character).some((s) => s.state === id)
  play((c) => applyOutcome(catalog, c, had ? { endState: { state: id } } : { applyState: { state: id } }), `${stateName(id)} ${had ? 'ended' : 'applied'}`)
}
// A level picked for a stacking state is that many levels gained or lost, each in play.
const setLevel = (id: string, n: number) => {
  const now = states(character).find((s) => s.state === id)?.level ?? (states(character).some((s) => s.state === id) ? 1 : 0)
  if (n === now) return
  play((c) => {
    if (n < now) return applyOutcome(catalog, c, { endState: { state: id, levels: now - n } })
    let out: Played = { character: c, offered: [], left: [] }
    for (let i = now; i < n; i++) {
      const next = applyOutcome(catalog, out.character, { applyState: { state: id } })
      out = { character: next.character, offered: [...out.offered, ...next.offered], left: [...out.left, ...next.left] }
    }
    return out
  }, stateName(id))
}

// Temporary hit points typed in: more than the character has is gaining them, in play; fewer is a correction.
const setTemp = (n: number) => {
  const said = n ? `${n} temporary hit points` : 'No temporary hit points'
  if (n > sheet.hp.temp) play((c) => applyOutcome(catalog, c, { tempHp: { amount: n } }), said)
  else edit((c) => correctTempHp(c, n), said)
}

// Choices: the builder's edits, each through the engine's own ----------------------------------------
type Picked = NonNullable<Parameters<typeof answer>[2]>
/** A tap on an option: a choice of one takes it (or clears it, tapped again); a choice of several adds or takes it away;
 *  one picked more than once (an ability score's +2, an option that can be learned again) counts up to what the
 *  choice allows, then starts again. */
function choose(k: string, v: string) {
  const ch = choiceList?.choiceOf.get(k)
  if (!ch) return
  const many = (ch.count?.atMost ?? 2) > 1
  const was = choiceList!.picksOf.get(k) ?? new Map<string, number>()
  let now: Picked | undefined
  const each = ch.each && ch.each > 1 ? ch.each : undefined
  if (each || ch.options.some((o) => o.repeatable)) {
    const counts: Record<string, number> = Object.fromEntries(was)
    const total = Object.values(counts).reduce((a, b) => a + b, 0)
    const n = counts[v] ?? 0
    const most = each ?? (ch.options.find((o) => (o.id ?? o.name) === v)?.repeatable ? Infinity : 1)
    if (n < most && (ch.count?.atMost === undefined || total < ch.count.atMost)) counts[v] = n + 1
    else delete counts[v]
    now = Object.keys(counts).length ? counts : undefined
  } else if (!many) now = was.has(v) ? undefined : v
  else {
    const xs = [...was.keys()]
    const next = xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v]
    now = next.length ? next : undefined
  }
  edit((c) => withHp(c, (x) => answer(x, ch, now)))
}
/** A level's hit points: when the maximum rises, so do the hit points left, as a level gained gives them. */
const withHp = (c: Character, change: (c: Character) => Character): Character => keepHp(catalog, structuredClone(c), change(c))
const levelHpTo = (cls: string, i: number, n: number, message?: string) =>
  edit((c) => withHp(c, (x) => setLevelHp(x, cls, i, n)), message)
const nameOfClass = (cls: string) => choiceList?.addable.find((x) => x.id === cls)?.name ?? titled(cls)
function addClassLevel(cls: string) {
  const n = (character.classes[cls]?.length ?? 0) + 1
  edit((c) => withHp(c, (x) => addLevel(x, cls, levelHp(catalog, x, cls))), `${nameOfClass(cls)} ${n} added`)
}
function setScore(ab: string, n: number) {
  if (!Number.isFinite(n) || n < 1) return
  edit((c) => withHp(c, (x) => { x.abilities = { ...x.abilities, [ab]: Math.floor(n) }; return x }))
}
/** A standard array's value given to an ability: the ability that had it takes this one's old score. */
function arrayScore(ab: string, v: number) {
  edit((c) => withHp(c, (x) => {
    const scores = { ...x.abilities } as Record<string, number>
    const other = Object.keys(scores).find((k) => k !== ab && scores[k] === v)
    if (other) scores[other] = scores[ab]
    scores[ab] = v
    x.abilities = scores
    return x
  }))
}
function takeEquipment(id: string) {
  const gives = out.equipment().find((x) => x.id === id)
  if (!gives) return
  edit((c) => {
    let next = c
    for (const { quantity, ...x } of gives.items) next = addItem(next, { ...x, ...quantity > 1 && { quantity } })
    const cur = { ...(next.currency as Record<string, number> | undefined) }
    for (const [id, n] of Object.entries(gives.currency)) cur[id] = (cur[id] ?? 0) + n
    if (Object.keys(cur).length) next.currency = cur
    return next
  }, 'Added the starting equipment to the inventory')
}
async function addCharacter() {
  const fresh = newCharacter(catalog, 'New Character', (character?.bundles as string[] | undefined) ?? ['core', 'srd24'])
  try {
    const { file: made } = await json<{ file: string }>('/api/characters', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(fresh, null, 2) })
    ui.tab = 'choices'
    ui.cfilt = 'all'
    try { localStorage.setItem(UI_KEY, JSON.stringify(kept(ui))) } catch { /* the defaults */ }
    location.search = `?c=${encodeURIComponent(made)}`
  } catch (e) { toast(`Not added: ${esc((e as Error).message)}`) }
}

// Play: the engine applies what the rules say; the sheet says what changed ------------------------
const ORD = (l: number) => `${l}${l === 1 ? 'st' : l === 2 ? 'nd' : l === 3 ? 'rd' : 'th'}`
const poolsOn = (s: Sheet): Map<string, { name: string; current: number }> => {
  const m = new Map<string, { name: string; current: number }>()
  const add = (p: PoolView, name = p.name) => { if (!m.has(p.key)) m.set(p.key, { name: p.die ? `${name} (${p.die})` : name, current: p.current }) }
  for (const x of s.slots) add(x.pool, `${ORD(x.level)}-Level Spell Slots`)
  for (const p of [...s.pools, ...s.spellPools, ...s.features.flatMap((g) => g.rows.flatMap((r) => r.pools)), ...s.turn.flatMap((t) => t.activities.flatMap((a) => a.pool ?? [])), ...s.other.flatMap((a) => a.pool ?? []), ...s.spells.flatMap((x) => x.pool ?? [])]) add(p)
  for (const i of s.items) for (const p of i.pools) m.set(`${i.index}:${p.key}`, { name: `${esc(i.name)}: ${p.name}`, current: p.current })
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
const changes = (a: Sheet, b: Sheet): string[] => diff(a, b).map((x) => [x.name, x.was && `${x.was} →`, x.now].filter(Boolean).join(' '))
/** What the turn's pools spent is the table's, not the saved character's: the sheet keeps no turns. */
const withoutTurn = (c: Character) => unsaved(c, sheet.turn.map((t) => t.key))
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

const payers = (o: WorkedOut, from: string, activity: string) => {
  const a = o.activities().find((x) => x.from.id === from && x.activity.key === activity)?.activity
  const names = (Array.isArray(a?.cost) ? a.cost : []).flatMap((c) => (c && typeof c === 'object' && typeof (c as { resource?: unknown }).resource === 'string' ? [(c as { resource: string }).resource] : []))
  return { names, pools: o.pools().filter((p) => names.some((n) => p.key === n || p.group === n)) }
}
const count = (v: unknown) => (typeof v === 'number' ? v : 0)

function redraft(character: Character) {
  const d = draft!
  d.character = withoutTurn(character)
  d.out = workOut(catalog, d.character)
  d.sheet = sheetOf(catalog, d.character, d.out)
}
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
  try { played = use(catalog, character, { from: r.id, activity: r.key }) } catch (e) { toast(esc((e as Error).message)); return }
  draft = { id: r.id, key: r.key, label: r.label, from: sheet, character, out, sheet, offered: played.offered, left: played.left, rolls: {} }
  redraft(played.character)
  restView()
  render()
  ;(document.querySelector('.dialog .go') as HTMLElement | null)?.focus()
}
function offer(from: string, activity: string, pool?: string) {
  const d = draft
  if (!d) return
  let roll = 0
  const roller = (x: string) => { const n = rollDice(x); roll += n; return n }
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
// A cast menu closes on a tap outside it, on Escape, and once it has cast.
const closeMenus = (but?: string) => { let any = false
  for (const k of Object.keys(ui.open)) if (k.startsWith('m:') && k !== but && ui.open[k]) { delete ui.open[k]; any = true }
  return any }
document.addEventListener('click', (e) => {
  const inMenu = (e.target as HTMLElement).closest('.csplit')?.querySelector<HTMLElement>('[data-k^="m:"]')?.dataset.k
  if (closeMenus(inMenu) && !(e.target as HTMLElement).closest('[data-act]')) { render(); return }
  let el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')
  // A tap anywhere else on an item's or a feature's row opens it, as its name does.
  if (!el && !(e.target as HTMLElement).closest('a, input, label, select, textarea')) el = (e.target as HTMLElement).closest('.it, .fr')?.querySelector<HTMLElement>('.fname') ?? null
  if (!el || (el as HTMLButtonElement).disabled) return
  const d = el.dataset
  if (el.matches('.co, .cw') && d.k && d.v && reading(d.k, d.v)) ui.read[d.k] = d.v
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
      const i = sheet.items.find((x) => x.index === Number(d.i))!
      const on = !(i.worn || i.held)
      play((c) => carry(catalog, c, Number(d.i), on ? { held: true } : { worn: false, held: false }), `${i.name} ${on ? 'equipped' : 'unequipped'}`)
      break
    }
    case 'attune': {
      const i = sheet.items.find((x) => x.index === Number(d.i))!
      play((c) => (i.attuned ? endAttunement : attune)(catalog, c, Number(d.i)), `${i.attuned ? 'Ended attunement to' : 'Attuned to'} ${i.name}`)
      break
    }
    case 'qty': edit((c) => changeItem(c, Number(d.i), { quantity: Number(d.n) })); break
    case 'addItem': {
      const it = itemsToAdd(catalog, character.prefer === undefined).find((x) => x.id === d.id)
      // Another of something carried plainly is one more of it; a worn, held, or otherwise set-apart one gets its own entry.
      edit((c) => {
        const inv = (c.inventory ?? []) as Record<string, unknown>[]
        const at = inv.findIndex((e) => e.item === d.id && Object.keys(e).every((k) => k === 'item' || k === 'quantity'))
        return at < 0 ? addItem(c, { item: d.id! }) : changeItem(c, at, { quantity: Number(inv[at].quantity ?? 1) + 1 })
      }, `Added ${it?.name ?? 'item'}`)
      break
    }
    case 'addNamed': {
      const name = ui.iq.trim()
      if (!name) break
      edit((c) => {
        const inv = (c.inventory ?? []) as Record<string, unknown>[]
        const at = inv.findIndex((e) => e.name === name && Object.keys(e).every((k) => k === 'name' || k === 'quantity'))
        return at < 0 ? addItem(c, { name }) : changeItem(c, at, { quantity: Number(inv[at].quantity ?? 1) + 1 })
      }, `Added ${name}`)
      break
    }
    // An item attuned is let go of first, which a cursed one refuses.
    case 'remove': {
      const i = sheet.items.find((x) => x.index === Number(d.i))!
      if (i.attuned) play((c) => { const r = endAttunement(catalog, c, Number(d.i)); return { ...r, character: changeItem(r.character, Number(d.i), undefined) } }, `Removed ${i.name}`)
      else edit((c) => changeItem(c, Number(d.i), undefined), `Removed ${i.name}`)
      break
    }
    case 'rest': openRest(d.id, d.k); break
    case 'restTake': takeRest(); break
    case 'restClose': closeRest(); break
    case 'offer': offer(d.from!, d.a!, d.pool); break
    case 'use': { const a = [...sheet.turn.flatMap((t) => t.activities), ...sheet.other].find((x) => x.id === d.from && x.key === d.a); play((c) => use(catalog, c, { from: d.from!, activity: d.a!, ...d.res && d.pool && { pools: { [d.res]: d.pool } } }), a?.name ?? 'Used'); break }
    case 'cast': delete ui.open[`m:${d.from}`]; delete ui.pick[`w:${d.from}`]; play((c) => use(catalog, c, { from: d.from!, activity: d.a!, ...d.ab && { ability: d.ab }, ...d.pool && { pools: { 'spell-slots': d.pool } } }), `Cast ${d.n}`); break
    case 'choose': choose(d.k!, d.v!); break
    case 'lasting': { const on = sheet.states.some((x) => x.id === d.v); edit((c) => setLasting(c, d.v!, !on), `${on ? 'Removed' : 'Added'} ${choiceList?.lasting[0]?.options.find((o) => o.v === d.v)?.name ?? ''}`); break }
    case 'origin': {
      const what = d.k as 'species' | 'background'
      if ((character[what] as Record<string, unknown> | undefined)?.[what] !== d.v) edit((c) => withHp(c, (x) => setOrigin(x, what, d.v)))
      break
    }
    case 'method': edit((c) => { if (d.v) c.scoreMethod = d.v; else delete c.scoreMethod; return c }); break
    case 'arr': arrayScore(d.ab!, Number(d.v)); break
    case 'score': setScore(d.ab!, Number(d.n)); break
    case 'rollScore': { const m = choiceList?.scores.method; if (m?.roll) setScore(d.ab!, rollScore(m)); break }
    case 'hpRoll': { const n = rollDice(`1d${d.n}`); levelHpTo(d.cls!, Number(d.i), n, `Rolled ${n}`); break }
    case 'hpTake': levelHpTo(d.cls!, Number(d.i), Number(d.n)); break
    case 'addLevel': addClassLevel(d.cls!); break
    case 'dropLevel': { const n = character.classes[d.cls!]?.length ?? 0; edit((c) => withHp(c, (x) => removeLevel(x, d.cls!)), `${nameOfClass(d.cls!)} ${n} removed`); break }
    case 'takeEq': takeEquipment(d.k!); break
    case 'newChar': addCharacter(); break
    case 'source': changeSources(d.v!); break
    case 'prefer': {
      const v = d.v === 'both' ? undefined : d.v as '2014' | '2024'
      if (v !== character.prefer) edit((c) => { const { prefer: _, ...rest } = c; return v ? { ...rest, prefer: v } : rest as Character },
        v ? `Preferring the ${v} versions` : 'Offering both editions\' versions')
      break
    }
    case 'undo': { const was = undo.pop(); if (was) { const books = String(was.bundles) !== String(character.bundles); character = was; $('toastHost').innerHTML = ''; if (books) void reload(); else { work(); save() } } break }
  }
})
// Pointing at an option, or tabbing to it, shows its rules under its choice.
for (const type of ['mouseover', 'focusin']) document.addEventListener(type, (e) => {
  const { k, v } = (e.target as HTMLElement).closest<HTMLElement>('.co, .cw')?.dataset ?? {}
  const strip = k && v && ui.read[k] !== v ? document.querySelector(`.cread[data-k="${CSS.escape(k)}"]`) : null
  const html = strip ? reading(k!, v) : ''
  if (!html) return
  ui.read[k!] = v!
  strip!.innerHTML = html
})
document.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement
  if (t.dataset.act === 'state') toggleState(t.dataset.id!)
  if (t.id === 'hpTemp') { const n = Math.max(0, Math.floor(Number(t.value) || 0)); if (n !== sheet.hp.temp) setTemp(n) }
  if (t.id === 'charName') { const name = t.value.trim(); if (name && name !== character.name) { edit((c) => { c.name = name; return c }); document.title = `${name} · Quire` } }
  if (t.dataset.score) setScore(t.dataset.score, Number(t.value))
  if (t.dataset.hp) {
    const [cls, i] = t.dataset.hp.split('|'), n = Math.floor(Number(t.value))
    if (n >= 1) levelHpTo(cls, Number(i), n)
  }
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
  if (how === 'temp') setTemp(n)
  else if (n) play((c) => applyOutcome(catalog, c, how === 'heal' ? { heal: { amount: n } } : { damage: { amount: n } }), how === 'heal' ? `Healed ${n}` : `Took ${n} damage`)
})
document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement
  if (t.id === 'spellFind') { ui.sq = t.value; render() }
  if (t.id === 'findFeature') { ui.fq = t.value; render() }
  if (t.id === 'itemFind') { ui.iq = t.value; render() }
  if (t.dataset.q !== undefined) { ui.pick[`q:${t.dataset.q}`] = t.value; render() }
})
document.addEventListener('keydown', (e) => {
  const t = e.target as HTMLInputElement
  if (e.key === 'Enter' && (t.id === 'charName' || t.dataset.score || t.dataset.hp)) { t.blur(); return }
  if (e.key === 'Escape' && (e.target as HTMLElement).id === 'hpIn') { hpCancel = true; (e.target as HTMLElement).blur(); return }
  if (e.key === 'Escape' && ui.rest) closeRest()
  if (e.key === 'Escape' && closeMenus()) render()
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
let fitting = 0
addEventListener('resize', () => { cancelAnimationFrame(fitting); fitting = requestAnimationFrame(fitLines) })
PHONE.addEventListener('change', () => { if (sheet) render() })
SHORT.addEventListener('change', () => { if (sheet) render() })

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

const catalogOf = async (codes: string[]) => {
  const read = await json<{ bundles: Bundle[]; findings: Finding[] }>(`/api/bundles?codes=${codes.map(encodeURIComponent).join(',')}`)
  return assemble(read.bundles, {}, read.findings)
}

// The character's books changed: the catalog is put together again from them, and the character read against it.
async function reload() {
  const next = await catalogOf(character.bundles as string[] ?? [])
  const checked = readCharacter(next, character)
  if (!checked.character) throw new Error(checked.problems.map((p) => `${p.where}: ${p.message}`).join('; '))
  loaded = next
  character = checked.character
  work()
  save()
}

async function changeSources(id: string) {
  const was = character, had = character.bundles as string[] ?? []
  const now = toggleSource(sources, had, id)
  const name = (b: string) => sources.find((x) => x.id === b)?.name ?? b
  const on = now.filter((b) => !had.includes(b)), off = had.filter((b) => !now.includes(b))
  undo.push(was)
  character = { ...structuredClone(character), bundles: now }
  try { await reload() } catch (e) {
    undo.pop(); character = was
    toast(`Couldn't change the sources: ${esc((e as Error).message)}`)
    return
  }
  toast(esc([on.length && `${on.map(name).join(', ')} on`, off.length && `${off.map(name).join(', ')} off`].filter(Boolean).join('; ')), true)
}

// Start -----------------------------------------------------------------------------------------
async function start() {
  const params = new URLSearchParams(location.search)
  const list = await json<{ file: string; name: string }[]>('/api/characters')
  file = params.get('c') ?? list[0]?.file ?? ''
  $('pick').innerHTML = [...list.map((c) => `<a href="?c=${encodeURIComponent(c.file)}" ${c.file === file ? 'aria-current="page"' : ''}>${esc(c.name)}</a>`), '<button data-act="newChar">New Character</button>'].join(' · ')
  if (!file) { $('left').innerHTML = '<p class="empty">No characters in this folder yet.</p>'; return }
  const saved = await json<Character>(`/api/characters/${encodeURIComponent(file)}`)
  const t0 = performance.now()
  ;[loaded, sources] = await Promise.all([catalogOf(saved.bundles as string[] ?? []), json<Source[]>('/api/sources').catch(() => [])])
  // A character the engine can't read isn't drawn; one saved in an older format is saved again in this one.
  const checked = readCharacter(loaded, saved)
  if (!checked.character) {
    $('left').innerHTML = `<p class="empty">Couldn't read ${esc(file)}:</p><ul class="empty">${checked.problems.map((p) => `<li>${esc(p.where)}: ${esc(p.message)}</li>`).join('')}</ul>`
    return
  }
  character = checked.character
  if (checked.upgradedFrom) save()
  for (const p of checked.problems) console.warn(`${p.where}: ${p.message}`)
  const t2 = performance.now()
  work()
  console.info(`bundles ${Math.round(t2 - t0)} ms, work out and draw ${Math.round(performance.now() - t2)} ms`)
  document.title = `${character.name} · Quire`
}
start().catch((e) => { $('left').innerHTML = `<p class="empty">Couldn't load: ${esc((e as Error).message)}</p>`; console.error(e) })
