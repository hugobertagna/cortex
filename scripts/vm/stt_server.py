#!/usr/bin/env python3
# L'oreille de Cortex : la reconnaissance de la parole (libre, hors ligne) qui tourne à côté de Cortex sur le serveur
# (service cortex-ears). Deux moteurs, selon CORTEX_STT_MODEL : Whisper par faster-whisper (scripts/vm/setup.sh), ou
# « parakeet », bien plus juste en français et plus rapide (scripts/vm/ears.sh). En HTTP sur la boucle locale seulement :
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

MODEL = os.environ.get('CORTEX_STT_MODEL', 'base')
PORT = int(os.environ.get('CORTEX_STT_PORT', '5051'))
MAX = 10 * 1024 * 1024
# ce que Whisper « entend » parfois dans un silence ou un bruit (sous-titres de vidéos de son apprentissage)
GHOST = re.compile(r"amara\.org|sous-titr|merci d'avoir regard|abonnez-vous|^\W*(?:merci|musique)\W*$", re.I)

PROMPT = "Conversation en français avec Cortex, mon assistant."

CPUS = os.cpu_count() or 2
if MODEL == 'parakeet':
    import sherpa_onnx
    DIR = os.environ['CORTEX_STT_DIR']
    parakeet = sherpa_onnx.OfflineRecognizer.from_transducer(
        *(os.path.join(DIR, f) for f in ('encoder.int8.onnx', 'decoder.int8.onnx', 'joiner.int8.onnx', 'tokens.txt')),
        num_threads=CPUS, model_type='nemo_transducer')
else:
    from faster_whisper import WhisperModel
    model = WhisperModel(MODEL, device='cpu', compute_type='int8', cpu_threads=CPUS,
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


def pieces(audio, most=24, least=12):
    # Parakeet prend de la mémoire avec la durée (2,4 Go pour 90 s) : un long message se coupe dans son moment le plus calme
    while len(audio) > most * 16000:
        part = audio[least * 16000:most * 16000]
        loud = np.square(part[:len(part) // 3200 * 3200]).reshape(-1, 3200).mean(1)  # par 0,2 s
        cut = least * 16000 + int(loud.argmin()) * 3200 + 1600
        yield audio[:cut]
        audio = audio[cut:]
    yield audio


def transcribe(data, words=''):
    audio = decode(data)
    if MODEL == 'parakeet':  # ne prend pas de mots connus : les noms sont repris après (lib/heard.js)
        said = []
        with lock:
            for part in pieces(audio):
                stream = parakeet.create_stream()
                stream.accept_waveform(16000, part)
                parakeet.decode_stream(stream)
                said.append(stream.result.text.strip())
        return ' '.join(t for t in said if t), len(audio) / 16000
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
