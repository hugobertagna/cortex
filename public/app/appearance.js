/* « Apparence » de Réglages (section #prefsAppearance): the theme of this PC, « Sombre », « Clair » or « Comme le
   système ». The choice itself lives in public/theme.js (CortexTheme, loaded in the <head> of index.html), applied at
   once to every view, without reloading. A classic script of public/index.html (see public/app/core.js). */
'use strict';
onPrefsOpen('#prefsAppearance', (section) => {
  const T = window.CortexTheme;
  const now = T.choice();
  section.innerHTML = `<h4 id="themeTitle">Apparence</h4>
    <p class="prefs-help">Les couleurs de Cortex sur ce PC. « Comme le système » suit le thème clair ou sombre de Windows, même quand il change.</p>
    <div class="prefs-row" role="radiogroup" aria-labelledby="themeTitle">${T.CHOICES.map((c) =>
      `<label><input type="radio" name="theme" value="${c}"${c === now ? ' checked' : ''}> ${esc(T.LABELS[c])}</label>`).join('')}</div>`;
  for (const r of $$('input[name="theme"]', section)) r.addEventListener('change', () => { if (r.checked) T.set(r.value); });
});
