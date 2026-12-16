/**
 * Клубы АПЛ (`src-sport`, openfootball): единый словарь команды для
 * коллектора и оракула. Значение сущности — slug, подпись — по-русски,
 * `names` — как клуб назван в JSON сезона, `aliases` — русские и английские
 * обращения (словоформа узнаётся по морфологии: «Ливерпуля» → «Ливерпуль»).
 */

export interface SportTeam {
  /** Slug — значение сущности в базе и рамке. */
  value: string
  /** Русское название — для ответов и карточек. */
  label: string
  /** Названия клуба в JSON openfootball. */
  names: string[]
  /** Дополнительноые обращения вопроса; подпись уже входит в словарь. */
  aliases?: string[]
}

export const SPORT_TEAMS: readonly SportTeam[] = [
  { value: 'arsenal', label: 'Арсенал', names: ['Arsenal FC'], aliases: ['арсенал лондон'] },
  { value: 'aston-villa', label: 'Астон Вилла', names: ['Aston Villa FC'], aliases: ['вилла'] },
  { value: 'bournemouth', label: 'Борнмут', names: ['AFC Bournemouth'] },
  { value: 'brentford', label: 'Брентфорд', names: ['Brentford FC'] },
  {
    value: 'brighton',
    label: 'Брайтон',
    names: ['Brighton & Hove Albion FC'],
    aliases: ['брайтон энд хоув'],
  },
  { value: 'chelsea', label: 'Челси', names: ['Chelsea FC'] },
  { value: 'coventry', label: 'Ковентри', names: ['Coventry City FC'] },
  { value: 'crystal-palace', label: 'Кристал Пэлас', names: ['Crystal Palace FC'] },
  { value: 'everton', label: 'Эвертон', names: ['Everton FC'] },
  { value: 'fulham', label: 'Фулхэм', names: ['Fulham FC'] },
  { value: 'hull-city', label: 'Халл Сити', names: ['Hull City AFC'] },
  { value: 'ipswich', label: 'Ипсвич', names: ['Ipswich Town FC'] },
  { value: 'leeds', label: 'Лидс', names: ['Leeds United FC'], aliases: ['лидс юнайтед'] },
  { value: 'liverpool', label: 'Ливерпуль', names: ['Liverpool FC'] },
  {
    value: 'man-city',
    label: 'Манчестер Сити',
    names: ['Manchester City FC'],
    aliases: ['манчестер сити'],
  },
  {
    value: 'man-utd',
    label: 'Манчестер Юнайтед',
    names: ['Manchester United FC'],
    aliases: ['манчестер юнайтед'],
  },
  { value: 'newcastle', label: 'Ньюкасл', names: ['Newcastle United FC'] },
  {
    value: 'nottingham-forest',
    label: 'Ноттингем Форест',
    names: ['Nottingham Forest FC'],
  },
  { value: 'sunderland', label: 'Сандерленд', names: ['Sunderland AFC'] },
  { value: 'tottenham', label: 'Тоттенхэм', names: ['Tottenham Hotspur FC'] },
]

/** Открытый датасет openfootball: сезон → путь файла АПЛ. */
export function sportSeasonUrl(baseUrl: string, season: string): string {
  return `${baseUrl}/${season}/en.1.json`
}

/** Slug клуба по названию из JSON; null — клуб вне словаря АПЛ. */
export function sportTeamSlug(teamName: string): string | null {
  const found = SPORT_TEAMS.find((team) => team.names.includes(teamName))
  return found?.value ?? null
}
