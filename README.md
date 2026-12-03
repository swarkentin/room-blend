# Room Blend

A Modern jukebox that blends music discovery and sharing with a group or solo.

In a shared space, one person's playlist usually wins and everyone else tunes out. With Room Blend, each person picks a few genres on their phone and the room plays songs from what they have in common. When there's no overlap, it takes fair turns so everyone gets heard.

Room Blend only decides what plays next. The host's own music service plays the songs, so there are no streaming accounts to manage. Everything is run in the host's browser.

## How it works

1. The host starts a room and says where their music is: Spotify, a folder of files, a Navidrome server, or YouTube.
2. No login - guests scan a QR code and pick genres and artists for their tastes.
3. Songs come from a shared genre mashup of all guests selections.
4. The queue automatically adjusts as people come and go.

![Guests send their genres to Room Blend, which sends a queue to the host's browser, which plays the songs from the host's own music](docs/images/architecture.svg)

Guests can also join from a short link, from the "Playing near you" list on the same Wi-Fi, or by typing the 5-letter room code. Once in, they can name artists and songs they like, or request a song for the host to play.

### TV avatars

On the TV / cast view every listener is a pixel-art character standing along the bottom of the screen. Their pose and face show how the **whole night** has gone for them, not the song playing this second. Nobody can hover on a TV, so each guest's stats card (mood, tags, overall happiness, their graph) pops up on its own, one guest at a time, in turn.

Guests dress their character on their phone (**Your character on the TV**). Everyone starts with every skin tone, 14 hairstyles and everyday clothes. More unlocks the longer they stay: at 10, 30 and 60 minutes and 2 hours, plus a duel medal and champion belt for winning duels, and a microphone and band tee when one of their requests plays. The TV shows an **Unlocked** badge over their head when they earn something. Characters who are loving the night, or whose request is playing, dance: **Mix it up** (the default) picks a move to suit each song (a sway for chill songs, a headbang or air guitar for rock, the robot or a disco point for club tracks) from the moves they have unlocked, and guests can pick one signature move instead in the **Dance** tab. Bounce, sway and twist come first; the disco point, wave, robot, moonwalk, spin and star jump unlock with time, the headbang with a duel win, and air guitar when a request plays. Signed-in guests keep their unlocks in every room, on any device (see [docs/ACCOUNTS.md](docs/ACCOUNTS.md)).

The TV background changes with every song: one of a dozen animated scenes, coloured from the album art or the genres. Songs without artwork get a generated sleeve. Holiday songs dress the screen for the season: snowfall, strings of lights and a tree of lights in Christmas colours, or a moon with bats, floating jack-o'-lanterns and a spider's web for Halloween.

### The host screen

The host page keeps **Now playing** (and the YouTube video, when YouTube is the source) in a column on the left that never moves. Everything else is in four tabs beside it: **Up next** (jukebox requests and the queue), **Music** (house music, playlists and the music source), **Guests** (who is in the room, adding someone by hand, blocked songs and artists) and **Settings** (sharing, the night in review, tuning, duels, fairness, the room log and session notes). Changes in the Music tab save as you make them.

### House music

A room can play before anyone has joined. In the **Music** tab, choose what the room plays:

- **Guests' picks only**: no house music; the room plays only what guests pick.
- **Play a playlist**: the room plays its playlist, and guests' tastes decide the order (songs a guest names are added). Switch on **Also play similar songs** to add songs in the genres found in the playlist; turn off any genre you don't want. Playlist songs come round again once half the list has played.
- **Play a style**: up to four genres, moods or eras and up to six artists. It steps aside when a guest joins and comes back when the room empties, or keeps playing as one more listener.

A sentence at the top always says what is playing and why. The house is never shown as a person and is not counted as a listener.

Signed-in hosts keep a library of playlists in their account and choose which one plays in each room (**Play in this room**). Without an account, a room keeps one playlist.

### Duels

Guests who both have a song waiting can duel for its place in line. On the TV / cast view their avatars walk to the middle of the floor, with a name tag and health bar over each head, and play a few quick rounds of Strike, Feint and Guard (Strike beats Feint, Feint beats Guard, Guard beats Strike) picked secretly on their phones. Now and then a Chaos Card changes the rules for a round. The winner's request moves up 2 to 4 places; the loser's never drops. After a knockout or a win on points the TV calls **Finish them!**: the winner has a few seconds to punch in one of two arrow combos on their phone (shown on the TV too, so the room can shout them) for a cartoon finisher. **Mic Drop** flattens the loser under a giant microphone, **Bass Drop** blasts them off stage with a speaker stack, **Shred Storm** singes them with an air-guitar lightning bolt, and **Record Scratch** spins them away on a vinyl. It is just for show: the song has already moved, a missed combo costs nothing, and everyone bounces back when the duel clears.

To keep it fair, each guest can declare only a few challenges per window of time, nobody can be pulled into back-to-back duels, and the room runs one duel at a time. The host sets the allowance and window (or turns duels off) under **Duels** in the host console, and can call off a duel in progress.

### Sharing your room

