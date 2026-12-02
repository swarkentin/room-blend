# Host accounts (optional)

Hosts can sign in to **keep** a room. Guests can sign in for one thing only: to **keep their character unlocks** across rooms and devices (see below). With no account, everything works as before.

A signed-in host gets:

- **Rooms that last.** A kept room stays until the host lets it go (untick **Keep this room**), instead of ending 24 hours after its last use. An account can keep up to `MAX_KEPT_ROOMS` rooms.
- **My rooms, on any device.** `GET /api/me/rooms` lists them; `POST /api/me/rooms/:code/reclaim` returns the room's host key so a new browser can take over. `{"rotate": true}` also replaces the key, so a lost or shared device is locked out.
- **One voice in the shared catalogue.** All of one account's rooms count as a single voter (see DATABASE.md), which stops one person from confirming their own lookups with many rooms.
- **Remote control.** Open **Remote** beside a kept room in the account menu to skip the current song, pause/resume the playback station, and add jukebox requests from a phone. The playback browser remains responsible for audio and provider credentials; the remote never takes over or starts another player.

## Provider: Neon Auth (managed Better Auth)

Neon Auth is included free on every Neon plan (the free plan covers 60,000 monthly active users; check neon.com/pricing). It keeps users in your project's `neon_auth` schema, so you own the data. Room Blend needs no extra package: `lib/auth.js` proxies `/api/auth/*` to Neon Auth, and asks it who a session cookie belongs to.

The proxy exists because Neon Auth does not yet support a front end and back end on different domains. Browsers talk only to this server, so the session cookie belongs to your site.

### Turn it on

1. In the Neon console, open the project, then **Auth**, and enable it. Copy the **Auth URL** (an https address).
2. Add your Render address to Neon Auth's **trusted domains**.
3. Email verification and password reset need your own SMTP in production (Neon's shared sender is for testing).
4. In Render, set `AUTH_PROVIDER=neon`, `NEON_AUTH_BASE_URL=<the Auth URL>` and `PUBLIC_URL=https://<your service>`. Behind a proxy that sets `X-Forwarded-For`, also `TRUST_PROXY=1`.
5. Check `/api/me` returns `{"user":null}` and the logs show no `auth.misconfigured`.

Keep `NEON_AUTH_BASE_URL` in Render's environment only, never in the repository.

### Status

The ownership logic is tested against a fake provider, and the proxy against a fake upstream. It has **not** been run against the real Neon Auth service: the first deploy is the first real test. If sign-in misbehaves, the usual causes are a missing trusted domain, a wrong `PUBLIC_URL`, or an unverified email.

## What hosts see

Account controls appear only when the server has accounts on (`AUTH_PROVIDER` set). Guest pages never include them.

- **Header (landing and host page):** a **Sign in** button at top right. It opens a small dialog with the methods in `AUTH_METHODS`. Once signed in it becomes a chip with your first name; its menu lists **My rooms** (**Open** puts that room's host key in this browser and opens it; **Remote** opens the phone-friendly remote without transferring the host key) and **Sign out**.
- **Host page:** a **Keep this room** control beside the room name and Wi-Fi option remains available for rooms created before signing in or created anonymously. New rooms created while signed in are already kept automatically.
- **"This browser did not start room X" page:** a notice with **Sign in to take over**, then **Take over room X** for the owner.

Google sign-in returns to the site with a one-time `neon_auth_session_verifier` that the page exchanges for a session through this server (`GET /api/auth/get-session?neon_auth_session_verifier=...`), then removes from the address bar. Neon's docs describe the verifier only briefly, so **this exchange is the least certain part**: if "Continue with Google" returns signed out, that is where to look. Email and password (only when `AUTH_METHODS` includes `email`) uses documented endpoints (`/sign-up/email`, `/sign-in/email`).

For Google, register `{NEON_AUTH_BASE_URL}/callback/google` as the redirect URI in Google Cloud (not your own site's address), and add your site to Neon Auth's trusted domains. Until you add your own Google credentials, Neon's shared development ones work but show Neon's name and are not for production.

Browser tests use a stand-in provider (`lib/auth-fake.js`), enabled only when both `AUTH_PROVIDER=fake` and `ALLOW_FAKE_AUTH=1` are set. Never set these in production.

## What guests see

Guests never need an account. In the dressing room on their phone (**Your character on the TV**), a short line says their unlocks stay in this room, with **Sign in to keep unlocks**. Signing in links them to their account:

- **What carries over:** time in rooms, duels won, requests played, and the look they last chose. Nothing else: name, genres, artists and songs stay per room, and the TV never sees which account a guest uses.
- **How it is saved:** the server adds what each guest earned since the last save to `user_wardrobes` every minute (`WARDROBE_SAVE_MS`), and when they leave or sign out. Totals only ever grow by what was earned, so two rooms (or phones) at once both count, and nothing is counted twice when a guest signs out and back in.
- **Signed in before joining:** the room links them as they join.
- **Signing out:** the room saves what they earned, then counts only this room's time again. Parts their room time does not cover come off.
- Without a database (`DATABASE_URL`), saved unlocks are kept in memory and lost on restart, like the rest of the catalogue.

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `AUTH_PROVIDER` | none | `neon` to enable accounts. |
| `AUTH_METHODS` | `google` | Sign-in methods to show: `google`, `email`, or `google,email`. Enable email and password in Neon Auth (with SMTP) before listing `email`. |
| `NEON_AUTH_BASE_URL` | none | Neon Auth URL (https). |
| `PUBLIC_URL` | request host | The address browsers use; sent upstream as the origin, and allowed for cookie-authenticated writes. |
| `TRUST_PROXY` | off | Trust `X-Forwarded-*` headers. |
| `OWNED_ROOM_DAYS` | none | Optional: end a kept room this many days after its last use. Unset, kept rooms stay until the host lets them go. |
| `MAX_KEPT_ROOMS` | 50 | Rooms one account can keep at once. |
| `WARDROBE_SAVE_MS` | 60000 | How often signed-in guests' unlocks are saved to their account. |

## Safety notes

- Writes that use the session cookie (claim, reclaim, remote room actions) refuse a foreign `Origin`.
- Remote actions are authorized against the kept room's owner on the server. The host key stays on the playback browser; pause/resume is delivered to that browser over its authenticated live room stream.
- Claiming also needs the room's host key, so a stranger signed in somewhere cannot take a room.
- A room has at most one owner; another account gets 409 (claim) or 404 (reclaim).
- If the auth provider is down, hosts are simply treated as signed out; rooms keep working.
