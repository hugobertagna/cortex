#!/usr/bin/env bash
# Installe la voix « narrateur » de Cortex sur la VM (Ubuntu 24.04, ARM64). Facultatif, lancé par toi seulement :
#   ssh oracle-vm 'sudo bash /home/cortex/cortex/scripts/vm/narrator.sh'                           (voix M1)
#   ssh oracle-vm 'sudo CORTEX_NARRATOR_VOICE=M3 bash /home/cortex/cortex/scripts/vm/narrator.sh'  (une autre voix)
#   ssh oracle-vm 'sudo bash /home/cortex/cortex/scripts/vm/narrator.sh remove'                    (tout retirer : Piper reprend)
# Paquets et modèle ont leur version et leur empreinte fixées ; une différence arrête tout, avant de rien changer à la
# voix d'aujourd'hui. À la fin, la vitesse est mesurée : trop lente pour parler sans trous, la voix est arrêtée.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "À lancer en root (sudo)."; exit 1; }
# la banque installée (banque.sh) : tout ce que root lance ou installe vient de sa propre copie, jamais du dossier de cortex
SRC=/home/cortex/cortex/scripts/vm
if [ -d /opt/cortex-source/.git ]; then SRC=/opt/cortex-source/scripts/vm; fi
DIR=/home/cortex/.cortex/narrator
UNIT=/etc/systemd/system/cortex-narrator.service
if [ "${1:-}" = remove ]; then
  systemctl disable --now cortex-narrator 2>/dev/null || true
  rm -f "$UNIT"; systemctl daemon-reload
  rm -rf "$DIR"
  echo "Voix narrateur retirée. Piper parle de nouveau."; exit 0
fi
VOICE="${CORTEX_NARRATOR_VOICE:-M1}"
[[ "$VOICE" =~ ^[MF][1-5]$ ]] || { echo "Voix inconnue : $VOICE (M1 à M5, F1 à F5)."; exit 1; }
[ "$(uname -m)" = aarch64 ] || { echo "Prévu pour une VM ARM64 : les empreintes des paquets sont celles de cette machine."; exit 1; }
python3 -c 'import sys; sys.exit(sys.version_info[:2] != (3, 12))' || { echo "Python 3.12 (Ubuntu 24.04) attendu."; exit 1; }
[ -f "$SRC/tts_server.py" ] || { echo "Cortex n'est pas encore à jour sur la VM."; exit 1; }
FREE=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
[ "$FREE" -ge 1200 ] || { echo "Mémoire libre : $FREE Mo, il en faut 1200. Rien n'est installé."; exit 1; }

# le modèle : poids ONNX (aucun code dedans) de l'éditeur, à un commit précis ; sa copie d'archive en secours
REV=3cadd1ee6394adea1bd021217a0e650ede09a323
REV_ARCHIVE=aafc6e32416a594460b32413efc49d7fe4ce6d46
export SRC REV REV_ARCHIVE
sudo -u cortex --preserve-env=SRC,REV,REV_ARCHIVE bash -euo pipefail <<'EOS'
mkdir -p ~/.cortex/narrator && cd ~/.cortex/narrator
[ -x venv/bin/python ] || python3 -m venv venv
venv/bin/python -m pip install -q --no-deps --require-hashes --only-binary=:all: -r "$SRC/narrator-requirements.txt"
if ! (cd model 2>/dev/null && sha256sum -c --quiet "$SRC/narrator-model.sha256" 2>/dev/null); then
  rm -rf model.new && mkdir model.new && cd model.new
  while read -r _ f; do
    mkdir -p "$(dirname "$f")"
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 -o "$f" "https://huggingface.co/Supertone/supertonic-3/resolve/$REV/$f" \
      || curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 -o "$f" "https://huggingface.co/supertone-oss-archive/supertonic-3/resolve/$REV_ARCHIVE/$f"
  done < "$SRC/narrator-model.sha256"
  sha256sum -c --quiet "$SRC/narrator-model.sha256"
  cd .. && rm -rf model && mv model.new model
fi
EOS

sed "s/CORTEX_NARRATOR_VOICE=M1/CORTEX_NARRATOR_VOICE=$VOICE/" "$SRC/cortex-narrator.service" > "$UNIT"
systemctl daemon-reload
systemctl enable cortex-narrator >/dev/null 2>&1
systemctl restart cortex-narrator
stop() { systemctl disable --now cortex-narrator >/dev/null 2>&1 || true; echo "$1 Voix narrateur arrêtée : Piper continue de parler."; exit 1; }
for _ in $(seq 60); do curl -fs -m 2 127.0.0.1:5052/health >/dev/null && break; sleep 1; done
curl -fs -m 2 127.0.0.1:5052/health >/dev/null || stop "Elle ne démarre pas (sudo journalctl -u cortex-narrator)."

# la vitesse sur cette machine, avec tout ce qui y tourne : trois fois une phrase courte, trois fois une longue
python3 - <<'EOP' || stop "Trop lente sur cette machine."
import io, json, sys, time, urllib.request, wave
def say(text):
    t = time.perf_counter()
    r = urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:5052/synthesize', json.dumps({'text': text, 'speed': 1.05}).encode(), {'Content-Type': 'application/json'}), timeout=60).read()
    w = wave.open(io.BytesIO(r))
    return time.perf_counter() - t, w.getnframes() / w.getframerate()
short = sorted(say("Salut, c'est Cortex.") for _ in range(3))[1]
long = sorted(say("Demain, grosse journée. Contrôle de maths à huit heures, puis rendez-vous chez le dentiste à seize heures trente. Il te reste deux fiches à revoir ce soir.") for _ in range(3))[1]
ratio = long[0] / long[1]
print(f"Première phrase : {short[0]:.1f} s d'attente. Phrase longue : {long[0]:.1f} s de calcul pour {long[1]:.1f} s de voix ({ratio:.2f}).")
sys.exit(ratio > 0.7 or short[0] > 2.5)
EOP
echo "Voix narrateur $VOICE en place (dans 30 s au plus, Cortex parle avec elle). Pour la retirer : la même commande avec « remove »."
