import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The sheet decides no rule: hit points, pools, states, and how an item is carried change through the engine, so the
// rules that answer them run. A line here writing one of them itself is the sheet doing the engine's work.
const files = ['main.ts', 'sheet.ts', 'page.ts', 'choices.ts'].map((f) => [f, readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')] as const)

test('the app never writes hit points, pools, states, or how an item is carried itself', () => {
  const writes = /\.(hp|spent|states)\s*(=(?!=)|\?\?=)|changeItem\([^)]*\b(worn|held)\b/
  const found = files.flatMap(([f, src]) => src.split('\n').flatMap((line, i) =>
    writes.test(line) && !/^\s*(\/\/|\*|\/\*\*)/.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : []))
  assert.deepEqual(found, [])
})
