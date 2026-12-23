# Routes de la refonte (PR A3)

Pour les écrans Mails, Aujourd'hui, À valider et Dépenses. Tout est servi par `lib/routes/mails.js`, sauf `/api/tasks/edit` (`lib/routes/tasks.js`).

## Pour toutes

- En-têtes d'une écriture : `X-Cortex: 1`, `Content-Type: application/json`, comme partout (`api()` de la page les met).
- Permises sur ce PC et à une session à distance (téléphone). Refusées à l'assistant (`X-Cortex-Chat` → 403), sauf `GET /api/mails`.
- Une erreur : `{ error: "phrase en français, à montrer telle quelle" }`, plus un drapeau que l'écran lit :

| Statut | Drapeau | Sens | Que faire |
|---|---|---|---|
| 409 | `busy: true` | synchro du compte, ou même demande en cours. Rien n'a été fait | réessayer deux fois à 5 s, puis le dire |
| 409 | `unknown: ["a@b.fr"]` | adresses à qui l'utilisateur n'a jamais écrit. Rien n'est parti | montrer la case, renvoyer avec `known: true` |
| 409 | `unsure: true` | le mail est peut-être déjà parti | ne pas renvoyer seul. Dire de regarder les mails envoyés |
| 404 | `gone: true` | le mail n'est plus là | retirer la ligne |
| 400 | | saisie à corriger, ou boîte qui ne le permet pas | montrer la phrase |
| 413 | | corps trop lourd | montrer la phrase |

## `GET /api/mails?box=&before=&limit=&all=`

La liste, du plus récent au plus ancien, lue dans le cache : aucun service n'est appelé.

| Paramètre | |
|---|---|
| `box` | l'`id` d'une boîte de `boxes`. Vide : toutes. Inconnue : 404 |
| `before` | le `next` de la réponse d'avant, tel quel. Illisible : 400 |
| `limit` | 50 par défaut, 100 au plus |
| `all` | `1` : aussi les mails envoyés et archivés. Sans lui : la boîte de réception |

```json
{
  "items": [{
    "id": "Mail/Gmail/2026-12-01 Votre rendez-vous · 7",
    "from": "Cabinet <secretariat@cabinet.fr>", "addr": "secretariat@cabinet.fr",
    "subject": "Votre rendez-vous", "snippet": "Pouvez-vous confirmer ?",
    "date": "2026-12-01T09:00:00.000Z", "box": "g1", "att": 1
  }],
  "boxes": [{ "id": "g1", "label": "Gmail", "user": "moi@gmail.com", "type": "gmail", "reply": true, "tidy": true, "syncing": false, "error": null }],
  "next": "1796115600000~Mail/Gmail/2026-12-01 Votre rendez-vous · 7"
}
```

- `att` : nombre de pièces jointes. `box` : l'`id` de la boîte. `next` : `null` à la fin. Il se passe par `encodeURIComponent`.
- `reply: false` ou `tidy: false` : cacher les boutons. Une boîte Outlook copiée par un PC a toujours `tidy: false`, et `reply: true` si le relais envoie.
- `from`, `subject` et `snippet` viennent d'un tiers : `esc` ou `textContent`.
- Le mail entier : `GET /api/note?id=`, comme aujourd'hui.
- **Limite** : un mail archivé ou lu ailleurs que dans Cortex reste dans la liste, la synchro ne relit pas les anciens mails.

## `POST /api/mail/reply`

La réponse écrite par l'utilisateur, dans le fil, depuis la boîte qui a reçu le mail.

| Champ | |
|---|---|
| `id` | le mail auquel on répond |
| `once` | 32 chiffres hexadécimaux tirés par la page **quand la réponse s'ouvre**, gardés avec le texte. Obligatoire, sauf avec `check` |
| `body` | le texte, 20 000 caractères au plus. Le mail d'origine est cité dessous par Cortex |
| `to`, `cc` | adresses, en texte séparé par des virgules ou en liste. `to` vide : l'expéditeur |
| `all` | `true` et `to` vide : aussi tous les autres du mail (10 au plus, sinon 400) |
| `subject` | vide : `Re: …` |
| `files` | ids de fichiers du cerveau, 10 au plus, 20 Mo en tout |
| `known` | `true` : l'utilisateur a coché « Première fois que tu lui écris » |
| `draft` | `true` : range un brouillon, n'envoie rien, ne demande jamais `known` |
| `check` | `true` : vérifie et remplit, n'envoie et n'écrit rien |
| `forward` | `true` : c'est un transfert. `to` et `mailFiles` obligatoires à l'envoi ; refusé pour l'Outlook d'un PC |
| `mailFiles` | transfert seulement : les pièces du mail d'origine à emporter, `[{ "n": 0, "name": "plan.pdf" }]` (`n` : leur rang dans le mail). Lues dans la boîte à l'envoi, jamais avant. 20 Mo en tout avec `files`, 3 Mo par pièce pour Outlook |

**D'abord `check`**, à l'ouverture et quand les adresses ou les fichiers changent : il donne `unknown` avant le compte à rebours.

