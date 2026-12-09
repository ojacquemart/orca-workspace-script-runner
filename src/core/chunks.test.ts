import { assert, test } from 'orca/testing'
import { CHUNK_CHARS, joinJson, splitJson } from './chunks'

test('splits big values under the storage limit and joins them back', () => {
  const big = { '': Array.from({ length: 20000 }, (_, i) => ({ name: `task${i}`, group: 'other', description: 'Déploie l’application' })) }
  const parts = splitJson(big)
  assert.ok(parts.length > 1)
  // Storage counts bytes: every piece must stay under 256 KB even as UTF-8.
  for (const part of parts) assert.ok(new TextEncoder().encode(part).length < 256 * 1024)
  assert.ok(parts.every((part) => part.length <= CHUNK_CHARS))
  assert.deepEqual(joinJson(parts), big)
})

test('missing or broken pieces give null', () => {
  const parts = splitJson({ a: 'x'.repeat(100) }, 30)
  assert.equal(joinJson([parts[0], null, ...parts.slice(2)]), null)
  assert.equal(joinJson(parts.slice(1)), null)
  assert.equal(joinJson([]), null)
})
