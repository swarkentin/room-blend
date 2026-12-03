'use strict';
// Curated starter catalogue. Tracks carry up to three genre tags, the first is primary.
// Spotify links are resolved at play time by searching title + artist, so no IDs are stored here.
const RAW = [
  ['Even Flow', 'Pearl Jam', 'rock'], ['Seven Nation Army', 'The White Stripes', 'rock,blues'], ['Mr. Brightside', 'The Killers', 'rock,indie'], ['Everlong', 'Foo Fighters', 'rock'], ['Use Somebody', 'Kings of Leon', 'rock,indie'], ['Dani California', 'Red Hot Chili Peppers', 'rock,funk'],
  ['Hotel California', 'Eagles', 'classic rock,country'], ['Sweet Home Alabama', 'Lynyrd Skynyrd', 'classic rock,blues,country'], ['Born to Run', 'Bruce Springsteen', 'classic rock'], ['Go Your Own Way', 'Fleetwood Mac', 'classic rock'], ['Gimme Shelter', 'The Rolling Stones', 'classic rock,blues'], ['Layla', 'Derek and the Dominos', 'classic rock,blues'],
  ['Smells Like Teen Spirit', 'Nirvana', 'alternative,rock'], ['Do I Wanna Know?', 'Arctic Monkeys', 'alternative,indie'], ['Creep', 'Radiohead', 'alternative'], ['Last Nite', 'The Strokes', 'alternative,indie'], ['Karma Police', 'Radiohead', 'alternative'], ['Float On', 'Modest Mouse', 'indie,alternative'],
  ['Little Talks', 'Of Monsters and Men', 'indie,folk'], ['Ho Hey', 'The Lumineers', 'folk,indie'], ['Pumped Up Kicks', 'Foster the People', 'indie,pop'], ['Electric Feel', 'MGMT', 'indie,electronic'], ['Dog Days Are Over', 'Florence + The Machine', 'indie,pop'], ['Skinny Love', 'Bon Iver', 'indie,folk'],
  ['The Thrill Is Gone', 'B.B. King', 'blues'], ['Pride and Joy', 'Stevie Ray Vaughan', 'blues,rock'], ['Crossroads', 'Cream', 'blues,rock'], ['Born Under a Bad Sign', 'Albert King', 'blues,soul'], ['Hoochie Coochie Man', 'Muddy Waters', 'blues'], ['Texas Flood', 'Stevie Ray Vaughan', 'blues,rock'],
  ['Take Five', 'Dave Brubeck', 'jazz'], ['So What', 'Miles Davis', 'jazz'], ['My Favorite Things', 'John Coltrane', 'jazz'], ['Feeling Good', 'Nina Simone', 'jazz,soul'], ['Autumn Leaves', 'Cannonball Adderley', 'jazz,blues'], ['Fly Me to the Moon', 'Frank Sinatra', 'jazz'],
  ['Respect', 'Aretha Franklin', 'soul'], ['Ain’t No Sunshine', 'Bill Withers', 'soul,blues'], ['Let’s Stay Together', 'Al Green', 'soul'], ['What’s Going On', 'Marvin Gaye', 'soul'], ['A Change Is Gonna Come', 'Sam Cooke', 'soul,blues'], ['Try a Little Tenderness', 'Otis Redding', 'soul'],
  ['Superstition', 'Stevie Wonder', 'funk,soul'], ['Sex Machine', 'James Brown', 'funk,soul'], ['Brick House', 'Commodores', 'funk'], ['Give Up the Funk', 'Parliament', 'funk'], ['Play That Funky Music', 'Wild Cherry', 'funk,disco'], ['Super Freak', 'Rick James', 'funk'],
  ['Stayin’ Alive', 'Bee Gees', 'disco'], ['Le Freak', 'Chic', 'disco,funk'], ['I Will Survive', 'Gloria Gaynor', 'disco'], ['September', 'Earth, Wind & Fire', 'disco,funk'], ['Dancing Queen', 'ABBA', 'disco,pop'], ['Last Dance', 'Donna Summer', 'disco'],
  ['Blinding Lights', 'The Weeknd', 'pop,electronic'], ['Levitating', 'Dua Lipa', 'pop,disco'], ['Shake It Off', 'Taylor Swift', 'pop'], ['As It Was', 'Harry Styles', 'pop,indie'], ['Rolling in the Deep', 'Adele', 'pop,soul'], ['Bad Guy', 'Billie Eilish', 'pop,electronic'],
  ['Juicy', 'The Notorious B.I.G.', 'hip hop'], ['Lose Yourself', 'Eminem', 'hip hop'], ['Alright', 'Kendrick Lamar', 'hip hop'], ['Gold Digger', 'Kanye West', 'hip hop,soul'], ['Empire State of Mind', 'Jay-Z', 'hip hop,pop'], ['N.Y. State of Mind', 'Nas', 'hip hop'],
  ['Around the World', 'Daft Punk', 'electronic,house'], ['Strobe', 'deadmau5', 'electronic,house'], ['Midnight City', 'M83', 'electronic,indie'], ['Opus', 'Eric Prydz', 'electronic,house'], ['Windowlicker', 'Aphex Twin', 'electronic'], ['Sandstorm', 'Darude', 'electronic'],
  ['One More Time', 'Daft Punk', 'house,disco'], ['Finally', 'CeCe Peniston', 'house'], ['Show Me Love', 'Robin S.', 'house'], ['Gypsy Woman', 'Crystal Waters', 'house'], ['Cola', 'CamelPhat', 'house,electronic'], ['Losing It', 'Fisher', 'house,electronic'],
  ['Friends in Low Places', 'Garth Brooks', 'country'], ['Jolene', 'Dolly Parton', 'country,folk'], ['Ring of Fire', 'Johnny Cash', 'country,folk'], ['Tennessee Whiskey', 'Chris Stapleton', 'country,blues,soul'], ['Wagon Wheel', 'Old Crow Medicine Show', 'country,folk'], ['Body Like a Back Road', 'Sam Hunt', 'country,pop'],
  ['The Times They Are a-Changin’', 'Bob Dylan', 'folk'], ['Fast Car', 'Tracy Chapman', 'folk,soul'], ['Fire and Rain', 'James Taylor', 'folk'], ['Blowin’ in the Wind', 'Bob Dylan', 'folk'], ['Mr. Tambourine Man', 'Bob Dylan', 'folk'], ['Landslide', 'Fleetwood Mac', 'folk,classic rock'],
  ['No Woman, No Cry', 'Bob Marley', 'reggae'], ['Three Little Birds', 'Bob Marley', 'reggae'], ['Israelites', 'Desmond Dekker', 'reggae'], ['Red Red Wine', 'UB40', 'reggae'], ['Could You Be Loved', 'Bob Marley', 'reggae,funk'], ['Pass the Dutchie', 'Musical Youth', 'reggae,pop'],
  ['Master of Puppets', 'Metallica', 'metal'], ['Paranoid', 'Black Sabbath', 'metal,classic rock'], ['Ace of Spades', 'Motörhead', 'metal,punk'], ['Painkiller', 'Judas Priest', 'metal'], ['Run to the Hills', 'Iron Maiden', 'metal'], ['Chop Suey!', 'System of a Down', 'metal,alternative'],
  ['Blitzkrieg Bop', 'Ramones', 'punk'], ['London Calling', 'The Clash', 'punk,rock'], ['Basket Case', 'Green Day', 'punk,alternative'], ['Sheena Is a Punk Rocker', 'Ramones', 'punk'], ['God Save the Queen', 'Sex Pistols', 'punk'], ['Teenage Kicks', 'The Undertones', 'punk'],
  ['Despacito', 'Luis Fonsi', 'latin,pop'], ['Oye Como Va', 'Santana', 'latin,classic rock'], ['Bailando', 'Enrique Iglesias', 'latin,pop'], ['La Camisa Negra', 'Juanes', 'latin,pop'], ['Hips Don’t Lie', 'Shakira', 'latin,pop'], ['Gasolina', 'Daddy Yankee', 'latin,hip hop'],
  ['Clair de Lune', 'Claude Debussy', 'classical'], ['Gymnopédie No. 1', 'Erik Satie', 'classical'], ['Moonlight Sonata', 'Ludwig van Beethoven', 'classical'], ['Spring (The Four Seasons)', 'Antonio Vivaldi', 'classical'], ['Canon in D', 'Johann Pachelbel', 'classical'], ['Nocturne Op. 9 No. 2', 'Frédéric Chopin', 'classical'],
  // Added with the wider genre set: every genre has at least six songs, many with crossover tags.
  ['Black Hole Sun', 'Soundgarden', 'grunge,alternative'], ['Come as You Are', 'Nirvana', 'grunge,rock'], ['Alive', 'Pearl Jam', 'grunge,rock'], ['Would?', 'Alice in Chains', 'grunge,metal'], ['Man in the Box', 'Alice in Chains', 'grunge,metal'], ['Heart-Shaped Box', 'Nirvana', 'grunge,alternative'],
  ['Spoonman', 'Soundgarden', 'grunge,rock'], ['Today', 'The Smashing Pumpkins', 'alternative,grunge'], ['Back in Black', 'AC/DC', 'hard rock,metal'], ['Whole Lotta Love', 'Led Zeppelin', 'hard rock,classic rock,blues'], ['Sweet Child o’ Mine', 'Guns N’ Roses', 'hard rock,rock'], ['Livin’ on a Prayer', 'Bon Jovi', 'hard rock,pop'],
  ['Smoke on the Water', 'Deep Purple', 'hard rock,classic rock'], ['You Shook Me All Night Long', 'AC/DC', 'hard rock'], ['Jump', 'Van Halen', 'hard rock,pop'], ['Pour Some Sugar on Me', 'Def Leppard', 'hard rock'], ['Sugar, We’re Goin Down', 'Fall Out Boy', 'pop punk,emo'], ['All the Small Things', 'blink-182', 'pop punk'],
  ['The Middle', 'Jimmy Eat World', 'pop punk,emo,alternative'], ['Misery Business', 'Paramore', 'pop punk,emo'], ['Dammit', 'blink-182', 'pop punk'], ['Fat Lip', 'Sum 41', 'pop punk,punk'], ['Check Yes Juliet', 'We the Kings', 'pop punk,pop'], ['Dear Maria, Count Me In', 'All Time Low', 'pop punk,emo'],
  ['Mr. Jones', 'Counting Crows', 'alternative,rock'], ['Teenage Dirtbag', 'Wheatus', 'pop punk,alternative'], ['Take On Me', 'a-ha', 'new wave,synth pop'], ['Girls Just Want to Have Fun', 'Cyndi Lauper', 'new wave,pop'], ['Blue Monday', 'New Order', 'new wave,electronic'], ['Just Like Heaven', 'The Cure', 'new wave,alternative'],
  ['Don’t You Want Me', 'The Human League', 'new wave,synth pop'], ['Heart of Glass', 'Blondie', 'new wave,disco'], ['Love Will Tear Us Apart', 'Joy Division', 'new wave,alternative'], ['Tainted Love', 'Soft Cell', 'new wave,synth pop'], ['Welcome to the Black Parade', 'My Chemical Romance', 'emo,alternative'], ['I Miss You', 'blink-182', 'emo,pop punk'],
  ['Helena', 'My Chemical Romance', 'emo,alternative'], ['Pardon Me', 'Incubus', 'alternative,emo'], ['Through Being Cool', 'Saves the Day', 'emo,pop punk'], ['Ocean Avenue', 'Yellowcard', 'emo,pop punk'], ['Cover Me Up', 'Jason Isbell', 'americana,country'], ['The Weight', 'The Band', 'americana,classic rock'],
  ['Hurt', 'Johnny Cash', 'americana,country'], ['Bad Things', 'Jace Everett', 'americana,country,blues'], ['Both Sides, Now', 'Joni Mitchell', 'singer-songwriter,folk'], ['Yesterday', 'The Beatles', 'singer-songwriter,pop'], ['Hallelujah', 'Jeff Buckley', 'singer-songwriter,alternative'], ['Tangled Up in Blue', 'Bob Dylan', 'singer-songwriter,folk,classic rock'],
  ['The Night We Met', 'Lord Huron', 'indie,singer-songwriter'], ['Hey There Delilah', 'Plain White T’s', 'singer-songwriter,pop'], ['In the Mood', 'Glenn Miller', 'swing,jazz'], ['Sing, Sing, Sing', 'Benny Goodman', 'swing,jazz'], ['Cheek to Cheek', 'Ella Fitzgerald', 'swing,jazz'], ['Mack the Knife', 'Bobby Darin', 'swing,jazz'],
  ['Jump, Jive an’ Wail', 'Louis Prima', 'swing,jazz'], ['Come Fly with Me', 'Frank Sinatra', 'swing,jazz'], ['Straighten Up and Fly Right', 'Nat King Cole', 'swing,jazz'], ['Bring Me Sunshine', 'Dean Martin', 'swing,jazz'], ['The Girl from Ipanema', 'Stan Getz and João Gilberto', 'bossa nova,jazz'], ['Corcovado', 'Stan Getz and João Gilberto', 'bossa nova,jazz'],
  ['Desafinado', 'João Gilberto', 'bossa nova'], ['Wave', 'Antônio Carlos Jobim', 'bossa nova,jazz'], ['Mas Que Nada', 'Sérgio Mendes', 'bossa nova,latin'], ['Água de Beber', 'Astrud Gilberto', 'bossa nova,jazz'], ['Crazy in Love', 'Beyoncé', 'r&b,pop,hip hop'], ['No Scrubs', 'TLC', 'r&b,pop'],
  ['Untitled (How Does It Feel)', 'D’Angelo', 'r&b,soul'], ['Let’s Get It On', 'Marvin Gaye', 'r&b,soul'], ['Ex-Factor', 'Lauryn Hill', 'r&b,soul,hip hop'], ['Say My Name', 'Destiny’s Child', 'r&b,pop'], ['Adorn', 'Miguel', 'r&b,soul'], ['Redbone', 'Childish Gambino', 'r&b,funk'],
  ['Get You', 'Daniel Caesar', 'r&b,soul'], ['Kiss Me More', 'Doja Cat', 'r&b,pop'], ['Oh Happy Day', 'Edwin Hawkins Singers', 'gospel,soul'], ['Amazing Grace', 'Aretha Franklin', 'gospel,soul'], ['Total Praise', 'Richard Smallwood', 'gospel'], ['Stand', 'Donnie McClurkin', 'gospel'],
  ['Mary Don’t You Weep', 'Mahalia Jackson', 'gospel,blues'], ['Glory', 'Common and John Legend', 'gospel,hip hop,soul'], ['This Little Light of Mine', 'Sister Rosetta Tharpe', 'gospel,blues'], ['I Smile', 'Kirk Franklin', 'gospel,funk'], ['Wake Me Up', 'Avicii', 'edm,folk'], ['Levels', 'Avicii', 'edm,house'],
  ['Titanium', 'David Guetta', 'edm,pop'], ['Clarity', 'Zedd', 'edm,pop'], ['Don’t You Worry Child', 'Swedish House Mafia', 'edm,house'], ['Animals', 'Martin Garrix', 'edm,house'], ['Scary Monsters and Nice Sprites', 'Skrillex', 'edm,electronic'], ['Lean On', 'Major Lazer and DJ Snake', 'edm,dancehall,pop'],
  ['Your Love', 'Frankie Knuckles', 'house'], ['Show Me Love', 'Robin S', 'house,dance pop'], ['Music Sounds Better with You', 'Stardust', 'house,disco'], ['Spastik', 'Plastikman', 'techno'], ['Strings of Life', 'Rhythim Is Rhythim', 'techno,house'], ['Voodoo Ray', 'A Guy Called Gerald', 'techno,house'],
  ['Age of Love', 'Age of Love', 'techno,edm'], ['Better Off Alone', 'Alice Deejay', 'techno,dance pop'], ['Insomnia', 'Faithless', 'techno,house'], ['Atom Bomb', 'Fluke', 'techno,electronic'], ['Firestarter', 'The Prodigy', 'techno,electronic,punk'], ['Born Slippy', 'Underworld', 'techno,electronic'],
  ['Inner City Life', 'Goldie', 'drum and bass,electronic'], ['Original Nuttah', 'Shy FX and UK Apachi', 'drum and bass,dancehall'], ['Shimmer', 'Hybrid', 'drum and bass,electronic'], ['Tarantula', 'Pendulum', 'drum and bass,metal,electronic'], ['Know You Better', 'Chase and Status', 'drum and bass,r&b'], ['Heart Attack', 'Delilah', 'drum and bass,pop'],
  ['Brimstone', 'Rudimental', 'drum and bass,electronic'], ['Feel the Love', 'Rudimental', 'drum and bass,soul,electronic'], ['Teardrop', 'Massive Attack', 'ambient,electronic'], ['Weightless', 'Marconi Union', 'ambient'], ['An Ending (Ascent)', 'Brian Eno', 'ambient,classical'], ['Music for Airports 1/1', 'Brian Eno', 'ambient'],
  ['Porcelain', 'Moby', 'ambient,electronic'], ['Svefn-g-englar', 'Sigur Rós', 'ambient,indie'], ['Divenire', 'Ludovico Einaudi', 'ambient,classical'], ['Opening', 'Philip Glass', 'ambient,classical'], ['Affection', 'Jinsang', 'lo-fi,hip hop'], ['Coffee', 'Beabadoobee', 'lo-fi,indie'],
  ['Tadow', 'Masego and FKJ', 'lo-fi,jazz,r&b'], ['Dreams', 'Joakim Karud', 'lo-fi,electronic'], ['Shiloh Dynasty', 'Shiloh Dynasty', 'lo-fi,ambient'], ['Dancing on My Own', 'Robyn', 'synth pop,dance pop'], ['Running Up That Hill', 'Kate Bush', 'synth pop,alternative'], ['Genesis', 'Grimes', 'synth pop,electronic,indie'],
  ['Sweet Dreams', 'Eurythmics', 'synth pop,new wave'], ['West End Girls', 'Pet Shop Boys', 'synth pop,new wave,electronic'], ['Call Me', 'Blondie', 'synth pop,new wave'], ['Dance Monkey', 'Tones and I', 'dance pop,pop'], ['Dynamite', 'BTS', 'k-pop,dance pop,pop'], ['Don’t Start Now', 'Dua Lipa', 'dance pop,disco,pop'],
  ['Shut Up and Dance', 'Walk the Moon', 'dance pop,indie,pop'], ['Physical', 'Dua Lipa', 'dance pop,synth pop'], ['Gangnam Style', 'PSY', 'k-pop,dance pop,hip hop'], ['Butter', 'BTS', 'k-pop,pop,dance pop'], ['How You Like That', 'BLACKPINK', 'k-pop,hip hop,dance pop'], ['Kill This Love', 'BLACKPINK', 'k-pop,hip hop'],
  ['Super Shy', 'NewJeans', 'k-pop,dance pop'], ['Love Dive', 'IVE', 'k-pop,dance pop'], ['Fancy', 'TWICE', 'k-pop,pop'], ['Boy with Luv', 'BTS', 'k-pop,pop'], ['Mask Off', 'Future', 'trap,hip hop'], ['Bad and Boujee', 'Migos', 'trap,hip hop'],
  ['Sicko Mode', 'Travis Scott', 'trap,hip hop'], ['Rockstar', 'Post Malone', 'trap,hip hop,pop'], ['HUMBLE.', 'Kendrick Lamar', 'trap,hip hop'], ['Congratulations', 'Post Malone', 'trap,hip hop,pop'], ['Goosebumps', 'Travis Scott', 'trap,r&b,hip hop'], ['Money Trees', 'Kendrick Lamar', 'hip hop,r&b'],
  ['The Message', 'Grandmaster Flash', 'hip hop,funk'], ['A Message to You, Rudy', 'The Specials', 'ska,reggae'], ['Monkey Man', 'Toots and the Maytals', 'ska,reggae'], ['The Impression That I Get', 'The Mighty Mighty Bosstones', 'ska,punk,alternative'], ['Our House', 'Madness', 'ska,new wave,pop'], ['Rudie Can’t Fail', 'The Clash', 'ska,punk,reggae'],
  ['Sell Out', 'Reel Big Fish', 'ska,punk,pop punk'], ['Hold Your Head Up', 'Less Than Jake', 'ska,punk'], ['Get Busy', 'Sean Paul', 'dancehall,hip hop'], ['Temperature', 'Sean Paul', 'dancehall,hip hop'], ['Work', 'Rihanna', 'dancehall,pop,r&b'], ['Wild Thoughts', 'DJ Khaled', 'dancehall,latin,pop'],
  ['One Dance', 'Drake', 'dancehall,afrobeats,hip hop'], ['Murder She Wrote', 'Chaka Demus and Pliers', 'dancehall,reggae'], ['Bam Bam', 'Sister Nancy', 'dancehall,reggae'], ['Rude Boy', 'Rihanna', 'dancehall,pop'], ['Dákiti', 'Bad Bunny and Jhay Cortez', 'reggaeton,latin,trap'], ['Con Calma', 'Daddy Yankee', 'reggaeton,latin,dancehall'],
  ['Tití Me Preguntó', 'Bad Bunny', 'reggaeton,latin,trap'], ['Mi Gente', 'J Balvin and Willy William', 'reggaeton,latin,edm'], ['Danza Kuduro', 'Don Omar', 'reggaeton,latin,dance pop'], ['Taki Taki', 'DJ Snake and Ozuna', 'reggaeton,latin,edm'], ['Mayores', 'Becky G', 'reggaeton,latin,pop'], ['Essence', 'Wizkid', 'afrobeats,r&b'],
  ['Love Nwantiti', 'CKay', 'afrobeats,r&b,pop'], ['Calm Down', 'Rema', 'afrobeats,pop,r&b'], ['Water', 'Tyla', 'afrobeats,r&b,pop'], ['Ye', 'Burna Boy', 'afrobeats,dancehall'], ['Soweto', 'Victony', 'afrobeats,r&b'], ['Joro', 'Wizkid', 'afrobeats,r&b'],
  ['Last Last', 'Burna Boy', 'afrobeats,r&b'], ['The Man', 'The Killers', 'rock,indie,pop'], ['Heads Will Roll', 'Yeah Yeah Yeahs', 'indie,alternative,synth pop'], ['Take Me Out', 'Franz Ferdinand', 'indie,new wave,rock'], ['Dream On', 'Aerosmith', 'hard rock,classic rock'], ['Burning Down the House', 'Talking Heads', 'new wave,funk,rock'],
  ['Time After Time', 'Cyndi Lauper', 'pop,new wave'], ['Midnight Rider', 'The Allman Brothers Band', 'classic rock,blues,americana'], ['Wild Horses', 'The Rolling Stones', 'classic rock,country,americana'], ['Helplessly Hoping', 'Crosby, Stills and Nash', 'folk,classic rock'], ['Mad World', 'Gary Jules', 'singer-songwriter,alternative'], ['Chasing Cars', 'Snow Patrol', 'indie,pop,singer-songwriter'],
  ['Shallow', 'Lady Gaga and Bradley Cooper', 'pop,country,singer-songwriter'], ['Redemption Song', 'Bob Marley', 'reggae,folk,singer-songwriter'], ['Stir It Up', 'Bob Marley', 'reggae,soul'], ['Buffalo Soldier', 'Bob Marley', 'reggae'], ['Rock the Casbah', 'The Clash', 'punk,new wave,rock'], ['Is This Love', 'Bob Marley', 'reggae'],
  ['Soul Rebel', 'Bob Marley', 'reggae,soul'], ['Sorry', 'Justin Bieber', 'pop,dance pop,reggaeton'], ['Despacito (Remix)', 'Luis Fonsi and Justin Bieber', 'latin,reggaeton,pop'], ['Whenever, Wherever', 'Shakira', 'latin,pop'], ['Vivir Mi Vida', 'Marc Anthony', 'latin,pop'], ['La Bamba', 'Ritchie Valens', 'latin,rock'],
  ['Livin’ la Vida Loca', 'Ricky Martin', 'latin,pop,dance pop'], ['Smooth', 'Santana and Rob Thomas', 'latin,rock,pop'], ['Quimbara', 'Celia Cruz', 'latin,jazz'], ['Suavemente', 'Elvis Crespo', 'latin,dance pop'], ['Nuvole Bianche', 'Ludovico Einaudi', 'classical,ambient'], ['Ode to Joy', 'Ludwig van Beethoven', 'classical'],
  ['Lacrimosa', 'Wolfgang Amadeus Mozart', 'classical'], ['The Blue Danube', 'Johann Strauss II', 'classical'], ['Nessun dorma', 'Luciano Pavarotti', 'classical'], ['Rhapsody in Blue', 'George Gershwin', 'classical,jazz'], ['Dies Irae', 'Giuseppe Verdi', 'classical'], ['Experience', 'Ludovico Einaudi', 'classical,ambient'],
  ['Straight Outta Compton', 'N.W.A', 'hip hop'], ['Lovely Day', 'Bill Withers', 'soul,funk'], ['September', 'Earth, Wind and Fire', 'funk,disco,soul'], ['Get Lucky', 'Daft Punk', 'disco,funk,electronic'], ['Uptown Funk', 'Mark Ronson and Bruno Mars', 'funk,pop'], ['Good as Hell', 'Lizzo', 'pop,r&b,hip hop'],
  ['Shake It Out', 'Florence + The Machine', 'indie,pop'], ['Sweater Weather', 'The Neighbourhood', 'indie,alternative,r&b'], ['Riptide', 'Vance Joy', 'indie,folk,pop'], ['Home', 'Edward Sharpe and the Magnetic Zeros', 'indie,folk,americana'], ['Budapest', 'George Ezra', 'folk,indie,pop'], ['Ophelia', 'The Lumineers', 'folk,indie,americana'],
  ['Stairway to Heaven', 'Led Zeppelin', 'classic rock,hard rock,folk'], ['Walk This Way', 'Aerosmith', 'hard rock,funk,rock'], ['Highway to Hell', 'AC/DC', 'hard rock,metal'], ['Enter Sandman', 'Metallica', 'metal,hard rock'], ['Iron Man', 'Black Sabbath', 'metal,hard rock'],
  ['Basement', 'Dashboard Confessional', 'emo,singer-songwriter'], ['Highway Song', 'Blackberry Smoke', 'americana,country,classic rock'], ['Hold On', 'Alabama Shakes', 'americana,soul,blues'], ['Say You Won’t Let Go', 'James Arthur', 'pop,singer-songwriter'],
  ['Sunflower', 'Rex Orange County', 'lo-fi,indie,pop'], ['Roar', 'Katy Perry', 'dance pop,pop'], ['Break My Heart', 'Dua Lipa', 'dance pop,disco'], ['Taste', 'Sabrina Carpenter', 'dance pop,pop'],
  // Modern and electronic additions: IDM, downtempo, chill, trip hop, synthwave, chillwave, dubstep, hyperpop, shoegaze, post-rock, neo soul, amapiano.
  ['Roygbiv', 'Boards of Canada', 'idm,downtempo,ambient'], ['Dayvan Cowboy', 'Boards of Canada', 'idm,post-rock,ambient'], ['Telephasic Workshop', 'Boards of Canada', 'idm,ambient,downtempo'], ['Reach for the Dead', 'Boards of Canada', 'idm,ambient'], ['Avril 14th', 'Aphex Twin', 'idm,classical,ambient'], ['Xtal', 'Aphex Twin', 'idm,ambient,electronic'], ['Tommib', 'Squarepusher', 'idm,electronic'], ['Angel Echoes', 'Four Tet', 'idm,electronic,downtempo'],
  ['In the Waiting Line', 'Zero 7', 'downtempo,chillout,trip hop'], ['Lebanese Blonde', 'Thievery Corporation', 'downtempo,chillout'], ['Kiara', 'Bonobo', 'downtempo,electronic'], ['La Femme d’Argent', 'Air', 'downtempo,electronic,ambient'], ['A Walk', 'Tycho', 'downtempo,chillwave,ambient'], ['Soon It Will Be Cold Enough', 'Emancipator', 'downtempo,lo-fi,chillout'], ['Eple', 'Röyksopp', 'downtempo,electronic,chillout'], ['Time (You and I)', 'Khruangbin', 'downtempo,funk,chillout'],
  ['Energy 52', 'Cafe Del Mar', 'chillout,electronic,ambient'], ['Return to Innocence', 'Enigma', 'chillout,ambient'], ['Sexy Boy', 'Air', 'chillout,downtempo,pop'], ['At the River', 'Groove Armada', 'chillout,downtempo,trip hop'], ['Nice Weather for Ducks', 'Lemon Jelly', 'chillout,downtempo'], ['Breathe', 'Télépopmusik', 'chillout,downtempo,trip hop'], ['Why Does My Heart Feel So Bad?', 'Moby', 'chillout,ambient,electronic'], ['Smooth Operator', 'Sade', 'chillout,soul,jazz'],
  ['Angel', 'Massive Attack', 'trip hop,electronic,soul'], ['Glory Box', 'Portishead', 'trip hop,soul,jazz'], ['Sour Times', 'Portishead', 'trip hop,alternative'], ['Unfinished Sympathy', 'Massive Attack', 'trip hop,soul'], ['Hell Is Round the Corner', 'Tricky', 'trip hop,hip hop'], ['Rome Wasn’t Built in a Day', 'Morcheeba', 'trip hop,chillout,soul'], ['Building Steam with a Grain of Salt', 'DJ Shadow', 'trip hop,hip hop,electronic'], ['Gabriel', 'Lamb', 'trip hop,electronic,downtempo'],
  ['Nightcall', 'Kavinsky', 'synthwave,electronic,synth pop'], ['Sunset', 'The Midnight', 'synthwave,synth pop,chillwave'], ['Running in the Night', 'FM-84', 'synthwave,synth pop'], ['Turbo Killer', 'Carpenter Brut', 'synthwave,electronic,metal'], ['Tech Noir', 'Gunship', 'synthwave,electronic,synth pop'], ['A Real Hero', 'College and Electric Youth', 'synthwave,synth pop,chillwave'], ['On the Run', 'Timecop1983', 'synthwave,synth pop,chillwave'], ['Humans Are Such Easy Prey', 'Perturbator', 'synthwave,electronic'],
  ['Feel It All Around', 'Washed Out', 'chillwave,indie,synth pop'], ['Talamak', 'Toro y Moi', 'chillwave,indie,electronic'], ['Polish Girl', 'Neon Indian', 'chillwave,indie,synth pop'], ['Cyanide Sisters', 'Com Truise', 'chillwave,synthwave,electronic'], ['Despicable Dogs', 'Small Black', 'chillwave,indie'], ['Awake', 'Tycho', 'chillwave,downtempo,ambient'], ['Weekend', 'Wild Nothing', 'chillwave,indie,shoegaze'], ['Sleepyhead', 'Passion Pit', 'chillwave,indie,synth pop'],
  ['Bangarang', 'Skrillex', 'dubstep,edm'], ['Archangel', 'Burial', 'dubstep,electronic,ambient'], ['Midnight Request Line', 'Skream', 'dubstep,electronic'], ['I Can’t Stop', 'Flux Pavilion', 'dubstep,edm'], ['Promises', 'Nero', 'dubstep,drum and bass,edm'], ['Executioner', 'Excision', 'dubstep,edm'], ['Nuclear', 'Zomboy', 'dubstep,edm'], ['Everyday', 'Rusko', 'dubstep,reggae,edm'],
  ['money machine', '100 gecs', 'hyperpop,electronic'], ['800db cloud', '100 gecs', 'hyperpop,pop punk,electronic'], ['Vroom Vroom', 'Charli XCX', 'hyperpop,dance pop,electronic'], ['Immaterial', 'SOPHIE', 'hyperpop,dance pop,electronic'], ['astrid', 'glaive', 'hyperpop,emo,pop'], ['Every Night', 'Hannah Diamond', 'hyperpop,synth pop,dance pop'], ['Beautiful', 'A. G. Cook', 'hyperpop,electronic'], ['Flamboyant', 'Dorian Electra', 'hyperpop,dance pop,pop'],
  ['Only Shallow', 'My Bloody Valentine', 'shoegaze,alternative,indie'], ['When the Sun Hits', 'Slowdive', 'shoegaze,indie'], ['Alison', 'Slowdive', 'shoegaze,indie,ambient'], ['Vapour Trail', 'Ride', 'shoegaze,indie,alternative'], ['Heaven or Las Vegas', 'Cocteau Twins', 'shoegaze,indie,new wave'], ['Space Song', 'Beach House', 'shoegaze,indie,synth pop'], ['Archie, Marry Me', 'Alvvays', 'shoegaze,indie,pop'], ['Apocalypse', 'Cigarettes After Sex', 'shoegaze,indie,ambient'],
  ['Your Hand in Mine', 'Explosions in the Sky', 'post-rock,ambient,indie'], ['Storm', 'Godspeed You! Black Emperor', 'post-rock,ambient'], ['Take Me Somewhere Nice', 'Mogwai', 'post-rock,indie,shoegaze'], ['Hoppípolla', 'Sigur Rós', 'post-rock,indie,classical'], ['Mogwai Fear Satan', 'Mogwai', 'post-rock,metal,ambient'], ['The Mighty Rio Grande', 'This Will Destroy You', 'post-rock,ambient'], ['Washer', 'Slint', 'post-rock,alternative,indie'], ['First Breath After Coma', 'Explosions in the Sky', 'post-rock,ambient,indie'],
  ['On & On', 'Erykah Badu', 'neo soul,r&b,jazz'], ['Brown Sugar', 'D’Angelo', 'neo soul,r&b,funk'], ['A Long Walk', 'Jill Scott', 'neo soul,r&b,soul'], ['Ascension (Don’t Ever Wonder)', 'Maxwell', 'neo soul,r&b,soul'], ['Coming Home', 'Leon Bridges', 'neo soul,soul'], ['Is Your Love Big Enough?', 'Lianne La Havas', 'neo soul,soul,indie'], ['Nakamarra', 'Hiatus Kaiyote', 'neo soul,jazz,funk'], ['Come Down', 'Anderson .Paak', 'neo soul,funk,hip hop'],
  ['Mnike', 'Tyler ICU', 'amapiano,house,afrobeats'], ['Tanzania', 'Uncle Waffles', 'amapiano,house'], ['Ke Star', 'Focalistic', 'amapiano,hip hop,afrobeats'], ['Adiwele', 'Young Stunna', 'amapiano,afrobeats'], ['Sponono', 'Kabza De Small', 'amapiano,house'], ['Selece', 'Musa Keys', 'amapiano,afrobeats,house'], ['Amanikiniki', 'Kelvin Momo', 'amapiano,house'],
];

