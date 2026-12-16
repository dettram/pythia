import { getDb } from '../../db.js'
import {
  clamp01,
  cachedInsights,
  finalizeInsights,
  formatDayTime,
  formatRu,
  type InsightBase,
} from '../insight.js'
import { placeLabel } from './place.js'

const DAY_MS = 86_400_000
/** Радиус Земли, км — для расстояния по большой окружности. */
const EARTH_RADIUS_KM = 6371
/** Нормировка важности близости: событие в 20 000 км «не ближе», чем никакое. */
const DISTANCE_SIGNIFICANCE_KM = 20_000

export interface QuakeRef {
  id: string
  mag: number
  place: string | null
  time: string | null
}

/** Город-якорь для правила «самое близкое событие». */
export interface CityAnchor {
  /** Дательный падеж: «к Минску». */
  name: string
  lat: number
  lon: number
}

/** Минск и Варшава — города, к которым оракул меряет близость событий. */
export const ORACLE_CITIES: readonly CityAnchor[] = [
  { name: 'Минску', lat: 53.9, lon: 27.57 },
  { name: 'Варшаве', lat: 52.23, lon: 21.01 },
]

/**
 * Расстояние по большой окружности, км (формула гаверсинусов):
 * Минск — Варшава даёт ≈ 460 км, антиподы — ≈ половину окружности.
 */
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180
  const halfLat = Math.sin(((lat2 - lat1) * toRad) / 2)
  const halfLon = Math.sin(((lon2 - lon1) * toRad) / 2)
  const h = halfLat * halfLat + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * halfLon * halfLon
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(Math.sqrt(h), 1))
}

/** Событие с координатами очага. */
export interface LocalizedQuake {
  id: string
  mag: number | null
  place: string | null
  time: string | null
  latitude: number
  longitude: number
}

/** Ближайший из городов-якорей и расстояние до него, км; без городов — null. */
export function nearestCity(
  event: Pick<LocalizedQuake, 'latitude' | 'longitude'>,
  cities: readonly CityAnchor[] = ORACLE_CITIES,
): { city: CityAnchor; distanceKm: number } | null {
  let best: { city: CityAnchor; distanceKm: number } | null = null
  for (const city of cities) {
    const distanceKm = haversineKm(event.latitude, event.longitude, city.lat, city.lon)
    if (best == null || distanceKm < best.distanceKm) {
      best = { city, distanceKm }
    }
  }
  return best
}

/** Правило: крупнейшее событие за 7 дней, с местом. */
export function biggestWeekInsight(row: QuakeRef | null): InsightBase | null {
  if (!row) {
    return null
  }
  const place = row.place ? `Место — ${placeLabel(row.place)}` : 'Место не указано'
  return {
    id: `geo:biggest-week:${row.id}`,
    kind: 'extreme',
    title: `Крупнейшее за неделю: магнитуда ${formatRu(row.mag, 1)}`,
    detail: `${place}${row.time ? `, ${formatDayTime(row.time)} UTC` : ''}; за последние 7 дней`,
    significance: clamp01(row.mag / 8),
    observedAt: row.time,
    refId: row.id,
    refLabel: placeLabel(row.place),
  }
}

export interface DailyCountInput {
  /** Толчков за последние сутки. */
  last24h: number
  /** Толчков за последние 7 дней. */
  weekCount: number
}

/**
 * Правило: число толчков за сутки против среднего за неделю.
 * Норма — недельное число, делённое на 7; отклонение больше 30 % — заметка о сдвиге.
 */
