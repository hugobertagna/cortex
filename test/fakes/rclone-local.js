// Le vrai rclone, avec un dossier de ce PC à la place du OneDrive (« onedrive:X » → CORTEX_TEST_REMOTE) : pour voir
// ce que bisync fait vraiment des fichiers que deux Cortex écrivent (test_internal_conflicts).
'use strict';
const { spawnSync } = require('child_process');
// CORTEX_TEST_OLD_SYNC=1 : comme avant, les index étaient échangés
let given = process.argv.slice(2);
if (process.env.CORTEX_TEST_OLD_SYNC) given = given.filter((a, i) => !(/_brain/.test(a) && given[i - 1] === '--exclude') && !(a === '--exclude' && /_brain/.test(given[i + 1])));
const args = given.map((a) => (a.startsWith('onedrive:') ? process.env.CORTEX_TEST_REMOTE : a));
const r = spawnSync('rclone', args, { stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
process.exit(r.status == null ? 1 : r.status);
