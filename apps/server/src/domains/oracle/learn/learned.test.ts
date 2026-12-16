/**
 * Выученный слой Femida (ADR-014): загрузка, валидация, запись. Ключевой
 * инвариант: файл слоя рядом с кодом валиден и без ручных правок — всё в него
 * попадает только через гейт femida:learn с зелёным храповиком.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ENTITY_VALUES } from '../catalog.js'
import {
  EMPTY_LEARNED,
  isValidEntityForm,
  isValidMetricWord,
  learnedMetricWordMap,
  loadLearnedLayer,
  writeLearnedLayer,
  type LearnedLayer,
} from './learned.js'

const location = ENTITY_VALUES.location[0]!

describe('выученный слой: файл рядом с кодом', () => {
  it('валиден: каждая запись проходит проверку каталога', () => {
    const layer = loadLearnedLayer()
    expect(layer.version).toBe(1)
    for (const form of layer.entityForms) {
      expect(isValidEntityForm(form), `форма ${JSON.stringify(form)}`).toBe(true)
    }
    for (const word of layer.metricWords) {
      expect(isValidMetricWord(word), `слово ${JSON.stringify(word)}`).toBe(true)
    }
  })
})

describe('выученный слой: валидация записей', () => {
  it('форма сущности валидна, когда значение есть в словаре вида', () => {
    expect(isValidEntityForm({ forms: ['минскх'], kind: 'location', value: location.value })).toBe(
      true,
    )
    expect(isValidEntityForm({ forms: ['минскх'], kind: 'планета', value: location.value })).toBe(
      false,
    )
    expect(isValidEntityForm({ forms: ['минскх'], kind: 'location', value: 'atlantis' })).toBe(
      false,
    )
    expect(isValidEntityForm({ forms: [], kind: 'location', value: location.value })).toBe(false)
  })

  it('слово показателя валидно, когда показатель существует и слово не мусор', () => {
    expect(isValidMetricWord({ word: 'ветерок', metricId: 'weather.wind' })).toBe(true)
    expect(isValidMetricWord({ word: 'ве', metricId: 'weather.wind' })).toBe(false)
    expect(isValidMetricWord({ word: 'ветерок', metricId: 'no.such.metric' })).toBe(false)
  })
})

describe('выученный слой: запись и чтение', () => {
  it('записанный слой читается обратно тем же', () => {
    const dir = mkdtempSync(join(tmpdir(), 'femida-learned-'))
    const path = join(dir, 'learned.json')
    const layer: LearnedLayer = {
      version: 1,
      entityForms: [{ forms: ['минскх'], kind: 'location', value: location.value }],
      metricWords: [{ word: 'ветерок', metricId: 'weather.wind' }],
    }
    writeLearnedLayer(path, layer)
    expect(loadLearnedLayer(path)).toEqual(layer)
  })

  it('битый файл — пустой слой, движок не падает', () => {
    const dir = mkdtempSync(join(tmpdir(), 'femida-learned-'))
    const path = join(dir, 'learned.json')
    writeLayerRaw(path, '{ не json')
    expect(loadLearnedLayer(path)).toEqual(EMPTY_LEARNED)
    writeLayerRaw(path, '{"version": 2}')
    expect(loadLearnedLayer(path)).toEqual(EMPTY_LEARNED)
  })

  it('слова показателей группируются по идентификатору', () => {
    const map = learnedMetricWordMap({
      version: 1,
      entityForms: [],
      metricWords: [
        { word: 'ветерок', metricId: 'weather.wind' },
        { word: 'штормовой', metricId: 'weather.wind' },
        { word: 'градуси', metricId: 'weather.temperature' },
      ],
    })
    expect(map.get('weather.wind')).toEqual(['ветерок', 'штормовой'])
    expect(map.get('weather.temperature')).toEqual(['градуси'])
  })
})

/** Сырая запись без валидации — чтобы подсунуть битое содержимое. */
function writeLayerRaw(path: string, text: string): void {
  writeFileSync(path, text, 'utf8')
}
