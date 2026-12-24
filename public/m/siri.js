// « Dis Siri, Cortex » sur le téléphone (page ⋯, #siriBtn) : l'écran de public/siri-view.js, le même que dans Réglages du
// PC. La clé montrée est oubliée dès qu'on quitte la page.
'use strict';
const siriBox = $('#siriBox');
const siriScreen = window.CortexSiri.mount($('#siriBody'), { get: getJson, post, say: (e) => said(e).message, toast });
async function siriLine() {
  const st = await siriScreen.refresh().catch(() => null);
  $('#siriBtn').hidden = !st; // un serveur plus ancien
  $('#siriLine').textContent = st?.devices.length ? st.devices.map((d) => d.name).join(', ') : 'Parler à Cortex sans ouvrir l\'app';
}
function siriOpen() { openPanel('siri', siriBox, siriClose); siriLine(); }
function siriClose() { siriScreen.clear(); closePanel('siri', siriBox); }
$('#siriBtn').addEventListener('click', siriOpen);
$('#siriBack').addEventListener('click', siriClose);
$('#more').addEventListener('click', siriLine);
// un iPhone ajouté, réglé ou retiré ailleurs
function siriChanged() { if (!siriBox.hidden || !$('#moreBox').hidden) siriLine(); }
