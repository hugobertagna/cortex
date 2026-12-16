#!/bin/sh
# Après le montage du OneDrive (cortex-onedrive.service) : la liste de tout le OneDrive chargée en mémoire en une
# fois (vfs/refresh), puis les notes .md téléchargées (Cortex les lit en parcourant ses dossiers), plusieurs à la fois.
# Ensuite seulement <dossier>/ready : Cortex se met à lire. Sans ça, chaque dossier demanderait Microsoft un par un
# (4 500 dossiers : plus de 10 minutes) et Cortex ne répondrait plus pendant ce temps.
D=/home/cortex/.cortex/onedrive-mount
M=/home/cortex/OneDrive
rm -f "$D/ready"
for i in $(seq 1 30); do [ -S "$D/rc.sock" ] && break; sleep 1; done
start=$(date +%s)
rclone rc vfs/refresh recursive=true --unix-socket "$D/rc.sock" --timeout 1h >/dev/null 2>&1 || echo "liste du OneDrive : en partie seulement"
echo "liste du OneDrive chargée en $(( $(date +%s) - start )) s"
start=$(date +%s)
find "$M" -type f -name '*.md' -size -2M -print0 2>/dev/null | xargs -0 -r -P 8 -n 20 cat >/dev/null 2>&1
echo "notes .md téléchargées en $(( $(date +%s) - start )) s"
touch "$D/ready"