```json
{ "id": "Mail/Gmail/2026-12-01 Votre rendez-vous · 7", "check": true }
```
```json
{ "ok": true, "from": "moi@gmail.com", "to": "secretariat@cabinet.fr", "cc": "", "subject": "Re: Votre rendez-vous", "files": [], "unknown": [] }
```

`files` rend `[{ "id": "Liste.txt", "name": "Liste.txt", "size": 10 }]`.

**Puis l'envoi**, à la fin des 5 s :

```json
{ "id": "Mail/Gmail/2026-12-01 Votre rendez-vous · 7", "once": "5f0c…32 caractères…", "body": "Je confirme, à jeudi." }
```
```json
{ "ok": true, "sent": true, "draft": false, "queued": false, "from": "moi@gmail.com", "to": "secretariat@cabinet.fr", "cc": "", "subject": "Re: Votre rendez-vous", "box": null }
```

- Transfert, `check` (même en erreur) : `mailFiles` = toutes les pièces du mail, `[{ n, name, type, size }]`, et `mailNote` = ce qui ne partira pas, à montrer.
- `piece: 1` avec une erreur : la pièce (son `n`) qui ne peut pas partir. Rien n'est parti ; réessayer avec le même `once`, ou la retirer.
- `queued: true` : le mail attend l'Outlook d'un PC. Dire « Partira quand ton PC sera allumé », pas « Envoyé ».
- `again: true` : ce `once` était déjà parti. Rien n'est reparti. C'est un succès.
- **Réponse perdue, page rechargée** : renvoyer la même demande avec le **même** `once`. Elle ne part jamais deux fois, même si Cortex a redémarré (retenu 30 jours).
- **`unsure: true`** : la connexion a lâché pendant l'envoi. Le même `once` redira `unsure`. Si une seule adresse a été refusée, la phrase dit laquelle : les autres ont reçu le mail. Pour renvoyer quand même, au clic de l'utilisateur seulement : un nouveau `once`.
- Après une autre erreur (`unknown`, 400, `busy`), garder le même `once`.
- Pas de pièce jointe par l'Outlook d'un PC : 400.

## `POST /api/mail/draft-text`

L'assistant écrit le texte. Rien n'est envoyé ni enregistré ; il n'a aucun outil.

```json
{ "id": "Mail/Gmail/2026-12-01 Votre rendez-vous · 7", "ask": "dis oui, mais plutôt le matin", "body": "" }
```
```json
{ "text": "Bonjour,\n\nJe confirme le rendez-vous…" }
```

- `ask` : obligatoire, 2 000 caractères au plus. `body` : ce qui est déjà écrit, à reprendre.
- Peut prendre une minute. Fermer la demande (`AbortController`) arrête l'assistant. Une seule par mail à la fois (409 `busy`).
- Aucun assistant branché : 400 avec `code: "no-ai"`. L'assistant n'a pas pu répondre : 502, avec `retry: true` si réessayer a un sens.
- Le texte se met dans la case par `value`, jamais en HTML. Il ne part que par `reply`.

## `POST /api/mail/tidy`

Un seul mail. `op` : `archive`, `trash` (corbeille de la boîte, jamais une suppression définitive) ou `read`.

```json
{ "id": "Mail/Gmail/2026-12-02 Promo · 8", "op": "archive" }
```
```json
{ "ok": true, "op": "archive" }
```

- 409 `busy` pendant une synchro. 404 `gone` si le mail n'est plus là : pour `trash` et `archive`, la ligne peut partir.
- Refaire la même demande est sans danger.

## `POST /api/tasks/edit`

Change le texte d'une tâche. Garde la case, la date, ⏫, « faite le », les #étiquettes, et les `[[liens]]` dont le texte est resté.

```json
{ "note": "Tâches", "line": 2, "raw": "- [ ] Apeler Paul 📅 2026-12-24", "text": "Appeler Paul" }
```
```json
{ "ok": true, "note": "Tâches", "line": 2, "raw": "- [ ] Appeler Paul 📅 2026-12-24" }
```

- `note`, `line`, `raw` : tels que `/api/dashboard` les donne. `text` : une ligne, 1 000 caractères au plus.
- Ligne changée ailleurs : 409, comme `/api/tasks/due` ; recharger la liste. Note inconnue : 404.
- Un 409 après une réponse perdue peut vouloir dire que c'est déjà fait : la liste rechargée le montre.

## `GET /api/pending?cards=`

Le compteur de ce qui attend un oui.

```json
{ "total": 18, "spending": 15, "tricount": 0, "mail": 1, "agenda": 1, "note": 0, "task": 0, "profile": 1 }
```

- `mail` : mails et rangements préparés par l'assistant. `agenda` : ses rendez-vous et ceux trouvés dans les mails. `task` : tâches trouvées dans les mails. `total` : la somme.
- `spending` ou `tricount` à `null` : Mes Dépenses n'a pas répondu (5 s au plus). Pas compté : ne pas écrire 0.
- `cards=1` ajoute `actions` : les cartes de l'assistant, **toutes conversations**, au format de `/api/actions`. Un mail qui part seul et les cartes du web n'y sont pas.
- À relire sur les événements SSE `actions`, `mail-actions`, `profile`, `spending`, `tricount`.
