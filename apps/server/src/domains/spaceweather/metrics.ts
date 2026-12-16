/**
 * Описатели показателей космической погоды для реестра оракула: геомагнитный
 * индекс Kp (официальный трёхчасовой ряд NOAA), скорость солнечного ветра и
 * суточные числа солнечных пятен SILSO. Сущностей у показателей нет — вопрос
 * о них всегда о планете в целом. Метки времени — ISO 8601 по UTC.
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

/** Текущее состояние — период по умолчанию показателей космической погоды. */
const NOW: MetricDescriptor['defaultPeriod'] = { kind: 'now' }

/** Уровни геомагнитной активности по шкале Kp: пороги снизу вверх. */
const KP_LEVELS: NonNullable<MetricDescriptor['levels']> = [
  { from: 0, label: 'спокойно' },
  { from: 5, label: 'слабая буря' },
  { from: 6, label: 'умеренная' },
  { from: 7, label: 'сильная' },
  { from: 8, label: 'экстремальная' },
]

export const spaceweatherMetrics: MetricDescriptor[] = [
  {
    id: 'space.kp_index',
    sourceId: 'src-spaceweather',
    label: 'Индекс Kp',
    about:
      'геомагнитный индекс Kp: магнитная буря, геомагнитная буря, была ли буря, сильная буря, магнитные бури, возмущение магнитного поля Земли, космическая погода, спокойствие, геомагнитный фон, геомагнитная обстановка',
    entityKind: null,
    supports: ['last', 'avg', 'max', 'min'],
    defaultAggregate: 'last',
    worse: 'higher',
    change: 'percent',
    kind: 'series',
    granularity: 'hour',
    series: {
      // официальный трёхчасовой ряд; минутный (series = '1m') — оценка, не шкала
      table: 'kp_index',
      time: 'observed_at',
      value: 'kp',
      where: "series = '3h' AND kp IS NOT NULL",
    },
    levels: KP_LEVELS,
    defaultPeriod: NOW,
  },
  {
    id: 'space.solar_wind_speed',
    sourceId: 'src-spaceweather',
    label: 'Скорость солнечного ветра',
    unit: 'км/с',
    about:
      'солнечный ветер: поток плазмы от Солнца, километры в секунду, возмущения после солнечных вспышек, с какой скоростью дует, усилился или ослаб, дует сейчас',
    entityKind: null,
    supports: ['last', 'avg', 'max', 'change'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'hour',
    series: {
      table: 'solar_wind',
      time: 'observed_at',
      value: 'speed',
      where: 'speed IS NOT NULL',
    },
    defaultPeriod: NOW,
  },
  {
    id: 'space.sunspots',
    sourceId: 'src-spaceweather',
    label: 'Солнечные пятна',
    about:
      'солнечные пятна на Солнце: число пятен, солнечная активность, активность солнца, пятна на солнце, цикл светила, солнечная активность в среднем',
    entityKind: null,
    supports: ['last', 'avg', 'max', 'min', 'change'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    series: {
      table: 'sunspot_number',
      time: 'date',
      value: 'sn',
      where: 'sn IS NOT NULL',
    },
    defaultPeriod: NOW,
  },
]
