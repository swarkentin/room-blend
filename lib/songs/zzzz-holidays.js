'use strict';
// Holiday songs in every style, so a holiday fan and a fan of almost any genre can share songs that are both: Christmas metal,
// Christmas salsa, Christmas K-pop, a Halloween song from a musical. The holiday tag comes first; the style tags follow.
// Added after everything else (like zz-bridges.js): a row whose song is already in the catalogue sets that song's tags, and new
// rows never move existing ids. Only real recordings belong here, by the artist named.
// Holiday songs play only while someone in the room has picked that holiday (lib/engine.js), so a song that merely sounds spooky
// ("Monster", "Ghosts 'n' Stuff") is not tagged Halloween: that would take it out of everyday play.
module.exports = {
  bridge: [
    // ---- Christmas in heavy styles ----
    ['Christmas Eve/Sarajevo 12/24', 'Trans-Siberian Orchestra', 'christmas,symphonic metal,prog rock'], ['Wizards in Winter', 'Trans-Siberian Orchestra', 'christmas,symphonic metal,prog rock'],
    ['A Mad Russian’s Christmas', 'Trans-Siberian Orchestra', 'christmas,symphonic metal,classical'], ['Christmas Canon Rock', 'Trans-Siberian Orchestra', 'christmas,symphonic metal,classical'],
    ['O Come All Ye Faithful', 'Twisted Sister', 'christmas,metal,hard rock'], ['Heavy Metal Christmas (The Twelve Days of Christmas)', 'Twisted Sister', 'christmas,metal,hard rock'],
    ['God Rest Ye Merry Gentlemen', 'Tony Iommi and Ronnie James Dio', 'christmas,metal'], ['Run Rudolph Run', 'Lemmy, Billy Gibbons and Dave Grohl', 'christmas,hard rock,rock and roll'],
    ['Jingle Hell', 'Christopher Lee', 'christmas,symphonic metal,metal'], ['Oh Come O Come Emmanuel', 'Halford', 'christmas,metal'], ['Christmas with the Devil', 'Spinal Tap', 'christmas,hard rock,metal'],
    ['Deck the Halls', 'August Burns Red', 'christmas,metalcore'], ['Carol of the Bells', 'August Burns Red', 'christmas,metalcore'],
    // ---- punk, emo, alternative, indie ----
    ['Little Drummer Boy', 'Bad Religion', 'christmas,punk'], ['White Christmas', 'Bad Religion', 'christmas,punk'],
    ['I Won’t Be Home for Christmas', 'blink-182', 'christmas,pop punk'], ['All I Want for Christmas Is You', 'My Chemical Romance', 'christmas,emo,pop punk'], ['Last Christmas', 'Jimmy Eat World', 'christmas,emo,alternative'],
    ['Christmas Lights', 'Coldplay', 'christmas,alternative,adult contemporary'], ['Christmas Wrapping', 'The Waitresses', 'christmas,new wave,post-punk'],
    ['Put the Lights on the Tree', 'Sufjan Stevens', 'christmas,indie folk'], ['That Was the Worst Christmas Ever!', 'Sufjan Stevens', 'christmas,indie folk'], ['Just Like Christmas', 'Low', 'christmas,indie,shoegaze'],
    ['Christmas Song', 'Phoebe Bridgers', 'christmas,indie folk,singer-songwriter'], ['Baby, Please Come Home', 'Death Cab for Cutie', 'christmas,indie,alternative'], ['Christmas Makes Me Cry', 'Kacey Musgraves', 'christmas,country pop,singer-songwriter'],
    ['Christmas Card from a Hooker in Minneapolis', 'Tom Waits', 'christmas,singer-songwriter,blues'], ['Thank God It’s Christmas', 'Queen', 'christmas,classic rock'],
    // ---- synth, dance and electronic ----
    ['Last Christmas', 'Wham!', 'christmas,synth pop,pop'], ['Wonderful Christmastime', 'Paul McCartney', 'christmas,synth pop,soft rock'], ['Do They Know It’s Christmas?', 'Band Aid', 'christmas,new wave,pop'],
    ['Every Day’s Like Christmas', 'Kylie Minogue', 'christmas,dance pop'], ['Jingle Bells', 'Crazy Frog', 'christmas,dance pop,edm'], ['Driving Home for Christmas', 'Chris Rea', 'christmas,soft rock'],
    ['Deck the Halls', 'Mannheim Steamroller', 'christmas,new age,electronic'], ['God Rest Ye Merry Gentlemen', 'Mannheim Steamroller', 'christmas,new age,electronic'], ['Stille Nacht', 'Mannheim Steamroller', 'christmas,new age,ambient'],
    ['Merry Christmas Mr. Lawrence', 'Ryuichi Sakamoto', 'christmas,ambient,soundtrack'], ['Oíche Chiúin (Silent Night)', 'Enya', 'christmas,new age,celtic'], ['And Winter Came...', 'Enya', 'christmas,new age,ambient'],
    // ---- hip hop and r&b ----
    ['Christmas Rappin’', 'Kurtis Blow', 'christmas,old school hip hop,funk'], ['Christmas in Harlem', 'Kanye West', 'christmas,hip hop,r&b'],
    ['Merry Christmas Lil’ Mama', 'Chance the Rapper and Jeremih', 'christmas,hip hop,r&b'],
    // ---- Asian pop ----
    ['Miracles in December', 'EXO', 'christmas,k-pop,adult contemporary'], ['First Snow', 'EXO', 'christmas,k-pop'], ['Christmas EveL', 'Stray Kids', 'christmas,k-pop'], ['Merry & Happy', 'TWICE', 'christmas,k-pop'],
    ['Snow Flower', 'V', 'christmas,k-pop,r&b'], ['Christmas Eve', 'Tatsuro Yamashita', 'christmas,j-pop'], ['Koibito ga Santa Claus', 'Yumi Matsutoya', 'christmas,j-pop'], ['Christmas Song', 'back number', 'christmas,j-pop'],
    // ---- Latin and Caribbean ----
    ['Feliz Navidad', 'José Feliciano', 'christmas,latin pop,latin'], ['Aires de Navidad', 'Héctor Lavoe and Willie Colón', 'christmas,salsa'],
    ['Esta Navidad', 'Héctor Lavoe and Willie Colón', 'christmas,salsa'], ['Navidad Sin Ti', 'Los Bukis', 'christmas,regional mexican,latin pop'], ['Blanca Navidad', 'Luis Miguel', 'christmas,latin pop,vocal jazz'],
    ['Drink a Rum', 'Lord Kitchener', 'christmas,soca'],
    // ---- country, bluegrass, rock and roll ----
    ['Christmas in Dixie', 'Alabama', 'christmas,classic country,country'], ['Hard Candy Christmas', 'Dolly Parton', 'christmas,classic country'], ['Pretty Paper', 'Willie Nelson', 'christmas,classic country'],
    ['Merry Christmas from the Family', 'Robert Earl Keen', 'christmas,americana'], ['Christmas Tree Farm', 'Taylor Swift', 'christmas,country pop,pop'], ['Christmas Cookies', 'George Strait', 'christmas,country'],
    ['Christmas Time’s A-Coming', 'Bill Monroe', 'christmas,bluegrass'], ['Jingle Bell Rock', 'Bobby Helms', 'christmas,rock and roll,classic country'], ['Rockin’ Around the Christmas Tree', 'Brenda Lee', 'christmas,rock and roll'],
    // ---- faith, stage and kids ----
    ['Mary, Did You Know?', 'Pentatonix', 'christmas,christian,adult contemporary'], ['Light of the World', 'Lauren Daigle', 'christmas,christian'], ['Noel', 'Chris Tomlin and Lauren Daigle', 'christmas,christian'],
    ['We Need a Little Christmas', 'Angela Lansbury', 'christmas,musicals'], ['Rudolph the Red-Nosed Reindeer', 'Gene Autry', 'christmas,children\'s music,classic country'], ['Frosty the Snowman', 'Gene Autry', 'christmas,children\'s music,classic country'],
    ['The Chipmunk Song (Christmas Don’t Be Late)', 'Alvin and the Chipmunks', 'christmas,children\'s music'], ['Grandma Got Run Over by a Reindeer', 'Elmo & Patsy', 'christmas,children\'s music,country'],
    ['I Want a Hippopotamus for Christmas', 'Gayla Peevey', 'christmas,children\'s music'], ['A Holly Jolly Christmas', 'Burl Ives', 'christmas,children\'s music,easy listening'], ['Must Be Santa', 'Bob Dylan', 'christmas,folk,children\'s music'],
    ['Carol of the Bells', 'Lindsey Stirling', 'christmas,classical,electronic'],
    // ---- Halloween across styles ----
    ['Spooky Scary Skeletons', 'Andrew Gold', 'halloween,pop,children\'s music'], ['Time Warp', 'Rocky Horror Picture Show Cast', 'halloween,musicals,rock and roll'],
    ['This Is Halloween', 'Danny Elfman', 'halloween,musicals,soundtrack'], ['Season of the Witch', 'Donovan', 'halloween,psychedelic rock,folk'],
    ['La Llorona', 'Chavela Vargas', 'halloween,regional mexican,latin'], ['Monster Mash', 'Bobby “Boris” Pickett', 'halloween,rock and roll,children\'s music'],
    // ---- more pop, glam and chill crossovers ----
    ['Last Christmas', 'Whigfield', 'christmas,dance pop,house'], ['I Wish It Could Be Christmas Everyday', 'Wizzard', 'christmas,hard rock,classic rock'], ['Lonely This Christmas', 'Mud', 'christmas,rock and roll,soft rock'],
    ['Merry Christmas Everyone', 'Shakin’ Stevens', 'christmas,rock and roll,pop'], ['Stop the Cavalry', 'Jona Lewie', 'christmas,new wave'], ['Mistletoe and Wine', 'Cliff Richard', 'christmas,adult contemporary'],
    ['Christmas Time Is Here', 'Khruangbin', 'christmas,psychedelic rock,downtempo'], ['Mistletoe', 'Justin Bieber', 'christmas,pop,reggae'],
  ],
};
