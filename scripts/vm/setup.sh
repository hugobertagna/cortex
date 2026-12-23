#!/usr/bin/env bash
# Prépare la VM Oracle (Ubuntu 24.04 ARM64) pour Cortex en mode serveur. Idempotent : se relance sans casse.
#   ssh oracle-vm 'sudo bash -s' < scripts/vm/setup.sh
# Ce qu'il fait : Node 22, rclone, Tailscale, Chrome, Xvfb + x11vnc (écran virtuel du Chrome de l'assistant),
# l'utilisateur « cortex » (sans sudo), le dépôt (branche develop) et les services systemd. Aucun port public :
# Cortex sur 127.0.0.1:4747, x11vnc sur 127.0.0.1:5900, xrdp sur 127.0.0.1:3389, la voix (Piper) sur 127.0.0.1:5050, l'oreille (Whisper) sur 127.0.0.1:5051.
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
[ "$(uname -m)" = aarch64 ] || { echo "VM ARM64 attendue"; exit 1; }
BRANCH="${CORTEX_BRANCH:-develop}"
REPO="https://github.com/hugobertagna/cortex.git"

timedatectl set-timezone Europe/Paris   # l'agenda et les rappels à l'heure de Paris
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg git xvfb x11vnc xrdp dbus-x11 fonts-noto-color-emoji unzip python3-venv ffmpeg >/dev/null
# rclone officiel (celui d'Ubuntu, 1.60, n'a pas les options de bisync dont Cortex a besoin : 1.66 au moins)
if ! rclone version 2>/dev/null | head -1 | grep -qE 'v1\.(6[6-9]|[7-9][0-9])'; then
  apt-get remove -y -qq rclone >/dev/null 2>&1 || true
  t=$(mktemp -d); curl -fsSL -o "$t/r.zip" https://downloads.rclone.org/rclone-current-linux-arm64.zip
  unzip -q "$t/r.zip" -d "$t" && install -m 0755 "$t"/rclone-*-linux-arm64/rclone /usr/bin/rclone; rm -rf "$t"
fi

# Node 22 (NodeSource, arm64)
if ! node -v 2>/dev/null | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi

# Google Chrome stable (arm64)
if ! command -v google-chrome >/dev/null; then
  curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor --yes -o /usr/share/keyrings/google-chrome.gpg
  echo "deb [arch=arm64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list
  apt-get update -qq && apt-get install -y -qq google-chrome-stable >/dev/null
fi
# le Chrome de l'assistant ne lit aucun fichier du serveur et n'atteint ni le serveur lui-même, ni le tailnet, ni
# l'adresse des métadonnées d'Oracle ; aucun téléchargement, aucune boîte de choix de fichier (politique imposée) ;
# les téléchargements bloqués empêchent aussi le Web Store : Claude in Chrome et Bitwarden sont installés par la politique
mkdir -p /etc/opt/chrome/policies/managed
cat > /etc/opt/chrome/policies/managed/cortex.json <<'JSON'
{
  "URLBlocklist": ["file://*", "localhost", "127.0.0.1", "[::1]", "0.0.0.0", "169.254.169.254", "100.100.100.100", "ts.net", "vm-app"],
  "AllowFileSelectionDialogs": false,
  "DownloadRestrictions": 3,
  "PasswordManagerEnabled": false,
  "ExtensionInstallForcelist": [
    "fcoeoabgfenejglbffodgkkbkcdhcgfn;https://clients2.google.com/service/update2/crx",
    "nngceckbapebfimnlniiiahkandclblb;https://clients2.google.com/service/update2/crx"
  ]
}
JSON

# Tailscale (la connexion au compte se fait ensuite à la main : sudo tailscale up)
command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh >/dev/null

# xrdp seulement en local (tunnel SSH), et une entrée pour voir l'écran du Chrome de l'assistant (x11vnc)
sed -i 's/^port=3389$/port=tcp:\/\/127.0.0.1:3389/' /etc/xrdp/xrdp.ini
grep -q '^\[cortex-chrome\]' /etc/xrdp/xrdp.ini || cat >> /etc/xrdp/xrdp.ini <<'INI'

[cortex-chrome]
name=Chrome de Cortex
lib=libvnc.so
ip=127.0.0.1
port=5900
username=na
password=ask
INI
systemctl restart xrdp

# l'utilisateur cortex, sans sudo
id cortex >/dev/null 2>&1 || useradd -m -s /bin/bash cortex
chmod 700 /home/cortex
sudo -u cortex mkdir -p /home/cortex/notes /home/cortex/.cortex
if [ -d /home/cortex/cortex/.git ]; then
  sudo -u cortex git -C /home/cortex/cortex fetch -q origin "$BRANCH"
  sudo -u cortex git -C /home/cortex/cortex checkout -q "$BRANCH"
  sudo -u cortex git -C /home/cortex/cortex reset -q --hard "origin/$BRANCH"
else
  sudo -u cortex git clone -q -b "$BRANCH" "$REPO" /home/cortex/cortex
