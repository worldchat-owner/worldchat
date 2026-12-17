# WORLDCHAT — full-stack starter

A clean, responsive random chat app starter with:
- Google OAuth through Supabase
- Custom WORLDCHAT usernames and profiles
- Country + gender preference UI (default: Women / Japan)
- Random text/video matchmaking via Socket.IO
- WebRTC peer-to-peer video signaling
- Friend search, friend requests, and reports
- Responsive desktop/mobile interface

## 1. Requirements
- Node.js 20+
- A Supabase project
- HTTPS in production (camera/microphone access requires a secure context, except localhost)

## 2. Configure Supabase
1. Create a project at https://supabase.com.
2. In Authentication → Providers, enable Google and configure the Google OAuth credentials.
3. In Authentication → URL Configuration, add your local and deployed web URLs.
4. Run `supabase/schema.sql` in the Supabase SQL Editor.
5. Copy `web/.env.example` to `web/.env` and add your Supabase project URL and anon key.

## 3. Install and run
From the project root:

```bash
npm install
cp server/.env.example server/.env
cp web/.env.example web/.env
# Edit web/.env with your Supabase values
npm run dev
```

Web app: http://localhost:5173  
Signaling health: http://localhost:4000/health

## 4. Important production work before public launch
This is a functional development starter, not a production-ready or audited service.

- Configure a TURN server (STUN-only WebRTC may fail on restrictive networks).
- Deploy signaling behind HTTPS/WSS and configure exact allowed origins.
- Verify Supabase OAuth redirect URLs and protect secrets.
- Add server-side Supabase JWT verification to the Socket.IO handshake. Do not trust client-supplied identity.
- Add durable private messaging and friend-to-friend call signaling with authorization checks.
- Add queue limits, rate limits, spam controls, moderation review, blocking, and abuse response workflows.
- Add robust age assurance and consent flows; this starter displays an 18+ notice but does not verify age.
- Do not store or record video/audio by default. Clearly disclose any data retention.
- Add automated tests, monitoring, backups, privacy policy, terms, and security review.
- Gender and location matching are preference filters, not verified identity claims. Do not advertise users as verified.

## 5. Current scope / limitations
The random matching server pairs compatible users connected to the same signaling instance. Text chat is session-only. WebRTC uses a public STUN server and requires browser camera/microphone permission. The Friends area supports profile lookup and requests using Supabase; persistent private DMs and friend-to-friend calls are the next implementation milestone. Reports are stored for review but there is no moderation dashboard yet.

## 6. Suggested deployment
- Web: Vercel or Netlify
- Signaling server: Render, Fly.io, Railway, or a suitable Node host
- Database/auth: Supabase
- TURN: managed TURN provider or self-hosted coturn

Set `VITE_SIGNALING_URL` to the deployed signaling URL and `WEB_ORIGIN` on the server to the exact deployed frontend origin.
