#!/usr/bin/env python3
# L'oreille de Cortex : la reconnaissance de la parole Whisper (faster-whisper, libre, hors ligne) qui tourne à côté
# de Cortex sur le serveur (service cortex-ears, scripts/vm/setup.sh). En HTTP sur la boucle locale seulement :
#   GET  /health      → {"ok": true, "model": "small"}
#   POST /transcribe  → le son enregistré par le téléphone (webm/opus, mp4/aac, ogg, wav), réponse {"text": "..."}
# Rien ne part sur internet : le modèle est téléchargé une fois à l'installation.
import base64
import json
import os
import re
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from faster_whisper import WhisperModel

MODEL = os.environ.get('CORTEX_STT_MODEL', 'base')
PORT = int(os.environ.get('CORTEX_STT_PORT', '5051'))
MAX = 10 * 1024 * 1024
# ce que Whisper « entend » parfois dans un silence ou un bruit (sous-titres de vidéos de son apprentissage)
GHOST = re.compile(r"amara\.org|sous-titr|merci d'avoir regard|abonnez-vous|^\W*(?:merci|musique)\W*$", re.I)

PROMPT = "Conversation en français avec Cortex, mon assistant."

model = WhisperModel(MODEL, device='cpu', compute_type='int8', cpu_threads=os.cpu_count() or 2,
                     download_root=os.environ.get('CORTEX_STT_DIR') or None)
lock = threading.Lock()  # un seul calcul à la fois : deux processeurs, mieux vaut finir vite l'un puis l'autre


def decode(data):
    # ffmpeg (paquet du système) : n'importe quel son du téléphone → 16 kHz mono ; PyAV n'a pas de version ARM utilisable
    out = subprocess.run(['ffmpeg', '-nostdin', '-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ac', '1', '-ar', '16000', 'pipe:1'],
                         input=data, capture_output=True, timeout=60, check=True).stdout
    return np.frombuffer(out, np.int16).astype(np.float32) / 32768.0


def known(header):
    # les noms que Cortex connaît (lib/stt.js) : du texte court, sur une ligne
    try:
        text = base64.b64decode(header or '', validate=True).decode('utf8')
    except ValueError:
        return ''
    return re.sub(r'\s+', ' ', text).strip()[:600]


def transcribe(data, words=''):
    audio = decode(data)
    with lock:
        segments, info = model.transcribe(audio, language='fr', beam_size=1, vad_filter=True,
                                          condition_on_previous_text=False,
                                          initial_prompt=PROMPT + (f" On y parle de : {words}." if words else ''))
        parts = [s.text.strip() for s in segments if s.no_speech_prob < 0.7]
    text = ' '.join(p for p in parts if p and not GHOST.search(p)).strip()
    return text, info.duration


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode('utf8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            return self.reply(200, {'ok': True, 'model': MODEL})
        return self.reply(404, {'error': 'not found'})

    def do_POST(self):
        if self.path != '/transcribe':
            return self.reply(404, {'error': 'not found'})
        n = int(self.headers.get('Content-Length') or 0)
        if n <= 0 or n > MAX:
            return self.reply(413, {'error': 'son vide ou trop long'})
        data = self.rfile.read(n)
        try:
            text, duration = transcribe(data, known(self.headers.get('X-Cortex-Words')))
        except Exception as e:  # un son illisible
            return self.reply(400, {'error': f'son illisible : {e}'[:200]})
        return self.reply(200, {'text': text, 'duration': round(duration, 2)})

    def log_message(self, *args):  # pas de journal : ce qu'on dit ne s'écrit nulle part
        pass


if __name__ == '__main__':
    ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
