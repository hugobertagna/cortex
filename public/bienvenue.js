// La bienvenue d'une personne invitée sur le serveur (lib/invite.js) : le jeton vient après le # du lien
'use strict';
(() => {
  const $ = (s) => document.querySelector(s);
  const token = decodeURIComponent(location.hash.slice(1));
  history.replaceState(null, '', location.pathname); // le jeton quitte la barre d'adresse
  const show = (id) => { for (const s of document.querySelectorAll('.step')) s.hidden = s.id !== id; $('#err').textContent = ''; };
  const call = async (p, body) => {
    const r = await fetch('/api/invite/' + p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ token, ...body }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Erreur ' + r.status);
    return j;
  };
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { $('#err').textContent = e.message; } btn.disabled = false; };
  call('check', {}).then((j) => { if (j.user) $('#user').value = j.user; show('s1'); $('#user').focus(); }, (e) => { show('s0'); $('#err').textContent = e.message; });
  $('#go1').onclick = () => busy($('#go1'), async () => {
    if ($('#pw').value !== $('#pw2').value) throw new Error('Les deux mots de passe ne sont pas les mêmes.');
    if (!$('#user').value.trim()) throw new Error('Choisis un identifiant.');
    const j = await call('setup', { user: $('#user').value.trim(), password: $('#pw').value });
    $('#otp').href = j.uri;
    $('#secret').textContent = j.secret;
    show('s2');
  });
  $('#go2').onclick = () => busy($('#go2'), async () => {
    const j = await call('totp', { code: $('#code').value.trim() });
    $('#recovery').textContent = j.recovery.join('  ');
    show('s3');
  });
  $('#f').onsubmit = (e) => { e.preventDefault(); const vis = document.querySelector('.step:not([hidden]) button'); if (vis) vis.click(); };
})();