fi
# la banque installée (banque.sh) : tout ce que root lance ou installe vient de sa propre copie, jamais du dossier de cortex
FROM=/home/cortex/cortex
if [ -d /opt/cortex-source/.git ]; then FROM=/opt/cortex-source; fi
sudo -u cortex bash -c 'cd ~/cortex && npm ci --omit=dev --no-audit --no-fund >/dev/null'
# Claude Code pour cortex (connexion au compte ensuite : voir README.md)
sudo -u cortex bash -c 'command -v ~/.local/bin/claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash >/dev/null 2>&1'

# mot de passe VNC local (x11vnc n'écoute que sur 127.0.0.1, mais un mot de passe en plus ne coûte rien)
if [ ! -f /home/cortex/.cortex/vncpass ]; then
  sudo -u cortex bash -c 'head -c 12 /dev/urandom | base64 | tr -d "/+=" | head -c 8 > ~/.cortex/vncpass && x11vnc -storepasswd "$(cat ~/.cortex/vncpass)" ~/.cortex/vnc.passwd >/dev/null && chmod 600 ~/.cortex/vncpass ~/.cortex/vnc.passwd'
fi

# la voix de Cortex : Piper (synthèse vocale libre, hors ligne, paquet ARM64 officiel) et une voix française,
# servis sur 127.0.0.1:5050 (service cortex-voice) ; Cortex s'en sert par lib/tts.js
VOICE="${CORTEX_VOICE:-fr_FR-tom-medium}" # une voix d'homme ; fr_FR-siwis-medium pour une voix de femme
sudo -u cortex bash -c "mkdir -p ~/.cortex/piper/voices && cd ~/.cortex/piper && { [ -x venv/bin/python ] || python3 -m venv venv; } \
  && venv/bin/pip install -q --upgrade 'piper-tts[http]' \
  && { [ -f voices/$VOICE.onnx ] || venv/bin/python -m piper_tts.download_voices --download-dir voices $VOICE; }"
sed "s/-m fr_FR-siwis-medium/-m $VOICE/" "$FROM/scripts/vm/cortex-voice.service" > /etc/systemd/system/cortex-voice.service

# l'oreille de Cortex : la reconnaissance de la parole Whisper (faster-whisper), hors ligne, servie sur 127.0.0.1:5051
# (service cortex-ears, scripts/vm/stt_server.py) ; le modèle (CORTEX_STT_MODEL, « base » par défaut : 1,5 s pour une phrase sur la VM) est téléchargé ici
STT_MODEL="${CORTEX_STT_MODEL:-base}"
sudo -u cortex bash -c "mkdir -p ~/.cortex/whisper/models && cd ~/.cortex/whisper && { [ -x venv/bin/python ] || python3 -m venv venv; } \
  && venv/bin/pip install -q --upgrade faster-whisper \
  && venv/bin/python -c \"from faster_whisper import WhisperModel; WhisperModel('$STT_MODEL', device='cpu', compute_type='int8', download_root='models')\""
sed "s/CORTEX_STT_MODEL=base/CORTEX_STT_MODEL=$STT_MODEL/" "$FROM/scripts/vm/cortex-ears.service" > /etc/systemd/system/cortex-ears.service

install -m 644 "$FROM/scripts/vm/cortex.service" "$FROM/scripts/vm/cortex-display.service" \
  "$FROM/scripts/vm/cortex-chrome.service" "$FROM/scripts/vm/cortex-vnc.service" \
  "$FROM/scripts/vm/cortex-onedrive.service" "$FROM/scripts/vm/cortex-update.service" \
  "$FROM/scripts/vm/cortex-update.timer" /etc/systemd/system/
# le OneDrive en lecture seule (~/OneDrive) : attend la config que Cortex écrit une fois déverrouillé
sudo -u cortex mkdir -p -m 700 /home/cortex/.cortex/onedrive-mount
# le signal des relais du PC (scripts/*.ps1, par ssh en ubuntu) que lit le carnet de santé (lib/health.js) ; Cortex ne fait qu'y lire
install -d -o ubuntu -g cortex -m 2750 /srv/cortex-ecole /srv/cortex-ecole/status
# les copies des PC par l'appli (lib/relay.js) : l'ancienne copie par SSH du OneDrive d'un organisme passe dans le
# dossier de Cortex, qui l'écrit désormais lui-même (une fois ; ne fait rien ensuite)
bash "$FROM/scripts/vm/relay-migrate.sh"
# le résultat des mises à jour automatiques (scripts/vm/update.sh, en root), lisible par Cortex
install -d -m 0755 /var/lib/cortex
systemctl daemon-reload
systemctl enable --now cortex-display cortex-vnc cortex-chrome cortex-voice cortex-ears cortex cortex-onedrive >/dev/null
# mises à jour automatiques depuis la branche suivie (scripts/vm/update.sh)
systemctl enable --now cortex-update.timer >/dev/null
systemctl restart cortex-voice cortex-ears
sleep 3
systemctl is-active cortex-display cortex-vnc cortex-chrome cortex-voice cortex-ears cortex
ss -tlnp | awk 'NR>1 {print $4}' | sort -u
