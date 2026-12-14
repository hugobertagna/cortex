// Mode serveur : la vue du Chrome du serveur, dans la page /bureau (noVNC). Un relais WebSocket ↔ VNC : x11vnc
// n'écoute que sur 127.0.0.1, et seul ce relais, derrière la session Cortex, y mène. L'utilisateur s'y connecte
// lui-même aux sites (Bitwarden peut remplir) ; l'assistant ne l'ouvre jamais (X-Cortex-Chat refusé).
'use strict';
const net = require('net');
const { WebSocketServer } = require('ws');

const WS_PATH = '/api/desktop/ws';

// authorize(req) : 0 ou { sid } si la requête peut ouvrir la vue, sinon le code HTTP du refus ; onOpen(ws, sid) :
// le serveur la range avec les flux de sa session, fermés quand elle finit
function attachDesktop(server, { authorize, onOpen = () => {} }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
  server.on('upgrade', (req, socket, head) => {
    const deny = (code, text) => { socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    let p;
    try { p = new URL(req.url, 'http://cortex.local').pathname; } catch { return deny(400, 'Bad Request'); }
    if (p !== WS_PATH) return deny(404, 'Not Found');
    const ok = authorize(req);
    const code = typeof ok === 'number' ? ok : 0;
    if (code) return deny(code, code === 401 ? 'Unauthorized' : code === 404 ? 'Not Found' : 'Forbidden');
    wss.handleUpgrade(req, socket, head, (ws) => {
      const vnc = net.connect(Number(process.env.CORTEX_VNC_PORT) || 5900, '127.0.0.1');
      vnc.on('data', (d) => { if (ws.readyState === ws.OPEN) ws.send(d); });
      ws.on('message', (d) => vnc.write(Buffer.from(d)));
      const end = () => { try { vnc.destroy(); } catch { /* */ } try { ws.close(); } catch { /* */ } };
      vnc.on('close', end); vnc.on('error', end);
      ws.on('close', end); ws.on('error', end);
      onOpen(ws, ok && ok.sid);
    });
  });
  return wss;
}

module.exports = { attachDesktop, WS_PATH };
