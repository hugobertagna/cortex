/* « Copies de ce PC » (public/relay.html), fenêtre de l'appli Windows (electron/main.js) : ce que ce PC peut envoyer
   au Cortex du serveur (le OneDrive d'un organisme, les boîtes de son Outlook classique), une case par chose.
   « Activer » garde le choix et lance les copies, « Pas sur ce PC » ne redemande plus. Tout passe par le pont
   window.cortexRelay (electron/relay-preload.js) : la page n'appelle aucune route, et ne voit jamais le jeton. */
'use strict';
(function () {
  const bridge = window.cortexRelay || null;
  const $ = (s) => document.querySelector(s);
  const list = $('#relayList');
  let busy = false;

  function say(text, kind = '') {
    const el = $('#relayStatus');
    el.textContent = text;
    el.className = kind;
  }
  const ago = (at) => {
    const min = Math.round((Date.now() - at) / 60e3);
    if (min < 1) return "à l'instant";
    if (min < 60) return `il y a ${min} min`;
    const h = Math.round(min / 60);
    return h < 24 ? `il y a ${h} h` : `il y a ${Math.round(h / 24)} j`;
  };
  // le dernier passage d'une copie, en texte (jamais en HTML : le détail peut venir du serveur ou d'Outlook)
  function lastLine(note) {
    if (!note || !note.at) return null;
    const small = document.createElement('small');
    small.textContent = note.ok ? `dernier passage ${ago(note.at)}${note.detail ? ' · ' + note.detail : ''}` : `en panne ${ago(note.at)} : ${note.detail || 'erreur inconnue'}`;
    if (!note.ok) small.className = 'err';
    return small;
  }
  function box(kind, value, text, checked, extra, note) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox'; input.value = value; input.dataset.kind = kind; input.checked = checked;
    const span = document.createElement('span');
    span.textContent = text;
    if (extra) { const s = document.createElement('small'); s.textContent = extra; span.append(s); }
    const last = lastLine(note);
    if (last) span.append(last);
    label.append(input, span);
    list.append(label);
  }

  function draw(st) {
    $('#relayPc').textContent = st.pc || 'ce PC';
    list.textContent = '';
    const active = Boolean(st.settings && st.settings.active);
    const chosen = { onedrive: new Set((st.settings && st.settings.onedrive) || []), outlook: new Set((st.settings && st.settings.outlook) || []) };
    const out = (st.found && st.found.outlook) || {};
    const known = new Set(out.known || []);
    const orgs = (st.found && st.found.onedrive) || [];
    for (const o of orgs) box('onedrive', o.org, `OneDrive – ${o.org}`, active ? chosen.onedrive.has(o.org) : true, 'ses fichiers, copiés toutes les 15 minutes', (st.last || {})['onedrive:' + o.org]);
    const boxes = out.open ? out.addresses || [] : [...chosen.outlook];
    for (const a of boxes) {
      const already = known.has(a);
      box('outlook', a, `Outlook – ${a}`, active ? chosen.outlook.has(a) : !already, already ? 'déjà dans Cortex par un autre compte' : 'ses mails, toutes les 2 minutes quand Outlook est ouvert', (st.last || {}).outlook);
    }
    $('#relayOutlook').hidden = !(out.installed && !out.open);
    const nothing = !orgs.length && !boxes.length && !(out.installed && !out.open);
    const off = st.receives === false;
    $('#relayEmpty').hidden = !(nothing || off);
    $('#relayEmpty').textContent = off ? 'Ce Cortex ne reçoit pas de copies de PC (seul le serveur de son propriétaire le fait).' : 'Rien à copier depuis ce PC : ni OneDrive d\'un organisme, ni Outlook classique.';
    const can = !nothing && !off;
    $('#relayGo').hidden = !can;
    $('#relayNote').hidden = !can;
    $('#relayLoginRow').hidden = !(can && st.canLogin);
    $('#relayLogin').checked = active ? Boolean(st.startsWithWindows) : true;
    $('#relayGo').textContent = active ? 'Enregistrer' : 'Activer';
    $('#relayNo').textContent = active ? 'Tout arrêter sur ce PC' : can ? 'Pas sur ce PC' : 'Fermer';
    $('#relayGo').disabled = !st.signedIn;
    if (can && !st.signedIn) say('Connecte-toi d\'abord à ton Cortex dans la fenêtre principale, puis rouvre cette fenêtre.', 'err');
    else say(active ? 'Les copies de ce PC sont activées.' : '');
  }

  async function load() {
    if (!bridge) { say('Cette fenêtre ne sert que dans l\'application Cortex pour Windows.', 'err'); $('#relayGo').hidden = true; document.body.dataset.ready = '1'; return; }
    try { draw(await bridge.state()); } catch (e) { say('Impossible de regarder ce PC : ' + e.message, 'err'); }
    document.body.dataset.ready = '1';
  }

  $('#relayGo').addEventListener('click', async () => {
    if (busy || !bridge) return;
    busy = true;
    const picked = (kind) => [...list.querySelectorAll(`input[data-kind="${kind}"]:checked`)].map((el) => el.value);
    say('Un instant…');
    try {
      const r = await bridge.save({ onedrive: picked('onedrive'), outlook: picked('outlook'), login: $('#relayLogin').checked });
      if (r && r.ok) draw(await bridge.state()); // ce qui est maintenant activé, et « Enregistrer »
      say((r && r.message) || '', r && r.ok ? 'ok' : 'err');
    } catch (e) { say(e.message, 'err'); }
    busy = false;
  });
  $('#relayNo').addEventListener('click', async () => {
    if (busy || !bridge) return;
    busy = true;
    try { await bridge.refuse(); await bridge.close(); } catch (e) { say(e.message, 'err'); }
    busy = false;
  });
  $('#relayAgain').addEventListener('click', load);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && bridge) bridge.close(); });
  load();
})();
