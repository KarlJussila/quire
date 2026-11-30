// The sheet in the browser: loads a character and the bundles it names, works it out with the
// engine, and draws it. A player's edit changes the saved character (hit points, spent pools,
// states, inventory, currency) and the engine works it out again; nothing here decides a rule.

import { assemble, workOut, changeItem, type Catalog, type Character, type Bundle, type Finding } from '@quire/engine'
import { sheetOf, type Sheet } from './sheet.ts'
import { left, right, tray, esc, type Ui } from './page.ts'

const $ = (id: string) => document.getElementById(id)!
const NARROW = matchMedia('(max-width:1180px)')
const UI_KEY = 'quire-ui'

let file = ''
let catalog: Catalog
let character: Character
let sheet: Sheet
const ui: Ui = { tab: 'actions', afilt: 'all', sfilt: 'all', ifilt: 'all', ffilt: 'all', sq: '', fq: '', open: {}, condOpen: false, hpOpen: false, adv: 'normal', rolls: [], trayOpen: false }
try { Object.assign(ui, JSON.parse(localStorage.getItem(UI_KEY) ?? '{}'), { rolls: [], open: {} }) } catch { /* the defaults */ }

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
  sheet = sheetOf(catalog, character, workOut(catalog, character))
  render()
}

function render() {
  if (ui.tab === 'character' && !NARROW.matches) ui.tab = 'actions'
  if (ui.tab === 'spells' && !sheet.spells.length) ui.tab = 'actions'
  const focus = document.activeElement?.id
  const caret = (document.activeElement as HTMLInputElement | null)?.selectionStart
  $('left').innerHTML = left(sheet, ui)
  $('right').innerHTML = right(sheet, ui, NARROW.matches)
  ;(document.querySelector('.book') as HTMLElement).dataset.tab = ui.tab
  renderTray()
  if (focus) { const el = document.getElementById(focus) as HTMLInputElement | null; if (el) { el.focus(); if (caret != null && 'setSelectionRange' in el) try { el.setSelectionRange(caret, caret) } catch { /* not text */ } } }
  $('foot').innerHTML = sheet.unevaluated ? `${sheet.unevaluated} ${sheet.unevaluated === 1 ? 'rule' : 'rules'} the engine can't work out yet ${sheet.unevaluated === 1 ? 'is' : 'are'} left out of this sheet.` : ''
  try { localStorage.setItem(UI_KEY, JSON.stringify({ ...ui, rolls: [], open: {} })) } catch { /* not kept */ }
}
const renderTray = () => { const t = $('tray'); t.className = `tray${ui.trayOpen ? '' : ' min'}`; t.innerHTML = tray(sheet, ui) }

// Dice: the player's roll of what the sheet shows. Advantage is the player's to choose.
const die = (n: number) => 1 + Math.floor(Math.random() * n)
function d20(bonus: number, label: string) {
  const a = die(20), b = die(20)
  const nat = ui.adv === 'adv' ? Math.max(a, b) : ui.adv === 'dis' ? Math.min(a, b) : a
  const detail = ui.adv === 'normal' ? `[${a}]` : `[${a}, ${b}] ${ui.adv === 'adv' ? 'advantage' : 'disadvantage'}`
  push({ label, total: nat + bonus, detail: `${detail} ${bonus < 0 ? '−' : '+'} ${Math.abs(bonus)}`, crit: nat === 20, fumble: nat === 1 })
  ui.adv = 'normal'
}
function dice(expr: string, label: string) {
  let total = 0
  const detail: string[] = []
  for (const part of expr.replace(/\s/g, '').match(/[+-]?[^+-]+/g) ?? []) {
    const sign = part.startsWith('-') ? -1 : 1
    const m = /^(\d*)d(\d+)$/.exec(part.replace(/^[+-]/, ''))
    if (m) { const rs = Array.from({ length: Number(m[1] || 1) }, () => die(Number(m[2]))); total += sign * rs.reduce((x, y) => x + y, 0); detail.push(`${sign < 0 ? '− ' : ''}[${rs.join(', ')}]`) }
    else { total += sign * Number(part.replace(/^[+-]/, '')); detail.push(`${sign < 0 ? '−' : '+'} ${part.replace(/^[+-]/, '')}`) }
  }
  push({ label, total, detail: `${expr}: ${detail.join(' ')}` })
}
function push(r: Ui['rolls'][number]) { ui.rolls.unshift(r); ui.rolls = ui.rolls.slice(0, 12); ui.trayOpen = true; renderTray() }

