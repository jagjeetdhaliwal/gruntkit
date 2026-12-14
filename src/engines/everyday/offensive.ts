// Words kept out of anything drawn at random for a general audience (classroom and party
// games, writing prompts): slurs, swearing, and sexual or crude words, with their plurals and
// other forms. Whole words only, so a clean word that merely contains one is never caught.
// Word finders that list every match for letters the user typed keep these words but put them
// last (see order() in words.ts).

const WORDS = `
arse arsehole arseholes arses ass asses asshole assholes asswipe asswipes badass badassed badasses
bastard bastardly bastards bastardy bitch bitched bitcheries bitchery bitches bitchier bitchiest bitchily
bitchiness bitching bitchy blowjob blowjobs bollocks boob boobed boobie boobies boobing boobs booby bugger
buggered buggeries buggering buggers buggery bullshit bullshits bullshitted bullshitting chickenshit
chickenshits chink chinks clitoral clitoris clitorises cock cocks cocksucker cocksuckers cocksucking coon
coons crap crapped crapper crappers crappier crappiest crapping crappy cum cums cunt cunts dago dagoes dagos
damn damndest damned damns darkie darkies darky dick dickhead dickheads dicks dildo dildoe dildoes dildos
douche douchebag douchebags douches dumbass dumbasses dyke dykes dykey erection erections erotic erotica
erotically eroticism fag fagged fagging faggot faggots faggoty faggy fags fuck fucked fucker fuckers
fucking fucks fuckup fuckups goddam goddammed goddamming goddamn goddamned goddamning goddamns goddams
gook gooks gringo gringos gyp gypped gypper gyppers gypping gyps gypster gypsters handjob handjobs hebe
hebes hell hellhole hellholes hells helluva homo homos honkie honkies honky hooker hookers horny horseshit
horseshits incest incests incestuous injun injuns jackass jackasses jap japs jizz kafir kafirs kaffir
kaffirs kickass kike kikes kinky kraut krauts masturbate masturbated masturbates masturbating
masturbation masturbations masturbator masturbators masturbatory midget midgets mongoloid mongoloids
motherfucker motherfuckers motherfucking multiorgasmic nigga niggas niggard niggardliness niggardly
niggards nigger niggers nonorgasmic nympho nymphomania nymphomaniac nymphomaniacs nymphos orgasm
orgasmic orgasms orgies orgy outbitch outbitched outbitches outbitching paedophile paedophiles pedophile
pedophiles pedophilia penis penises pervert perverted perverts pickaninnies pickaninny pimp pimped
pimping pimps piss pissant pissants pissed pisser pissers pisses pissing porn pornier porniest porno
pornographer pornographers pornographic pornographically pornographies pornography pornos porns porny
postorgasmic prick pricks pubes pubic pussies pussiest pussy putz putzes raghead ragheads rape raped rapes
raping rapist rapists redneck rednecks redskin redskins retard retardate retardates retarded retards
sambo sambos schlong schlongs schmuck schmucks scrota scrotal scrotum scrotums semen semipornographic
semipornography sex sexed sexes sexier sexiest sexing sexual sexualities sexuality sexually sexy shag
shagged shagging shags shit shithead shitheads shits shitted shittier shittiest shitting shitty skank
skanks skanky slag slags slut sluts sluttier sluttiest sluttish slutty smartass smartasses spaz spazzes
spic spick spicks spics squaw squaws superbitch superbitches superorgasm superorgasms testicle testicles
tit tits titties titty tosser tossers towelhead towelheads turd turds twat twats vagina vaginae vaginal
vaginas wank wanked wanker wankers wanking wanks wetback wetbacks whitey whiteys whore whored whoredom
whoredoms whorehouse whorehouses whoremaster whoremasters whoremonger whoremongers whores whoreson
whoresons whoring whorish wop wops yid yids
`;

export const OFFENSIVE: ReadonlySet<string> = new Set(WORDS.trim().split(/\s+/));

/** Whether a word (any case) is on the list. */
export const isOffensive = (word: string): boolean => OFFENSIVE.has(word.toLowerCase());
