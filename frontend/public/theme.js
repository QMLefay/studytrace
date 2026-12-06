// Applied before the app loads so the page never flashes the wrong theme.
(function () {
  try {
    var t = localStorage.getItem('studytrace.theme')
    if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    document.documentElement.dataset.theme = t
  } catch (e) { document.documentElement.dataset.theme = 'light' }
})()
