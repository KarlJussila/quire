// Making a new character's ability scores: the methods the loaded rules give, rolling a score, and what is
// wrong with a set of scores made by one (design/model/content-kinds.md, "Rules").

import { resolve, type Catalog } from './load.ts'
import { rollDice, type Roller } from './play.ts'

type O = Record<string, unknown>

export interface ScoreMethod {
  key: string
  name: string
  /** Each rule that gives or adds to it. */
  from: string[]
  array?: number[]
  budget?: number
  costs?: Record<number, number>
  roll?: { dice: string; keep?: number }
}

const untagged = (id: string) => id.replace(/@\d{4}$/, '')

/** The methods the character's loaded rules give, an optional rule's only while the character has it on. A rule
 *  adding to another's method (a homebrew score's place in the array, its points) adds to it under the same key. */
export function scoreMethods(catalog: Catalog, c: O): ScoreMethod[] {
  const on = new Set(Object.keys((c.rules as O | undefined) ?? {}).map((id) => resolve(catalog, id)?.entity))
  const out = new Map<string, ScoreMethod>()
  for (const { entity } of catalog.entries.values()) {
    const methods = entity.abilityScores as Record<string, O> | undefined
    if (!methods || !entity.id.startsWith('rule:') || resolve(catalog, untagged(entity.id))?.entity !== entity) continue
    if (entity.optional === true && !on.has(entity)) continue
    for (const [key, m] of Object.entries(methods)) {
      const into = out.get(key) ?? { key, name: key, from: [] }
      out.set(key, into)
      into.from.push(entity.id)
      if (typeof m.name === 'string' && into.name === key) into.name = m.name
      if (Array.isArray(m.array)) into.array = [...(into.array ?? []), ...m.array as number[]]
      if (typeof m.budget === 'number') into.budget = (into.budget ?? 0) + m.budget
      if (m.costs) into.costs = { ...into.costs, ...Object.fromEntries(Object.entries(m.costs).map(([s, n]) => [Number(s), n as number])) }
      if (m.roll) into.roll ??= m.roll as ScoreMethod['roll']
    }
  }
  return [...out.values()]
}

/** One score rolled by a method that rolls: its dice, keeping the highest. */
export function rollScore(method: ScoreMethod, roll: Roller = rollDice): number {
  if (!method.roll) throw new Error(`${method.name} doesn't roll its scores`)
  const m = /^(\d*)d(\d+)$/.exec(method.roll.dice)
  if (!m) return roll(method.roll.dice)
  const dice = Array.from({ length: Number(m[1] || 1) }, () => roll(`d${m[2]}`)).sort((a, b) => b - a)
  return dice.slice(0, method.roll.keep ?? dice.length).reduce((a, b) => a + b, 0)
}

/** What a method's points pay for these scores: the total, and the scores it can't buy. */
export function scoreCost(method: ScoreMethod, scores: number[]): { spent: number; unbought: number[] } {
  const costs = method.costs ?? {}
  return {
    spent: scores.reduce((n, s) => n + (costs[s] ?? 0), 0),
    unbought: scores.filter((s) => costs[s] === undefined),
  }
}

/** What is wrong with scores made by a method: an array's scores not used once each, or more points spent than it has. */
export function scoreProblems(method: ScoreMethod, scores: number[]): string[] {
  const problems: string[] = []
  if (method.array) {
    const want = [...method.array].sort((a, b) => b - a)
    const have = [...scores].sort((a, b) => b - a)
    if (want.join() !== have.join()) problems.push(`are ${have.join(', ')}, not ${method.name}'s ${want.join(', ')}`)
  }
  if (method.costs) {
    const { spent, unbought } = scoreCost(method, scores)
    const listed = Object.keys(method.costs).map(Number)
    if (unbought.length) problems.push(`${[...new Set(unbought)].join(' and ')} can't be bought with ${method.name}, which buys ${Math.min(...listed)} to ${Math.max(...listed)}`)
    if (method.budget !== undefined && spent > method.budget) problems.push(`cost ${spent} points, ${spent - method.budget} more than ${method.name}'s ${method.budget}`)
  }
  return problems
}
