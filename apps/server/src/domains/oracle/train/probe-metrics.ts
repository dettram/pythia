// Описатели показателей для независимого замера значений.
import { metricCatalog } from '../catalog.js'

const WANTED = [
  'weather.temperature',
  'weather.precipitation',
  'weather.wind',
  'weather.humidity',
  'air.aqi',
  'air.pm25',
  'air.pm10',
  'carbon.intensity',
  'fx.rate',
  'space.kp_index',
  'space.solar_wind_speed',
  'geo.quakes',
  'hn.stories',
]
for (const metric of metricCatalog) {
  if (!WANTED.includes(metric.id)) continue
  const series = metric.series
  console.log(
    `${metric.id} · ${metric.label} · ${metric.unit ?? '—'} · supports=${metric.supports.join(',')} · entity=${metric.entityKind ?? '—'} · agg=${metric.defaultAggregate}`,
  )
  console.log(
    `   series: table=${series?.table ?? '—'} time=${series?.time ?? '—'} value=${series?.value ?? '—'} entity=${series?.entityColumn ?? '—'} where=${series?.where ?? '—'}`,
  )
  console.log(
    `   period=${JSON.stringify(metric.defaultPeriod ?? null)} levels=${metric.levels ? 'да' : 'нет'}`,
  )
}
