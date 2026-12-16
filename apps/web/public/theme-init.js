/* global document, localStorage, window */

/*
 * Тема и акцент до первой отрисовки — без вспышки светлой темы в тёмной.
 * Вынесен из index.html, чтобы политика Content-Security-Policy (deploy/nginx.conf)
 * обходилась без исключений для встроенных скриптов.
 * Списки должны совпадать с THEMES/ACCENTS в apps/web/src/theme.ts.
 */
;(function () {
  try {
    var themes = ['graphite', 'porcelain', 'paper']
    var accents = ['castalia', 'gold', 'python', 'laurel', 'coral']
    var theme = localStorage.getItem('pythia.theme')
    var accent = localStorage.getItem('pythia.accent')
    if (!theme || themes.indexOf(theme) === -1) {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'graphite' : 'porcelain'
    }
    document.documentElement.dataset.theme = theme
    if (accent && accents.indexOf(accent) !== -1) {
      document.documentElement.dataset.accent = accent
    }
  } catch {
    document.documentElement.dataset.theme = 'porcelain'
  }
})()
