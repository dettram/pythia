/**
 * Описатель показателя курсов для реестра оракула: курс валюты к евро
 * (сколько единиц валюты за евро); при двух валютах в рамке — валюта к валюте
 * (пара считает общий ряд по датам: курс котировки / курс базы).
 */

import type { MetricDescriptor } from '../oracle/catalog.js'

const WEEK: MetricDescriptor['defaultPeriod'] = { kind: 'lastDays', days: 7 }

export const financeMetrics: MetricDescriptor[] = [
  {
    id: 'fx.rate',
    sourceId: 'src-fx',
    label: 'Курс валюты',
    about:
      'курс валюты к евро: сколько стоит доллар, иена, злотый и другие деньги, денежная единица, биржевой курс, подорожал или подешевел, норвежская крона, датская крона, шведская крона, чешская крона, исландская крона, австралийский доллар, канадский доллар, новозеландский доллар, гонконгский доллар, сингапурский доллар, швейцарский франк, мексиканское песо, филиппинское песо, индийская рупия, индонезийская рупия, румынский лей',
    entityKind: 'currency',
    supports: ['last', 'avg', 'max', 'min', 'change', 'compare'],
    defaultAggregate: 'last',
    worse: null,
    change: 'percent',
    kind: 'series',
    granularity: 'day',
    series: {
      table: 'fx_rates',
      time: 'date',
      value: 'rate',
      entityColumn: 'currency',
      where: 'rate IS NOT NULL',
    },
    defaultPeriod: WEEK,
  },
]