export function dailyCountInsight(input: DailyCountInput): InsightBase | null {
  const dailyAverage = input.weekCount / 7
  if (!Number.isFinite(dailyAverage) || dailyAverage <= 0) {
    return null
  }
  const ratio = input.last24h / dailyAverage
  const shifted = Math.abs(ratio - 1) >= 0.3
  const title = shifted
    ? `Землетрясений ${ratio > 1 ? 'больше' : 'меньше'} обычного: ${formatRu(input.last24h)} ${pluralQuakes(input.last24h)} за сутки`
    : `За сутки ${formatRu(input.last24h)} ${pluralQuakes(input.last24h)} — на уровне недельной нормы`
  return {
    id: 'geo:daily-count',
    kind: shifted ? 'change' : 'fact',
    title,
    detail: `За сутки — ${formatRu(input.last24h)}, в среднем за неделю — ${formatRu(dailyAverage, 1)} в день (толчки от магнитуды 4,5)`,
    significance: clamp01(Math.abs(ratio - 1)),
    observedAt: null,
    refId: null,
    refLabel: null,
  }
}

/** Русское склонение «толчок/толчка/толчков». */
export function pluralQuakes(count: number): string {
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) {
    return 'толчок'
  }
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return 'толчка'
  }
  return 'толчков'
}

/**
 * Правило: событие, ближайшее к Минску и Варшаве, — расстояние по координатам
 * очага (большая окружность). Заменяет прежнее «самое сильное за сутки»:
 * близость к дому сильнее говорит читателю, чем очередной рекорд магнитуды.
 */
export function closestCityInsight(
  event: LocalizedQuake | null,
  cities: readonly CityAnchor[] = ORACLE_CITIES,
): InsightBase | null {
  if (!event) {
    return null
  }
  const nearest = nearestCity(event, cities)
  if (!nearest) {
    return null
  }
  const km = Math.round(nearest.distanceKm)
  const place = event.place ? `Место — ${placeLabel(event.place)}` : 'Место не указано'
  const magnitude = event.mag == null ? '' : `, магнитуда ${formatRu(event.mag, 1)}`
  return {
    id: `geo:closest-city:${event.id}`,
    kind: 'extreme',
    title: `Ближе всего к ${nearest.city.name} — ${formatRu(km)} км`,
    detail: `${place}${magnitude}${event.time ? `, ${formatDayTime(event.time)} UTC` : ''}`,
    significance: clamp01(1 - nearest.distanceKm / DISTANCE_SIGNIFICANCE_KM),
    observedAt: event.time,
    refId: event.id,
    refLabel: placeLabel(event.place),
  }
}

/** Наблюдения гео: три правила над собранными событиями. */
export function computeGeoInsights(): InsightBase[] {
  return cachedInsights('geo', () => {
    const db = getDb()
    const dayAgo = new Date(Date.now() - DAY_MS).toISOString()
    const weekAgo = new Date(Date.now() - 7 * DAY_MS).toISOString()
    const biggest = db
      .prepare(
        `SELECT id, mag, place, time
         FROM quake_events
         WHERE time >= ? AND mag IS NOT NULL
         ORDER BY mag DESC, time DESC
         LIMIT 1`,
      )
      .get(weekAgo) as QuakeRef | undefined
    const localized = db
      .prepare(
        `SELECT id, mag, place, time, latitude, longitude
         FROM quake_events
         WHERE latitude IS NOT NULL AND longitude IS NOT NULL`,
      )
      .all() as Array<{
      id: string
      mag: number | null
      place: string | null
      time: string | null
      latitude: number
      longitude: number
    }>
    let closest: LocalizedQuake | null = null
    let closestKm = Number.POSITIVE_INFINITY
    for (const event of localized) {
      const nearest = nearestCity(event)
      if (nearest != null && nearest.distanceKm < closestKm) {
        closest = event
        closestKm = nearest.distanceKm
      }
    }
    const last24h = (
      db.prepare(`SELECT count(*) AS c FROM quake_events WHERE time >= ?`).get(dayAgo) as {
        c: number
      }
    ).c
    const weekCount = (
      db.prepare(`SELECT count(*) AS c FROM quake_events WHERE time >= ?`).get(weekAgo) as {
        c: number
      }
    ).c
    return finalizeInsights([
      biggestWeekInsight(biggest ?? null),
      dailyCountInsight({ last24h, weekCount }),
      closestCityInsight(closest),
    ])
  })
}
