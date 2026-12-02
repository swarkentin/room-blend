// Maps Spotify's many micro-genres ("modern rock", "indie folk", "trap latino") onto the
// canonical genres the engine uses (lib/genres.js). Works in the browser (window.GenreMap) and Node.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GenreMap = factory();
})(globalThis, function () {
  // Order matters: the first matching rule wins, so specific styles come before general ones.
  /** @type {Array<[string, RegExp]>} */
  var RULES = [
    ['christmas', /christmas|xmas|^holiday|yule/],
    ['halloween', /halloween|spooky/],
    ["children's music", /children|\bkids?\b|nursery|lullab|kindermusik/],
    // Game, stage, film and TV music. Before classical, so "orchestral soundtrack" is a soundtrack that is also classical.
    ['video game music', /video game|\bvgm\b|chiptune|8-bit|game (?:music|soundtrack)|nintendocore/],
    ['musicals', /musicals?\b|show ?tunes|broadway|cast recording|musical theat|west end/],
    ['soundtrack', /soundtrack|film score|movie|\bscore\b|\bost\b|stage and screen|hollywood|scorecore/],
    ['indigenous', /pow ?wow|indigenous|first nations|native american|inuit|throat singing|aboriginal/],
    // Indian film and pop music, in any of its languages. Before hip hop and folk so "desi hip hop" counts as both.
    ['bollywood', /bollywood|hindi|indian|\bdesi\b|punjabi|bhangra|filmi|tollywood|kollywood|tamil|telugu|\bsufi\b|ghazal|qawwali|carnatic|hindustani|bhojpuri|marathi|malayalam|kannada/],
    ['middle eastern', /middle eastern|arab|turkish|persian|iranian|egyptian|lebanese|khaleeji|\bra[iï]\b|israeli|mizrahi|dabke|levant|maghreb|kurdish|armenian/],
    ['c-pop', /\bc-?pop|mandopop|cantopop|chinese|taiwanese|hong kong|\bc-rock/],
    ['lo-fi', /lo-?fi|chillhop/],
    ['trip hop', /trip hop|trip-hop|bristol sound|portishead/],
    ['reggaeton', /reggaeton|urbano|latin trap|trap latino|perreo|dembow/],
    // Samba, MPB, sertanejo and the rest of Brazil. Bossa nova keeps its own genre (below).
    ['brazilian', /brazil|brasil|samba|\bmpb\b|sertanejo|forr[oó]|pagode|\bax[eé](?![a-z])|tropic[aá]lia|baile funk|funk carioca|carioca|choro/],
    ['country rap', /country rap|hick hop|country trap|country hip hop/],
    ['drill', /drill/],
    ['trap', /\btrap\b|cloud rap|phonk|plugg/],
    ['uk rap', /grime|uk hip hop|uk rap|british hip hop|\buk hip-hop/],
    ['jazz rap', /jazz rap|jazz hip hop|conscious hip hop|alternative hip hop|abstract hip hop|political hip hop/],
    ['old school hip hop', /old school (?:hip hop|rap)|golden age|boom bap|east coast hip hop|west coast (?:hip hop|rap)|g-funk|gangsta|hardcore hip hop|electro hip hop/],
    ['hip hop', /hip hop|hip-hop|\brap\b|crunk|hyphy/],
    ['soca', /soca|calypso|zouk|kompa|chutney/],
    ['dancehall', /dancehall|ragga/],
    ['ska', /\bska\b|rocksteady|2 tone|two tone/],
    ['afro house', /afro ?house|afro[- ]tech|afro deep/],
    ['amapiano', /amapiano|gqom|kwaito/],
    ['afrobeats', /afrobeat|afropop|afro pop|afro ?swing|amapiano|highlife|naija|soukous|bongo flava|mbalax|\balt[eé]\b/],
    // "dub techno" is techno, so a bare "dub" only counts as reggae when techno does not follow it.
    ['reggae', /reggae|\bdub\b(?! techno)|lovers rock/],
    ['j-pop', /j-pop|jpop|j-rock|jrock|j-rap|j-idol|city pop|anime|vocaloid|shibuya-kei|visual kei|enka|japanese/],
    // Word-anchored: an unanchored "k-rock" or "k-pop" also matched inside "folk-rock" and "folk-pop".
    ['k-pop', /\bk-?pop|korean|\bk-rap|\bk-indie|\bk-rock/],
    ['hyperpop', /hyperpop|pc music|digicore|glitchcore/],
    ['dance pop', /dance pop|europop|eurodance|hi-nrg|eurobeat/],
    ['synthwave', /synthwave|retrowave|outrun|darksynth/],
    ['chillwave', /chillwave|glo-fi|vaporwave|witch house|future funk/],
    ['synth pop', /synth ?pop|electropop|futurepop/],
    ['future bass', /future bass|melodic bass|kawaii/],
    ['dubstep', /dubstep|brostep|riddim|future garage|uk bass/],
    ['uk garage', /uk garage|\bukg\b|2-step|2 step|speed garage|bassline|uk funky/],
    ['trance', /psy(?:chedelic )?trance|trance|\bgoa\b/],
    ['hardstyle', /hardstyle|hard dance|gabber|happy hardcore|hardcore techno|jumpstyle|frenchcore/],
    ['edm', /\bedm\b|big room|progressive house|electro house|moombahton|festival/],
    // Liquid funk and neurofunk are drum and bass; this rule sits before funk so they are not read as funk.
    ['drum and bass', /drum and bass|drum & bass|\bdnb\b|jungle|breakbeat|liquid funk|neurofunk|techstep|darkstep/],
    ['idm', /\bidm\b|intelligent dance|glitch|braindance|electronica|hauntology|leftfield/],
    // Industrial in every form (rock, metal, EBM): one scene, harder than techno, more electronic than metal.
    ['industrial', /industrial|\bebm\b|electronic body music|aggrotech|dark electro/],
    ['tech house', /tech[- ]house|minimal techno|minimal house|microhouse/],
    ['techno', /techno|acid house|detroit/],
    // Metal, most specific first. Each style keeps "metal" as its neighbour in the genre graph.
    ['symphonic metal', /symphonic metal|gothic metal|power metal|operatic metal/],
    ['metalcore', /metalcore|deathcore|post-hardcore|djent|mathcore/],
    ['extreme metal', /extreme metal|death metal|black metal|doom|grindcore|sludge|melodeath/],
    ['nu metal', /nu[- ]?metal|rap metal|alternative metal|funk metal|rap rock/],
    ['thrash metal', /thrash|speed metal|groove metal/],
    ['metal', /metal/],
    ['pop punk', /pop punk|pop-punk|easycore/],
    ['emo', /\bemo\b|screamo/],
    // Spaced forms ("dark wave", "cold wave") matter: a bare "wave" otherwise falls through to electronic.
    ['post-punk', /post-punk|post punk|no wave|goth|dark ?wave|cold ?wave|ethereal wave|deathrock/],
    ['new wave', /new wave|minimal wave|new romantic|neue deutsche welle|dance rock|dance-punk/],
    ['punk', /punk|hardcore|oi!/],
    ['grunge', /grunge/],
    ['britpop', /britpop|brit-pop|britrock|madchester|baggy/],
    ['southern rock', /southern rock|swamp rock/],
    ['blues rock', /blues[- ]rock|garage blues|boogie rock/],
    ['psychedelic rock', /psychedelic|\bpsych\b|acid rock|neo-psychedelia|space rock/],
    ['prog rock', /\bprog\b|progressive rock|prog rock|progressive metal|symphonic rock|canterbury|neo-prog/],
    ['soft rock', /soft rock|yacht rock|mellow gold|lite rock/],
    ['rock and roll', /rock and roll|rock & roll|rock'?n'?roll|rockabilly/],
    ['doo-wop', /doo[- ]?wop|vocal group/],
    ['hard rock', /hard rock|glam rock|stoner|heavy rock/],
    ['classic rock', /classic rock|album rock|folk[- ]rock|arena rock|heartland|british invasion|merseybeat|jam ?band/],
    ['blues', /blues/],
    ['christian', /christian|worship|\bccm\b|praise/],
    ['gospel', /gospel|spiritual/],
    ['neo soul', /neo soul|neo-soul|nu soul/],
    ['smooth jazz', /smooth jazz|contemporary jazz|jazz pop/],
    ['r&b', /r&b|rnb|r and b|urban contemporary|quiet storm|new jack/],
    ['soul', /soul|motown/],
    ['latin jazz', /latin jazz|afro-cuban|cubop|mambo/],
    ['jazz fusion', /fusion|jazz[- ]funk|jazz[- ]rock|acid jazz/],
    ['funk', /funk|go-go/],
    ['disco', /disco|boogie|nu-disco|italo/],
    ['vocal jazz', /vocal jazz|jazz vocal|crooner|adult standards|standards|torch song/],
    ['swing', /(?<!western )swing|big band|jive|lindy/],
    ['downtempo', /downtempo|balearic|nu jazz|chillstep/],
    ['easy listening', /easy listening|exotica|muzak|beautiful music|space age pop|light music/],
    ['chillout', /chillout|chill out|chill-out|lounge|\bchill\b/],
    ['bossa nova', /bossa/],
    ['bebop', /bebop|\bbop\b|hard bop|post-bop/],
    ['jazz', /jazz/],
    ['bluegrass', /bluegrass|old[- ]time|newgrass|banjo/],
    ['americana', /americana|alt-country|alt country|roots rock|red dirt|texas country/],
    ['classic country', /classic country|outlaw|honky|western swing|bakersfield|traditional country|nashville sound/],
    ['country pop', /country pop|contemporary country|modern country|country dawn|bro-country|country road/],
    ['country', /country|nashville|western/],
    ['singer-songwriter', /singer-songwriter|singer songwriter|troubadour|acoustic|coffeehouse|neo mellow|lilith|cantautore/],
    ['indie folk', /indie folk|folk[- ]pop|stomp and holler|freak folk|chamber folk/],
    ['celtic', /celtic|irish|scottish|sea shanty|bagpipe|gaelic/],
    ['folk', /folk|traditional/],
    // "tropical" alone is Latin; "tropical house" stays house.
    ['regional mexican', /regional mexican|m[uú]sica mexicana|mariachi|ranchera|\bbanda\b|norte[nñ]o|corrido|sierre[nñ]o|grupera|duranguense|tejano/],
    ['rock en español', /rock en espa[nñ]ol|latin rock|rock latino|rock argentino|rock nacional|mexican rock|spanish rock/],
    ['latin pop', /latin pop|pop latino|balada|bolero/],
    ['salsa', /salsa|son cubano|timba|guaracha|boogaloo/],
    ['bachata', /bachata|merengue/],
    ['cumbia', /cumbia|vallenato|chicha/],
    ['tango', /tango|milonga/],
    ['flamenco', /flamenco|rumba flamenca|sevillanas|spanish guitar/],
    ['latin', /latin|latino|andean|\btropical\b(?! house)/],
    ['new age', /new age|meditat|healing|\bspa\b|relaxation|nature sounds|sound bath/],
    ['ambient', /ambient|drone/],
    ['shoegaze', /shoegaze|dream pop|slowcore|nu gaze|blackgaze/],
    ['post-rock', /post-rock|post rock|math rock|instrumental rock/],
    ['indie pop', /indie pop|indie-pop|bedroom pop|twee|indietronica/],
    ['indie', /indie|chamber pop|baroque pop|noise pop/],
    // "permanent wave" is Spotify's name for 80s and 90s rock, not an electronic style.
    ['alternative', /alternative|garage rock|art rock|art pop|new rave|\balt\b|permanent wave|krautrock/],
    ['deep house', /deep house|soulful house|organic house|melodic house|chill house/],
    ['house', /house|garage|club|\bdance\b|footwork|\bjuke\b/],
    ['electronic', /electro|synth|wave|livetronica|big beat/],
    ['classical', /classical|baroque|orchestra|opera|symphon|chamber music|piano(?! rock| pop)|romantic era|choral|string quartet|early music|minimalis/],
    ['rock', /\brock\b|\bmod\b|surf/],
    ['french pop', /chanson|vari[eé]t[eé] fran[cç]aise|french pop|french indie|\bye-?ye\b/],
    ['adult contemporary', /adult contemporary|soft pop|\bballads?\b/],
    ['pop', /\bpop\b|teen|boy band|girl group|bubblegum|top 40|\bopm\b|schlager/],
  ];

  function classify(genre) {
    var g = String(genre || '').toLowerCase();
    for (var i = 0; i < RULES.length; i++) if (RULES[i][1].test(g)) return RULES[i][0];
    return null;
  }

  // Every canonical genre a compound name stands for, strongest first: "blues rock" gives [blues, rock],
  // "classic rock" gives [classic rock]. Each rule that matches uses up the words it matched.
  function classifyAll(genre, max) {
    max = max || 3;
    var g = String(genre || '').toLowerCase(), out = [];
    while (out.length < max) {
      var hit = null;
      for (var i = 0; i < RULES.length && !hit; i++) { var m = RULES[i][1].exec(g); if (m && m[0]) hit = [RULES[i][0], m[0]]; }
      if (!hit) break;
      if (out.indexOf(hit[0]) < 0) out.push(hit[0]);
      g = g.replace(hit[1], ' ');
    }
    return out;
  }

  // artistGenreLists: array of arrays (one list of Spotify genres per top artist, most listened first).
  // Earlier artists count more. Returns up to `max` canonical genres, strongest first.
  function fromArtists(artistGenreLists, max) {
    max = max || 4;
    var score = {}, total = artistGenreLists.length;
    artistGenreLists.forEach(function (list, rank) {
      var w = 1 + (total - rank) / Math.max(total, 1);
      var seen = {};
      (list || []).forEach(function (sg) {
        var c = classify(sg);
        if (c && !seen[c]) { seen[c] = 1; score[c] = (score[c] || 0) + w; }
      });
    });
    return Object.keys(score).sort(function (a, b) { return score[b] - score[a]; }).slice(0, max);
  }

  // Free-form tag text from a music file or server: "Rock/Pop", "Alternative & Punk", "Hip-Hop; R&B".
  // Returns up to `max` canonical genres in the order they appear.
  var ID3V1 = ['Blues','Classic Rock','Country','Dance','Disco','Funk','Grunge','Hip-Hop','Jazz','Metal','New Age','Oldies','Other','Pop','R&B','Rap','Reggae','Rock','Techno','Industrial','Alternative','Ska','Death Metal','Pranks','Soundtrack','Euro-Techno','Ambient','Trip-Hop','Vocal','Jazz+Funk','Fusion','Trance','Classical','Instrumental','Acid','House','Game','Sound Clip','Gospel','Noise','AlternRock','Bass','Soul','Punk','Space','Meditative','Instrumental Pop','Instrumental Rock','Ethnic','Gothic','Darkwave','Techno-Industrial','Electronic','Pop-Folk','Eurodance','Dream','Southern Rock','Comedy','Cult','Gangsta','Top 40','Christian Rap','Pop/Funk','Jungle','Native American','Cabaret','New Wave','Psychedelic','Rave','Showtunes','Trailer','Lo-Fi','Tribal','Acid Punk','Acid Jazz','Polka','Retro','Musical','Rock & Roll','Hard Rock'];
  function fromTag(tag, max) {
    max = max || 3;
    var t = String(tag == null ? '' : tag).trim();
    var m = /^\((\d{1,3})\)(.*)$/.exec(t) || /^(\d{1,3})$/.exec(t);
    if (m && ID3V1[+m[1]]) t = ID3V1[+m[1]] + (m[2] ? ';' + m[2] : '');
    var out = [];
    t.split(/[\/;,\u0000|]+|\s{2,}|\s&\s(?=[A-Za-z])|\s\+\s/).forEach(function (part) {
      var c = classify(part) || classify(part.replace(/[-_]/g, ' '));
      if (c && out.indexOf(c) < 0 && out.length < max) out.push(c);
    });
    if (!out.length) { var whole = classify(t) || classify(t.replace(/\s&\s/g, ' and ')) || classify(t.replace(/\//g, '-')); if (whole) out.push(whole); }
    return out;
  }

  return { classify: classify, classifyAll: classifyAll, fromArtists: fromArtists, fromTag: fromTag, ID3V1: ID3V1 };
});
