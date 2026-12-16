import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { VERSION } from '../src/core/vendor/tugboat-shared/speech.ts'

test('the local speech snapshot matches its source record', () => {
  const base = new URL('../src/core/vendor/tugboat-shared/', import.meta.url)
  const pin = JSON.parse(readFileSync(new URL('source.json',base),'utf8'))
  const code = readFileSync(new URL('speech.ts',base),'utf8').replaceAll('\r\n','\n')
  assert.equal(pin.source,'tugboat-shared/speech.ts')
  assert.match(pin.commit,/^[a-f0-9]{40}$/)
  assert.equal(pin.version,VERSION)
  assert.equal(createHash('sha256').update(code).digest('hex'),pin.sha256)
})
