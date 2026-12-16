/**
 * Спорт — английская Премьер-лига (`src-sport`, открытый датасет
 * openfootball): сезонные JSON с матчами и счётом. Матч со счётом даёт
 * строку в `sport_matches` и две строки в `sport_team_games` (по одной
 * на команду: забитые и пропущенные мячи) — ряды оракула считают матчи
 * и голы по окнам, рейтинг команды идёт по(slug) из словаря клубов.
 * Клуб вне словаря пропускается: ряд без значения сущности не хранится.
 */

import { getDb } from '../../db.js'
import { SPORT } from '../config.js'
import { fetchJson } from '../http.js'
import { sportSeasonUrl, sportTeamSlug } from '../../domains/sport/teams.js'

/** Матч в JSON openfootball: дата, команды и счёт по таймам. */
export interface OpenFootballMatch {
  round?: string
  date: string
  time?: string
  team1: string
  team2: string
  score?: { ht?: [number, number]; ft?: [number, number] } | null
}

/** Сезон openfootball: имя и плоский список матчей. */
export interface OpenFootballSeason {
  name?: string
  matches?: OpenFootballMatch[]
}

/** Найденный счёт матча: полный счёт времени (ft). */
export function matchScore(match: OpenFootballMatch): [number, number] | null {
  const ft = match.score?.ft
  if (ft == null || ft.length !== 2 || ft[0] == null || ft[1] == null) {
    return null
  }
  return [ft[0], ft[1]]
}

export interface SportMatchRow {
  season: string
  playedAt: string
  home: string
  away: string
  homeGoals: number
  awayGoals: number
  label: string
}

export interface SportTeamGameRow {
  season: string
  playedAt: string
  team: string
  opponent: string
  goalsFor: number
  goalsAgainst: number
}

/** Матчи сезона в строки хранилища; клубы вне словаря пропускаются. */
export function seasonToRows(
  season: string,
  data: OpenFootballSeason,
): { matches: SportMatchRow[]; teamGames: SportTeamGameRow[] } {
  const matches: SportMatchRow[] = []
  const teamGames: SportTeamGameRow[] = []
  for (const match of data.matches ?? []) {
    const score = matchScore(match)
    if (score == null) {
      continue
    }
    const home = sportTeamSlug(match.team1)
    const away = sportTeamSlug(match.team2)
    if (home == null || away == null || match.date == null) {
      continue
    }
    const [homeGoals, awayGoals] = score
    const playedAt = `${match.date}T00:00:00Z`
    matches.push({
      season,
      playedAt,
      home,
      away,
      homeGoals,
      awayGoals,
      label: `${match.team1} — ${match.team2} ${homeGoals}:${awayGoals}`,
    })
    teamGames.push({
      season,
      playedAt,
      team: home,
      opponent: away,
      goalsFor: homeGoals,
      goalsAgainst: awayGoals,
    })
    teamGames.push({
      season,
      playedAt,
      team: away,
      opponent: home,
      goalsFor: awayGoals,
      goalsAgainst: homeGoals,
    })
  }
  return { matches, teamGames }
}

const INSERT_MATCH = `
  INSERT INTO sport_matches (season, played_at, home, away, home_goals, away_goals, label)
  VALUES (@season, @playedAt, @home, @away, @homeGoals, @awayGoals, @label)
  ON CONFLICT (season, played_at, home, away) DO UPDATE SET
    home_goals = excluded.home_goals,
    away_goals = excluded.away_goals,
    label = excluded.label
`

const INSERT_TEAM_GAME = `
  INSERT INTO sport_team_games (season, played_at, team, opponent, goals_for, goals_against)
  VALUES (@season, @playedAt, @team, @opponent, @goalsFor, @goalsAgainst)
  ON CONFLICT (season, played_at, team, opponent) DO UPDATE SET
    goals_for = excluded.goals_for,
    goals_against = excluded.goals_against
`

/** Один сезон → upsert; возвращает число строк матчей и игр команд. */
async function collectSeason(season: string): Promise<{ matches: number; games: number }> {
  const url = sportSeasonUrl(SPORT.baseUrl, season)
  const data = await fetchJson<OpenFootballSeason>(url)
  const { matches, teamGames } = seasonToRows(season, data)
  const db = getDb()
  const insertMatch = db.prepare(INSERT_MATCH)
  const insertGame = db.prepare(INSERT_TEAM_GAME)
  let matchesWritten = 0
  let gamesWritten = 0
  const writeAll = db.transaction(() => {
    for (const row of matches) {
      matchesWritten += insertMatch.run(row).changes
    }
    for (const row of teamGames) {
      gamesWritten += insertGame.run(row).changes
    }
  })
  writeAll()
  return { matches: matchesWritten, games: gamesWritten }
}

export interface SportCollectResult {
  inserted: number
  updated: number
}

/** Прогон сбора: все настроенные сезоны подряд. */
export async function collectSport(): Promise<SportCollectResult> {
  const db = getDb()
  const countOf = (): number =>
    (db.prepare('SELECT count(*) AS c FROM sport_matches').get() as { c: number }).c
  const before = countOf()
  let written = 0
  for (const season of SPORT.seasons) {
    const { matches } = await collectSeason(season)
    written += matches
  }
  const inserted = countOf() - before
  return { inserted, updated: written - inserted }
}
