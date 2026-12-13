import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LANGUAGES, T, resolveWantLanguage } from '../src/lib/i18n.js'

const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8')
const freshSql = readFileSync(new URL('../supabase.sql', import.meta.url), 'utf8')
const migration = readFileSync(
  new URL('../language-matching-migration.sql', import.meta.url), 'utf8')

test('other-person selector is Any + the same 24 LANGUAGES, own+want sent', () => {
  assert.equal(LANGUAGES.length, 24)
  const block = app.slice(app.indexOf('value={prefLang}'))
  const select = block.slice(0, block.indexOf('</select>'))
  assert.ok(select.includes('<option value="any">'), 'Any option')
  assert.ok(select.includes('LANGUAGES.map'), 'options from LANGUAGES')
  assert.ok(select.includes('value={code}'), 'option value is the code')
  assert.ok(app.includes('p_lang: lang, p_want_lang: prefLang'),
    'RPC sends own UI language and wanted language')
  assert.ok(app.includes("localStorage.getItem('qv_want_lang')"))
  assert.ok(app.includes("localStorage.setItem('qv_want_lang', prefLang)"))
  for (const [code, dict] of Object.entries(T)) {
    assert.ok(dict.langHelp.trim().length > 10, `${code} langHelp`)
    assert.equal(dict.spanish, undefined, code)
    assert.equal(dict.english, undefined, code)
  }
})

test('saved wanted language: any + 24 codes stick, junk falls back to any', () => {
  assert.equal(resolveWantLanguage('any'), 'any')
  for (const { code } of LANGUAGES) assert.equal(resolveWantLanguage(code), code)
  for (const junk of [null, undefined, '', 'xx', 'JA', 'zh', 'en-US', 42, {}]) {
    assert.equal(resolveWantLanguage(junk), 'any', String(junk))
  }
})

// Test-only mirror of the two AND conditions in qv_try_match (checked
// verbatim against both SQL files below, so it cannot silently drift).
const canMatch = (a, b) =>
  (a.want === 'any' || b.own === a.want) &&
  (b.want === 'any' || a.own === b.want)

test('two-way language rule, no fallback', () => {
  // I want Japanese; they are in Japanese but want Spanish, and I am not.
  assert.equal(canMatch({ own: 'en', want: 'ja' }, { own: 'ja', want: 'es' }), false)
  // Mutual: Spanish speaker wants Japanese, Japanese speaker wants Spanish.
  assert.equal(canMatch({ own: 'es', want: 'ja' }, { own: 'ja', want: 'es' }), true)
  // Any/any, and any accepting a specific satisfied choice.
  assert.equal(canMatch({ own: 'es', want: 'any' }, { own: 'ja', want: 'any' }), true)
  assert.equal(canMatch({ own: 'es', want: 'ja' }, { own: 'ja', want: 'any' }), true)
  // Legacy old client own='any' never satisfies a real language choice.
  assert.equal(canMatch({ own: 'any', want: 'any' }, { own: 'es', want: 'ja' }), false)
  assert.equal(canMatch({ own: 'any', want: 'any' }, { own: 'es', want: 'any' }), true)
  // Want Japanese, other person is in English: never, however long the wait.
  assert.equal(canMatch({ own: 'es', want: 'ja' }, { own: 'en', want: 'any' }), false)
  // Same language, and exact zh-CN code.
  assert.equal(canMatch({ own: 'es', want: 'es' }, { own: 'es', want: 'es' }), true)
  assert.equal(canMatch({ own: 'ko', want: 'zh-CN' }, { own: 'zh-CN', want: 'ko' }), true)
  // Symmetric for every own/want combination of a sample set.
  const sample = ['es', 'ja', 'en', 'any']
  for (const o1 of sample) for (const w1 of sample)
    for (const o2 of sample) for (const w2 of sample) {
      assert.equal(canMatch({ own: o1, want: w1 }, { own: o2, want: w2 }),
        canMatch({ own: o2, want: w2 }, { own: o1, want: w1 }))
    }
})

test('supabase.sql and migration carry every code and the exact two-way rule', () => {
  for (const [name, sql] of [['supabase.sql', freshSql], ['migration', migration]]) {
    for (const { code } of LANGUAGES) {
      // lang check + want_lang check + qv_is_language
      assert.ok(sql.split(`'${code}'`).length - 1 >= 3, `${name}: ${code}`)
    }
    assert.ok(sql.includes("and (t.want_lang = 'any' or q.lang = t.want_lang)"), name)
    assert.ok(sql.includes("and (q.want_lang = 'any' or t.lang = q.want_lang)"), name)
    assert.ok(!sql.includes("(t.lang = 'any' or q.lang = 'any'"), `${name}: old rule gone`)
    assert.ok(sql.includes('p_want_lang text default null'), name)
    assert.ok(sql.includes(
      'public.qv_join_queue(uuid, text, text, text, text[], uuid[], text)'), name)
    assert.ok(sql.includes('to anon, authenticated'), name)
  }
  // Migration only: first-run backfill, no destructive table statements.
  assert.ok(migration.includes('update public.qv_queue set want_lang = lang'))
  assert.ok(!/drop table|truncate|delete from public\.qv_(rooms|devices|reports)/i
    .test(migration))
  assert.equal(readFileSync(new URL('../quienva-sql.txt', import.meta.url), 'utf8'),
    freshSql, 'quienva-sql.txt stays a copy of supabase.sql')
})
