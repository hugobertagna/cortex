// A forwarded mail takes its attachments along: the list the user reads and unticks before sending, the same on the PC
// (app/mails.js) and the phone (m/reply.js). Only names and sizes are here: a file is fetched from the mailbox by the
// server, once « Envoyer » is clicked (lib/actions.js deliver, lib/accounts.js forwardFiles).
// A name comes from a stranger: written by textContent only.
(function (root) {
  'use strict';
  // what mail services refuse, and what runs when the reader opens it
  const RISKY = /\.(?:ade|adp|apk|app|appx|bat|chm|cmd|com|cpl|dll|dmg|exe|hta|img|ins|iso|isp|jar|js|jse|lib|lnk|mde|msc|msi|msix|msp|mst|pif|ps1|psm1|reg|scr|sct|shb|sh|sys|vb|vbe|vbs|vhd|vxd|wsc|wsf|wsh|xll)$/i;
  const risky = (f) => RISKY.test(String(f.name || '').trim()) || /^application\/(?:x-ms-?(?:download|dos-program|installer|shortcut)|x-dosexec|x-executable|java-archive|javascript)|^text\/javascript/i.test(f.type || '');
  const size = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' Mo' : Math.max(1, Math.round((b || 0) / 1024)) + ' Ko');

  // att: the attachments of the mail, in its order; kept: the list as the user left it. Ticked unless they unticked it.
  function parts(att, kept) {
    return (att || []).map((a, n) => {
      const was = (kept || []).find((k) => k.n === n && k.name === a.name);
      return { n, name: a.name, type: a.type || '', size: a.size || 0, on: was ? was.on !== false : true };
    });
  }
  const same = (a, b) => JSON.stringify((a || []).map((x) => [x.n, x.name])) === JSON.stringify((b || []).map((x) => [x.n, x.name]));
  const picked = (list) => (list || []).filter((x) => x.on).map((x) => ({ n: x.n, name: x.name }));
  function summary(list) {
    const on = list.filter((x) => x.on);
    if (!on.length) return 'aucune ne part';
    return `${on.length === list.length ? (on.length > 1 ? `les ${on.length} partent` : 'elle part') : `${on.length} sur ${list.length} ${on.length > 1 ? 'partent' : 'part'}`}, ${size(on.reduce((s, x) => s + x.size, 0))}`;
  }

  /**
   * Draws the list in box, hidden when there is nothing to say. Built again only when the files change: the box ticked
   * keeps the focus. note: what does not follow; bad: n of the attachment that could not be read.
   */
  function draw(box, list, { locked = false, note = '', bad = null } = {}) {
    const el = (tag, cls, text) => { const x = box.ownerDocument.createElement(tag); if (cls) x.className = cls; if (text != null) x.textContent = text; return x; };
    const all = list || [];
    const key = JSON.stringify([all.map((x) => [x.n, x.name, x.size]), note]);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.textContent = '';
      if (all.length) {
        const set = el('fieldset', 'fw');
        const head = el('legend', '', all.length > 1 ? 'Pièces jointes du mail : ' : 'Pièce jointe du mail : ');
        head.append(el('span', 'fw-sum'));
        set.append(head);
        for (const x of all) {
          const row = el('label', 'fw-row');
          const ck = el('input', 'c-ck');
          ck.type = 'checkbox';
          ck.dataset.part = x.n;
          const text = el('span', 'fw-name', x.name);
          if (risky(x)) text.append(el('small', 'fw-risk', 'Peut contenir un programme : dangereux si tu ne sais pas d\'où il vient, et souvent refusé par les boîtes mail.'));
          row.append(ck, text, el('small', '', size(x.size)));
          set.append(row);
        }
        box.append(set);
      }
      if (note) box.append(el('p', 'fw-note', note));
    }
    box.hidden = !box.firstChild;
    if (all.length) box.querySelector('.fw-sum').textContent = summary(all);
    for (const ck of box.querySelectorAll('[data-part]')) {
      const x = all.find((p) => p.n === Number(ck.dataset.part));
      ck.checked = x.on;
      ck.disabled = locked;
      ck.closest('.fw-row').classList.toggle('bad', x.on && bad === x.n);
    }
  }

  const PC_ONLY = 'Cette boîte passe par l\'Outlook de ton PC, qui ne sait que répondre. Transfère ce mail depuis Outlook.';
  const api = { parts, same, picked, summary, risky, size, draw, PC_ONLY };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CortexForward = api;
})(typeof window !== 'undefined' ? window : globalThis);
