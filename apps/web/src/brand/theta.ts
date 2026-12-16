// Сгенерировано scripts/build-brand.mjs — не править руками.
export type ThetaShape =
  | { path: string }
  | { circle: [number, number, number] }
  | { dot: [number, number, number] }

export interface ThetaGeometry {
  /** Толщина штриха при высоте прописных `wordmark.height`. */
  stroke: number
  /** Символ в поле 100 × 100: кольцо и точка. */
  mark: { ring: [number, number, number]; dot: [number, number, number] }
  wordmark: {
    width: number
    height: number
    letters: Array<{ x: number; width: number; shapes: Array<ThetaShape> }>
  }
}

export const THETA: ThetaGeometry = {
  "stroke": 15,
  "mark": {
    "ring": [
      50,
      50,
      37.5
    ],
    "dot": [
      50,
      50,
      12
    ]
  },
  "wordmark": {
    "width": 460,
    "height": 100,
    "letters": [
      {
        "x": 0,
        "width": 71,
        "shapes": [
          {
            "path": "M7.5 0 V100"
          },
          {
            "path": "M7.5 7.5 H36 A27.5 27.5 0 0 1 36 62.5 H7.5"
          }
        ]
      },
      {
        "x": 105,
        "width": 72,
        "shapes": [
          {
            "path": "M0.99 -10 L36 40 L71.01 -10"
          },
          {
            "path": "M36 40 V100"
          }
        ]
      },
      {
        "x": 211,
        "width": 90,
        "shapes": [
          {
            "circle": [
              45,
              50,
              37.5
            ]
          },
          {
            "dot": [
              45,
              50,
              12
            ]
          }
        ]
      },
      {
        "x": 335,
        "width": 15,
        "shapes": [
          {
            "path": "M7.5 0 V100"
          }
        ]
      },
      {
        "x": 384,
        "width": 76,
        "shapes": [
          {
            "path": "M6.1 106 L36.9 -4 M69.4 106 L39.1 -4"
          },
          {
            "path": "M18 68 H58"
          }
        ]
      }
    ]
  }
}
