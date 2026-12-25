// A mail as Cortex shows it (index.html, m.html, and the tests through require()): its sender, date and recipients,
// then its text laid out. Only the text already in the cache is read (lib/mail.js, lib/microsoft.js, lib/pcmail.js),
// so an old mail looks as good as a new one, and nothing is asked of the mailbox.
// The text is a stranger's: every piece of it goes through esc(), the only addresses kept are the http(s) links, which
// need a click, and nothing here loads anything. A link shows its label AND the site it really goes to; a label that
// names another site is said out loud (« mène à … »). What is guessed (a wrapped line, a quote, a repeated block) can
// be wrong: « Voir le texte d'origine » (wire) shows the text as it came.
// One pass, no pattern that goes back over the text: anyone can send a mail.
(function (root) {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- the text, cleaned ----------
  // private marks of this file: a link (\uE000 n \uE001), bold (\uE002 … \uE003); taken out of what a mail contains
  const OPEN = '\uE000';
  const CLOSE = '\uE001';
  const MARK = /\uE000(\d+)\uE001/g;
  const hasMark = (s) => s.includes(OPEN);
  function clean(text) {
    return String(text ?? '').replace(/\r\n?/g, '\n')
      .replace(/[\uE000-\uE003]/g, '')
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, '') // marks that turn a text around: a link could show another address
      .replace(/[\u034f\u00ad\u200b\u2060\ufeff]/g, '') // invisible filling of the newsletters' first lines
      .replace(/\[cid:[^\]\s]{1,200}\]/g, '') // Outlook: a picture of the mail
      .split('\n').map((l) => l.replace(/[\s\u200c\u200d]{2,}/g, ' ').trim()).join('\n');
  }

  // ---------- links ----------
  const IMAGE = /\.(?:png|jpe?g|gif|webp|svg|bmp)$/i;
  const LABEL_MAX = 400;
  const shortHost = (u) => {
    const h = u.hostname.replace(/^www\./, '') + (u.port ? ':' + u.port : '');
    return h.length > 42 ? '…' + h.slice(-41) : h; // the end of a name is what says whose it is
  };
  // an address without a label: its site and the start of its path, never the codes that follow the reader
  function shortUrl(u) {
    const path = u.pathname === '/' ? '' : u.pathname;
    const cut = path.length > 34;
    return shortHost(u) + (cut ? path.slice(0, 33) : path) + (cut || u.search ? '…' : '');
  }
  const SECOND = new Set(['co', 'com', 'net', 'org', 'gov', 'gouv', 'ac', 'asso', 'edu']);
  const siteOf = (h) => { const p = String(h).toLowerCase().replace(/\.$/, '').split('.'); return p.slice(p.length > 2 && SECOND.has(p[p.length - 2]) ? -3 : -2).join('.'); };
  const FILE_END = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|csv|txt|zip|png|jpe?g|gif|html?|js|md|ics)$/i;
  // the site a label claims to be: « https://ma-banque.fr/… », « www.ma-banque.fr », « ma-banque.fr » alone
  function claimed(label) {
    for (const w of label.split(' ')) {
      const m = /^[«"'([]*(?:(https?:\/\/)(?:[^/\s@]*@)?|(www\.))?((?:[a-z0-9-]{1,63}\.){1,8}[a-z]{2,24})(?=$|[/:?#)\]»"',.!])/i.exec(w);
      if (m && (m[1] || m[2] || (label === w && !FILE_END.test(w)))) return m[3];
    }
    return null;
  }
  const flat = (s) => s.replace(MARK, ' ').replace(/[\uE000-\uE003]/g, '').replace(/\s+/g, ' ').trim();
  // where the address starting at p stops: a space, a quote, < >, or the bracket that closes what was open before it
  function urlEnd(s, p, close) {
    let depth = 0;
    let i = p;
    for (; i < s.length; i++) {
      const c = s[i];
      if (/[\s<>"`]/.test(c) || c === OPEN) break;
      if (close === ']' && c === ']') break;
      if (c === '(') depth++;
      else if (c === ')' && --depth < 0) break;
    }
    if (!close) while (i > p && /[.,;:!?'*_»\]}]/.test(s[i - 1])) i--;
    return i;
  }
  // the « [ » of a label ending at the end of out (its « ] » already dropped), or -1
  function labelStart(out) {
    let depth = 0;
    for (let i = out.length - 1; i >= 0 && i >= out.length - LABEL_MAX; i--) {
      if (out[i] === ']') depth++;
      else if (out[i] === '[' && depth-- === 0) return i;
    }
    return -1;
  }
  /**
   * The links of a text, each replaced by a mark: { text, links: [{ url, label }] } (label '' = the address itself).
   * Written as [label](address) (newsletters, Klaviyo), label <address> (Outlook), label (address), [address] (a picture
   * of Outlook, dropped), or the address alone.
   */
  function takeLinks(text) {
    const links = [];
    let out = '';
    let pos = 0;
    const add = (url, label) => { links.push({ url, label: flat(label) }); return OPEN + (links.length - 1) + CLOSE; };
    const re = /https?:\/\//gi;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const p = m.index;
      out += text.slice(pos, p);
      pos = p;
      const trimmed = /[(<] $/.test(out) ? out.slice(0, -1) : out;
      const before = trimmed[trimmed.length - 1];
      const close = { '(': ')', '<': '>', '[': ']' }[before];
      let end = urlEnd(text, p, close);
      let next = end;
      if (close === ')' && text.startsWith(' "', next)) { const t = text.slice(next, next + 200).indexOf('")'); if (t > 0) next += t + 1; } // [x](address "title")
      if (close && text[next] === ' ') next++;
      const closed = close && (text[next] === close || end === text.length); // the end of a text cut by the cache closes it
      if (!closed) end = urlEnd(text, p);
      let url = null;
      try { url = new URL(text.slice(p, end)); } catch { /* not an address: text */ }
      if (!url || !url.hostname) { out += text.slice(p, end); pos = re.lastIndex = Math.max(end, p + 8); if (pos > end) out += text.slice(end, pos); continue; }
      if (!closed) { out += add(url, ''); pos = re.lastIndex = end; continue; }
      next = Math.min(next + 1, text.length);
      re.lastIndex = next;
      pos = next;
      if (before === '[') {
        if (/^\(https?:/i.test(text.slice(next, next + 7))) { out += text.slice(p, end) + ']'; continue; } // [address](address): a label
        out = trimmed.slice(0, -1);
        if (text[next] !== '<' && !IMAGE.test(url.pathname)) out += add(url, '');
        continue;
      }
      out = trimmed.slice(0, -1); // without the « ( » or « < »
      if (out.endsWith(']')) {
        const at = labelStart(out.slice(0, -1));
        if (at >= 0) {
          const label = out.slice(at + 1, -1);
          if (out[at - 1] === '!') out = out.slice(0, at - 1) + label; // ![a picture](address): its description only
          else out = out.slice(0, at) + add(url, label);
          continue;
        }
      }
      // « shown address <real address> »: one link, and what it shows is a label
      const last = /\uE000(\d+)\uE001 ?$/.exec(out.slice(-12));
      if (last) {
        const l = links[Number(last[1])];
        if (l.url.href === url.href) continue;
        if (!l.label && before === '<') { l.label = l.url.href; l.url = url; continue; }
      }
      // a line that is only « label <address> »: the label is the whole line
      const start = out.lastIndexOf('\n') + 1;
      const lead = /^[>\s]*(?:[-*•·] )?/.exec(out.slice(start, start + 40))[0].length;
      const label = out.slice(start + lead);
      if (label.trim() && label.length <= 80 && !hasMark(label) && (next >= text.length || text[next] === '\n')) out = out.slice(0, start + lead) + add(url, label);
      else out += (out && !/\s$/.test(out) ? ' ' : '') + add(url, '');
    }
    return { text: out + text.slice(pos), links };
  }

  // « Voir en ligne », « Se désabonner »: there in every letter, never what it is about
  const ASIDE = /^(?:(?:voir|afficher|lire|ouvrir|consulter)\b.{0,40}\b(?:en ligne|navigateur)|view\b.{0,40}\b(?:browser|online)|version en ligne|(?:me |se )?(?:désabonner|désinscrire)|désinscription|désabonnement|unsubscribe)/i;
  function linkHtml(l, button) {
    const host = shortHost(l.url);
    const claim = claimed(l.label);
    const lie = claim && siteOf(claim) !== siteOf(l.url.hostname);
    const site = l.label ? ` <span class="mv-site${lie ? ' mv-lie' : ''}">${lie ? 'mène à ' : ''}${esc(host)}</span>` : '';
    const href = l.url.href;
    return `<a class="${button ? 'mv-btn' + (ASIDE.test(l.label) ? ' mv-aside' : '') : 'mv-a'}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc('Ouvre ' + (href.length > 300 ? href.slice(0, 300) + '…' : href))}"><span class="mv-l">${esc(l.label || shortUrl(l.url))}</span>${site}</a>`;
  }

  // ---------- the lines ----------
  const RULE = /^[-_=*~—–─━]{3,}$/;
  const ITEM = /^[-*•·] ?(?=\S)/;
  const isItem = (l) => ITEM.test(l) && (/^[•·]/.test(l) || l[1] === ' ') && !RULE.test(l);
  const MOBILE = /^(?:envoyé (?:de|depuis|à partir de) |sent from |télécharge[zr] outlook pour |obtenir outlook pour |get outlook for |provenance : )/i;
  // the head of the message below, as Outlook writes it: « De : … / Envoyé : … / À : … / Objet : … »
  const isHead = (lines, i) => /^\*?(?:De|From|Von)\s?:/i.test(lines[i])
    && lines.slice(i + 1, i + 6).some((l) => /^\*?(?:Envoyé|Date|Sent|Gesendet)\s?:/i.test(l))
    && lines.slice(i + 1, i + 8).some((l) => /^\*?(?:À|A|To|An|Objet|Subject|Betreff)\s?:/i.test(l));
  const HEAD_LINE = /^\*?(?:De|From|Von|Envoyé|Date|Sent|Gesendet|À|A|To|An|Cc|Objet|Subject|Betreff|Importance)\s?:/i;
  const isOriginal = (l) => l.startsWith('--') && l.length < 80 && /message (?:d'origine|transféré)|original message|forwarded message|message d’origine/i.test(l);
  // « Le 3 déc. 2026 à 10:12, Jeanne <…> a écrit : », maybe on two or three lines
  const isIntro = (s) => s.length < 320 && /^(?:Le|On|Am) /.test(s) && s.endsWith(':') && /\d/.test(s) && /(?:a écrit|wrote|schrieb)[^:]{0,40}:$/i.test(s.slice(-60));
  function introAt(lines, i) {
    if (!/^(?:Le|On|Am) /.test(lines[i])) return 0;
    for (let n = 1; n <= 3 && i + n <= lines.length; n++) if (isIntro(lines.slice(i, i + n).join(' '))) return n;
    return 0;
  }
  /** The text cut in parts: { t: 'text' | 'quote' (« > ») | 'prev' (all that follows) | 'sig', lines, intro }. */
  function parts(lines) {
    const out = [];
    let cur = [];
    const flush = () => { if (cur.some(Boolean)) out.push({ t: 'text', lines: cur }); cur = []; };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const n = introAt(lines, i);
      let q = i + n; // the first line after « … a écrit : »
      if (n) while (q < lines.length && !lines[q]) q++;
      if (lines[q]?.startsWith('>') && (n || q === i)) {
        const intro = lines.slice(i, i + n).join(' ');
        const quoted = [];
        let blank = 0;
        for (; q < lines.length; q++) {
          if (lines[q].startsWith('>')) { while (blank) { quoted.push(''); blank--; } quoted.push(lines[q].slice(1).trim()); } else if (!lines[q] && blank < 2) blank++;
          else break;
        }
        flush();
        out.push({ t: 'quote', lines: quoted, intro });
        i = q - blank - 1;
        continue;
      }
      if (n || isOriginal(l) || isHead(lines, i)) {
        if (cur.length && RULE.test(cur.filter(Boolean).pop() || '')) cur = cur.slice(0, cur.lastIndexOf(cur.filter(Boolean).pop())); // Outlook's line above it
        flush();
        // its own head (De, Envoyé, À, Objet) goes above it, not in what is read again for a message further below
        let from = i + n;
        if (!n && isOriginal(l)) { from++; while (from < lines.length && !lines[from]) from++; }
        let to = from;
        if (!n) while (to < lines.length && to < from + 10 && HEAD_LINE.test(lines[to])) to++;
        out.push({ t: 'prev', lines: lines.slice(to), intro: lines.slice(i, i + n).join(' '), head: lines.slice(from, to) });
        return out;
      }
      if (l === '--') {
        let e = i + 1;
        let full = 0; // a signature is short: past 15 lines (or 40 with the empty ones) it is not one, and nothing further is read
        while (e < lines.length && e < i + 40 && full <= 15 && !lines[e].startsWith('>') && !introAt(lines, e) && !isOriginal(lines[e]) && !isHead(lines, e)) if (lines[e++]) full++;
        if (full && full <= 15 && e < i + 40) { flush(); out.push({ t: 'sig', lines: lines.slice(i + 1, e) }); i = e - 1; continue; }
      }
      cur.push(l);
    }
    flush();
    return out;
  }
  // lines cut at 60-80 characters by the sender's program: put back together, so that they follow the width of the
  // screen. Only where the next word would not have fitted: an address or a poem keeps its lines.
  function reflow(lines) {
    const plain = lines.filter((l) => !hasMark(l));
    const width = plain.reduce((m, l) => Math.max(m, l.length), 0);
    if (lines.length < 2 || width < 60 || width > 80) return lines;
    const out = [lines[0]];
    for (let i = 1; i < lines.length; i++) {
      const prev = lines[i - 1];
      if (!hasMark(prev) && !hasMark(lines[i]) && prev.length + 1 + lines[i].split(' ', 1)[0].length > width) out[out.length - 1] += ' ' + lines[i];
      else out.push(lines[i]);
    }
    return out;
  }
  const upper = (s) => s === s.toUpperCase();
  const letters = (s) => (s.match(/\p{L}/gu) || []).length;

  function blocksOf(lines, links) {
    const list = [];
    let para = [];
    const end = () => { if (para.length) list.push({ k: 'p', lines: para }); para = []; };
    for (const l of lines) {
      if (!l) end();
      else if (RULE.test(l)) { end(); list.push({ k: 'hr', lines: [] }); } else if (isItem(l)) {
        end();
        const item = l.replace(ITEM, '').trim();
        if (list.length && list[list.length - 1].k === 'ul') list[list.length - 1].lines.push(item); else list.push({ k: 'ul', lines: [item] });
      } else if (/^#{1,4} \S/.test(l)) { end(); list.push({ k: 'h', lines: [l.replace(/^#+ /, '')] }); } else if (MOBILE.test(l)) { end(); list.push({ k: 'dim', lines: [l] }); } else para.push(l);
    }
    end();
    for (const b of list) {
      if (b.k !== 'p') continue;
      const one = b.lines.length === 1 ? b.lines[0] : null;
      const nums = b.lines.map((l) => /^\uE000(\d+)\uE001$/.exec(l)).map((m) => (m ? Number(m[1]) : -1));
      if (nums.every((n) => n >= 0 && links[n].label && links[n].label.length <= 60)) { b.k = 'btn'; b.nums = nums; } else if (one && !hasMark(one) && upper(one) && /[\p{L}\p{N}]/u.test(one) && one.length <= 24) b.k = 'bit';
      else if (one && !hasMark(one) && upper(one) && letters(one) > 3 && one.length <= 90) b.k = 'h';
    }
    // the same blocks written twice in a row (a version for the phone, one for the computer): once
    const key = (b) => b.k + '\n' + b.lines.join('\n').replace(MARK, (_, n) => `${links[n].label}<${links[n].url.href}>`);
    const keys = list.map(key);
    const kept = [];
    for (let i = 0; i < list.length;) {
      let n = Math.min(8, Math.floor((list.length - i) / 2));
      for (; n > 0; n--) {
        const same = keys.slice(i, i + n).every((k, j) => k === keys[i + n + j]);
        if (same && list.slice(i, i + n).some((b) => b.k === 'btn')) break;
      }
      if (n > 0) { i += n; continue; }
      kept.push(list[i++]);
    }
    return kept;
  }

  function inline(s, links) {
    const strong = s.replace(/(^|[\s(])(\*{1,2})([^\s*][^*\n]{0,120})\2(?=$|[\s.,;:!?)])/g, (m, a, _, t) => (/\s$/.test(t) ? m : `${a}\uE002${t}\uE003`));
    return esc(strong).replace(/\uE002/g, '<b>').replace(/\uE003/g, '</b>').replace(MARK, (_, n) => linkHtml(links[n]));
  }
  function textHtml(lines, links) {
    const list = blocksOf(lines, links);
    let out = '';
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      if (b.k === 'hr') { if (out && i < list.length - 1 && list[i + 1].k !== 'hr') out += '<hr class="mv-hr">'; } else if (b.k === 'ul') out += `<ul class="mv-ul">${b.lines.map((l) => `<li>${inline(l, links)}</li>`).join('')}</ul>`;
      else if (b.k === 'h') out += `<p class="mv-h">${inline(b.lines[0], links)}</p>`;
      else if (b.k === 'btn') {
        const nums = [...b.nums];
        while (list[i + 1]?.k === 'btn') nums.push(...list[++i].nums);
        out += `<p class="mv-btns${nums.length > 3 ? ' mv-many' : ''}">${nums.map((n) => linkHtml(links[n], true)).join(' ')}</p>`;
      } else if (b.k === 'bit') {
        const bits = [b.lines[0]];
        while (list[i + 1]?.k === 'bit') bits.push(list[++i].lines[0]);
        out += bits.length > 1 ? `<p class="mv-bits">${bits.map((t) => `<span>${esc(t)}</span>`).join(' ')}</p>` : `<p class="${letters(bits[0]) > 3 ? 'mv-h' : 'mv-p'}">${esc(bits[0])}</p>`;
      } else out += `<p class="mv-p${b.k === 'dim' ? ' mv-dim' : ''}">${reflow(b.lines).map((l) => inline(l, links)).join('<br>')}</p>`;
    }
    return out;
  }
  const fold = (title, inner, open) => `<details class="mv-fold"${open ? ' open' : ''}><summary>${title}</summary><div class="mv-in">${inner}</div></details>`;
  function partsHtml(lines, links, { depth = 0, open = false } = {}) {
    let out = '';
    for (const p of parts(lines)) {
      if (p.t === 'text') { out += textHtml(p.lines, links); continue; }
      if (p.t === 'sig') { const h = textHtml(p.lines, links); if (h) out += fold('Signature', h, !out); continue; }
      // a quote in a quote in a quote…: flat from the fourth
      const inner = depth < 3 ? partsHtml(p.lines, links, { depth: depth + 1 }) : textHtml(p.lines.map((l) => l.replace(/^[>\s]+/, '')), links);
      const top = p.intro ? [p.intro] : p.head || [];
      const intro = top.length ? `<p class="mv-p mv-dim">${top.map((l) => inline(l, links)).join('<br>')}</p>` : '';
      if (!inner && !intro) continue;
      if (p.t === 'quote' && !p.intro && p.lines.filter(Boolean).length <= 3) out += `<blockquote class="mv-q">${inner}</blockquote>`; // answered line by line
      else out += fold('Message précédent', intro + inner, open || !out); // nothing above it, or a mail passed on: it is the mail
    }
    return out;
  }

  /** The text of a mail (without its header lines) as HTML; subject: a mail passed on shows what it passes on. */
  function html(text, { subject = '' } = {}) {
    const t = takeLinks(clean(text));
    const lines = t.text.split('\n').map((l) => l.trim());
    return partsHtml(lines, t.links, { open: /^\s*(?:tr|fwd?|wg|i)\s?:/i.test(subject) });
  }

  // ---------- the head ----------
  /** « Name <address> », or an address alone (lib/items.js fmtAddr) -> { name, address }. */
  function person(s) {
    const v = String(s || '').replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim();
    const lt = v.lastIndexOf('<');
    if (lt >= 0 && v.endsWith('>')) return { name: v.slice(0, lt).trim().replace(/^"|"$/g, ''), address: v.slice(lt + 1, -1).trim() };
    return v.includes('@') && !v.includes(' ') ? { name: '', address: v } : { name: v, address: '' };
  }
  /** The content of a mail as Cortex keeps it (lib/items.js mailItem): its header lines, then its text. */
  function split(content) {
    const s = String(content || '');
    const at = s.indexOf('\n\n');
    return at < 0 ? { head: s, text: '' } : { head: s.slice(0, at), text: s.slice(at + 2) };
  }
  function peopleHtml(label, s) {
    const all = String(s || '').split(', ').filter((x) => x.includes('@'));
    if (!s) return '';
    if (all.length < 2) return `<span class="mv-to"><span class="mv-k">${label}</span> ${esc(s)}</span>`;
    const first = person(all[0]);
    return `<details class="mv-to"><summary><span class="mv-k">${label}</span> ${esc(first.name || first.address)} et ${all.length - 1} autre${all.length > 2 ? 's' : ''}</summary><span class="mv-all">${esc(s)}</span></details>`;
  }
  /** Who, when, to whom. The sender's address is always written: its name alone can lie. */
  function head(mail, content) {
    const m = mail || {};
    const from = person(m.from);
    const who = from.name || from.address || 'Expéditeur inconnu';
    const letter = [...who].find((c) => /[\p{L}\p{N}]/u.test(c)) || '?';
    const tone = [...(from.address || who).toLowerCase()].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 9973, 7) % 3;
    const d = new Date(m.date);
    const known = !Number.isNaN(d.getTime()) && d.getFullYear() > 1970;
    const cc = split(content).head.split('\n').find((l) => l.startsWith('Cc : '));
    const labels = (m.labels || []).filter(Boolean);
    return `<header class="mv-head"><span class="mv-av mv-t${tone}" aria-hidden="true">${esc(letter.toUpperCase())}</span>
      <div class="mv-who"><b class="mv-name">${esc(who)}</b>${from.name && from.address ? ` <span class="mv-addr">${esc(from.address)}</span>` : ''}
      <div class="mv-sub">${peopleHtml('À', m.to)}${cc ? peopleHtml('Cc', cc.slice(5)) : ''}</div></div>
      <div class="mv-when">${known ? `<time datetime="${esc(d.toISOString())}">${esc(d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}<span> à ${esc(d.toLocaleTimeString('fr-FR', { timeStyle: 'short' }))}</span></time>` : ''}
      ${labels.length ? `<div class="mv-labels" aria-label="Libellés">${labels.map((l) => `<span>${esc(l)}</span>`).join('')}</div>` : ''}</div></header>`;
  }
  /** The body, and the way back to the text as it came (filled by wire at the click: not in the page twice). */
  function body(content, { subject = '' } = {}) {
    const { text } = split(content);
    const h = html(text, { subject });
    if (!text.trim()) return '<div class="mv-body"><p class="mv-p mv-dim">(pas de texte)</p></div>';
    return `<div class="mv-body">${h || '<p class="mv-p mv-dim">Ce mail n\'a que des images.</p>'}</div><details class="mv-raw"><summary>Voir le texte d'origine</summary><pre></pre></details>`;
  }
  function wire(box, content) {
    const raw = box.querySelector('.mv-raw');
    if (raw) raw.addEventListener('toggle', () => { raw.querySelector('pre').textContent = raw.open ? split(content).text : ''; });
  }

  // ---------- its attachments: what Cortex reads of them, on the PC and the phone ----------
  const ATT_MIME = {
    'application/pdf': '.pdf', 'text/plain': '.txt', 'text/csv': '.csv', 'text/html': '.html', 'text/markdown': '.md',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'application/vnd.oasis.opendocument.text': '.odt',
    'application/vnd.oasis.opendocument.spreadsheet': '.ods', 'application/vnd.oasis.opendocument.presentation': '.odp', 'application/json': '.json',
  };
  const ATT_KNOWN = /^\.(pdf|docx|xlsx|pptx|odt|ods|odp|txt|csv|md|json|html?)$/; // as lib/docs.js READABLE_EXT
  // the same rule as lib/docs.js attachmentExt: the end of the name when Cortex knows it, else the MIME type
  const attExt = (a) => {
    const e = ((/\.[^./\\]+$/.exec(a.name) || [])[0] || '').toLowerCase();
    return ATT_KNOWN.test(e) ? e : ATT_MIME[String(a.type || '').toLowerCase()] || e;
  };
  const ATT_KINDS = { '.pdf': 'PDF', '.docx': 'Word', '.xlsx': 'Excel', '.pptx': 'PowerPoint', '.odt': 'LibreOffice', '.ods': 'LibreOffice', '.odp': 'LibreOffice', '.txt': 'Texte', '.csv': 'CSV', '.md': 'Markdown', '.zip': 'Archive', '.ics': 'Invitation' };
  const attKind = (a) => ATT_KINDS[attExt(a)] || (/^image\//.test(a.type) ? 'Image' : /^\.[a-z0-9]{1,6}$/.test(attExt(a)) ? attExt(a).slice(1).toUpperCase() : 'Fichier');
  const canReadAtt = (a) => ATT_KNOWN.test(attExt(a)) || /^text\//.test(a.type);
  // « PDF · 120 Ko »
  const attLine = (a) => {
    const n = Number(a.size) || 0;
    return `${attKind(a)} · ${n > 1048576 ? (n / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' Ko'}`;
  };

  const api = { html, head, body, wire, split, person, takeLinks, attExt, attKind, canReadAtt, attLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CortexMail = api;
})(typeof window !== 'undefined' ? window : globalThis);
