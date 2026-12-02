'use strict';
// The genre map: which genres exist, how the picker groups them, the words people use for them, and how close they sit.
// This file is data only. lib/engine.js turns it into the similarity table the blend uses.
//
// Rules for changing it (test/genremap.test.js and test/blend-scenarios.test.js check them):
// - A genre id, once shipped, is never renamed or removed. Ids are stored in song tags, guests' picks, playlists and play logs.
// - Add a genre only when people who pick it would be unhappy with its parent's songs ("metal" fans and "metalcore" fans).
//   A style that would not change what plays is a synonym (GENRE_SYNONYMS) or a shortcut (GENRE_ALIASES) instead.
// - A new genre needs a group, a sound profile in TRAITS, a few links in EDGES, a rule in public/genremap.js,
//   a search name in public/pools.js, and enough catalogue songs (lib/songs/zzz-genres.js).

// Picker groups: [name, genres, id?]. "All <group>" is stored as `any:<id>`; the id defaults to the lower-cased name with dashes.
const GENRE_GROUPS = [
  ['Pop', ['pop', 'dance pop', 'synth pop', 'indie pop', 'adult contemporary', 'french pop', 'hyperpop']],
  ['Rock', ['rock', 'classic rock', 'hard rock', 'soft rock', 'southern rock', 'blues rock', 'prog rock', 'psychedelic rock', 'rock and roll', 'grunge', 'britpop']],
  ['Metal', ['metal', 'thrash metal', 'nu metal', 'metalcore', 'extreme metal', 'symphonic metal']],
  ['Punk & emo', ['punk', 'pop punk', 'emo', 'post-punk'], 'punk-emo'],
  ['Alternative & indie', ['alternative', 'indie', 'new wave', 'shoegaze', 'post-rock'], 'alternative-indie'],
  ['Hip hop & rap', ['hip hop', 'trap', 'drill', 'old school hip hop', 'jazz rap', 'uk rap', 'country rap'], 'rap'],
  ['R&B & soul', ['r&b', 'neo soul', 'soul', 'funk', 'disco', 'doo-wop'], 'rnb-soul'],
  ['Jazz & blues', ['jazz', 'vocal jazz', 'bebop', 'smooth jazz', 'jazz fusion', 'latin jazz', 'swing', 'blues'], 'jazz-blues'],
  ['Country', ['country', 'classic country', 'country pop', 'bluegrass', 'americana']],
  ['Folk & acoustic', ['folk', 'indie folk', 'celtic', 'singer-songwriter'], 'folk'],
  ['Electronic', ['electronic', 'house', 'deep house', 'tech house', 'techno', 'trance', 'edm', 'dubstep', 'drum and bass', 'uk garage', 'hardstyle', 'future bass', 'idm', 'industrial', 'synthwave']],
  ['Chill', ['ambient', 'new age', 'downtempo', 'chillout', 'lo-fi', 'trip hop', 'chillwave', 'easy listening']],
  ['Latin', ['latin', 'latin pop', 'reggaeton', 'salsa', 'bachata', 'cumbia', 'regional mexican', 'tango', 'flamenco', 'rock en español', 'brazilian', 'bossa nova']],
  ['Reggae & Caribbean', ['reggae', 'ska', 'dancehall', 'soca'], 'reggae-caribbean'],
  ['Asian pop', ['k-pop', 'j-pop', 'c-pop', 'bollywood'], 'asian-pop'],
  ['World', ['afrobeats', 'amapiano', 'afro house', 'middle eastern', 'indigenous']],
  ['Gospel & Christian', ['gospel', 'christian'], 'faith'],
  ['Classical & soundtrack', ['classical', 'soundtrack', 'musicals', 'video game music'], 'classical'],
  ['Kids', ["children's music"]],
  ['Holiday', ['christmas', 'halloween']],
];
// Broad picks that earlier versions of the picker offered. Guests may still hold one, so each keeps meaning what it meant.
// A current group with the same id wins (its "All ..." button means the group as it is now).
const LEGACY_GROUPS = {
  'any:roots': ['blues', 'country', 'folk', 'americana', 'singer-songwriter'],
  'any:jazz-and-soul': ['jazz', 'swing', 'bossa nova', 'soul', 'r&b', 'funk', 'disco', 'gospel', 'neo soul'],
  'any:hip-hop': ['hip hop', 'trap'],
  // groups that were split when the genre list grew past 62 (December 2026)
  'any:hip-hop-rnb': ['hip hop', 'trap', 'r&b', 'neo soul'],
  'any:soul-funk': ['soul', 'funk', 'disco', 'gospel'],
  'any:country-folk': ['country', 'americana', 'folk', 'singer-songwriter'],
};
// Holiday genres are seasonal: a song tagged with one plays only when someone in the room picked that holiday.
const HOLIDAYS = ['christmas', 'halloween'];

