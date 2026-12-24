#!/usr/bin/env bash
# Donne à Cortex une bien meilleure oreille sur la VM (Ubuntu 24.04, ARM64) : Parakeet v3 (NVIDIA, CC BY 4.0) à la place
# de Whisper « base ». Mesures et choix : docs/voix/oreille.md. Lancé par toi seulement :
#   ssh oracle-vm 'sudo bash /opt/cortex-source/scripts/vm/ears.sh'
#   ssh oracle-vm 'sudo bash /opt/cortex-source/scripts/vm/ears.sh remove'   (tout retirer : Whisper revient)
# /opt/cortex-source : la copie que root seul écrit (banque.sh), mise à jour toute seule par cortex-update.timer (15 min).
# Paquets et modèle ont leur version et leur empreinte fixées ; une différence arrête tout avant de toucher à l'oreille
# d'aujourd'hui. À la fin, une phrase d'essai est transcrite : fausse ou trop lente, Whisper est remis.
set -euo pipefail
ME=$(readlink -f "$0")
cd / # python ne prend aucun module dans un dossier que cortex écrit
[ "$(id -u)" = 0 ] || { echo "À lancer en root (sudo)."; exit 1; }
# la banque installée (banque.sh) : tout ce que root lance ou installe vient de sa propre copie, jamais du dossier de cortex
SRC=/home/cortex/cortex/scripts/vm
if [ -d /opt/cortex-source/.git ]; then
  SRC=/opt/cortex-source/scripts/vm
  case "$ME" in "$(readlink -f /home/cortex)"/*) echo "Pas depuis le dossier de cortex, qui peut le réécrire. Lance : sudo bash $SRC/ears.sh"; exit 1 ;; esac
fi
DIR=/home/cortex/.cortex/parakeet
DROP=/etc/systemd/system/cortex-ears.service.d
back() { rm -f "$DROP/parakeet.conf"; rmdir "$DROP" 2>/dev/null || true; systemctl daemon-reload; systemctl restart cortex-ears || true; }
if [ "${1:-}" = remove ]; then
  back
  sudo -u cortex rm -rf "$DIR" # pas en root dans un dossier de cortex
  echo "Parakeet retiré. Whisper écoute de nouveau."; exit 0
fi
[ "$(uname -m)" = aarch64 ] || { echo "Prévu pour une VM ARM64 : les empreintes des paquets sont celles de cette machine."; exit 1; }
python3 -c 'import sys; sys.exit(sys.version_info[:2] != (3, 12))' || { echo "Python 3.12 (Ubuntu 24.04) attendu."; exit 1; }
[ -f "$SRC/cortex-ears-parakeet.conf" ] && sudo -u cortex grep -q parakeet /home/cortex/cortex/scripts/vm/stt_server.py || { echo "Cortex n'est pas encore à jour sur la VM."; exit 1; }
[ -f /etc/systemd/system/cortex-ears.service ] || { echo "L'oreille de Cortex n'est pas installée (setup.sh)."; exit 1; }
FREE=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
[ "$FREE" -ge 2500 ] || { echo "Mémoire libre : $FREE Mo, il en faut 2500. Rien n'est installé."; exit 1; }

# le modèle : poids ONNX (aucun code dedans), à un commit précis
export SRC REV=47ae16ffe8296c615b38407145d645adf5f9e8c0
sudo -u cortex --preserve-env=SRC,REV bash -euo pipefail <<'EOS'
mkdir -p ~/.cortex/parakeet && cd ~/.cortex/parakeet
[ -x venv/bin/python ] || python3 -m venv venv
venv/bin/python -m pip install -q --no-deps --require-hashes --only-binary=:all: -r "$SRC/ears-requirements.txt"
if ! (cd model 2>/dev/null && sha256sum -c --quiet "$SRC/ears-model.sha256" 2>/dev/null); then
  rm -rf model.new && mkdir -p model.new/test_wavs && cd model.new
  while read -r _ f; do
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 -o "$f" "https://huggingface.co/csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/resolve/$REV/$f"
  done < "$SRC/ears-model.sha256"
  sha256sum -c --quiet "$SRC/ears-model.sha256"
  cd .. && rm -rf model && mv model.new model
fi
EOS

mkdir -p "$DROP"
install -m 644 "$SRC/cortex-ears-parakeet.conf" "$DROP/parakeet.conf"
systemctl daemon-reload
systemctl restart cortex-ears || true
stop() { back; echo "$1 Whisper est remis : rien n'a changé."; exit 1; }
for _ in $(seq 60); do curl -fs -m 2 127.0.0.1:5051/health 2>/dev/null | grep -q parakeet && break; sleep 1; done
curl -fs -m 2 127.0.0.1:5051/health 2>/dev/null | grep -q parakeet || stop "Elle ne démarre pas (sudo journalctl -u cortex-ears)."

# la phrase d'essai livrée avec le modèle, trois fois : bien comprise, et assez vite pour une conversation
sudo -u cortex python3 - "$DIR/model/test_wavs/fr.wav" <<'EOP' || stop "Trop lente, ou elle comprend mal sur cette machine."
import json, sys, time, urllib.request
wav = open(sys.argv[1], 'rb').read()
def hear():
    t = time.perf_counter()
    r = json.load(urllib.request.urlopen(urllib.request.Request('http://127.0.0.1:5051/transcribe', wav), timeout=60))
    return time.perf_counter() - t, r
runs = sorted((hear() for _ in range(3)), key=lambda x: x[0])
took, r = runs[1]
print(f"{r['duration']:.1f} s de parole comprises en {took:.1f} s : « {r['text']} »")
sys.exit(took > 4 or 'votre pays' not in r['text'].lower())
EOP
echo "Parakeet écoute. Pour revenir à Whisper : la même commande avec « remove »."
