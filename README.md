# QuiénVa ¿?

Chat al azar uno a uno para adultos (18+): **texto**, **video** con texto al lado, o
**pregunta** compartida para romper el hielo. Intereses, idioma de la otra
persona (cualquiera o uno de los 24, con emparejamiento estricto en ambas
direcciones y sin sustitución por otro idioma), sin cuenta, sin guardar
conversaciones, con parar,
siguiente, reportar y bloquear. La interfaz completa está en **24 idiomas**
(español, inglés, portugués, francés, italiano, alemán, neerlandés, sueco,
polaco, checo, rumano, ucraniano, ruso, griego, turco, árabe, hebreo, hindi,
indonesio, vietnamita, tailandés, chino simplificado, japonés y coreano) con
traducciones escritas a mano; el idioma elegido se guarda en el navegador y la
página reabre en ese mismo idioma hasta cambiarlo (árabe y hebreo van de
derecha a izquierda). Modo oscuro por defecto y claro.

Random one-to-one text and video chat for adults 18+, no account, chats not stored.

Intended site: https://hackerboypro29.github.io/quienva/

## Setup (fresh, standalone Supabase project)

1. Create a **new separate Supabase project** for QuiénVa (free tier is fine).
   No Auth, email, or storage setup is needed — there are no accounts.
2. In the Supabase **SQL Editor**, paste and run all of `supabase.sql`
   (same content in `quienva-sql.txt` for easy copying). It creates only `qv_`
   objects: `qv_devices`, `qv_queue`, `qv_rooms`, `qv_reports` and RPCs.
   Confirm those four tables appear in Table Editor.
3. Create the GitHub repo named exactly **`quienva`** and push this folder with
   git (so the hidden `.github` folder uploads too).
4. In GitHub → Settings → Secrets and variables → Actions, the owner adds,
   in their own browser, exactly these secrets (never paste keys in chat or code):
   - `VITE_SUPABASE_URL` — the new project's URL
   - `VITE_SUPABASE_PUBLISHABLE_KEY` — the new project's publishable key
     (public by design; row level security and RPC-only access are the protection.
     Never use the service-role key here.)
5. GitHub → Settings → Pages → Source: **GitHub Actions**. Push to `main` or run
   the workflow, check for a green deploy, and open the site with a hard refresh.

Local development: copy `.env.example` to `.env`, fill the same two names, then
`npm install`, `npm run dev`. `npm test` runs the unit tests, `npm run build`
builds production. With no env/SQL the app shows a friendly setup screen.

## How it works

- **Atomic matching in Postgres.** The browser can only call RPCs
  (`qv_join_queue`, `qv_poll`, `qv_leave`, `qv_report`, `qv_health`); anon has
  no table grants and there are no RLS policies, so the queue and reports cannot
  be listed. Matching locks both ticket rows (`FOR UPDATE SKIP LOCKED`), respects
  mode and blocks, and language strictly in both directions: your own
  language is the interface language you selected, and if you pick a language
  for the other person you are only matched with someone using it whose own
  choice also accepts yours ('any' accepts everyone). Language never falls
  back; only the common-interest preference relaxes after about 8 seconds.
  Stale waiting tickets are cleaned on join. An already-live database is
  upgraded with `language-matching-migration.sql` (run it before deploying
  new code), not by rerunning `supabase.sql`.
- **Anonymous device identity.** A random device id plus a browser-only secret
  (stored hashed) powers local blocks and reports. No name, email, or password.
- **No stored content.** Text and WebRTC signaling go over a Supabase Realtime
  broadcast channel named by the random room id; video is direct WebRTC with
  free STUN. Only tickets, content-free room records, and reports are stored.

## Safety and honest limits

- 18+ age gate and rules before matching: no minors, no nudity or sexual content,
  no harassment, no recording/streaming, no personal info. There is no adult,
  dating, gender-filter, or college/email mode, on purpose.
- Instant stop/next, in-session report (ends the chat, blocks, saves a report)
  and block, optional word filter, personal-info warning, camera/mic only after
  choosing video and granting permission, with a timeout and guidance if the
  permission prompt never appears.
- **Limits:** age is self-declared (no ID checks), there is no human or AI
  moderation of live video, blocks are per device and a determined person can
  clear browser data, reports must be reviewed by the owner in Supabase, and
  free STUN with no TURN relay means some strict networks can block direct video
  (text still works). Matching needs at least two people online in the same mode.
  Clean, accurate SEO is included, but nobody can promise Google will index or
  never restrict a random-chat site.
- A language choice is about the interface language each person has
  selected, not a verified skill, and picking a rare language can mean a
  long wait because there is no fallback. Chat messages and typed interests
  are never translated, and the static about/safety/privacy/terms pages
  remain in Spanish.
- Free Supabase projects can pause after inactivity and have realtime/connection
  limits; this is built for small, friendly scale.