// Friendly shortcuts for concepts that span several genres. They are picks, not song tags.
const GENRE_ALIASES = {
  // eras (songs with a known release year are matched by their real decade as well; see ERAS in engine.js)
  '50s': ['rock and roll', 'doo-wop', 'swing', 'vocal jazz', 'classic country', 'blues'],
  '60s': ['classic rock', 'soul', 'psychedelic rock', 'folk', 'doo-wop', 'bossa nova'],
  '70s': ['classic rock', 'disco', 'funk', 'soul', 'soft rock', 'prog rock'],
  '80s': ['new wave', 'synth pop', 'hard rock', 'dance pop', 'post-punk', 'old school hip hop'],
  '90s': ['alternative', 'grunge', 'old school hip hop', 'r&b', 'britpop', 'dance pop'],
  '00s': ['pop punk', 'hip hop', 'pop', 'r&b', 'nu metal', 'emo'],
  '2010s': ['indie', 'pop', 'trap', 'edm', 'indie folk', 'future bass'],
  '2020s': ['pop', 'trap', 'r&b', 'afrobeats', 'hyperpop', 'country pop'],
  // moods: what the music is for, spread over the genres that usually serve it (never a holiday)
  focus: ['ambient', 'lo-fi', 'classical', 'post-rock', 'downtempo', 'video game music'],
  party: ['dance pop', 'house', 'edm', 'hip hop', 'reggaeton', 'disco'],
  workout: ['edm', 'trap', 'hard rock', 'metalcore', 'drum and bass', 'hardstyle'],
  dinner: ['vocal jazz', 'bossa nova', 'soul', 'smooth jazz', 'chillout', 'singer-songwriter'],
  sleep: ['ambient', 'new age', 'classical', 'downtempo', 'lo-fi'],
  'road trip': ['classic rock', 'southern rock', 'country', 'indie', 'pop', 'americana'],
  'feel good': ['pop', 'funk', 'disco', 'soul', 'dance pop', 'reggae'],
  romance: ['r&b', 'neo soul', 'soul', 'vocal jazz', 'bachata', 'bossa nova'],
  family: ["children's music", 'musicals', 'pop', 'soundtrack'],
  // styles that sit across or inside our genres
  phonk: ['trap', 'drill'],
  djent: ['metalcore', 'extreme metal'],
  grime: ['uk rap'],
  opera: ['classical'],
  'salsa & bachata': ['salsa', 'bachata'],
  'indie rock': ['indie', 'alternative', 'rock'],
  'classic r&b': ['r&b', 'soul'],
  'modern r&b': ['r&b', 'neo soul'],
  'yacht rock': ['soft rock', 'smooth jazz'],
  'garage rock': ['rock', 'blues rock', 'punk'],
  'k-indie': ['k-pop', 'indie pop'],
  // older picks, no longer offered as buttons (each is now a genre or a search word) but still understood
  rap: ['hip hop'],
  'korean pop': ['k-pop'],
  'japanese pop': ['j-pop'],
  'christian music': ['christian', 'gospel'],
};
const GENRE_ALIAS_GROUPS = [
  ['Moods', ['focus', 'party', 'workout', 'dinner', 'sleep', 'road trip', 'feel good', 'romance', 'family']],
  ['Eras', ['50s', '60s', '70s', '80s', '90s', '00s', '2010s', '2020s']],
  ['More styles', ['phonk', 'djent', 'grime', 'indie rock', 'garage rock', 'yacht rock', 'classic r&b', 'modern r&b', 'k-indie', 'salsa & bachata', 'opera']],
];
// Other words people type when they look for a genre. The picker's search matches these as well as the button's name.
const GENRE_SYNONYMS = {
  'hip hop': 'rap', 'r&b': 'rnb rhythm and blues', 'k-pop': 'korean pop', 'j-pop': 'japanese pop anime city pop jpop',
  rock: 'rock and roll', metal: 'heavy metal', punk: 'hardcore', emo: 'screamo',
  grunge: 'seattle', alternative: 'alt rock', indie: 'indie rock', 'post-rock': 'math rock instrumental',
  folk: 'acoustic', country: 'nashville', americana: 'alt country roots',
  'singer-songwriter': 'acoustic troubadour', jazz: 'standards cool jazz', gospel: 'spiritual choir',
  electronic: 'electronica synth', house: 'garage', edm: 'dance electro festival big room', dubstep: 'bass riddim',
  'drum and bass': 'dnb jungle', ambient: 'drone', 'lo-fi': 'lofi chillhop study beats',
  chillout: 'chill lounge', latin: 'latino merengue', reggaeton: 'urbano latin trap perreo',
  brazilian: 'brasil mpb samba sertanejo forro pagode baile funk', bollywood: 'indian hindi punjabi bhangra desi',
  afrobeats: 'afropop afro african naija highlife', classical: 'orchestra symphony baroque piano opera',
  soundtrack: 'film movie score ost', swing: 'big band', disco: 'nu-disco boogie',
  christmas: 'xmas holiday', halloween: 'spooky',
  // genres added in December 2026
  'soft rock': 'yacht rock mellow', 'southern rock': 'southern', 'blues rock': 'garage blues', 'prog rock': 'progressive art rock',
  'psychedelic rock': 'psych acid rock', 'rock and roll': 'rockabilly 50s oldies', britpop: 'britrock madchester',
  'thrash metal': 'thrash speed metal groove metal', 'nu metal': 'nu-metal rap metal alternative metal', metalcore: 'post-hardcore deathcore djent',
  'extreme metal': 'death metal black metal doom', 'symphonic metal': 'gothic metal power metal',
  'post-punk': 'goth gothic rock darkwave coldwave', drill: 'uk drill chicago drill ny drill',
  'old school hip hop': 'boom bap golden age 90s rap', 'jazz rap': 'conscious rap alternative hip hop', 'uk rap': 'grime british rap',
  'country rap': 'hick hop country trap', 'doo-wop': 'oldies vocal group', 'classic country': 'outlaw honky tonk old country',
  'country pop': 'modern country new country', bluegrass: 'banjo old time', 'indie folk': 'folk pop stomp and holler',
  celtic: 'irish scottish celtic punk sea shanty', 'vocal jazz': 'crooner jazz singers standards', bebop: 'bop hard bop',
  'smooth jazz': 'quiet storm', 'jazz fusion': 'fusion jazz funk', 'latin jazz': 'afro-cuban jazz mambo',
  'deep house': 'soulful house', 'tech house': 'minimal', trance: 'progressive trance psytrance', 'uk garage': 'ukg 2-step speed garage',
  hardstyle: 'hardcore gabber hard dance', 'future bass': 'melodic bass', industrial: 'ebm industrial rock', 'new age': 'meditation spa relaxing',
  'easy listening': 'lounge exotica muzak', 'indie pop': 'bedroom pop dream pop', 'adult contemporary': 'soft pop ballads',
  'french pop': 'chanson francaise variete', 'latin pop': 'pop latino', salsa: 'mambo son cubano timba', bachata: 'merengue',
  cumbia: 'vallenato tropical', 'regional mexican': 'mariachi banda norteno corridos ranchera', tango: 'argentine milonga',
  flamenco: 'rumba spanish guitar', 'rock en español': 'rock en espanol latin rock', soca: 'calypso carnival zouk',
  'c-pop': 'mandopop cantopop chinese pop', 'afro house': 'afro tech', 'middle eastern': 'arabic turkish persian rai',
  indigenous: 'powwow electric powwow native first nations inuit throat singing', christian: 'worship ccm praise',
  musicals: 'broadway show tunes musical theatre', 'video game music': 'game soundtrack vgm chiptune',
  "children's music": 'kids nursery family',
};

