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

export const PROMPTS = {
  es: [
    '¿Qué canción tienes pegada esta semana?', '¿Playa o montaña, y por qué?',
    '¿Qué comida podrías comer todos los días?', '¿Cuál es tu talento escondido?',
    'Si pudieras viajar mañana, ¿a dónde irías?', '¿Qué película recomiendas siempre?',
    '¿Café, té o jugo para empezar el día?', '¿Qué aprendiste este año?',
    '¿Cuál fue tu mejor concierto o partido?', '¿Qué harías con un día libre perfecto?',
    '¿Qué juego o pasatiempo te relaja?', 'Cuenta algo bueno que te pasó hoy.',
  ],
  en: [
    'What song is stuck in your head this week?', 'Beach or mountains, and why?',
    'What food could you eat every day?', 'What is your hidden talent?',
    'If you could travel tomorrow, where would you go?', 'What movie do you always recommend?',
    'Coffee, tea, or juice to start the day?', 'What did you learn this year?',
    'What was your best concert or game?', 'What does a perfect day off look like?',
    'What game or hobby relaxes you?', 'Tell me something good that happened today.',
  ],
}

export function promptFor(lang, idx) {
  const list = PROMPTS[lang] || PROMPTS.es
  return list[((idx % list.length) + list.length) % list.length]
}

export function timeLabel(ts, lang) {
  return new Date(ts).toLocaleTimeString(lang === 'es' ? 'es' : 'en',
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
