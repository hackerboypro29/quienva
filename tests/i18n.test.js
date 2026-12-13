import test from 'node:test'
import assert from 'node:assert/strict'
import { T, PROMPTS, LANGUAGES, RTL_LANGUAGES, resolveLanguage, isRtl } from '../src/lib/i18n.js'

function shape(value) {
  if (Array.isArray(value)) return value.map(shape)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, shape(value[k])]))
  }
  return typeof value
}
function strings(value, out = []) {
  if (typeof value === 'string') out.push(value)
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => strings(v, out))
  return out
}

test('at least 20 languages, native names, list matches dictionaries', () => {
  assert.ok(LANGUAGES.length >= 20)
  const codes = LANGUAGES.map((l) => l.code)
  assert.equal(new Set(codes).size, codes.length)
  assert.deepEqual([...codes].sort(), Object.keys(T).sort())
  assert.deepEqual([...codes].sort(), Object.keys(PROMPTS).sort())
  for (const required of ['es', 'en', 'zh-CN', 'fr', 'pt', 'it', 'de', 'ru', 'ko', 'ja']) {
    assert.ok(codes.includes(required), required)
  }
  for (const { name } of LANGUAGES) assert.ok(name.trim().length > 1)
})

test('every language has exactly the Spanish keys, nesting and array lengths', () => {
  for (const [code, dict] of Object.entries(T)) {
    assert.deepEqual(shape(dict), shape(T.es), code)
    assert.equal(dict.rulesList.length, 5, code)
    assert.equal(dict.howList.length, 3, code)
    assert.deepEqual(Object.keys(dict.reasons).sort(), Object.keys(T.es.reasons).sort(), code)
    assert.deepEqual(Object.keys(dict.connStates).sort(),
      ['closed', 'connected', 'connecting', 'disconnected', 'failed', 'new'], code)
    for (const s of strings(dict)) assert.ok(s.trim().length > 0, `${code}: empty string`)
    assert.ok(dict.title.includes('QuiénVa') && dict.title.includes('18+'), code)
    assert.ok(dict.agree.includes('18'), code)
    assert.equal(dict.spanish, 'Español', code)
    assert.equal(dict.english, 'English', code)
  }
})

test('12 aligned prompts in every language, none empty', () => {
  for (const [code, list] of Object.entries(PROMPTS)) {
    assert.equal(list.length, 12, code)
    assert.equal(new Set(list).size, 12, code)
    for (const s of list) assert.ok(s.trim().length > 3, code)
  }
})

test('saved language is validated: any supported code sticks, junk falls back to Spanish', () => {
  for (const { code } of LANGUAGES) assert.equal(resolveLanguage(code), code)
  for (const junk of [null, undefined, '', 'xx', 'ES', 'es-ES', 'zh', 'en-US', 42, {}]) {
    assert.equal(resolveLanguage(junk), 'es', String(junk))
  }
})

test('RTL set is exactly Arabic and Hebrew', () => {
  assert.deepEqual([...RTL_LANGUAGES].sort(), ['ar', 'he'])
  assert.equal(isRtl('ar'), true)
  assert.equal(isRtl('he'), true)
  for (const { code } of LANGUAGES) {
    if (!['ar', 'he'].includes(code)) assert.equal(isRtl(code), false, code)
  }
  assert.equal(isRtl('junk'), false)
})
