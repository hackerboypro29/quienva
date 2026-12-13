import { useEffect, useRef, useState } from 'react'
import { supabase, configured } from './lib/supabase.js'
import { T, LANGUAGES, resolveLanguage, resolveWantLanguage, isRtl } from './lib/i18n.js'
import {
  parseInterests, cleanText, looksLikePersonalInfo, promptFor, PROMPTS,
  timeLabel, getDevice, getBlocks, addBlock,
} from './lib/utils.js'

const EMOJIS = ['👋', '😄', '🎵', '⚽', '🎬', '☕', '🌴', '✨', '🙌', '🤔']
const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }]

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, rej) =>
    setTimeout(() => rej(new Error('qv_timeout')), ms))])
}

export default function App() {
  const [lang, setLang] = useState(() => resolveLanguage(localStorage.getItem('qv_lang')))
  const [theme, setTheme] = useState(() => localStorage.getItem('qv_theme') || 'dark')
  const t = T[lang]
  const [screen, setScreen] = useState('home') // home | waiting | chat | ended
  const [endedKey, setEndedKey] = useState('ended') // i18n key, so it retranslates
  const [mode, setMode] = useState('text')
  const [prefLang, setPrefLang] = useState(() => resolveWantLanguage(localStorage.getItem('qv_want_lang')))
  const [interests, setInterests] = useState(() => localStorage.getItem('qv_interests') || '')
  const [filter, setFilter] = useState(() => localStorage.getItem('qv_filter') !== '0')
  const [agreed, setAgreed] = useState(() => sessionStorage.getItem('qv_18') === '1')
  const [dbReady, setDbReady] = useState(configured ? null : false)
  const [error, setError] = useState('')
  const [warn, setWarn] = useState('')
  const [room, setRoom] = useState(null)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [partnerTyping, setPartnerTyping] = useState(false)
  const [partnerReady, setPartnerReady] = useState(false)
  const [conn, setConn] = useState('')
  const [micOn, setMicOn] = useState(true)
  const [camOn, setCamOn] = useState(true)
  const [blur, setBlur] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [reason, setReason] = useState('harassment')
  const [waitSecs, setWaitSecs] = useState(0)

  const device = useRef(null)
  const ticketRef = useRef(null)
  const roomRef = useRef(null)
  const channelRef = useRef(null)
  const pcRef = useRef(null)
  const streamRef = useRef(null)
  const iceQueue = useRef([])
  const offerStarted = useRef(false)
  const timers = useRef([])
  const typingAt = useRef(0)
  const warnedText = useRef('')
  const localVideo = useRef(null)
  const remoteVideo = useRef(null)
  const scrollRef = useRef(null)
  const [remoteStream, setRemoteStream] = useState(null)
  const [localStream, setLocalStream] = useState(null)

  useEffect(() => {
    // Whatever language is left selected is saved and restored on return.
    localStorage.setItem('qv_lang', lang)
    document.documentElement.lang = lang
    document.documentElement.dir = isRtl(lang) ? 'rtl' : 'ltr'
    document.title = T[lang].title
  }, [lang])
  useEffect(() => {
    localStorage.setItem('qv_theme', theme)
    document.documentElement.dataset.theme = theme
  }, [theme])
  useEffect(() => { localStorage.setItem('qv_filter', filter ? '1' : '0') }, [filter])
  useEffect(() => { localStorage.setItem('qv_want_lang', prefLang) }, [prefLang])
  useEffect(() => {
    if (!configured) return
    supabase.rpc('qv_health').then(({ error: e }) => setDbReady(!e))
  }, [])
  useEffect(() => { scrollRef.current?.scrollTo({ top: 1e9, behavior: 'smooth' }) }, [messages, partnerTyping])
  useEffect(() => { if (localVideo.current) localVideo.current.srcObject = localStream }, [localStream, screen])
  useEffect(() => { if (remoteVideo.current) remoteVideo.current.srcObject = remoteStream }, [remoteStream, screen])
  useEffect(() => () => cleanup({ keepStream: false }), []) // eslint-disable-line

  function later(fn, ms) { const id = setInterval(fn, ms); timers.current.push(id); return id }
  function clearTimers() { timers.current.forEach(clearInterval); timers.current = [] }

  function cleanup({ keepStream }) {
    clearTimers()
    if (channelRef.current) { supabase?.removeChannel(channelRef.current); channelRef.current = null }
    if (pcRef.current) { pcRef.current.close(); pcRef.current = null }
    iceQueue.current = []; offerStarted.current = false
    setRemoteStream(null); setPartnerReady(false); setPartnerTyping(false); setConn('')
    if (!keepStream && streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop())
      streamRef.current = null; setLocalStream(null); setMicOn(true); setCamOn(true)
    }
  }

  async function ensureCamera() {
    if (streamRef.current) return true
    try {
      const stream = await withTimeout(
        navigator.mediaDevices.getUserMedia({ video: true, audio: true }), 12000)
      streamRef.current = stream; setLocalStream(stream); return true
    } catch (e) {
      setError(e?.message === 'qv_timeout' ? 'camTimeout' : 'camDenied')
      return false
    }
  }

  async function start() {
    setError(''); setWarn('')
    if (!agreed) { setError('needAgree'); return }
    if (mode === 'video' && !(await ensureCamera())) return
    device.current = device.current || getDevice()
    localStorage.setItem('qv_interests', interests)
    const { data, error: e } = await supabase.rpc('qv_join_queue', {
      p_device: device.current.id, p_secret: device.current.secret,
      p_mode: mode, p_lang: lang, p_want_lang: prefLang,
      p_interests: parseInterests(interests), p_blocked: getBlocks(),
    })
    if (e || !data) { setError('error'); return }
    ticketRef.current = data.ticket_id
    if (data.status === 'matched') return enterRoom(data)
    setScreen('waiting'); setWaitSecs(0)
    later(() => setWaitSecs((s) => s + 1), 1000)
    later(async () => {
      const { data: d } = await supabase.rpc('qv_poll', {
        p_device: device.current.id, p_secret: device.current.secret,
        p_ticket: ticketRef.current })
      if (d?.status === 'matched') { clearTimers(); enterRoom(d) }
      else if (d?.status === 'gone') { cleanup({ keepStream: false }); setScreen('home'); setError('error') }
    }, 1200)
  }

  function enterRoom(data) {
    roomRef.current = data; setRoom(data); setMessages([]); setScreen('chat')
    if (data.mode === 'video') setupPeer(data)
    const ch = supabase.channel(`qv-${data.room_id}`,
      { config: { broadcast: { self: false } } })
    channelRef.current = ch
    const onReady = () => {
      setPartnerReady(true)
      if (data.mode === 'video' && data.initiator) makeOffer()
    }
    ch.on('broadcast', { event: 'ready' }, () => {
        ch.send({ type: 'broadcast', event: 'ready-ack', payload: {} }); onReady() })
      .on('broadcast', { event: 'ready-ack' }, onReady)
      .on('broadcast', { event: 'msg' }, ({ payload }) => {
        setPartnerTyping(false)
        setMessages((m) => [...m, { id: crypto.randomUUID(), me: false,
          text: String(payload.text || '').slice(0, 1000), ts: payload.ts || Date.now() }]) })
      .on('broadcast', { event: 'typing' }, () => {
        setPartnerTyping(true)
        setTimeout(() => setPartnerTyping(false), 2500) })
      .on('broadcast', { event: 'bye' }, () => finish('left'))
      .on('broadcast', { event: 'signal' }, ({ payload }) => onSignal(payload))
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') ch.send({ type: 'broadcast', event: 'ready', payload: {} })
      })
    // Reliable partner-left check even if the bye message is missed.
    later(async () => {
      const { data: d } = await supabase.rpc('qv_poll', {
        p_device: device.current.id, p_secret: device.current.secret,
        p_ticket: ticketRef.current })
      if (d?.status === 'ended' && !d.ended_by_me) finish('left')
    }, 4000)
  }

  function setupPeer() {
    const pc = new RTCPeerConnection({ iceServers: STUN })
    pcRef.current = pc
    streamRef.current?.getTracks().forEach((tr) => pc.addTrack(tr, streamRef.current))
    pc.ontrack = (e) => setRemoteStream(e.streams[0])
    pc.onconnectionstatechange = () => setConn(pc.connectionState)
    pc.onicecandidate = (e) => {
      if (e.candidate) sendSignal({ ice: e.candidate.toJSON() })
    }
  }
  function sendSignal(payload) {
    channelRef.current?.send({ type: 'broadcast', event: 'signal', payload })
  }
  async function makeOffer() {
    if (offerStarted.current || !pcRef.current) return
    offerStarted.current = true
    const offer = await pcRef.current.createOffer()
    await pcRef.current.setLocalDescription(offer)
    sendSignal({ sdp: pcRef.current.localDescription })
  }
  async function onSignal(payload) {
    const pc = pcRef.current
    if (!pc) return
    try {
      if (payload.sdp) {
        await pc.setRemoteDescription(payload.sdp)
        for (const c of iceQueue.current) await pc.addIceCandidate(c).catch(() => {})
        iceQueue.current = []
        if (payload.sdp.type === 'offer') {
          const answer = await pc.createAnswer()
          await pc.setLocalDescription(answer)
          sendSignal({ sdp: pc.localDescription })
        }
      } else if (payload.ice) {
        if (pc.remoteDescription) await pc.addIceCandidate(payload.ice).catch(() => {})
        else iceQueue.current.push(payload.ice)
      }
    } catch { /* a failed signal leaves text chat working */ }
  }

  function finish(key) { // key into the dictionary, never a frozen string
    cleanup({ keepStream: false })
    setEndedKey(key); setScreen('ended'); setReportOpen(false)
  }

  async function leave(next) {
    channelRef.current?.send({ type: 'broadcast', event: 'bye', payload: {} })
    const ticket = ticketRef.current
    cleanup({ keepStream: next && mode === 'video' })
    if (ticket && device.current) {
      await supabase.rpc('qv_leave', { p_device: device.current.id,
        p_secret: device.current.secret, p_ticket: ticket })
    }
    ticketRef.current = null; roomRef.current = null; setRoom(null)
    if (next) start(); else { setScreen('home'); setMessages([]) }
  }

  async function submitReport() {
    if (roomRef.current) {
      addBlock(roomRef.current.partner_id)
      await supabase.rpc('qv_report', { p_device: device.current.id,
        p_secret: device.current.secret, p_room: roomRef.current.room_id,
        p_reason: reason, p_details: null })
    }
    finish('ended')
  }
  function blockOnly() {
    if (roomRef.current) addBlock(roomRef.current.partner_id)
    leave(false)
  }

  function send() {
    const text = input.trim().slice(0, 1000)
    if (!text) return
    if (looksLikePersonalInfo(text) && warnedText.current !== text) {
      warnedText.current = text; setWarn('personal'); return
    }
    setWarn(''); warnedText.current = ''
    const ts = Date.now()
    channelRef.current?.send({ type: 'broadcast', event: 'msg', payload: { text, ts } })
    setMessages((m) => [...m, { id: crypto.randomUUID(), me: true, text, ts }])
    setInput('')
  }

  useEffect(() => {
    const onKey = (e) => {
      if (screen !== 'chat' || !e.altKey) return
      if (e.key.toLowerCase() === 'n') { e.preventDefault(); leave(true) }
      if (e.key.toLowerCase() === 's') { e.preventDefault(); leave(false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  function toggleTrack(kind) {
    const track = streamRef.current?.getTracks().find((tr) => tr.kind === kind)
    if (!track) return
    track.enabled = !track.enabled
    if (kind === 'audio') setMicOn(track.enabled); else setCamOn(track.enabled)
  }

  const arrow = isRtl(lang) ? '←' : '→'
  const modes = [
    ['text', '💬', t.text, t.textD], ['video', '🎥', t.video, t.videoD],
    ['question', '✨', t.question, t.questionD],
  ]

  return (
    <div className="app">
      <header>
        <a className="logo" href="./" aria-label="QuiénVa"><span className="mark">¿?</span>Quién<b>Va</b></a>
        <nav>
          <a href="safety.html">{t.safety}</a><a href="privacy.html">{t.privacy}</a>
          <a href="terms.html">{t.terms}</a>
          <label className="langPick"><span aria-hidden="true">🌐</span>
            <select aria-label={t.uiLanguage} value={lang}
              onChange={(e) => setLang(resolveLanguage(e.target.value))}>
              {LANGUAGES.map(({ code, name }) => (
                <option key={code} value={code} lang={code}>{name}</option>
              ))}
            </select></label>
          <button className="chip" aria-label={theme === 'dark' ? t.light : t.dark}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
            {theme === 'dark' ? '☀️' : '🌙'}</button>
        </nav>
      </header>

      {screen === 'home' && (
        <main className="home">
          <section className="hero">
            <p className="pill">18+ · {t.text} · {t.video} · {t.question}</p>
            <h1>{t.tag}</h1><p className="sub">{t.sub}</p>
          </section>

          {dbReady === false ? (
            <section className="card setup"><h2>🛠️ {t.setup}</h2><p>{t.setupD}</p></section>
          ) : (
            <section className="card panel" aria-label={t.start}>
              <div className="modes" role="radiogroup">
                {modes.map(([value, icon, label, desc]) => (
                  <button key={value} role="radio" aria-checked={mode === value}
                    className={mode === value ? 'mode on' : 'mode'}
                    onClick={() => setMode(value)}>
                    <span className="modeIcon">{icon}</span><strong>{label}</strong><small>{desc}</small>
                  </button>
                ))}
              </div>
              <div className="grid2">
                <label>{t.interests}
                  <input value={interests} onChange={(e) => setInterests(e.target.value)}
                    placeholder={t.interestsPh} maxLength={200} />
                  <small>{t.interestsHelp}</small></label>
                <div>
                  <label>{t.lang}
                    <select value={prefLang} onChange={(e) => setPrefLang(e.target.value)}>
                      <option value="any">{t.any}</option>
                      {LANGUAGES.map(({ code, name }) => (
                        <option key={code} value={code} lang={code}>{name}</option>
                      ))}
                    </select>
                    <small>{t.langHelp}</small></label>
                  <label className="check"><input type="checkbox" checked={filter}
                    onChange={(e) => setFilter(e.target.checked)} /> {t.filter}</label>
                </div>
              </div>
              <div className="rules"><h2>🛡️ {t.rules}</h2>
                <ul>{t.rulesList.map((r) => <li key={r}>{r}</li>)}</ul>
                <label className="check agree"><input type="checkbox" checked={agreed}
                  onChange={(e) => { setAgreed(e.target.checked)
                    sessionStorage.setItem('qv_18', e.target.checked ? '1' : '0') }} />
                  <span>{t.agree}</span></label>
              </div>
              {error && <p className="error" role="alert">{t[error] || t.error}</p>}
              <button className="big" onClick={start} disabled={dbReady === null}>
                {dbReady === null ? t.connecting : `${t.start} ${arrow}`}</button>
              <p className="fine">{t.tips}</p>
            </section>
          )}

          <section className="how"><h2>{t.how}</h2>
            <ol>{t.howList.map((h, i) => <li key={h}><b>{i + 1}</b>{h}</li>)}</ol>
            <p className="fine"><a href="about.html">{t.about}</a> · {t.keys}</p>
          </section>
        </main>
      )}

      {screen === 'waiting' && (
        <main className="center">
          <div className="spinner" aria-hidden="true"><span>¿?</span></div>
          <h1>{t.waiting}</h1><p>{t.waitingD}</p>
          <p className="fine">{waitSecs}s · {modes.find((m) => m[0] === mode)?.[2]}</p>
          {mode === 'video' && <video ref={localVideo} autoPlay muted playsInline className="preview" />}
          <button className="ghost" onClick={() => leave(false)}>{t.cancel}</button>
        </main>
      )}

      {screen === 'chat' && room && (
        <main className={room.mode === 'video' ? 'chatWrap withVideo' : 'chatWrap'}>
          {room.mode === 'video' && (
            <section className="videos">
              <div className="remote">
                <video ref={remoteVideo} autoPlay playsInline />
                {!remoteStream && <p className="videoWait">🎥 {t.connecting}</p>}
                <span className="vlabel">{t.stranger}{conn ? ` · ${t.connState}: ${t.connStates[conn] || conn}` : ''}</span>
              </div>
              <div className="local">
                <video ref={localVideo} autoPlay muted playsInline className={blur ? 'blurred' : ''} />
                <span className="vlabel">{t.you}</span>
              </div>
              <div className="vcontrols">
                <button onClick={() => toggleTrack('audio')} aria-pressed={!micOn}>
                  {micOn ? '🎙️' : '🔇'} {t.mic}</button>
                <button onClick={() => toggleTrack('video')} aria-pressed={!camOn}>
                  {camOn ? '🎥' : '🚫'} {t.cam}</button>
                <button onClick={() => setBlur(!blur)} aria-pressed={blur}>🌫️ {t.blur}</button>
              </div>
              <p className="fine">{t.blurNote} {t.noTurn}</p>
            </section>
          )}

          <section className="chat card">
            <div className="chatTop">
              <div><strong>{partnerReady ? `🟢 ${t.connected}` : `⏳ ${t.connecting}`}</strong>
                {room.common_interests?.length > 0 &&
                  <small>{t.common}: {room.common_interests.join(', ')}</small>}</div>
              <div className="actions">
                <button className="dangerGhost" onClick={() => setReportOpen(true)}>🚩 {t.report}</button>
                <button className="dangerGhost" onClick={blockOnly}>⛔ {t.block}</button>
              </div>
            </div>
            {room.mode === 'question' &&
              <div className="prompt"><small>✨ {t.prompt}</small>
                <strong>{promptFor(lang, room.prompt_idx)}</strong></div>}
            <div className="messages" ref={scrollRef} aria-live="polite">
              <p className="fine centerText">{t.tips}</p>
              {messages.map((m) => (
                <div key={m.id} className={m.me ? 'msg me' : 'msg'}>
                  <p dir="auto">{cleanText(m.text, filter)}</p>
                  <small>{m.me ? t.you : t.stranger} · {timeLabel(m.ts, lang)}</small>
                </div>
              ))}
              {partnerTyping && <p className="typing">●●● {t.typing}</p>}
            </div>
            {warn && <p className="error" role="alert">{t[warn]}</p>}
            <div className="emojiRow">
              {EMOJIS.map((e) => <button key={e} onClick={() => setInput(input + e)}>{e}</button>)}
              <button className="ice" onClick={() => setInput(
                PROMPTS[lang][Math.floor(Math.random() * PROMPTS[lang].length)])}>
                ✨ {t.ice}</button>
            </div>
            <div className="composer">
              <button className="stop" onClick={() => leave(false)}>{t.stop}</button>
              <button className="next" onClick={() => leave(true)}>{t.next} {arrow}</button>
              <textarea value={input} rows={2} maxLength={1000} placeholder={t.typePh}
                aria-label={t.typePh}
                onChange={(e) => {
                  setInput(e.target.value)
                  if (Date.now() - typingAt.current > 1500) {
                    typingAt.current = Date.now()
                    channelRef.current?.send({ type: 'broadcast', event: 'typing', payload: {} })
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() }
                }} />
              <button className="send" onClick={send}>{t.send}</button>
            </div>
            <p className="fine">{t.keys}</p>
          </section>
        </main>
      )}

      {screen === 'ended' && (
        <main className="center">
          <div className="bigMark">¿?</div><h1>{t[endedKey]}</h1>
          {error && <p className="error">{t[error] || t.error}</p>}
          <button className="big" onClick={start}>{t.again} {arrow}</button>
          <button className="ghost" onClick={() => setScreen('home')}>{t.home}</button>
        </main>
      )}

      {reportOpen && (
        <div className="overlay" role="dialog" aria-modal="true" aria-label={t.reportTitle}>
          <div className="card modal">
            <h2>🚩 {t.reportTitle}</h2><p>{t.reportD}</p>
            {['nudity', 'minor', 'harassment', 'spam', 'recording', 'other'].map((value) => { const label = t.reasons[value]; return (
              <label key={value} className="check">
                <input type="radio" name="reason" checked={reason === value}
                  onChange={() => setReason(value)} /> {label}</label>
            ) })}
            <button className="big danger" onClick={submitReport}>{t.sendReport}</button>
            <button className="ghost" onClick={() => setReportOpen(false)}>{t.close}</button>
          </div>
        </div>
      )}

      <footer>QuiénVa · 18+ · <a href="about.html">{t.about}</a> ·{' '}
        <a href="safety.html">{t.safety}</a> · <a href="privacy.html">{t.privacy}</a> ·{' '}
        <a href="terms.html">{t.terms}</a></footer>
    </div>
  )
}
