// « Ajouter au Tricount » sur le téléphone : la feuille #triBox (public/tricount-add.js), ouverte par un bouton [data-tri-add].
const triBox = $('#triBox');
function triClose() { closePanel('tri', triBox); }
window.CortexTricountAdd.mount($('#triBody'), {
  get: (p) => getJson(p, { headers: { 'X-Cortex': '1' } }), post, say: (e) => said(e).message, toast,
  show: () => openPanel('tri', triBox, triClose), close: triClose, changed: () => { moneyReload(); return pendLoad(); }, due: () => pend.data.tri?.due,
});
$('#triClose').addEventListener('click', triClose);