// A rough sound profile per genre, each from 0 to 9 except the decade:
//   [energy, electronic (0 acoustic .. 9 all machines), decade of its heyday (197 = 1970s), danceability]
// Used to keep links through other genres honest: two genres joined only through a third (metal → hard rock → classic rock → pop)
// count as related only if they also sound alike. Hand-written links in EDGES are taken as written.
const TRAITS = {
  pop: [6, 4, 200, 7], 'dance pop': [8, 6, 200, 9], 'synth pop': [6, 8, 198, 7], 'indie pop': [5, 4, 201, 5], 'adult contemporary': [4, 2, 199, 3],
  'french pop': [4, 4, 198, 5], hyperpop: [9, 9, 202, 7],
  rock: [7, 1, 199, 4], 'classic rock': [6, 1, 197, 4], 'hard rock': [8, 1, 198, 4], 'soft rock': [4, 1, 197, 3], 'southern rock': [6, 0, 197, 4],
  'blues rock': [6, 0, 197, 4], 'prog rock': [6, 2, 197, 2], 'psychedelic rock': [6, 1, 196, 4], 'rock and roll': [7, 0, 195, 7], grunge: [8, 0, 199, 3], britpop: [6, 1, 199, 4],
  metal: [9, 1, 198, 3], 'thrash metal': [9, 0, 198, 3], 'nu metal': [9, 3, 200, 4], metalcore: [9, 1, 201, 3], 'extreme metal': [9, 1, 199, 2], 'symphonic metal': [8, 3, 200, 2],
  punk: [9, 0, 197, 5], 'pop punk': [8, 1, 200, 5], emo: [7, 1, 200, 4], 'post-punk': [6, 2, 198, 5],
  alternative: [6, 2, 199, 4], indie: [5, 2, 200, 4], 'new wave': [6, 6, 198, 6], shoegaze: [5, 3, 199, 2], 'post-rock': [5, 3, 200, 1],
  'hip hop': [6, 5, 200, 7], trap: [7, 7, 201, 7], drill: [7, 7, 202, 6], 'old school hip hop': [6, 4, 198, 7], 'jazz rap': [4, 4, 199, 6], 'uk rap': [7, 6, 201, 6], 'country rap': [6, 4, 202, 6],
  'r&b': [4, 5, 200, 7], 'neo soul': [3, 3, 200, 5], soul: [5, 1, 196, 6], funk: [7, 2, 197, 9], disco: [7, 4, 197, 9], 'doo-wop': [4, 0, 195, 5],
  jazz: [4, 0, 196, 3], 'vocal jazz': [3, 0, 195, 3], bebop: [6, 0, 195, 3], 'smooth jazz': [3, 3, 198, 4], 'jazz fusion': [6, 4, 197, 4], 'latin jazz': [6, 0, 196, 7],
  swing: [6, 0, 194, 8], blues: [4, 0, 196, 4],
  country: [5, 1, 199, 5], 'classic country': [4, 0, 196, 4], 'country pop': [6, 3, 201, 6], bluegrass: [6, 0, 195, 5], americana: [4, 0, 200, 3],
  folk: [3, 0, 197, 3], 'indie folk': [3, 0, 201, 3], celtic: [5, 0, 196, 6], 'singer-songwriter': [3, 0, 197, 2],
  electronic: [6, 9, 200, 7], house: [7, 9, 199, 9], 'deep house': [5, 9, 200, 8], 'tech house': [7, 9, 201, 9], techno: [8, 9, 199, 8], trance: [8, 9, 200, 8],
  edm: [9, 9, 201, 9], dubstep: [9, 9, 201, 6], 'drum and bass': [9, 9, 199, 7], 'uk garage': [7, 9, 200, 8], hardstyle: [9, 9, 201, 8], 'future bass': [7, 9, 201, 7],
  idm: [5, 9, 199, 3], industrial: [8, 8, 199, 5], synthwave: [6, 9, 201, 5],
  ambient: [1, 7, 199, 0], 'new age': [1, 5, 198, 0], downtempo: [3, 7, 199, 4], chillout: [2, 6, 199, 3], 'lo-fi': [2, 6, 201, 3], 'trip hop': [3, 7, 199, 4],
  chillwave: [3, 8, 201, 4], 'easy listening': [2, 2, 196, 2],
  latin: [6, 2, 199, 8], 'latin pop': [6, 4, 200, 8], reggaeton: [7, 6, 201, 9], salsa: [7, 0, 197, 9], bachata: [5, 2, 200, 8], cumbia: [6, 2, 198, 9],
  'regional mexican': [6, 0, 199, 7], tango: [5, 0, 194, 6], flamenco: [6, 0, 197, 5], 'rock en español': [7, 1, 199, 5], brazilian: [5, 2, 197, 7], 'bossa nova': [2, 0, 196, 4],
  reggae: [4, 2, 197, 6], ska: [8, 0, 198, 8], dancehall: [7, 6, 200, 9], soca: [8, 5, 200, 9],
  'k-pop': [8, 6, 201, 8], 'j-pop': [7, 5, 200, 6], 'c-pop': [5, 4, 200, 5], bollywood: [6, 4, 200, 7],
  afrobeats: [6, 5, 201, 9], amapiano: [6, 8, 202, 8], 'afro house': [6, 9, 201, 9], 'middle eastern': [6, 3, 199, 7], indigenous: [6, 4, 200, 6],
  gospel: [6, 1, 197, 5], christian: [5, 2, 201, 4],
  classical: [3, 0, 185, 1], soundtrack: [5, 3, 199, 2], musicals: [6, 1, 200, 5], 'video game music': [5, 6, 200, 3],
  "children's music": [6, 3, 200, 6], christmas: [5, 2, 197, 5], halloween: [7, 4, 198, 5],
};

