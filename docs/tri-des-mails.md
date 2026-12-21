# Tri des mails par l'Agent Direction

Les boîtes de l'atelier restent chez o2switch et gardent tous leurs mails. Chaque boîte suivie
renvoie en plus une **copie** de chaque mail reçu à une adresse de réception Resend. Resend
prévient l'appli (Edge Function `mail-inbox`), qui garde le mail en texte brut, reconnaît le
client par son adresse et le fait trier par Claude Haiku : catégorie, urgence, résumé d'une ligne,
réponse attendue ou non.

La direction retrouve les mails dans **Agent Direction › Mails reçus**. Les mails urgents et le
nombre de mails à traiter apparaissent dans le **point du jour**, et l'agent répond aux questions
sur les mails (« qu'est-ce que Moreau m'a demandé ? »).

## Pièces jointes

Le tri lit aussi les pièces jointes au mail : facture ou devis d'un fournisseur, procès-verbal de
contrôle technique, photo d'une panne, tarifs ou relevé en tableur…

- **PDF et photos** (JPEG, PNG, GIF, WebP) : lus tels quels par Claude.
- **Word (.docx), Excel (.xlsx), CSV et .txt** : la fonction en extrait d'abord le texte (paragraphes
  et tableaux du Word, chaque feuille Excel ligne par ligne, cellules séparées par « | »), puis le
  joint au tri. 30 000 caractères par fichier au plus et 500 lignes par feuille : la suite n'est pas
  lue. Dans un Excel, une date reste un nombre de jours (format interne d'Excel).

Pour chaque pièce lue, il
écrit une phrase qui dit ce que c'est et l'essentiel (numéro, montant TTC, date, plaque). Cette
phrase s'affiche sous le mail ouvert dans **Mails reçus**, compte dans le résumé du mail, sert à
la réponse préparée et répond aux questions posées à l'agent. Un contrôle technique ou un rapport
hayon joint en PDF propose aussi la nouvelle échéance pour la fiche du véhicule.

Limites, pour borner le coût : 3 pièces lues par mail, 5 Mo par fichier et 10 Mo en tout. Ne sont
pas lus : anciens formats Word et Excel (.doc, .xls), archives ZIP, photos HEIC d'iPhone, logos et
signatures insérés dans le texte. Un Word ou un Excel illisible ou vide est seulement nommé. Un fichier que l'API refuse (PDF protégé par mot de passe) est ignoré, le mail est trié
sur son texte.

## Réponses préparées

Quand un mail attend une réponse (demande de devis, intervention, suivi, facture, location,
fournisseur), Claude Sonnet prépare la réponse juste après le tri, en tâche de fond. Il lit d'abord
les données utiles (véhicules, OR, rendez-vous, factures et devis du client reconnu à son adresse,
créneaux libres, catalogue, réglages) et n'invente ni prix ni disponibilité : s'il manque une
information, la réponse la demande au client. Pour un expéditeur inconnu, il ne lit aucune donnée de
client. Environ 3 centimes par réponse, 60 réponses par jour au plus, dont 10 par expéditeur.

Dans le point du jour, après les phrases du point, l'agent lit pour chaque mail : ce que demande
l'expéditeur, puis la réponse préparée, puis « Je l'envoie ? ». Trois choix, au clic ou à la voix :

- **Envoyer** (« envoie ») : la réponse part depuis atelier@, dans le fil du mail du client, après
  5 secondes pendant lesquelles l'envoi s'annule. Le mail est ensuite marqué traité.
- **Modifier** (« modifie ») : la fenêtre d'envoi habituelle s'ouvre avec la réponse, à corriger.
- **Plus tard** (« plus tard », « non ») : la réponse reste à relire dans le point, sans être relue
  à voix haute.

Rien n'est jamais envoyé sans cette décision. L'envoi passe par l'envoi des e-mails de l'appli
(Réglages › Atelier › « Envoyer les e-mails depuis l'appli » doit être activé).

## Ce qui est gardé, et combien de temps

- Expéditeur, destinataires, objet, texte du mail (20 000 caractères au plus), noms des pièces
  jointes et résumé d'une phrase de celles qui ont été lues. Les fichiers ne sont pas gardés : ils
  sont téléchargés chez Resend le temps du tri, puis oubliés.
- Copies effacées automatiquement après 90 jours. Le mail d'origine reste dans la boîte o2switch.
- Lecture réservée à la direction. Personne ne peut modifier ni effacer une copie depuis l'appli.
- Mails ignorés : Agent Direction désactivé, ou mail qui n'est adressé à aucune adresse du domaine
  d'envoi réglé dans Réglages › Atelier (protection contre les envois directs à l'adresse Resend).
- Coût : environ 0,13 centime par mail trié (Claude Haiku 4.5), plus environ 0,3 centime par page
  de PDF ou par photo lue, et environ 0,15 centime par tranche de 1 000 mots d'un Word, d'un Excel
  ou d'un CSV (estimations, à confirmer sur les premiers mails réels).
- RGPD : ajouter « tri des mails reçus » au registre des traitements (finalité : gestion de la
  relation client et fournisseurs ; sous-traitants : Resend, Anthropic, Supabase ; durée : 90 jours).

## Mise en service

### 1. Adresse de réception Resend

Dans Resend : **Emails › onglet Receiving › trois points › Receiving address**. Resend affiche un
domaine du type `xxxxxxxx.resend.app`. N'importe quel début d'adresse fonctionne : choisis-en un
difficile à deviner, par exemple `rts-tri-7f3k9q@xxxxxxxx.resend.app`. Note cette adresse.

### 2. Webhook vers l'appli

Dans Resend : **Webhooks › Add endpoint**.

- URL : `https://liwvhqihlrupmtymfjtk.supabase.co/functions/v1/mail-inbox`
- Événement : `email.received` uniquement.

Une fois créé, copie le **Signing secret** (il commence par `whsec_`).

### 3. Clé Resend pour lire les mails reçus

La clé d'envoi actuelle (accès « Sending access ») ne permet pas de lire les mails reçus. Dans
Resend : **API Keys › Create API key**, nom `rts-reception`, permission **Full access**. Copie la
clé.

### 4. Secrets et déploiement

Ajoute dans `supabase/.env.production` (fichier ignoré par git, ne le colle jamais ailleurs) :

```
RESEND_WEBHOOK_SECRET=whsec_...
RESEND_RECEIVING_API_KEY=re_...
```

Puis :

```bash
npx supabase secrets set --env-file supabase/.env.production --project-ref liwvhqihlrupmtymfjtk
npx supabase functions deploy mail-inbox --project-ref liwvhqihlrupmtymfjtk
```

### 5. Copie des boîtes dans cPanel (o2switch)

Dans cPanel : **E-mail › Redirecteurs › Ajouter un redirecteur**, pour chaque boîte à suivre
(`atelier@`, `facturation@`…) :

- Adresse à rediriger : la boîte, par exemple `atelier`, domaine `rapidtruckservice.fr`.
- Destination : **Rediriger vers une adresse e-mail** : l'adresse Resend de l'étape 1.

La boîte continue de recevoir ses mails normalement : le redirecteur envoie seulement une copie.
Pour arrêter le suivi d'une boîte, supprime son redirecteur.

### 6. Vérification

1. Réglages › Atelier : Agent Direction activé, domaine d'envoi `rapidtruckservice.fr` renseigné.
2. Depuis une messagerie personnelle, envoie un mail à `atelier@rapidtruckservice.fr`.
3. Moins d'une minute après, il apparaît trié dans Agent Direction › Mails reçus.

En cas de souci, la page **Mails reçus** affiche le dernier appel de Resend et ce qui s'est passé :
aucun appel (redirecteur cPanel ou webhook Resend à régler), Agent désactivé, mail adressé à aucune
boîte du domaine (avec les destinataires lus), signature invalide, clé Resend absente ou refusée.
Sans domaine dans Réglages › Atelier, le tri prend celui de l'adresse d'envoi du serveur
(`MAIL_FROM`). Une boîte en copie cachée est reconnue par les en-têtes de remise du mail.

Resend › Webhooks › l'endpoint montre chaque appel et la réponse de l'appli
(`Signature invalide` : secret de l'étape 2 mal copié ; `Clé Resend absente` ou erreur 502 :
clé de l'étape 3). Un mail que le tri n'a pas pu classer est retrié automatiquement toutes les
10 minutes (3 essais), et reste lisible dans la liste dans tous les cas.
