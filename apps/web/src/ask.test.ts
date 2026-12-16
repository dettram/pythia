import { parse } from 'graphql'
import { describe, expect, it } from 'vitest'
import {
  askAirWord,
  askCurrency,
  askEnergyWord,
  askFxWord,
  askLocation,
  askQuakeTerm,
  askSections,
  askTerm,
  buildAskQueryString,
  buildAskVariables,
  collectAskSections,
  countAskSubgraphs,
  type AskOracleData,
} from './ask'

const DATA: AskOracleData = {
  hn: {
    total: 12,
    items: [
      {
        id: '1',
        title: 'Python 3.13 released',
        points: 120,
        comments: 40,
        createdAt: '2026-12-01T10:00:00Z',
        author: { name: 'ada' },
      },
    ],
  },
  wiki: {
    total: 3,
    items: [
      {
        id: 'Python_(programming_language)',
        title: 'Python_(programming_language)',
        viewsTotal: 120000,
        daysTracked: 5,
      },
    ],
  },
  weatherLocations: [{ name: 'minsk' }, { name: 'warsaw' }],
  weatherRows: {
    total: 25344,
    items: [
      {
        observedAt: '2026-12-07T13:00',
        temperature: -2.1,
        humidity: 86,
        windSpeed: 3.4,
        location: { name: 'minsk' },
      },
    ],
  },
  airRows: {
    total: 25728,
    items: [
      {
        id: 'minsk:2026-12-07T23:00',
        observedAt: '2026-12-07T23:00',
        pm25: 8,
        europeanAqi: 26,
        location: { name: 'minsk' },
      },
    ],
  },
  geoRows: {
    total: 42,
    items: [
      {
        id: 'us6000ugpu',
        mag: 4.7,
        place: '122 km NNE of Caluula, Somalia',
        placeLabel: '122 км к северу-северо-востоку от Caluula, Сомали',
        time: '2026-12-07T15:23:20.251Z',
        tsunami: false,
        depth: 10.3,
      },
    ],
  },
  energyRows: {
    total: 673,
    items: [
      {
        id: '2026-12-08T06:30Z',
        intervalFrom: '2026-12-08T06:30Z',
        forecast: 239,
        actual: 246,
        index: 'very high',
      },
    ],
  },
  fxRows: {
    total: 751,
    items: [
      {
        id: '2026-12-07:EUR:USD',
        date: '2026-12-07',
        rate: 1.0865,
        currency: { code: 'USD' },
      },
    ],
  },
  fxChange: { changePct: -2.9304029304029253 },
}

describe('askTerm и askLocation', () => {
  it('вопрос без пробелов по краям — поисковый терм', () => {
    expect(askTerm('  python  ')).toBe('python')
  })

  it('локация узнаётся по русским и латинским названиям', () => {
    expect(askLocation('погода в Минске')).toBe('minsk')
    expect(askLocation('Minsk weather')).toBe('minsk')
    expect(askLocation('климат Варшавы')).toBe('warsaw')
    expect(askLocation('Warsaw next week')).toBe('warsaw')
  })

  it('вопрос без локации погоду не затрагивает', () => {
    expect(askLocation('python vs javascript')).toBe(null)
  })
})

describe('askQuakeTerm: место землетрясения в вопросе', () => {
  it('служебные слова отрезаются, место остаётся', () => {
    expect(askQuakeTerm('землетрясения в Японии')).toBe('японии')
    expect(askQuakeTerm('сильные землетрясения у берегов Сомали')).toBe('сомали')
    expect(askQuakeTerm('Mag 6.2 near Tokyo')).toBe('mag 6.2 near tokyo')
    expect(askQuakeTerm('Japan')).toBe('japan')
  })

  it('одни служебные слова дают пустой терм', () => {
    expect(askQuakeTerm('землетрясения')).toBeNull()
    expect(askQuakeTerm('что произошло на неделе')).toBeNull()
    expect(askQuakeTerm('   ')).toBeNull()
  })
})

