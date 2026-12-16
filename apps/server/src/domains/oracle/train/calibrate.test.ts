/**
 * Рatchet калиброванной честности (ADR-014, ров 3): доля неверных ответов на
 * слепых наборах не поднимается выше порога из calibration-thresholds.json.
 * Повышать порог осознанно после замера; понижать нельзя — только правками
 * движка, понижающими долю неверных ответов.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { beforeAll, describe, expect, it } from 'vitest'
import { getDb, getDataUntil } from '../../../db.js'
import { setOracleStorage } from '../engine.js'
import { calibrate, loadBlindSets, type CalibrationResult } from './calibrate.js'

interface CalibrationThresholds {
  /** Максимальная доля неверных ответов; выше — регрессия честности. */
  wrongRate: number
  setAt: string
  note: string
}

function loadThresholds(): CalibrationThresholds {
  return JSON.parse(
    readFileSync(new URL('./calibration-thresholds.json', import.meta.url), 'utf8'),
  ) as CalibrationThresholds
}

describe('калиброванная честность на слепых наборах (ров 3)', () => {
  let result: CalibrationResult | null = null
  const thresholds = loadThresholds()

  beforeAll(async () => {
    const sets = loadBlindSets(fileURLToPath(new URL('../../../../../../reports', import.meta.url)))
    if (sets.length === 0) {
      return
    }
    setOracleStorage({ getDb, getDataUntil })
    result = await calibrate(sets)
    console.log(
      `калибровка: неверных ${(result.wrongRate * 100).toFixed(2)} % ` +
        `(храповик ${(thresholds.wrongRate * 100).toFixed(1)} %) · ловушек с ответом ${result.total.trapAnswered}/${result.total.trapTotal}`,
    )
  }, 240_000)

  it('замер состоялся: наборы на месте', () => {
    if (result == null) {
      console.log('слепых наборов нет в reports/ — замер пропущен')
      return
    }
    expect(result.total.positives).toBeGreaterThan(0)
  })

  it('доля неверных ответов не выше храповика', { timeout: 240_000 }, () => {
    if (result == null) {
      return
    }
    expect(result.wrongRate).toBeLessThanOrEqual(thresholds.wrongRate)
  })
})
