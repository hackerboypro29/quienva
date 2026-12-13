import { PROMPTS, resolveLanguage } from './i18n.js'

export { PROMPTS }

export function parseInterests(raw) {
  const out = []
  for (const part of String(raw || '').split(/[,\n]/)) {
    const clean = part.toLowerCase().replace(/\s+/g, ' ').trim()
    if (clean && clean.length <= 30 && !out.includes(clean)) out.push(clean)
    if (out.length >= 8) break
  }
  return out
}

const BAD = [
  'fuck', 'shit', 'bitch', 'asshole', 'dick', 'pussy', 'cock', 'cunt',
  'nigger', 'nigga', 'faggot', 'whore', 'slut', 'porn', 'nude', 'nudes',
  'puta', 'puto', 'mierda', 'cabron', 'cabrón', 'coño', 'pendejo',
  'polla', 'verga', 'desnudo', 'desnuda', 'porno',
]

export function cleanText(text, enabled = true) {
  if (!enabled) return text
  let out = String(text)
  for (const word of BAD) {
    const re = new RegExp(`(?<![\\p{L}])${word}(?![\\p{L}])`, 'giu')
    out = out.replace(re, (m) => '•'.repeat(m.length))
  }
  return out
}

export function looksLikePersonalInfo(text) {
  const s = String(text || '')
  return /[\w.+-]+@[\w-]+\.[\w.]{2,}/.test(s) || /(?:\+?\d[\s.-]?){9,}/.test(s)
}


export function promptFor(lang, idx) {
  const list = PROMPTS[resolveLanguage(lang)]
  return list[((idx % list.length) + list.length) % list.length]
}

export function timeLabel(ts, lang) {
  return new Date(ts).toLocaleTimeString(resolveLanguage(lang),
    { hour: 'numeric', minute: '2-digit' })
}

export function getDevice() {
  let id = localStorage.getItem('qv_device')
  let secret = localStorage.getItem('qv_secret')
  if (!id || !secret) {
    id = crypto.randomUUID()
    secret = crypto.randomUUID() + crypto.randomUUID()
    localStorage.setItem('qv_device', id)
    localStorage.setItem('qv_secret', secret)
  }
  return { id, secret }
}

export function getBlocks() {
  try { return JSON.parse(localStorage.getItem('qv_blocks') || '[]') } catch { return [] }
}
export function addBlock(id) {
  const blocks = getBlocks()
  if (id && !blocks.includes(id)) {
    localStorage.setItem('qv_blocks', JSON.stringify([...blocks, id].slice(-500)))
  }
}