describe('распознавание вопроса для новых источников', () => {
  it('валюта узнаётся по латинскому коду и русскому названию', () => {
    expect(askCurrency('курс USD к евро')).toBe('USD')
    expect(askCurrency('сколько в долларах')).toBe('USD')
    expect(askCurrency('цена злотого')).toBe('PLN')
    expect(askCurrency('python vs javascript')).toBe(null)
  })

  it('евро — база, валютой из вопроса не становится', () => {
    expect(askCurrency('курс евро')).toBe(null)
  })

  it('вопрос про курсы узнаётся и без кода валюты', () => {
    expect(askFxWord('курс евро')).toBe(true)
    expect(askFxWord('валюты на сегодня')).toBe(true)
    expect(askFxWord('python')).toBe(false)
  })

  it('вопрос про воздух требует и слово, и локацию', () => {
    expect(askAirWord('воздух в Минске')).toBe(true)
    expect(askAirWord('pm2.5 сегодня')).toBe(true)
    expect(askAirWord('погода в Минске')).toBe(false)
  })

  it('вопрос про энергию узнаётся по словам', () => {
    expect(askEnergyWord('углеродоёмкость энергии')).toBe(true)
    expect(askEnergyWord('сколько гСО2 на кВт·ч')).toBe(true)
    expect(askEnergyWord('python')).toBe(false)
  })
})

describe('buildAskVariables', () => {
  it('терм уходит в запрос, локация и валюта пусты', () => {
    expect(buildAskVariables(askSections, 'python')).toEqual({
      term: 'python',
      location: null,
      currency: null,
      quakeTerm: 'python',
    })
  })

  it('локация распознана из вопроса', () => {
    expect(buildAskVariables(askSections, 'Погода в Минске')).toEqual({
      term: 'Погода в Минске',
      location: 'minsk',
      currency: null,
      quakeTerm: 'погода минске',
    })
  })

  it('повторно объявленная переменная не перезаписывается', () => {
    const empty = () => ({ total: 0, rows: [] })
    const sections = [
      {
        id: 'a',
        title: 'A',
        subgraph: 'a',
        selection: 'a: a { x }',
        variables: [{ name: 'term', type: 'String', value: () => 'первый' }],
        pick: empty,
      },
      {
        id: 'b',
        title: 'B',
        subgraph: 'b',
        selection: 'b: b { x }',
        variables: [{ name: 'term', type: 'String', value: () => 'второй' }],
        pick: empty,
      },
    ]
    expect(buildAskVariables(sections, 'q')).toEqual({ term: 'первый' })
  })
})

describe('buildAskQueryString', () => {
  it('собирает один документ из реестра, и он разбирается', () => {
    const query = buildAskQueryString(askSections)
    expect(() => parse(query)).not.toThrow()
    expect(query).toContain(
      'query AskOracle($term: String, $location: String, $quakeTerm: String, $currency: String)',
    )
    expect(query).toContain('hn: hnStories')
    expect(query).toContain('wiki: wikiArticles')
    expect(query).toContain('weatherRows: weatherObservations')
    expect(query).toContain('weatherLocations: weatherLocations')
    expect(query).toContain('airRows: airObservations')
    expect(query).toContain('geoRows: quakeEvents(filter: { search: $quakeTerm }')
    expect(query).toContain('energyRows: carbonIntervals')
    expect(query).toContain('fxRows: fxRates')
    expect(query).toContain('fxChange: fxStats')
  })

  it('переменные секций не дублируются в объявлении', () => {
    const query = buildAskQueryString(askSections)
    expect(query.match(/\$term: String/g)).toHaveLength(1)
    expect(query.match(/\$location: String/g)).toHaveLength(1)
    expect(query.match(/\$quakeTerm: String/g)).toHaveLength(1)
    expect(query.match(/\$currency: String/g)).toHaveLength(1)
  })

  it('секция с новой переменной попадает в документ', () => {
    const sections = [
      ...askSections,
      {
        id: 'quakes',
        title: 'Землетрясения',
        subgraph: 'geo',
        selection: 'quakes: quakes(magnitudeGte: $magnitude) { total }',
        variables: [{ name: 'magnitude', type: 'Float', value: () => '4.5' }],
        pick: () => ({ total: 0, rows: [] }),
      },
    ]
    const query = buildAskQueryString(sections)
    expect(() => parse(query)).not.toThrow()
    expect(query).toContain('$magnitude: Float')
  })
})

