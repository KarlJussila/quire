// Optional rules. A rule with `optional: true` can carry `overrides`: patches
// to other entities that apply only while a DM has the rule on. The base
// content stays as printed; turning a variant on layers it over the top. What
// an optional rule `defines` (a homebrew Resolve ability) is left out while it's off.

import { applyPatch } from './patch.ts'
import { resolve, type Catalog, type CatalogEntry, type Entity } from './load.ts'

/** The catalog's entries with these optional rules turned on, in the given order. */
export function enableRules(catalog: Catalog, ruleIds: string[]): Map<string, CatalogEntry> {
  const entries = new Map(catalog.entries)
  const on = new Set<string>()
  for (const ruleId of ruleIds) {
    const id = catalog.aliases.get(ruleId) ?? ruleId
    const rule = entries.get(id)?.entity
    if (!rule?.optional) throw new Error(`${ruleId} isn't a loaded optional rule`)
    on.add(id)
    for (const o of (rule.overrides as { target: string; set: Record<string, unknown> }[] | undefined) ?? []) {
      const id = catalog.aliases.get(o.target) ?? o.target
      const entry = entries.get(id)
      if (entry) entries.set(id, { ...entry, entity: applyPatch(entry.entity, o.set) as Entity })
    }
  }
  for (const [id, { entity }] of catalog.entries) {
    if (!entity.optional || on.has(id)) continue
    for (const d of (entity.defines as string[] | undefined) ?? []) entries.delete(catalog.aliases.get(d) ?? d)
  }
  return entries
}

const derived = new WeakSet<Catalog['entries']>()
const byRules = new WeakMap<Catalog['entries'], Map<string, Catalog>>()
/** The catalog as a character with these optional rules on sees it: their overrides applied, and what the rest define
 *  left out. Kept per rule set, so working out the same character again reads the same entries. A catalog this made
 *  comes back as it is. */
export function withRules(catalog: Catalog, ruleIds: string[]): Catalog {
  if (derived.has(catalog.entries)) return catalog
  const on = [...new Set(ruleIds.map((id) => resolve(catalog, id)?.entity).filter((e) => e?.optional === true).map((e) => e!.id))].sort()
  let made = byRules.get(catalog.entries)
  if (!made) byRules.set(catalog.entries, made = new Map())
  const key = on.join(' ')
  let c = made.get(key)
  if (!c) { c = { ...catalog, entries: enableRules(catalog, on) }; derived.add(c.entries); made.set(key, c) }
  return c
}
