// public/login.html : la connexion d'un autre appareil (mode serveur) avec le mot de passe Cortex.
'use strict';
document.getElementById('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  const go = document.getElementById('go');
  const err = document.getElementById('err');
  go.disabled = true; err.textContent = '';
  try {
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cortex': '1' }, body: JSON.stringify({ password: document.getElementById('pw').value }) });
    if (r.ok) { location.replace('/'); return; }
    err.textContent = (await r.json().catch(() => ({}))).error || 'Connexion impossible.';
  } catch { err.textContent = 'Serveur Cortex injoignable.'; }
  go.disabled = false;
});