describe('countAskSubgraphs', () => {
  it('считает уникальные подграфы секций, а не секции', () => {
    // air живёт в той же подграфе, что и погода; всего секций семь.
    expect(askSections).toHaveLength(7)
    expect(countAskSubgraphs(askSections)).toBe(6)
  })
})

describe('collectAskSections', () => {
  it('строки ленты и вики ведут на экран источника с подставленным поиском', () => {
    const collected = collectAskSections(askSections, DATA, 'python')
    const hn = collected.find((entry) => entry.section.id === 'hn')
    const wiki = collected.find((entry) => entry.section.id === 'wiki')
    expect(hn?.result.total).toBe(12)
    expect(hn?.result.rows[0]).toMatchObject({
      title: 'Python 3.13 released',
      href: '#source/hn?search=python',
    })
    expect(wiki?.result.rows[0]).toMatchObject({
      title: 'Python (programming language)',
      href: '#source/wiki?search=python',
    })
  })

  it('погода отвечает, только если вопрос называет известную локацию', () => {
    const withLocation = collectAskSections(askSections, DATA, 'погода в Минске')
    const weather = withLocation.find((entry) => entry.section.id === 'weather')
    expect(weather?.result.total).toBe(25344)
    expect(weather?.result.rows).toHaveLength(1)
    expect(weather?.result.rows[0]?.href).toBe('#source/weather')

    const withoutLocation = collectAskSections(askSections, DATA, 'python')
    expect(withoutLocation.find((entry) => entry.section.id === 'weather')?.result.total).toBe(0)
  })

  it('локация вне списка источников даёт пустую секцию', () => {
    const data: AskOracleData = { ...DATA, weatherLocations: [{ name: 'warsaw' }] }
    const collected = collectAskSections(askSections, data, 'минск')
    expect(collected.find((entry) => entry.section.id === 'weather')?.result.total).toBe(0)
  })

  it('имя локации в базе может быть и кириллицей: словарь узнаёт его по словам', () => {
    const data: AskOracleData = {
      ...DATA,
      weatherLocations: [{ name: 'Минск' }, { name: 'Варшава' }],
      weatherRows: {
        total: 51216,
        items: [{ ...DATA.weatherRows.items[0]!, location: { name: 'Минск' } }],
      },
    }
    const collected = collectAskSections(askSections, data, 'Погода в Минске')
    const weather = collected.find((entry) => entry.section.id === 'weather')
    expect(weather?.result.total).toBe(51216)
    expect(weather?.result.rows[0]?.title).toContain('Минск')
  })
})