// Where a genre's scene is. Genres without an entry are Anglo-American. Two genres from different scenes that are joined only
// through other genres (country pop → pop → j-pop) count for less: sounding alike on paper is not the same audience.
const REGIONS = {
  latin: 'latin', 'latin pop': 'latin', reggaeton: 'latin', salsa: 'latin', bachata: 'latin', cumbia: 'latin', 'regional mexican': 'latin',
  tango: 'latin', flamenco: 'latin', 'rock en español': 'latin', brazilian: 'latin', 'bossa nova': 'latin', 'latin jazz': 'latin',
  reggae: 'caribbean', ska: 'caribbean', dancehall: 'caribbean', soca: 'caribbean',
  'k-pop': 'east asia', 'j-pop': 'east asia', 'c-pop': 'east asia', bollywood: 'south asia',
  afrobeats: 'africa', amapiano: 'africa', 'afro house': 'africa', 'middle eastern': 'middle east', 'french pop': 'europe', celtic: 'europe',
  britpop: 'uk', 'uk rap': 'uk', 'uk garage': 'uk', drill: 'uk',
};

// Neighbouring genres and how close they feel, from 0 to 1, taken as written. 0.4 is "a fan of one will put up with the other";
// 0.6 "happy to hear it"; 0.8 "nearly the same thing". Links through other genres are worked out in engine.js.
/** @type {Array<[string, string, number]>} */
const EDGES = [
  // The links up to the December 2026 audit were written for an engine that shrank every link (a written 0.6 acted as 0.41).
  // They were converted once to the scale used below (value^1.5), so every number in this file means what it says.
  // rock family
  ['rock', 'classic rock', 0.8], ['rock', 'hard rock', 0.65], ['rock', 'alternative', 0.65], ['rock', 'grunge', 0.59], ['rock', 'indie', 0.46], ['rock', 'punk', 0.41], ['rock', 'metal', 0.35], ['rock', 'blues', 0.55], ['rock', 'pop', 0.25], ['rock', 'americana', 0.25],
  ['classic rock', 'hard rock', 0.59], ['classic rock', 'blues', 0.6], ['classic rock', 'americana', 0.35], ['classic rock', 'country', 0.25], ['classic rock', 'folk', 0.25], ['classic rock', 'singer-songwriter', 0.25],
  ['hard rock', 'metal', 0.59], ['hard rock', 'grunge', 0.46], ['hard rock', 'blues', 0.25],
  ['alternative', 'indie', 0.8], ['alternative', 'grunge', 0.59], ['alternative', 'new wave', 0.46], ['alternative', 'emo', 0.46], ['alternative', 'punk', 0.35], ['alternative', 'pop punk', 0.35],
  ['indie', 'singer-songwriter', 0.46], ['indie', 'folk', 0.35], ['indie', 'lo-fi', 0.35], ['indie', 'synth pop', 0.35], ['indie', 'emo', 0.35], ['indie', 'pop', 0.25],
  ['grunge', 'punk', 0.35], ['grunge', 'metal', 0.25],
  ['punk', 'pop punk', 0.75], ['punk', 'new wave', 0.35], ['punk', 'ska', 0.25], ['punk', 'metal', 0.25],
  ['pop punk', 'emo', 0.59], ['pop punk', 'pop', 0.25],
  ['new wave', 'synth pop', 0.59], ['new wave', 'electronic', 0.25],
  // roots
  ['blues', 'jazz', 0.35], ['blues', 'soul', 0.55], ['blues', 'r&b', 0.35], ['blues', 'country', 0.25], ['blues', 'folk', 0.25], ['blues', 'gospel', 0.25],
  ['country', 'americana', 0.8], ['country', 'folk', 0.59], ['country', 'singer-songwriter', 0.46], ['country', 'pop', 0.25],
  ['folk', 'americana', 0.75], ['folk', 'singer-songwriter', 0.75], ['americana', 'singer-songwriter', 0.46],
  // jazz and soul
  ['jazz', 'swing', 0.7], ['jazz', 'soul', 0.46], ['jazz', 'bossa nova', 0.46], ['jazz', 'funk', 0.25], ['jazz', 'lo-fi', 0.25], ['jazz', 'classical', 0.25], ['jazz', 'r&b', 0.3],
  ['bossa nova', 'latin', 0.35], ['bossa nova', 'folk', 0.25],
  ['soul', 'r&b', 0.8], ['soul', 'funk', 0.65], ['soul', 'gospel', 0.46], ['soul', 'hip hop', 0.35], ['soul', 'pop', 0.25], ['soul', 'reggae', 0.25],
  ['r&b', 'hip hop', 0.6], ['r&b', 'pop', 0.46], ['r&b', 'afrobeats', 0.35], ['r&b', 'dance pop', 0.25], ['r&b', 'trap', 0.25],
  ['funk', 'disco', 0.7], ['funk', 'hip hop', 0.25], ['funk', 'reggae', 0.25],
  ['disco', 'dance pop', 0.46], ['disco', 'house', 0.55], ['disco', 'pop', 0.35],
  // pop
  ['pop', 'dance pop', 0.8], ['pop', 'synth pop', 0.59], ['pop', 'k-pop', 0.46], ['pop', 'electronic', 0.35], ['pop', 'hip hop', 0.35], ['pop', 'latin', 0.35],
  ['dance pop', 'edm', 0.46], ['dance pop', 'k-pop', 0.46], ['dance pop', 'synth pop', 0.46], ['dance pop', 'house', 0.35], ['dance pop', 'reggaeton', 0.25],
  ['synth pop', 'electronic', 0.46],
  // electronic
  ['electronic', 'house', 0.7], ['electronic', 'edm', 0.7], ['electronic', 'techno', 0.59], ['electronic', 'drum and bass', 0.46], ['electronic', 'ambient', 0.46], ['electronic', 'lo-fi', 0.35],
  ['house', 'techno', 0.65], ['house', 'edm', 0.59], ['techno', 'edm', 0.35], ['techno', 'drum and bass', 0.25],
  ['ambient', 'lo-fi', 0.46], ['ambient', 'classical', 0.25], ['lo-fi', 'hip hop', 0.35],
  // hip hop
  ['hip hop', 'trap', 0.8], ['hip hop', 'reggae', 0.25], ['hip hop', 'afrobeats', 0.25], ['trap', 'edm', 0.25], ['trap', 'reggaeton', 0.25],
  // world
  ['reggae', 'dancehall', 0.75], ['reggae', 'ska', 0.59], ['reggae', 'latin', 0.25], ['dancehall', 'reggaeton', 0.46], ['dancehall', 'afrobeats', 0.46], ['reggaeton', 'latin', 0.75], ['afrobeats', 'pop', 0.25],
  // modern and electronic additions
  ['idm', 'electronic', 0.59], ['idm', 'ambient', 0.46], ['idm', 'downtempo', 0.46], ['idm', 'techno', 0.35], ['idm', 'drum and bass', 0.25],
  ['downtempo', 'ambient', 0.46], ['downtempo', 'chillout', 0.75], ['downtempo', 'trip hop', 0.59], ['downtempo', 'lo-fi', 0.35], ['downtempo', 'electronic', 0.35], ['downtempo', 'chillwave', 0.35],
  ['chillout', 'ambient', 0.46], ['chillout', 'lo-fi', 0.46], ['chillout', 'house', 0.25],
  ['trip hop', 'hip hop', 0.35], ['trip hop', 'electronic', 0.35], ['trip hop', 'ambient', 0.25], ['trip hop', 'alternative', 0.25], ['trip hop', 'soul', 0.25],
  ['synthwave', 'synth pop', 0.72], ['synthwave', 'electronic', 0.46], ['synthwave', 'new wave', 0.46], ['synthwave', 'chillwave', 0.35],
  ['chillwave', 'indie', 0.35], ['chillwave', 'synth pop', 0.46], ['chillwave', 'lo-fi', 0.35], ['chillwave', 'electronic', 0.35],
  ['dubstep', 'edm', 0.72], ['dubstep', 'electronic', 0.46], ['dubstep', 'drum and bass', 0.46], ['dubstep', 'trap', 0.25],
  ['hyperpop', 'pop', 0.46], ['hyperpop', 'dance pop', 0.46], ['hyperpop', 'synth pop', 0.46], ['hyperpop', 'electronic', 0.35], ['hyperpop', 'edm', 0.25], ['hyperpop', 'trap', 0.25],
  ['shoegaze', 'indie', 0.59], ['shoegaze', 'alternative', 0.59], ['shoegaze', 'post-rock', 0.46], ['shoegaze', 'ambient', 0.25], ['shoegaze', 'grunge', 0.25],
  ['post-rock', 'ambient', 0.35], ['post-rock', 'indie', 0.35], ['post-rock', 'alternative', 0.35], ['post-rock', 'electronic', 0.25],
  ['neo soul', 'soul', 0.8], ['neo soul', 'r&b', 0.8], ['neo soul', 'jazz', 0.35], ['neo soul', 'hip hop', 0.35], ['neo soul', 'funk', 0.35], ['neo soul', 'lo-fi', 0.25],
  ['amapiano', 'afrobeats', 0.59], ['amapiano', 'house', 0.46], ['amapiano', 'dancehall', 0.25],
  // soundtrack, Bollywood, J-pop and Brazilian: each sits next to the styles it is usually heard beside
  ['soundtrack', 'classical', 0.59], ['soundtrack', 'ambient', 0.25], ['soundtrack', 'post-rock', 0.25], ['soundtrack', 'synthwave', 0.25], ['soundtrack', 'pop', 0.25], ['soundtrack', 'electronic', 0.25], ['soundtrack', 'jazz', 0.25],
  ['bollywood', 'pop', 0.35], ['bollywood', 'dance pop', 0.3], ['bollywood', 'hip hop', 0.25], ['bollywood', 'r&b', 0.25], ['bollywood', 'edm', 0.25], ['bollywood', 'classical', 0.25], ['bollywood', 'afrobeats', 0.25],
  ['j-pop', 'k-pop', 0.59], ['j-pop', 'pop', 0.46], ['j-pop', 'dance pop', 0.35], ['j-pop', 'synth pop', 0.35], ['j-pop', 'indie', 0.35], ['j-pop', 'alternative', 0.35], ['j-pop', 'disco', 0.25], ['j-pop', 'funk', 0.25], ['j-pop', 'electronic', 0.25], ['j-pop', 'soundtrack', 0.25], ['j-pop', 'hyperpop', 0.25], ['j-pop', 'metal', 0.25],
  ['brazilian', 'bossa nova', 0.72], ['brazilian', 'latin', 0.46], ['brazilian', 'singer-songwriter', 0.35], ['brazilian', 'jazz', 0.25], ['brazilian', 'soul', 0.25], ['brazilian', 'folk', 0.25], ['brazilian', 'funk', 0.25], ['brazilian', 'reggae', 0.25], ['brazilian', 'pop', 0.25],
  // holidays: only a few close neighbours, because holiday songs carry their own style tags
  ['christmas', 'pop', 0.3], ['christmas', 'gospel', 0.35], ['christmas', 'swing', 0.35], ['christmas', 'jazz', 0.3], ['christmas', 'classical', 0.3], ['christmas', 'soul', 0.25], ['christmas', 'country', 0.25], ['christmas', 'folk', 0.25], ['christmas', 'classic rock', 0.25],
  ['halloween', 'metal', 0.35], ['halloween', 'hard rock', 0.3], ['halloween', 'punk', 0.25], ['halloween', 'new wave', 0.3], ['halloween', 'synthwave', 0.25], ['halloween', 'classical', 0.25], ['halloween', 'alternative', 0.25], ['halloween', 'classic rock', 0.25],
  // Added after a genre-map audit (November 2026).
  // Pairs the catalogue already crosses, with 30 or more songs tagged with both, that had no edge.
  ['classic rock', 'pop', 0.35], ['classical', 'electronic', 0.35],
  ['new wave', 'ska', 0.3], ['pop', 'swing', 0.3],
  ['dancehall', 'pop', 0.25], ['ambient', 'indie', 0.25], ['alternative', 'ska', 0.25], ['pop', 'reggae', 0.25], ['electronic', 'metal', 0.25], ['pop', 'ska', 0.25],
  ['folk', 'punk', 0.25], ['pop punk', 'ska', 0.25], ['electronic', 'hip hop', 0.25], ['metal', 'synthwave', 0.25], ['classic rock', 'gospel', 0.25],
  ['alternative', 'hip hop', 0.25], ['pop', 'singer-songwriter', 0.35], ['christmas', 'r&b', 0.25], ['classic rock', 'disco', 0.25], ['gospel', 'hip hop', 0.25],
  ['classic rock', 'funk', 0.25], ['classic rock', 'soul', 0.25], ['jazz', 'pop', 0.25], ['bossa nova', 'pop', 0.25], ['dance pop', 'soul', 0.25],
  // Genres the picker files together that had no link at all (ambient and chillwave, new wave and post-rock share 19 songs each).
  ['ambient', 'chillwave', 0.35], ['new wave', 'post-rock', 0.25], ['hard rock', 'punk', 0.25], ['hyperpop', 'k-pop', 0.25], ['lo-fi', 'trip hop', 0.25], ['swing', 'blues', 0.25],
  // Links an audit in December 2026 found missing between genres that already existed.
  ['country', 'rock', 0.4], ['funk', 'r&b', 0.5], ['blues', 'americana', 0.5],
  ['disco', 'soul', 0.6], ['gospel', 'r&b', 0.5], ['chillout', 'electronic', 0.5], ['indie', 'new wave', 0.5], ['new wave', 'rock', 0.5], ['new wave', 'pop', 0.5], ['drum and bass', 'edm', 0.55],
  ['alternative', 'synth pop', 0.45], ['dance pop', 'electronic', 0.55], ['pop', 'vocal jazz', 0.4],
  // ---- genres added in December 2026 ----
  // rock
  ['soft rock', 'classic rock', 0.7], ['soft rock', 'adult contemporary', 0.7], ['soft rock', 'pop', 0.5], ['soft rock', 'singer-songwriter', 0.6], ['soft rock', 'folk', 0.4], ['soft rock', 'country', 0.4], ['soft rock', 'smooth jazz', 0.4],
  ['southern rock', 'classic rock', 0.8], ['southern rock', 'blues rock', 0.6], ['southern rock', 'country', 0.5], ['southern rock', 'hard rock', 0.5], ['southern rock', 'americana', 0.6], ['southern rock', 'rock', 0.6], ['southern rock', 'blues', 0.5],
  ['blues rock', 'blues', 0.8], ['blues rock', 'rock', 0.7], ['blues rock', 'classic rock', 0.7], ['blues rock', 'hard rock', 0.6], ['blues rock', 'psychedelic rock', 0.5], ['blues rock', 'soul', 0.4], ['blues rock', 'americana', 0.4],
  ['prog rock', 'classic rock', 0.7], ['prog rock', 'psychedelic rock', 0.6], ['prog rock', 'rock', 0.5], ['prog rock', 'post-rock', 0.5], ['prog rock', 'jazz fusion', 0.5], ['prog rock', 'hard rock', 0.4], ['prog rock', 'symphonic metal', 0.4],
  ['psychedelic rock', 'classic rock', 0.7], ['psychedelic rock', 'rock', 0.5], ['psychedelic rock', 'indie', 0.4], ['psychedelic rock', 'alternative', 0.4], ['psychedelic rock', 'folk', 0.4],
  ['rock and roll', 'classic rock', 0.6], ['rock and roll', 'rock', 0.5], ['rock and roll', 'doo-wop', 0.6], ['rock and roll', 'blues', 0.5], ['rock and roll', 'swing', 0.4], ['rock and roll', 'classic country', 0.4], ['rock and roll', 'soul', 0.4],
  ['britpop', 'alternative', 0.8], ['britpop', 'indie', 0.7], ['britpop', 'rock', 0.6], ['britpop', 'new wave', 0.4], ['britpop', 'classic rock', 0.4],
  // metal
  ['thrash metal', 'metal', 0.8], ['thrash metal', 'extreme metal', 0.6], ['thrash metal', 'hard rock', 0.5], ['thrash metal', 'punk', 0.5], ['thrash metal', 'metalcore', 0.5],
  ['nu metal', 'metal', 0.7], ['nu metal', 'alternative', 0.6], ['nu metal', 'metalcore', 0.6], ['nu metal', 'hard rock', 0.5], ['nu metal', 'industrial', 0.5], ['nu metal', 'rock', 0.4], ['nu metal', 'hip hop', 0.4], ['nu metal', 'grunge', 0.4],
  ['metalcore', 'metal', 0.7], ['metalcore', 'emo', 0.5], ['metalcore', 'punk', 0.5], ['metalcore', 'extreme metal', 0.5], ['metalcore', 'pop punk', 0.4],
  ['extreme metal', 'metal', 0.7], ['extreme metal', 'symphonic metal', 0.4],
  ['symphonic metal', 'metal', 0.7], ['symphonic metal', 'soundtrack', 0.5], ['symphonic metal', 'classical', 0.45], ['symphonic metal', 'hard rock', 0.4], ['symphonic metal', 'halloween', 0.4],
  // punk
  ['post-punk', 'new wave', 0.8], ['post-punk', 'punk', 0.7], ['post-punk', 'alternative', 0.6], ['post-punk', 'indie', 0.6], ['post-punk', 'shoegaze', 0.5], ['post-punk', 'industrial', 0.5],
  // hip hop
  ['drill', 'trap', 0.8], ['drill', 'hip hop', 0.7], ['drill', 'uk rap', 0.7],
  ['old school hip hop', 'hip hop', 0.8], ['old school hip hop', 'jazz rap', 0.7], ['old school hip hop', 'funk', 0.5], ['old school hip hop', 'soul', 0.4], ['old school hip hop', 'r&b', 0.4],
  ['jazz rap', 'hip hop', 0.8], ['jazz rap', 'jazz', 0.6], ['jazz rap', 'lo-fi', 0.6], ['jazz rap', 'neo soul', 0.6], ['jazz rap', 'soul', 0.5], ['jazz rap', 'funk', 0.4], ['jazz rap', 'trip hop', 0.4],
  ['uk rap', 'hip hop', 0.8], ['uk rap', 'uk garage', 0.6], ['uk rap', 'trap', 0.5], ['uk rap', 'dubstep', 0.4], ['uk rap', 'dancehall', 0.4], ['uk rap', 'drum and bass', 0.4], ['uk rap', 'afrobeats', 0.4],
  ['country rap', 'country pop', 0.7], ['country rap', 'hip hop', 0.6], ['country rap', 'country', 0.6], ['country rap', 'trap', 0.5], ['country rap', 'southern rock', 0.4],
  // soul
  ['doo-wop', 'soul', 0.7], ['doo-wop', 'r&b', 0.5], ['doo-wop', 'gospel', 0.5], ['doo-wop', 'swing', 0.4], ['doo-wop', 'pop', 0.4], ['doo-wop', 'vocal jazz', 0.4],
  // country and folk
  ['classic country', 'country', 0.9], ['classic country', 'americana', 0.7], ['classic country', 'folk', 0.6], ['classic country', 'bluegrass', 0.6], ['classic country', 'singer-songwriter', 0.5], ['classic country', 'southern rock', 0.4], ['classic country', 'gospel', 0.4],
  ['country pop', 'country', 0.8], ['country pop', 'pop', 0.7], ['country pop', 'adult contemporary', 0.5], ['country pop', 'americana', 0.4], ['country pop', 'singer-songwriter', 0.4], ['country pop', 'soft rock', 0.4],
  ['bluegrass', 'folk', 0.8], ['bluegrass', 'americana', 0.8], ['bluegrass', 'country', 0.7], ['bluegrass', 'celtic', 0.5],
  ['indie folk', 'folk', 0.9], ['indie folk', 'indie', 0.8], ['indie folk', 'singer-songwriter', 0.7], ['indie folk', 'americana', 0.6], ['indie folk', 'indie pop', 0.5], ['indie folk', 'alternative', 0.4],
  ['celtic', 'folk', 0.8], ['celtic', 'new age', 0.5], ['celtic', 'punk', 0.4], ['celtic', 'singer-songwriter', 0.4],
  // jazz
  ['vocal jazz', 'jazz', 0.8], ['vocal jazz', 'swing', 0.8], ['vocal jazz', 'easy listening', 0.7], ['vocal jazz', 'soul', 0.5], ['vocal jazz', 'bossa nova', 0.6], ['vocal jazz', 'smooth jazz', 0.5], ['vocal jazz', 'adult contemporary', 0.4], ['vocal jazz', 'blues', 0.4],
  ['bebop', 'jazz', 0.9], ['bebop', 'swing', 0.6], ['bebop', 'jazz fusion', 0.5], ['bebop', 'latin jazz', 0.5], ['bebop', 'vocal jazz', 0.5],
  ['smooth jazz', 'jazz', 0.6], ['smooth jazz', 'r&b', 0.6], ['smooth jazz', 'chillout', 0.6], ['smooth jazz', 'easy listening', 0.6], ['smooth jazz', 'jazz fusion', 0.6], ['smooth jazz', 'soul', 0.5], ['smooth jazz', 'adult contemporary', 0.5], ['smooth jazz', 'neo soul', 0.4],
  ['jazz fusion', 'jazz', 0.7], ['jazz fusion', 'funk', 0.7], ['jazz fusion', 'latin jazz', 0.5], ['jazz fusion', 'electronic', 0.4],
  ['latin jazz', 'jazz', 0.7], ['latin jazz', 'salsa', 0.7], ['latin jazz', 'bossa nova', 0.7], ['latin jazz', 'latin', 0.6], ['latin jazz', 'brazilian', 0.5], ['latin jazz', 'tango', 0.4],
  // electronic
  ['deep house', 'house', 0.9], ['deep house', 'tech house', 0.7], ['deep house', 'chillout', 0.6], ['deep house', 'downtempo', 0.5], ['deep house', 'electronic', 0.6], ['deep house', 'uk garage', 0.5], ['deep house', 'disco', 0.4], ['deep house', 'soul', 0.4],
  ['tech house', 'house', 0.8], ['tech house', 'techno', 0.8], ['tech house', 'edm', 0.5], ['tech house', 'electronic', 0.6],
  ['trance', 'edm', 0.8], ['trance', 'electronic', 0.7], ['trance', 'techno', 0.6], ['trance', 'hardstyle', 0.6], ['trance', 'house', 0.5], ['trance', 'ambient', 0.4], ['trance', 'dance pop', 0.4],
  ['uk garage', 'house', 0.6], ['uk garage', 'r&b', 0.6], ['uk garage', 'drum and bass', 0.6], ['uk garage', 'dubstep', 0.6], ['uk garage', 'electronic', 0.5], ['uk garage', 'dance pop', 0.4],
  ['hardstyle', 'edm', 0.7], ['hardstyle', 'techno', 0.6], ['hardstyle', 'dubstep', 0.5], ['hardstyle', 'electronic', 0.5],
  ['future bass', 'edm', 0.8], ['future bass', 'dubstep', 0.6], ['future bass', 'electronic', 0.6], ['future bass', 'dance pop', 0.6], ['future bass', 'trap', 0.5], ['future bass', 'hyperpop', 0.5], ['future bass', 'chillwave', 0.4],
  ['industrial', 'techno', 0.6], ['industrial', 'metal', 0.6], ['industrial', 'electronic', 0.6], ['industrial', 'new wave', 0.5], ['industrial', 'alternative', 0.5], ['industrial', 'halloween', 0.4],
  // chill
  ['new age', 'ambient', 0.8], ['new age', 'classical', 0.6], ['new age', 'chillout', 0.6], ['new age', 'soundtrack', 0.5], ['new age', 'downtempo', 0.4],
  ['easy listening', 'chillout', 0.6], ['easy listening', 'adult contemporary', 0.6], ['easy listening', 'bossa nova', 0.6], ['easy listening', 'swing', 0.5], ['easy listening', 'soundtrack', 0.4], ['easy listening', 'classical', 0.4],
  // pop
  ['indie pop', 'indie', 0.8], ['indie pop', 'pop', 0.7], ['indie pop', 'synth pop', 0.6], ['indie pop', 'chillwave', 0.6], ['indie pop', 'alternative', 0.5], ['indie pop', 'dance pop', 0.4], ['indie pop', 'lo-fi', 0.4],
  ['adult contemporary', 'pop', 0.8], ['adult contemporary', 'singer-songwriter', 0.6], ['adult contemporary', 'r&b', 0.4], ['adult contemporary', 'soul', 0.4],
  ['french pop', 'pop', 0.7], ['french pop', 'singer-songwriter', 0.6], ['french pop', 'indie pop', 0.6], ['french pop', 'synth pop', 0.5], ['french pop', 'easy listening', 0.5], ['french pop', 'house', 0.4], ['french pop', 'electronic', 0.4], ['french pop', 'tango', 0.4],
  ['c-pop', 'pop', 0.7], ['c-pop', 'k-pop', 0.6], ['c-pop', 'j-pop', 0.6], ['c-pop', 'dance pop', 0.5], ['c-pop', 'adult contemporary', 0.5], ['c-pop', 'r&b', 0.4],
  // latin
  ['latin pop', 'latin', 0.8], ['latin pop', 'pop', 0.8], ['latin pop', 'reggaeton', 0.7], ['latin pop', 'dance pop', 0.6], ['latin pop', 'bachata', 0.6], ['latin pop', 'salsa', 0.5], ['latin pop', 'rock en español', 0.5], ['latin pop', 'cumbia', 0.4],
  ['salsa', 'latin', 0.8], ['salsa', 'bachata', 0.6], ['salsa', 'cumbia', 0.6], ['salsa', 'reggaeton', 0.4],
  ['bachata', 'latin', 0.8], ['bachata', 'reggaeton', 0.5], ['bachata', 'r&b', 0.4],
  ['cumbia', 'latin', 0.8], ['cumbia', 'regional mexican', 0.7], ['cumbia', 'reggaeton', 0.5],
  ['regional mexican', 'latin', 0.8], ['regional mexican', 'country', 0.5], ['regional mexican', 'classic country', 0.4], ['regional mexican', 'latin pop', 0.5], ['regional mexican', 'folk', 0.4], ['regional mexican', 'trap', 0.4],
  ['tango', 'latin', 0.7], ['tango', 'classical', 0.5], ['tango', 'flamenco', 0.5], ['tango', 'easy listening', 0.4],
  ['flamenco', 'latin', 0.7], ['flamenco', 'folk', 0.5], ['flamenco', 'latin pop', 0.5], ['flamenco', 'middle eastern', 0.5], ['flamenco', 'classical', 0.4],
  ['rock en español', 'latin', 0.7], ['rock en español', 'rock', 0.7], ['rock en español', 'alternative', 0.6], ['rock en español', 'ska', 0.5], ['rock en español', 'punk', 0.4], ['rock en español', 'brazilian', 0.4],
  // caribbean and world
  ['soca', 'dancehall', 0.8], ['soca', 'reggae', 0.6], ['soca', 'afrobeats', 0.6], ['soca', 'latin', 0.4], ['soca', 'reggaeton', 0.4], ['soca', 'dance pop', 0.4],
  ['afro house', 'amapiano', 0.8], ['afro house', 'house', 0.8], ['afro house', 'deep house', 0.7], ['afro house', 'afrobeats', 0.7], ['afro house', 'techno', 0.4],
  ['middle eastern', 'pop', 0.5], ['middle eastern', 'dance pop', 0.5], ['middle eastern', 'bollywood', 0.5], ['middle eastern', 'folk', 0.4],
  ['indigenous', 'folk', 0.6], ['indigenous', 'electronic', 0.5], ['indigenous', 'hip hop', 0.5], ['indigenous', 'rock', 0.5], ['indigenous', 'singer-songwriter', 0.5], ['indigenous', 'edm', 0.4], ['indigenous', 'country', 0.4],
  // faith, stage and screen, kids
  ['christian', 'gospel', 0.8], ['christian', 'adult contemporary', 0.7], ['christian', 'pop', 0.6], ['christian', 'soft rock', 0.5], ['christian', 'rock', 0.4], ['christian', 'folk', 0.4], ['christian', 'singer-songwriter', 0.4],
  ['musicals', 'soundtrack', 0.9], ['musicals', 'pop', 0.6], ['musicals', 'adult contemporary', 0.5], ['musicals', 'swing', 0.5], ['musicals', 'easy listening', 0.5], ['musicals', 'classical', 0.4], ['musicals', 'vocal jazz', 0.4],
  ['video game music', 'soundtrack', 0.9], ['video game music', 'electronic', 0.6], ['video game music', 'synthwave', 0.6], ['video game music', 'classical', 0.5], ['video game music', 'ambient', 0.5], ['video game music', 'j-pop', 0.5], ['video game music', 'lo-fi', 0.5], ['video game music', 'chillwave', 0.4],
  ["children's music", 'musicals', 0.6], ["children's music", 'pop', 0.5], ["children's music", 'folk', 0.5], ["children's music", 'soundtrack', 0.5], ["children's music", 'singer-songwriter', 0.4], ["children's music", 'easy listening', 0.4],
  // holidays: the new genres that holiday songs are often sung in
  ['christmas', 'vocal jazz', 0.5], ['christmas', 'christian', 0.5], ["christmas", "children's music", 0.5], ['christmas', 'easy listening', 0.5], ['christmas', 'rock and roll', 0.4], ['christmas', 'soft rock', 0.4], ['christmas', 'country pop', 0.4],
  ['halloween', 'thrash metal', 0.4], ['halloween', 'post-punk', 0.5], ["halloween", "children's music", 0.4], ['halloween', 'rock and roll', 0.4],
];

const GENRES = GENRE_GROUPS.flatMap((g) => g[1]);

module.exports = { GENRE_GROUPS, LEGACY_GROUPS, HOLIDAYS, GENRES, GENRE_ALIASES, GENRE_ALIAS_GROUPS, GENRE_SYNONYMS, TRAITS, REGIONS, EDGES };
