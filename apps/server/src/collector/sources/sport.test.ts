import { describe, expect, it } from 'vitest'

import { matchScore, seasonToRows, type OpenFootballSeason } from './sport.js'

const SEASON: OpenFootballSeason = {
  name: 'English Premier League 2026/27',
  matches: [
    {
      date: '2026-12-13',
      team1: 'Liverpool FC',
      team2: 'Everton FC',
      score: { ht: [1, 0], ft: [2, 1] },
    },
    {
      date: '2026-12-14',
      team1: 'Arsenal FC',
      team2: 'Chelsea FC',
      score: { ht: [0, 0] },
    },
    {
      date: '2026-12-14',
      team1: 'Зенит',
      team2: 'Chelsea FC',
      score: { ht: [1, 0], ft: [1, 0] },
    },
    { date: '2026-12-15', team1: 'Fulham FC', team2: 'Tottenham Hotspur FC' },
  ],
}

describe('коллектор спорта: сезон openfootball', () => {
  it('счёт берётся из полного времени (ft), по таймам не считается', () => {
    expect(matchScore(SEASON.matches![0]!)).toEqual([2, 1])
    // Без полного счёта матч не сыгран.
    expect(matchScore(SEASON.matches![1]!)).toBeNull()
    expect(matchScore(SEASON.matches![3]!)).toBeNull()
  })

  it('сыгранный матч — строка матчей и две строки команд', () => {
    const { matches, teamGames } = seasonToRows('2026-27', SEASON)
    // Матч с чужим клубом и матч без счёта не хранятся.
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({
      season: '2026-27',
      playedAt: '2026-12-13T00:00:00Z',
      home: 'liverpool',
      away: 'everton',
      homeGoals: 2,
      awayGoals: 1,
    })
    expect(matches[0]?.label).toBe('Liverpool FC — Everton FC 2:1')
    expect(teamGames).toHaveLength(2)
    expect(teamGames[0]).toMatchObject({
      team: 'liverpool',
      opponent: 'everton',
      goalsFor: 2,
      goalsAgainst: 1,
    })
    expect(teamGames[1]).toMatchObject({
      team: 'everton',
      opponent: 'liverpool',
      goalsFor: 1,
      goalsAgainst: 2,
    })
  })
})