Hosting for people on a call? Open **Share your room** on the host page. It copies an invite message or the join link in one click and gives short steps for sharing the TV / cast view, with its sound, on Discord, Zoom, Google Meet and Microsoft Teams. The music plays on the host's computer, so that is the sound to share. Each guide links to the app's official help and shows when it was last checked.

## What it looks like

<table>
  <tr>
    <td rowspan="2" align="center" valign="middle">
      <img src="docs/images/guest-phone.png" alt="A guest's phone showing the current song, how well it fits them, and what is up next" width="280"><br>
      <sub>A guest's phone</sub>
    </td>
    <td align="center">
      <img src="docs/images/host-console.png" alt="The host console showing who is in the room, the current song, how well it fits each guest, and fairness so far" width="540"><br>
      <sub>The host console: who is here, what is playing, and how fairly everyone is served</sub>
    </td>
  </tr>
  <tr>
    <td align="center">
      <img src="docs/images/big-screen.png" alt="The big-screen view showing a QR code, the room code, the current song and the next songs" width="540"><br>
      <sub>TV / cast view: scan to join, with the queue on show</sub>
    </td>
  </tr>
</table>

## Quick start (Hosting the server)

You need Node 22 or newer. There is nothing to install.

    node server.js

Open <http://127.0.0.1:3000> and press **Start a room**. To let phones on your Wi-Fi join, set `PUBLIC_URL` to your machine's address. [docs/SETUP.md](docs/SETUP.md) walks through it.

With Docker:

    docker build -t room-blend . && docker run -p 8080:8080 -v rb-data:/data room-blend

## Music sources

The host picks one per room. Guests never need any of these.

| Source | What you need |
|---|---|
| Spotify | Needs Premium |
| My music files | A folder of songs on your computer. Files stay in your browser |
| YouTube | A free Google API key. Subject to API Rate Limits set by Google |
| Navidrome / Subsonic | Your own music server |

Each host creates their own Spotify app because Spotify limits development-mode apps to five users and grants wider access only to established products. If you have extended access, set `SPOTIFY_CLIENT_ID` and hosts can use your app instead.

Details on each source, how matching works, and how to add a new one are in [docs/PROVIDERS.md](docs/PROVIDERS.md).

## Documentation

- [docs/SETUP.md](docs/SETUP.md): running it, letting phones join, connecting music, running several rooms, going online, and the [settings reference](docs/SETUP.md#settings-reference)
- [docs/ROADMAP.md](docs/ROADMAP.md): what comes next and why
- [docs/DATABASE.md](docs/DATABASE.md): optional Postgres (Neon free tier) for room persistence and a shared YouTube catalogue
- [docs/PROVIDERS.md](docs/PROVIDERS.md): [how music sources work](docs/PROVIDERS.md#two-kinds-of-source), [adding one](docs/PROVIDERS.md#adding-a-source), and [genres](docs/PROVIDERS.md#genres)

## Free ways to run it

- **Your laptop plus a Cloudflare Tunnel.** Run `node server.js`, then `cloudflared tunnel --url http://localhost:3000`, and set `PUBLIC_URL` to the tunnel address. Good for trying it with friends tonight.
- **Render free web service.** `render.yaml` is included. The service sleeps when idle. Add a free [Neon Postgres](docs/DATABASE.md) and rooms, their checkpoints and shared YouTube song lookups and video quality live on the server side; without it, the host's browser keeps a snapshot and restores the room when the service wakes.
- **Oracle Cloud Always Free VM.** Always on, but you manage a small Linux server.
- **Fly.io.** `fly.toml` is included. It asks for a card and costs a few dollars a month.

It needs a long-running server, so serverless platforms like Vercel and Netlify won't work. More in [docs/SETUP.md](docs/SETUP.md#5-when-you-want-it-outside-your-home).

## Privacy

The server only sees song titles, artists and genres. With a database, it also keeps rooms (guest data inside an encrypted checkpoint) and a shared catalogue of song-to-video lookups and playback results; see [docs/DATABASE.md](docs/DATABASE.md#how-it-behaves). Audio, files and music-service logins stay in the host's browser. Logs don't contain names, picks, room codes or IP addresses.

## Status

Room Blend works end to end: host console, guest page, live queue, big-screen view and the music sources above. Expect rough edges. If something breaks, please open an issue. Even better, fix the issue.

Spotify is for private listening, so use Room Blend at home or with friends, not in a business.

## License

Apache License 2.0. See [LICENSE](LICENSE).

## Development

    npm test                # engine, tag reader (needs ffmpeg), API, type check
    npm run test:browser    # end-to-end tests. Needs Playwright, ffmpeg and Python OpenCV

Test files run side by side, one process each (`scripts/run-tests.js`); every `test/*.test.js` is picked up by name
(`e2e*` files are browser tests). Useful options:

    npm run test:browser -- e2e-join e2e-fight   # only files whose names contain these
    npm test -- --jobs 1                         # one file at a time
    node test/e2e-join.test.js                   # any file still runs on its own

Browser tests take their ports from `test/helpers/ports.js` so they never collide when run together.

Where things live:

    server.js           HTTP, live updates, limits, room recovery
    lib/                engine.js (blending and turns), room.js (room state), built-in song list
    public/             the UI and the music source modules
    docs/               setup and provider guides
    test/               engine, API and browser tests
