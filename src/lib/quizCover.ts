const topics = {
  globe:
    /(?:^|[^\p{L}])(?:geograph|countr|capital|world|геогр|краін|столиц|сталіц|стран|свет|świat|swiat|kraj|stolic)/iu,
  history: /(?:^|[^\p{L}])(?:histor|истор|гістор|starożyt|древн)/iu,
  music: /(?:^|[^\p{L}])(?:music|song|м[уы]з[ыи]к|песн|muzy|piosen)/iu,
  film: /(?:^|[^\p{L}])(?:movie|film|cinema|кино|кіно|фільм|фильм|kino)/iu,
  nature:
    /(?:^|[^\p{L}])(?:natur|mountain|landscape|природ|прырод|przyrod|góry)/iu,
  animals: /(?:^|[^\p{L}])(?:animal|pets|животн|жывёл|звяр|звер|zwierz)/iu,
  science:
    /(?:^|[^\p{L}])(?:scien|chem|physic|наук|навук|хими|хімі|физик|фізік|nauk|fizyk)/iu,
  space: /(?:^|[^\p{L}])(?:space|planet|astron|косм|планет|астрон|kosmos)/iu,
  food: /(?:^|[^\p{L}])(?:food|cook|cuisine|кухн|кулинар|кулінар|еда|ежа|kuchni|gotowan|jedzen)/iu,
  sports: /(?:^|[^\p{L}])(?:sport|football|soccer|спорт|футбол|футбал|piłk)/iu,
  books: /(?:^|[^\p{L}])(?:book|literat|книг|кніг|литерат|літарат|książ)/iu,
  family: /(?:^|[^\p{L}])(?:famili|family|семь|семей|сям|rodzin)/iu,
  party:
    /(?:^|[^\p{L}])(?:party|birthday|celebrat|праздник|рождени|свят|нарадж|urodzin|świę)/iu,
  pictures:
    /(?:^|[^\p{L}])(?:picture|photo|image|фото|фота|картин|малюн|zdję|obraz)/iu,
  travel: /(?:^|[^\p{L}])(?:travel|путешеств|падарож|podróż)/iu,
  plants:
    /(?:^|[^\p{L}])(?:plant|flower|garden|цветы|растени|раслін|квет|kwiat|ogród)/iu,
  art: /(?:^|[^\p{L}])(?:art(?:s|ist)?(?:$| )|paint|искусств|живопис|мастац|sztuk|malar)/iu,
  cars: /(?:^|[^\p{L}])(?:cars|transport|авто|аўта|машин|машын|samoch)/iu,
  games: /(?:^|[^\p{L}])(?:games|игр|гульн|gry)/iu,
  weather: /(?:^|[^\p{L}])(?:weather|climate|погод|надвор|клим|клім|pogod)/iu,
  quiz: /(?:^|[^\p{L}])(?:trivia|general knowledge|эруди|эруды|wiedza)/iu,
  star: /(?:^|[^\p{L}])(?:star|звезд|звёзд|зорк|gwiazd)/iu,
  cup: /(?:^|[^\p{L}])(?:champion|чемпион|чэмпіён|mistrz)/iu,
  puzzle: /(?:^|[^\p{L}])(?:puzzle|riddle|загад|łamig)/iu,
} as const
export type CoverKey = keyof typeof topics
export const coverKeys = Object.keys(topics) as CoverKey[]
export function parseCover(value: unknown): CoverKey | null {
  return typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(topics, value)
    ? (value as CoverKey)
    : null
}
const fallback = ["quiz", "star", "cup", "puzzle"] as const
export function suggestCover(title: string, id: string): CoverKey {
  const match = coverKeys.find((key) => topics[key].test(title))
  if (match) return match
  let hash = 0
  for (const char of id) hash = (Math.imul(31, hash) + char.charCodeAt(0)) >>> 0
  return fallback[hash % fallback.length]!
}
