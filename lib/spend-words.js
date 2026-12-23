// Les mots d'un nom de marchand ou de dépense, pour comparer deux achats (lib/spending.js, lib/spend-sense.js).
'use strict';
const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
// les mots qui ne disent pas quel marchand
const VAGUE = new Set(('mail email info news noreply reply service services client clients shop store boutique magasin france connect connexion paiement payment '
  + 'commande commandes facture factures recu achat achats carte compte online official confirmation contact support team equipe votre expedition groupe group '
  + 'avec pour dans chez vers the com net paypal stripe payplug monetico payzen systempay mollie sumup lydia revolut paybox lyra adyen').split(' '));
const wordsOf = (t) => [...new Set(fold(t).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !VAGUE.has(w)))];
const compact = (t) => fold(t).replace(/[^a-z0-9]/g, '');
module.exports = { fold, wordsOf, compact };