// Bulk songs live in lib/songs/*.js, loaded in filename order so ids stay stable.
// A file exports either [[title, artist, "g1,g2"], ...] or {packed: [[artist, "g1,g2", "title|title|..."], ...]}.
const fs = require('fs');
const path = require('path');
const { GENRES, sim } = require('./engine');
const OK = new Set(GENRES);
const BAD_TITLE = /\((live|cover|studio|acoustic|punk|metal|emo|remix)\)|\bf+u+c+k|shit|nigg|cunt/i;
// A file may also export {bridge: [[title, artist, "g1,g2"], ...]}: hand-picked crossover songs. They are added after
// everything else, without the per-genre and per-artist caps, so they never shift the ids of the songs before them.
// A song that is already in the catalogue is not added twice; it takes the bridge row's tags instead.
const curated = [];
// Artists whose songs move into a newer, finer genre (lower-cased artist -> genre). See lib/songs/zzz-genres.js.
const retags = new Map();
function extra() {
  const out = [];
  const dir = path.join(__dirname, 'songs');
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js')).sort()) {
    const m = require(path.join(dir, f));
    if (Array.isArray(m)) m.forEach((r) => out.push(r));
    else {
      (m.packed || []).forEach(([artist, g, titles]) => titles.split('|').forEach((t) => out.push([t.trim(), artist.replace(/\s*\([^)]*\)\s*$/, ''), g])));
      (m.bridge || []).forEach((r) => curated.push(r));
      (m.retag || []).forEach(([genre, artists]) => artists.forEach((a) => retags.set(a.toLowerCase(), genre)));
    }
  }
  return out;
}
// Normalised title|artist -> row index. Doubles as the duplicate check and lets bridge rows find their song in O(1)
// (a findIndex per bridge row made loading the catalogue quadratic: seconds at every server start).
const seen = new Map();
const perArtist = {};
const GENRE_CAP = 130; // keeps the catalogue balanced so no family drowns out the rest
const perGenre = {};
const ARTIST_CAP = 30; // lists are written hits-first; the tail of long lists is the least certain, so cap it
const rows = [];
const norm = (r) => (r[0] + '|' + r[1]).toLowerCase().replace(/\s*\([^)]*\)/g, '').replace(/[^a-z0-9|]+/g, '');
function add(r, bulk) {
  const genres = String(r[2]).split(',').map((x) => x.trim());
  if (bulk && (BAD_TITLE.test(r[0]) || !genres.length || genres.some((x) => !OK.has(x)))) return;
  const k = norm(r);
  if (seen.has(k)) return;
  if (bulk) { const a = r[1].toLowerCase(); if ((perArtist[a] || 0) >= ARTIST_CAP || (perGenre[genres[0]] || 0) >= (genres[0] === 'christmas' ? 260 : GENRE_CAP)) return; perArtist[a] = (perArtist[a] || 0) + 1; perGenre[genres[0]] = (perGenre[genres[0]] || 0) + 1; }
  seen.set(k, rows.length);
  rows.push([r[0], r[1], genres.slice(0, 3).join(',')]);
}
RAW.forEach((r) => add(r, false));
extra().forEach((r) => add(r, true));
// Finer genres for whole artists. The new genre leads; a holiday tag stays first so seasonal songs remain seasonal.
const HOLIDAY_TAGS = new Set(['christmas', 'halloween']);
for (const r of rows) {
  const g = retags.get(String(r[1]).toLowerCase());
  if (!g || !OK.has(g)) continue;
  const tags = r[2].split(',');
  if (tags.includes(g)) continue;
  // A song keeps at most three tags. When it is full, the new genre replaces the tag nearest to it (classic rock gives way to
  // southern rock), so the song's other sides (blues, country) are kept: they are what lets it bridge two guests.
  if (tags.length >= 3) {
    let drop = -1, near = -1;
    tags.forEach((t, i) => { if (!HOLIDAY_TAGS.has(t) && sim(g, t) > near) { near = sim(g, t); drop = i; } });
    if (drop >= 0) tags.splice(drop, 1);
  }
  const at = HOLIDAY_TAGS.has(tags[0]) ? 1 : 0;
  tags.splice(at, 0, g);
  r[2] = tags.slice(0, 3).join(',');
}
// A bridge row is authoritative: if the song is already in the catalogue it takes the row's tags (ids and order do not change),
// otherwise it is added. A row with a genre that is not canonical is skipped; test/genremap.test.js fails if that happens.
curated.forEach((r) => {
  const genres = String(r[2]).split(',').map((x) => x.trim());
  if (!genres.length || !genres.every((g) => OK.has(g))) return;
  const i = seen.get(norm(r)) ?? -1;
  if (i >= 0) rows[i][2] = genres.slice(0, 3).join(',');
  else add(r, false);
});

module.exports = rows.map((r, i) => ({ id: 'c' + i, title: r[0], artist: r[1], genres: r[2].split(',') }));
