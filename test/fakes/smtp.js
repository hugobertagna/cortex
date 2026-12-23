// Un faux serveur SMTP sur 127.0.0.1, jamais un vrai : ce qu'il reçoit va dans box.mails.
// box.mode : 'ok' ; 'lost' (le mail est pris, la réponse perdue) ; 'refuse' (destinataire refusé) ; 'partial' (seulement inconnu@…) ; 'slow' (répond après box.wait()).
'use strict';
const net = require('net');

function fakeSmtp() {
  const box = { mails: [], mode: 'ok', wait: null, port: 0, close: null };
  const server = net.createServer((sock) => {
    let data = null;
    let rest = '';
    let mail = { from: '', to: [], raw: '' };
    const say = (s) => sock.write(s + '\r\n');
    sock.on('error', () => {});
    say('220 faux.local ESMTP');
    const line = async (l) => {
      if (data !== null) {
        if (l !== '.') { data += l.replace(/^\.\./, '.') + '\r\n'; return; }
        box.mails.push({ ...mail, raw: data });
        data = null;
        mail = { from: '', to: [], raw: '' };
        if (box.mode === 'lost') return sock.destroy();
        if (box.mode === 'slow') await box.wait;
        return say('250 2.0.0 OK');
      }
      if (/^EHLO/i.test(l)) return say('250-faux.local\r\n250 AUTH PLAIN');
      if (/^AUTH/i.test(l)) return say('235 2.7.0 Accepted');
      if (/^MAIL FROM/i.test(l)) { mail.from = /<(.*?)>/.exec(l)[1]; return say('250 OK'); }
      if (/^RCPT TO/i.test(l)) {
        if (box.mode === 'refuse') return say('550 5.1.1 No such user');
        if (box.mode === 'partial' && /inconnu@/.test(l)) return say('550 5.1.1 No such user');
        mail.to.push(/<(.*?)>/.exec(l)[1]);
        return say('250 OK');
      }
      if (/^DATA/i.test(l)) { data = ''; return say('354 Go ahead'); }
      if (/^QUIT/i.test(l)) { say('221 Bye'); return sock.end(); }
      return say('250 OK');
    };
    sock.on('data', (d) => {
      rest += d.toString('utf8');
      for (let i = rest.indexOf('\r\n'); i >= 0; i = rest.indexOf('\r\n')) { const l = rest.slice(0, i); rest = rest.slice(i + 2); line(l); }
    });
  });
  box.close = () => server.close();
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => { box.port = server.address().port; resolve(box); }));
}
module.exports = { fakeSmtp };
