// Les sites que l'assistant n'ouvre jamais : ceux des banques, où un compte se lit et où un paiement se fait. Refusés dans la
// liste des sites de confiance (lib/web-sites.js), dans les règles de lecture du web et dans le navigateur du serveur
// (lib/ai-claude.js, lib/bank-guard.js), même si l'utilisateur ou une page le demande. Ses opérations se lisent par
// Cortex (lib/money-answer.js).
'use strict';

const BANKS = [
  // France
  'labanquepostale.fr', 'labanquepostale.com', 'credit-agricole.fr', 'ca-connect.fr', 'bnpparibas', 'bnpparibas.fr', 'bnpparibas.net', 'bnpparibas.com', 'hellobank.fr',
  'societegenerale.fr', 'societegenerale.com', 'sg.fr', 'boursobank.com', 'boursorama.com', 'boursorama-banque.com', 'caisse-epargne.fr', 'banquepopulaire.fr', 'bpce.fr',
  'palatine.fr', 'creditmutuel.fr', 'creditmutuel.com', 'cic.fr', 'cmb.fr', 'cmso.com', 'arkea.com', 'arkea-banque-privee.fr', 'fortuneo.fr', 'monabanq.com', 'lcl.fr', 'lcl.com',
  'credit-cooperatif.coop', 'bred.fr', 'hsbc.fr', 'ccf.fr', 'axabanque.fr', 'bforbank.com', 'orangebank.fr', 'mabanque.bnpparibas', 'allianzbanque.fr', 'milleis.fr',
  'bankofchina.com', 'nickel.eu', 'compte-nickel.fr', 'ma-frenchbank.fr', 'mafrenchbank.fr', 'pixpay.fr', 'kard.eu', 'louvrebanqueprivee.fr', 'cofidis.fr', 'cetelem.fr', 'floa.fr',
  // en ligne, ailleurs
  'revolut.com', 'n26.com', 'bunq.com', 'wise.com', 'paypal.com', 'paypal.me', 'lydia-app.com', 'lydia.me', 'sumeria.eu', 'qonto.com', 'shine.fr', 'monzo.com', 'starlingbank.com', 'traderepublic.com',
  'ing.com', 'ing.fr', 'ing.be', 'ing.de', 'kbc.be', 'belfius.be', 'bnpparibasfortis.be', 'ubs.com', 'postfinance.ch', 'raiffeisen.ch', 'bcv.ch', 'bcge.ch', 'santander.com', 'santander.es', 'santander.co.uk',
  'bbva.com', 'bbva.es', 'caixabank.es', 'deutsche-bank.de', 'commerzbank.de', 'sparkasse.de', 'dkb.de', 'comdirect.de', 'hsbc.com', 'hsbc.co.uk', 'barclays.co.uk', 'lloydsbank.com', 'natwest.com',
  'chase.com', 'bankofamerica.com', 'wellsfargo.com', 'citi.com', 'capitalone.com', 'americanexpress.com',
  // ce qui lit un compte à la place de la banque
  'enablebanking.com', 'bankin.com', 'linxo.com', 'powens.com', 'budget-insight.com', 'tink.com', 'plaid.com', 'gocardless.com',
];
// un nom qui se dit banque, même absent de la liste
const NAMED = /(?:^|[.-])(?:e-?)?(?:banque|bank|banking|banca|banco)(?:[.-]|$)|(?:banque|bank)(?:s|enligne|online)?\.[a-z]+$/;

const PUBLIC = ['banque-france.fr', 'banquedesterritoires.fr', 'ecb.europa.eu']; // des institutions : aucun compte à soi
const hostOf = (v) => {
  const raw = String(v || '').trim();
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw).hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, ''); } catch { return ''; }
};
/** Une adresse ou un nom de site : est-ce une banque ? Aussi quand elle est cachée dans une autre (?url=https://…) */
function isBankSite(v) {
  const is = (h) => Boolean(h) && !PUBLIC.some((b) => h === b || h.endsWith('.' + b)) && (BANKS.some((b) => h === b || h.endsWith('.' + b)) || NAMED.test(h));
  if (is(hostOf(v))) return true;
  let t = String(v || '');
  for (let i = 0; i < 2; i++) { try { t = decodeURIComponent(t); } catch { break; } }
  return (t.slice(1).match(/https?:\/\/[^\s/?#&"']+/gi) || []).slice(0, 10).some((u) => is(hostOf(u)));
}
const REFUSED = "Cortex n'ouvre jamais le site d'une banque. Les opérations du compte se lisent avec read_my_money ; pour le reste, l'utilisateur va lui-même sur le site de sa banque.";

module.exports = { BANKS, isBankSite, REFUSED };
