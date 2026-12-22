#!/usr/bin/env python3
# La voix « narrateur » de Cortex : la synthèse vocale Supertonic 3 (libre, hors ligne, sans carte graphique) qui tourne
# à côté de Cortex sur le serveur (service cortex-narrator, installé par scripts/vm/narrator.sh, jamais d'office).
# En HTTP sur la boucle locale seulement :
#   GET  /health      → {"ok": true, "voice": "M1"}
#   POST /synthesize  → {"text": "...", "speed": 1.05}, réponse : un WAV
# Rien ne part sur internet et rien ne s'écrit : ni le texte ni le son. La voix est générée par une machine.
import io
import json
import os
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from supertonic import TTS

PORT = int(os.environ.get('CORTEX_NARRATOR_PORT', '5052'))
VOICE = os.environ.get('CORTEX_NARRATOR_VOICE', 'M1')  # M1 à M5 (hommes), F1 à F5 (femmes)
STEPS = int(os.environ.get('CORTEX_NARRATOR_STEPS', '5'))  # plus de pas : un peu plus fin, plus lent
THREADS = int(os.environ.get('CORTEX_NARRATOR_THREADS', '2'))
MAX = 16 * 1024

tts = TTS(model_dir=os.environ['CORTEX_NARRATOR_DIR'], auto_download=False,
          intra_op_num_threads=THREADS, inter_op_num_threads=1)
style = tts.get_voice_style(VOICE)
lock = threading.Lock()  # un seul calcul à la fois : mieux vaut finir vite une phrase puis l'autre


def tidy(a, rate):
    # le silence du début retarde la voix, celui de la fin allonge les pauses : 60 ms gardées de chaque côté
    a = np.nan_to_num(np.asarray(a, np.float32).reshape(-1))
    top = float(np.abs(a).max()) if a.size else 0.0
    if top < 1e-4:
        raise ValueError('aucun son')
    loud = np.flatnonzero(np.abs(a) > top * 0.02)
    pad = int(rate * 0.06)
    a = a[max(0, loud[0] - pad):loud[-1] + pad]
    # d'une phrase à l'autre, le même volume, jamais saturé
    level = float(np.sqrt(np.mean(a * a)))
    return a * min(0.13 / level, 0.95 / top)


def synthesize(text, speed):
    with lock:
        # 1,05 (le débit demandé par Cortex) donne 1,1 : le débit vif d'un narrateur
        a, _ = tts.synthesize(text, style, total_steps=STEPS, speed=min(max(speed * 1.05, 0.7), 1.7), lang='fr',
                              silence_duration=0.2)
    pcm = (tidy(a, tts.sample_rate) * 32767).astype('<i2').tobytes()
    out = io.BytesIO()
    with wave.open(out, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(tts.sample_rate)
        w.writeframes(pcm)
    return out.getvalue()


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body, kind='application/json; charset=utf-8'):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode('utf8')
        self.send_response(code)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            return self.reply(200, {'ok': True, 'voice': VOICE})
        return self.reply(404, {'error': 'not found'})

    def do_POST(self):
        if self.path != '/synthesize':
            return self.reply(404, {'error': 'not found'})
        try:
            n = int(self.headers.get('Content-Length') or 0)
            if n <= 0 or n > MAX:
                return self.reply(413, {'error': 'texte vide ou trop long'})
            b = json.loads(self.rfile.read(n))
            text = str(b['text']).strip()
            speed = float(b.get('speed') or 1)
            if not text:
                raise ValueError
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {'error': 'demande illisible'})
        try:
            wav = synthesize(text, speed)
        except Exception as e:  # le genre d'erreur seulement : jamais le texte
            return self.reply(500, {'error': type(e).__name__})
        try:
            return self.reply(200, wav, 'audio/wav')
        except OSError:  # le téléphone a coupé
            return None

    def log_message(self, *args):  # pas de journal : ce que Cortex dit ne s'écrit nulle part
        pass


if __name__ == '__main__':
    try:
        synthesize('Bonjour.', 1.05)  # la première phrase est la plus lente : faite avant qu'on l'attende
    except Exception as e:
        raise SystemExit(f'La voix ne démarre pas : {type(e).__name__}')
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