let toastTimer = 0
function toast(html: string, canUndo = false) {
  $('toastHost').innerHTML = `<div class="toast" role="status"><span>${html}</span>${canUndo ? '<button class="btn" data-act="undo">Undo</button>' : ''}</div>`
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => { $('toastHost').innerHTML = '' }, 6500)
}

// Edits of the saved character ----------------------------------------------------------------
const setPool = (key: string, current: number) => edit((c) => {
  const p = sheet.slots.find((x) => x.pool.key === key)?.pool ?? [...sheet.pools, ...sheet.spellPools, ...sheet.turn.flatMap((t) => t.activities.flatMap((a) => a.pool ?? [])), ...sheet.features.flatMap((g) => g.rows.flatMap((r) => r.pools)), ...sheet.spells.flatMap((s) => s.pool ?? [])].find((x) => x.key === key)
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

// Events --------------------------------------------------------------------------------------
document.addEventListener('click', (e) => {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')
  if (!el || (el as HTMLButtonElement).disabled) return
  const d = el.dataset
  switch (d.act) {
    case 'tab': ui.tab = d.t!; render(); break
    case 'filt': (ui as unknown as Record<string, string>)[d.g!] = d.v!; render(); break
    case 'goSpells': ui.tab = 'spells'; ui.sfilt = d.f!; ui.sq = ''; render(); $('right').scrollIntoView({ block: 'start' }); break
    case 'open': ui.open[d.k!] = !ui.open[d.k!]; render(); break
    case 'condOpen': ui.condOpen = !ui.condOpen; render(); break
    case 'hpOpen': ui.hpOpen = !ui.hpOpen; render(); break
    case 'tray': ui.trayOpen = !ui.trayOpen; renderTray(); break
    case 'adv': ui.adv = d.v as Ui['adv']; renderTray(); break
    case 'd20': d20(Number(d.b), d.l!); break
    case 'dice': dice(d.e!, d.l!); break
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
    case 'undo': { const was = undo.pop(); if (was) { character = was; work(); save(); $('toastHost').innerHTML = '' } break }
  }
})
document.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement
  if (t.dataset.act === 'state') toggleState(t.dataset.id!)
  if (t.dataset.cur) { const id = t.dataset.cur, n = Math.max(0, Math.floor(Number(t.value) || 0)); edit((c) => { const cur = { ...(c.currency as Record<string, number> | undefined) }; if (n) cur[id] = n; else delete cur[id]; c.currency = cur; if (!Object.keys(cur).length) delete c.currency; return c }) }
})
document.addEventListener('submit', (e) => {
  const form = e.target as HTMLFormElement
  if (form.dataset.form !== 'hp') return
  e.preventDefault()
  const data = new FormData(form)
  const current = Math.max(0, Math.min(sheet.hp.max, Math.floor(Number(data.get('current')) || 0)))
  const temp = Math.max(0, Math.floor(Number(data.get('temp')) || 0))
  edit((c) => { c.hp = { current, ...temp && { temp } }; return c }, `Hit points ${current}${temp ? `, ${temp} temporary` : ''}`)
})
document.addEventListener('input', (e) => {
  const t = e.target as HTMLInputElement
  if (t.id === 'spellFind') { ui.sq = t.value; render() }
  if (t.id === 'findFeature') { ui.fq = t.value; render() }
})
NARROW.addEventListener('change', render)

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
