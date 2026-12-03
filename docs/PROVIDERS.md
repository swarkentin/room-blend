# Music sources (providers)

Room Blend separates two jobs:

1. **Matching** (server): guests' genres in, a fair queue of songs out. It only ever sees song titles, artists and genres. It never sees credentials, files, audio or Spotify tokens.
2. **Playing** (host's browser): the host's tab talks directly to their music service, finds each queued song and plays it.

A host picks one source per room. The service does not stream audio and holds no streaming accounts, which keeps it free to run and inside each service's terms.

## What exists

| Source | Catalogue the room plays from | Who sets it up | Notes |
|---|---|---|---|
| Spotify | Songs Spotify files under each genre in the room (genre search), plus the built-in list only where that comes back thin | Host (own free Spotify app, or a shared one) | Premium needed. Songs are found by title and artist with a precise search, then a looser one; a result is accepted only if most of the title and part of the artist match, and covers, live and karaoke versions are rejected (`public/match.js`). |
| My music files | The host's own folder | Nobody | Tags read in the browser. mp3, m4a, flac, ogg, opus, wav. Needs a genre tag per song, or the host assigns a genre to untagged ones. In Chrome, Edge and Opera the folder is chosen through the File System Access API and remembered, so after a reload "Reopen" brings it back in one click (see below). Other browsers use a plain folder input and re-pick the folder after a reload. |
| Navidrome / Subsonic | The host's whole server library | Host (server URL + login) | Works with Navidrome, Gonic, Airsonic-Advanced, Funkwhale and any Subsonic-compatible server. The server must allow requests from the page (CORS), and an https page cannot call a plain-http server unless it runs on the same computer. |
| YouTube | A playlist per genre in the room, read and filtered; the built-in list only where that comes back thin | Host: nothing (songs with a known video), or a free Google API key (any song) | No Premium and no files. Plays in YouTube's embedded player, which must stay visible. Free YouTube may play ads. Playlist searches cost 100 of the free 10,000 daily units; a second search for a genre is made only if the first pool has fewer than 12 usable songs. Requests are serialized and paced. Results and the daily quota pause are stored in the host browser. Some videos block embedding and are skipped. The key stays in the host's browser. |
| Spotify: my songs | The host's saved songs, genres from their artists | Host (own Spotify app, Premium) | Re-read every 30 minutes and on Sync now. Songs with no artist genre are left out. |

The open-source equivalent of Spotify's catalogue is **Navidrome** (a self-hosted music server, Subsonic API). Jellyfin also serves music and could be added the same way.

## Two kinds of source

- **curated** (Spotify, YouTube): the room's songs come from the service, by genre. The built-in list is the fallback, not the source.
  - The server tells the host page which genres in the room it has no songs for yet (`wantGenres`). For each, the provider's `extras(genre, partners)` returns `[{title, artist, id, genres}]`: songs the service itself returned, the service's own id (a Spotify uri or a YouTube video id), and the tags the search implies. `partners` are the genres the other guests picked.
  - `Pools` (`public/pools.js`) says what to search: each genre's own name, then a few real compound names that include it ("blues rock" is tagged blues and rock, so a blues fan and a rock fan share it), preferring compounds that include another guest's genre. YouTube stops after the first pool provides at least 12 usable songs. `GenreMap.classifyAll` turns a compound name into tags.
  - The host page posts the result (`POST /host/extras` with `pool: true`). The room then plays from those songs and plays each by its id, so nothing is looked up or matched. Built-in songs are added only for a genre the host asked about that came back with fewer than 12 songs, and always for holidays. If a search returns nothing at all the room stays on the built-in list.
  - YouTube **without a key** (`public/youtube.js`): the embedded player needs no key to play a video by its id, so the host can start at once. The host page tells the room `POST /host/known-only`, and the room then chooses only songs whose video is known (a found id, `nid`, or a pasted playlist's `yt`), cycling them rather than going quiet. Songs come from `GET /api/catalog/known` (lookups at least `CATALOG_QUORUM` rooms confirmed, named and tagged from the play log or the artist cache; needs a database) and from YouTube playlists the host pastes under House playlist: the player lists the playlist's first 200 videos, `GET /host/youtube-titles` names them through YouTube's oEmbed (no key, host only, cached), and titles are read as "Artist - Song" or from a "- Topic" channel. Guest requests still need a search, so without a key they are skipped unless their video is known. Adding a key turns the restriction off.
  - Spotify: `genre:"..."` track searches, 10 results per page (the dev-mode maximum), three pages per name, with `market=from_token`. YouTube: one playlist search per query, then the playlist's videos (1 unit per 50) and their details (1 unit per 50), keeping embeddable, public songs between 1 and 10 minutes that are not live, remix, compilation or "full album" uploads. Searches are serialized and spaced two seconds apart across tabs where the browser supports Web Locks; a brief 429 gets one retry, but a long Retry-After or repeated rate limits pauses new lookups until midnight Pacific time. Playlist results are cached in the host browser for a week and survive same-origin Render redeploys, but are not shared across browsers/devices. A daily quota pause is remembered in browser storage; cached songs remain usable, and songs that need a new lookup are skipped so playback continues.
  - A song that is on the built-in list but not from the service is found by title and artist (`public/match.js`), as before.
- **library** (files, Subsonic, Jellyfin): the provider sends the host's catalogue to the server (`POST /api/rooms/:code/host/library`, up to 20,000 songs of `{id, title, artist, genres[]}` with canonical genres). The room then plays only from that catalogue and every song is playable. Ids are the service's own; the server prefixes them with `L`, and the client strips that before calling `play`.

## Adding a source

Create `public/<name>.js`, register it, and add a script tag in `public/index.html` before `app.js`:

    window.Providers.register({
      id: 'jellyfin', name: 'Jellyfin', blurb: 'Your Jellyfin server.',
      kind: 'library',                      // or 'curated'
      render(ctx) { /* DOM node: setup form, progress, status */ },
      ready()     { /* true when it can play right now */ },
      play(track) { /* track.nativeId, title, artist -> Promise<true | false | null> (null = unplayable, skip it) */ },
      pause() {}, resume() {}, stop() {},
      activate(ctx) { /* library only: re-send the catalogue after the host switches back */ },
      // curated only: canExtras(), extras(genre) -> [{title, artist}]
    });

`ctx` offers `uploadLibrary(provider, label, tracks)`, `clearLibrary()`, `rerender()`, `ended()` (call when a song finishes), `changed()` (call after the source becomes ready), `st()` (latest room state), `genres` (the 56 canonical genres). Use `GenreMap.fromTag(text)` to turn free-form genre text into canonical genres, and `Providers.makeAudio()` for a ready-made audio element that survives browser autoplay rules.

## Choosing a folder for "My music files"

Audio never leaves the host's computer, so there is nothing to upload and nothing for the server to store or scan. There are two ways to choose the folder, and the panel offers whichever the browser supports:

- **File System Access API** (Chrome, Edge, Opera; `showDirectoryPicker`). The browser asks to let the site "view" the folder. Room Blend walks it, reads each song's tags, and plays a song by reading its file from the folder handle when its turn comes. The handle is stored in this browser's IndexedDB (`rb-local`), so after a reload the panel offers **Reopen "<folder>"**. A saved handle keeps the folder but not the permission, so the browser may ask again; the reopen click is the gesture it needs. **Forget this folder** deletes the saved handle. Chrome refuses some broad folders (Documents, Downloads, the home folder); the panel says so and points to the older picker. If storage is blocked (a private window), the folder just is not remembered.
- **Folder input** (`<input webkitdirectory>`, every browser, also offered as "older folder picker" where the API exists). Some browsers word this prompt as "upload this folder". That is the browser's standard text: the files are only read here. It cannot remember the folder, and iOS Safari has no folder choice at all, only "or choose files".

Songs get the same ids either way (from the folder-relative path and file size), and a file that has moved or been deleted since the scan is skipped when its turn comes. A browser cannot watch a folder, so changes on disk are picked up by choosing or reopening the folder again.

## Artists and songs guests name

A guest's named artists and songs are matched by plain text (`normKey`, `artistKeys`, `songKey` in `lib/engine.js`), so the same song found through Spotify, YouTube or a file lines up, and "Mark Ronson feat. Bruno Mars" answers to both names. The engine gives a named song a fit of 1.0 for that guest. In rotation it also adds 0.12 for a named song (0.06 for a named artist) to that guest's turn; in a blend it adds a nudge of at most 0.06, and only for songs the room would nearly accept (`U >= tau - 0.1`).

Guests who join without genre picks can optionally enable MusicBrainz artist-tag lookup. It searches exact artist names (including exact aliases), maps positive community tags to Room Blend's genres, and keeps the existing room-catalog guess as a fallback. At most five artist names are looked up; requests are rate-limited and cached in memory. The option is off by default; enabling it sends up to five names from the guest's artist picks and song credits to MusicBrainz. Genre picks always take precedence. MusicBrainz identifies tags as supplementary data under CC BY-NC-SA 3.0; review its [data license](https://musicbrainz.org/doc/MusicBrainz_Database) before commercial deployment.

The artist, song and album search that guests and hosts type into (`GET /api/rooms/:code/search`) asks the room's own songs first, then one outside service through the server: [Deezer](https://developers.deezer.com/api)'s public API by default (`lib/deezer.js`: no key, results ranked by popularity, about 50 requests per 5 seconds per server, kept under 35), and MusicBrainz when Deezer fails or `SEARCH_PROVIDER=musicbrainz` is set (one request a second, so it is the fallback). Only the typed text is sent, from the server, never with anything about the guest. Answers are kept in memory, and a search the guest abandons by typing more is cancelled before it is sent. Album ids from Deezer look like `dz:302127`. MusicBrainz remains the source for genres and release years. `MUSICBRAINZ_SEARCH_DISABLED=1` turns off both outside services (offline and test use).

When a named artist is not in the room's songs, the room lists them in `wantArtists` (at most 3 at a time, with the naming guest's first genre) and the host page calls the provider's optional `artistTracks(name, genre)`. Spotify searches `artist:"<name>"` (two pages of 10); YouTube reads one playlist for "<name> greatest hits" (about 100 quota units, cached for a week). The result is posted to `/host/extras` with `artist`, and the room keeps only songs whose credit includes that artist. Each artist is asked about once per music source. Library sources never ask.

## Privacy

Sent to the room's server: song titles, artists and genre tags (library sources), guests' picked genres. If a guest opts into MusicBrainz genre lookup, up to five names from their artist and song picks are also sent to MusicBrainz. Not sent: file contents, file paths, passwords, tokens. A remembered music folder is a handle stored only in the host's own browser (IndexedDB); it is never sent anywhere. Spotify and Subsonic credentials stay in the host's browser (Subsonic passwords only in the tab's session storage).

## Genres

Room Blend uses 120 genres, defined in `lib/genres.js` (data only) and turned into a similarity table by `lib/engine.js`. The picker shows them in 20 groups laid out the way the big music apps do it: Pop, Rock, Metal, Punk & emo, Alternative & indie, Hip hop & rap, R&B & soul, Jazz & blues, Country, Folk & acoustic, Electronic, Chill, Latin, Reggae & Caribbean, Asian pop, World, Gospel & Christian, Classical & soundtrack, Kids and Holiday. Three shortcut groups sit around them: **Moods** (focus, party, workout, dinner, sleep, road trip, feel good, romance, family), **Eras** (50s to 2020s) and **More styles** (phonk, djent, grime, indie rock, garage rock, yacht rock, classic and modern R&B, K-indie, salsa & bachata, opera).

A genre is split out of its parent only when the people who pick it would be unhappy with the parent's songs: metal has thrash, nu metal, metalcore, extreme and symphonic metal; country has classic country, country pop and bluegrass; Latin has Latin pop, salsa, bachata, cumbia, regional Mexican, tango, flamenco and rock en español. Styles that would not change what plays are search words or shortcuts instead.

**How close two genres are.** Three things decide it:
- **Links** (`EDGES`): hand-written closeness from 0 to 1, taken as written. 0.4 means "a fan of one will put up with the other", 0.6 "happy to hear it", 0.8 "nearly the same thing". (Links written before December 2026 were converted once from the old scale, where the engine shrank every link.)
- **Sound profiles** (`TRAITS`): energy, how electronic, decade and danceability, 0 to 9 each. Two genres joined only through others (thrash metal → metal → hard rock) count as related only as far as the path's strength times how alike they sound, and only from 0.3 up. This keeps everything from looking "a bit related" through pop or rock.
- **Scenes** (`REGIONS`): genres from different music cultures that are joined only through others count for a quarter less, so country pop and J-pop do not meet through pop.

Bridge genres are what make blending work: blues rock is close to both rock and blues, country rap to both hip hop and country, indie folk to both indie and folk, symphonic metal to metal and (a little) classical. A room of a rock fan and a blues fan plays blues rock, classic rock and southern rock; a room with no bridge (metal + jazz, k-pop + classic rock) takes even turns. A room blends only when a song's room score (60% the least happy guest, 40% the average) reaches the host's threshold, 0.65 by default.

- **Holiday genres (Christmas, Halloween).** These are seasonal, so they work differently. A song tagged with a holiday plays only while someone in the room has picked that holiday, so nobody hears Christmas songs in July. Everyone else in the room is still served by the song's style tags: a Christmas fan and a pop fan share Christmas pop, a Christmas fan and a metal fan start with Christmas songs that rock and then take turns. There is no "All holiday" pick, because a holiday has to be asked for by name. When the last holiday fan leaves, queued holiday songs are dropped. To add a holiday, add it to `HOLIDAYS` and the Holiday group in `lib/engine.js`, give it a few edges to its nearest styles, put songs in `lib/songs/holiday.js` (holiday tag first, then their styles) and add a rule in `public/genremap.js`.
- **Broad picks.** A guest can pick "All rock" (stored as `any:rock`) instead of, or beside, specific genres. It spreads the guest's weight evenly over the group, so they overlap with everyone in that family. A group's id defaults to its lower-cased name with dashes; a group whose name has symbols gives its own short id as a third element (`['Hip hop & rap', [...], 'rap']` is `any:rap`). Picks from earlier versions of the picker (`any:roots`, `any:jazz-and-soul`, `any:hip-hop`, and `any:hip-hop-rnb`, `any:soul-funk`, `any:country-folk` from before December 2026) are still accepted and mean what they did (`LEGACY_GROUPS`), so a guest who already joined is not broken. Other group ids kept their names but now cover the regrouped genres (`any:rock` no longer includes metal, punk or emo, which have their own groups; `any:pop` no longer includes K-pop or J-pop, now under Asian pop).
- **Eras, moods and styles** are shortcuts, not tags: each expands to a few genres (`GENRE_ALIASES`), splitting the guest's weight evenly, and never to a holiday. An era picked next to other picks is the exception: it narrows them instead of adding its own styles (`genrePicks`), so 80s + 90s + video game music means 80s and 90s video game music. It counts through the song's decade (`ERA_MATCH`, `ERA_OTHER`, `ERA_UNKNOWN`), and with YouTube the room searches "1980s video game music hits". A decade found that way is only a guess (`eraGuess`): it dates songs nothing has dated yet, never replaces a known date, and MusicBrainz replaces it. They need no songs of their own. A shortcut keeps working for guests who picked it even after its button is removed (`rap`, `korean pop`, `japanese pop` and `christian music` are no longer buttons because each is now a genre or a search word).
- **Search words.** The picker's search matches a button's name and also the words people use for it (`GENRE_SYNONYMS`): "rap" finds hip hop, "anime" finds J-pop, "film" finds soundtrack, "samba" finds Brazilian, "xmas" finds Christmas, "grime" finds UK rap, "mariachi" finds regional Mexican. Add the first word a guest would type when adding a genre.
- **Genres from other services.** `public/genremap.js` maps the names services and file taggers use onto these genres, and the first matching rule wins, so a specific style's rule sits before its parent's ("thrash" before "metal", "contemporary country" before "country"). "Djent" counts as metalcore, "progressive metal" as metal and prog rock, "dark wave" and "goth" as post-punk, "desi hip hop" as Bollywood and hip hop, "japanese city pop" and "anime" as J-pop (K-pop is only Korean), "mandopop" as C-pop, and samba, sertanejo, MPB and baile funk as Brazilian. A compound search such as "blues rock" is its own genre now, so songs found that way are tagged with it and with the genres its words name ("blues rock, blues, rock").
- **Adding a genre:** add it to a group in `GENRE_GROUPS` (`lib/genres.js`), give it a sound profile in `TRAITS` (and a scene in `REGIONS` if it belongs to one), add links to its nearest neighbours in `EDGES`, a rule in `public/genremap.js` placed before its parent's, a search name in `public/pools.js` (`MAIN`), and songs: at least 8 in the built-in list, either whole artists moved into it (`retag` in `lib/songs/zzz-genres.js`) or well-known songs added (`bridge` there; added last, so existing ids stay stable). Never rename or remove a genre id: ids are stored in song tags, picks, playlists and play logs. Then run `node test/genremap.test.js` and `node test/blend-scenarios.test.js`; the second plays whole nights for about forty rooms and fails if a room that should blend takes turns, if a guest falls behind, or if a room with no overlap plays songs that suit nobody.
- **Bigger lists:** the built-in list is only a fallback for Spotify and YouTube hosts. Library hosts (files, Navidrome) bring their own catalogue of up to 20,000 songs.

## Staying in sync

| Source | When the song list refreshes |
|---|---|
| Navidrome / Subsonic | Every time the host connects, then every 15 minutes while the room is open, and on **Sync now** |
| Spotify: my songs | When the host starts, then every 30 minutes, and on **Sync now** |
| Your own files | When the host picks or reopens the folder (a browser cannot watch a folder, so choose or reopen it again to rescan) |
| Built-in list | Fixed; it ships with the app |

A refresh swaps in the new list but keeps the song that is playing and the songs already lined up, so nothing stops mid-song. It sends the whole list again (titles, artists, genres only), capped at 20,000 songs.
