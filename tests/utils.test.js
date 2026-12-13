import test from 'node:test'
import assert from 'node:assert/strict'
import { parseInterests, cleanText, looksLikePersonalInfo, promptFor, PROMPTS } from '../src/lib/utils.js'

test('interests: trims, lowercases, dedupes, caps at 8', () => {
  assert.deepEqual(parseInterests(' Música, fútbol, MÚSICA ,, cine '), ['música', 'fútbol', 'cine'])
  assert.equal(parseInterests('a,b,c,d,e,f,g,h,i,j').length, 8)
  assert.deepEqual(parseInterests(''), [])
})
test('word filter masks listed words only when on', () => {
  assert.equal(cleanText('hola mierda', true), 'hola ••••••')
  assert.equal(cleanText('hola mierda', false), 'hola mierda')
  assert.equal(cleanText('classic music', true), 'classic music')
})
test('personal info warning catches email and phone', () => {
  assert.equal(looksLikePersonalInfo('escríbeme a a@b.com'), true)
  assert.equal(looksLikePersonalInfo('llama 717-555-1234'), true)
  assert.equal(looksLikePersonalInfo('me gusta el 2026'), false)
})
test('prompts align in both languages and wrap', () => {
  assert.equal(PROMPTS.es.length, 12)
  assert.equal(PROMPTS.en.length, 12)
  assert.equal(promptFor('es', 12), PROMPTS.es[0])
  assert.equal(promptFor('en', 3), PROMPTS.en[3])
})