describe('новые секции в ответе', () => {
  it('землетрясения ищутся по месту из вопроса и ведут на свой экран', () => {
    const collected = collectAskSections(askSections, DATA, 'Japan')
    const geo = collected.find((entry) => entry.section.id === 'geo')
    expect(geo?.result.total).toBe(42)
    expect(geo?.result.rows[0]).toMatchObject({
      title: '122 км к северу-северо-востоку от Caluula, Сомали',
      href: '#source/geo?search=japan',
    })
    expect(geo?.result.rows[0]?.meta).toContain('М 4,7')
    expect(geo?.result.rows[0]?.meta).toContain('7 дек, 15:23 UTC')
  })

  it('русский вопрос про место уходит в поиск очищенным термом', () => {
    const collected = collectAskSections(askSections, DATA, 'землетрясения в Сомали')
    const geo = collected.find((entry) => entry.section.id === 'geo')
    const href = geo?.result.rows[0]?.href ?? ''
    expect(href.startsWith('#source/geo?')).toBe(true)
    expect(new URLSearchParams(href.slice('#source/geo?'.length)).get('search')).toBe('сомали')
    // Русское название в строке ответа, исходник — рядом в данных.
    expect(geo?.result.rows[0]?.title).toContain('Сомали')
  })

  it('воздух отвечает, только когда в вопросе и локация, и слово про воздух', () => {
    const withAir = collectAskSections(askSections, DATA, 'воздух в Минске')
    const air = withAir.find((entry) => entry.section.id === 'air')
    expect(air?.result.total).toBe(25728)
    expect(air?.result.rows[0]?.title).toContain('Минск')
    expect(air?.result.rows[0]?.title).not.toContain('minsk')
    expect(air?.result.rows[0]?.meta).toContain('индекс 26')
    expect(air?.result.rows[0]?.href).toBe('#source/air?search=minsk')

    // «Погода в Минске» — про погоду, секция воздуха молчит.
    const withWeather = collectAskSections(askSections, DATA, 'погода в Минске')
    expect(withWeather.find((entry) => entry.section.id === 'air')?.result.total).toBe(0)
    // Локация есть, слова про воздух нет.
    expect(askAirWord('погода в Минске')).toBe(false)
  })

  it('энергия молчит без слов про энергию и отвечает факт-интервалами', () => {
    const withoutEnergy = collectAskSections(askSections, DATA, 'python')
    expect(withoutEnergy.find((entry) => entry.section.id === 'energy')?.result.total).toBe(0)

    const withEnergy = collectAskSections(askSections, DATA, 'углеродоёмкость энергии')
    const energy = withEnergy.find((entry) => entry.section.id === 'energy')
    expect(energy?.result.total).toBe(673)
    expect(energy?.result.rows[0]?.title).toBe('8 дек, 06:30 UTC')
    expect(energy?.result.rows[0]?.meta).toContain('факт 246')
    expect(energy?.result.rows[0]?.meta).toContain('очень высокий')
    expect(energy?.result.rows[0]?.href).toBe('#source/energy')
  })

  it('курсы: код валюты ведёт на историю валюты, «курс евро» — на день в целом', () => {
    const withUsd = collectAskSections(askSections, DATA, 'курс USD')
    const fx = withUsd.find((entry) => entry.section.id === 'fx')
    expect(fx?.result.total).toBe(751)
    expect(fx?.result.rows[0]?.title).toBe('7 дек')
    expect(fx?.result.rows[0]?.meta).toContain('1,0865')
    expect(fx?.result.rows[0]?.meta).toContain('−2,9 % за 30 дней')
    expect(fx?.result.rows[0]?.href).toBe('#source/finance?search=USD')

    const withEuro = collectAskSections(askSections, DATA, 'курс евро')
    const fxAll = withEuro.find((entry) => entry.section.id === 'fx')
    expect(fxAll?.result.rows[0]?.title).toBe('USD')
    expect(fxAll?.result.rows[0]?.href).toBe('#source/finance')
  })

  it('посторонний вопрос не будит секции с локальным фильтром', () => {
    const collected = collectAskSections(askSections, DATA, 'python')
    // Воздух, энергия и курсы прячутся самим реестром: вопрос не про них.
    for (const id of ['air', 'energy', 'fx']) {
      expect(collected.find((entry) => entry.section.id === id)?.result.total).toBe(0)
    }
    // Землетрясения, как лента и вики, доверяют total сервера: поиск по месту
    // фильтруется на подграфе, пустой ответ и есть скрытая секция.
    expect(collected.find((entry) => entry.section.id === 'geo')?.result.total).toBe(
      DATA.geoRows.total,
    )
  })
})
