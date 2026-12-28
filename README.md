# Polymarket Radar

**Polymarket Radar** est une application de veille et d'analyse des marchés de prédiction [Polymarket](https://polymarket.com/). Elle collecte des transactions sur un univers de marchés sélectionnés, analyse l'activité des portefeuilles, construit des signaux d'achat et permet de suivre leur évolution jusqu'à la résolution des marchés.

Le projet associe une application web Next.js, une base PostgreSQL hébergée sur Supabase et un scanner exécuté par Supabase Edge Functions.

> **Avertissement :** Polymarket Radar est un outil d'observation et de recherche. Un signal ou un score ne prouve ni l'existence d'une information privilégiée, ni une manipulation, ni la probabilité qu'un pari soit gagnant. Ce logiciel ne constitue pas un conseil financier.

---

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Cycle de traitement des données](#cycle-de-traitement-des-données)
- [Architecture technique](#architecture-technique)
- [Structure du dépôt](#structure-du-dépôt)
- [Démarrage local](#démarrage-local)
- [Configuration des variables](#configuration-des-variables)
- [Supabase et collecte planifiée](#supabase-et-collecte-planifiée)
- [Notifications Telegram](#notifications-telegram)
- [Commandes et contrôles](#commandes-et-contrôles)
- [Sécurité](#sécurité)
- [Limites connues](#limites-connues)
- [Contribution](#contribution)
- [Licence](#licence)

## Fonctionnalités

### Surveillance des marchés et des transactions

- Récupération du catalogue de marchés actifs à partir de l'API Gamma de Polymarket.
- Sélection des marchés selon les catégories, le volume, la liquidité et leur statut.
- Collecte des transactions via la Data API Polymarket.
- Parcours paginé des historiques avec curseurs, déduplication et limites de sécurité.
- Conservation des marchés, transactions, portefeuilles et exécutions de scan dans Supabase.
- Rotation par lots pour répartir la couverture du catalogue entre plusieurs exécutions.

L'univers analysé dépend des catégories et des limites configurées dans `app_settings`. Il ne représente donc pas nécessairement tous les marchés ou toutes les transactions de Polymarket.

### Détection des achats remarquables

Le scanner actuel construit des candidats à partir des transactions **BUY**. Les achats d'un même portefeuille, sur le même marché et le même résultat, proches dans le temps, peuvent être regroupés en un événement.

Les candidats sont placés dans une file de traitement afin que la collecte des transactions reste indépendante du calcul de score. La file permet de reprendre les éléments en attente et de gérer les nouvelles tentatives.

### Score de signal

Le moteur de scoring évalue plusieurs dimensions de l'activité observée, notamment :

- le montant engagé et sa taille relative ;
- l'historique et l'ancienneté vérifiable du portefeuille ;
- la concentration des achats sur un résultat ;
- la répétition de l'activité ;
- la coordination éventuelle avec d'autres portefeuilles ;
- la disponibilité et la complétude des données historiques.

Le score est exprimé sur 100. Les signaux affichés dans la vue principale sont soumis à un seuil de présentation ; les candidats et données de traitement peuvent être conservés même lorsqu'ils ne franchissent pas ce seuil.

**Un score élevé signifie que l'activité observée ressort selon les critères du modèle. Il ne représente pas une probabilité de gain.** Les données historiques incomplètes peuvent réduire la couverture du score et doivent être prises en compte dans son interprétation.

### Résolution et statistiques

Les marchés terminés sont resynchronisés avec les données de Polymarket afin de récupérer leur état et leurs prix de résolution. Les statistiques doivent distinguer les marchés encore en attente des marchés dont le résultat final est confirmé.

Un résultat ne doit être considéré comme gagné ou perdu que si la résolution est confirmée et non ambiguë. Une transaction SELL n'est pas automatiquement interprétée comme un pari contre un résultat : elle peut correspondre à une réduction ou à une clôture de position.

### Monitoring

Le tableau de bord permet de suivre les données et l'activité du système, notamment les marchés, transactions, portefeuilles, alertes/signaux, exécutions du scanner et informations de scoring disponibles.

### Notifications Telegram

Les utilisateurs peuvent associer un compte Telegram à leur compte Polymarket Radar. La connexion passe par un lien à usage unique et à durée limitée, traité par le webhook Telegram.

Les notifications d'alertes sont envoyées uniquement lorsque les six conditions configurées sont simultanément satisfaites :

| Critère | Condition |
|---|---:|
| Prix moyen d'achat | inférieur à 0,60 $ |
| Montant de transaction | au moins 2 500 $ |
| Ancienneté vérifiée du compte | au plus 7 jours |
| Concentration sur le résultat | au moins 90 % |
| Score de taille relative | au moins 70/100 |
| Score global | au moins 80/100 |

La page **Notifications** permet de connecter ou reconnecter Telegram et, lorsque le compte est connecté, d'envoyer un message de test depuis l'application.

---

## Cycle de traitement des données

1. **Découverte des marchés** — l'Edge Function récupère les marchés actifs des catégories configurées via Gamma.
2. **Sélection** — les seuils de volume et de liquidité ainsi que les limites de capacité déterminent les marchés éligibles.
3. **Collecte des transactions** — la Data API est interrogée par marché, avec pagination et fenêtre temporelle de collecte.
4. **Persistance** — les marchés et transactions sont enregistrés dans PostgreSQL via Supabase.
5. **Regroupement** — les achats proches dans le temps sont assemblés en candidats de signaux.
6. **Scoring asynchrone** — les candidats sont traités depuis la file de scoring, avec accès à l'historique du portefeuille et du marché.
7. **Résolution** — les marchés terminés sont périodiquement revérifiés pour mettre à jour leur état et leurs résultats.
8. **Notification et monitoring** — les alertes répondant aux critères peuvent être envoyées sur Telegram ; l'application expose les informations de suivi.

Le scanner principal est exécuté par la fonction Supabase `polymarket-hourly-scan`. Cette fonction accepte également des modes de traitement dédiés, notamment `mode=score-queue` pour la file de scoring et `mode=backfill` pour le recalcul historique. Ces appels sont protégés par le mécanisme d'autorisation du scanner.

---

## Architecture technique

| Couche | Technologie |
|---|---|
| Application web | Next.js 14, React 18 |
| Langage | TypeScript |
| Interface | Tailwind CSS |
| Authentification | Supabase Auth |
| Base de données | Supabase PostgreSQL |
| Accès serveur aux données | Supabase JS et client administratif côté serveur |
| Sources de marché | Polymarket Gamma API et Data API |
| Collecte planifiée | Supabase Edge Functions (Deno) |
| Hébergement web | Vercel |
| Tests | Vitest |
| Vérification Edge Function | Deno |

### Vue simplifiée

```text
Polymarket Gamma API ─┐
                      ├─> Supabase Edge Function
Polymarket Data API ──┘          |
                                 v
                         Supabase PostgreSQL
                         - markets
                         - trades
                         - wallets
                         - alerts / signaux
                         - scans / checkpoints
                         - files de traitement
                                 |
                   ┌─────────────┴─────────────┐
                   v                           v
             Application Next.js        Notifications Telegram
             - authentification         - connexion par webhook
             - dashboard                - envoi des alertes
             - statistiques             - message de test
             - paramètres
                   |
                   v
                 Vercel
```

---

## Structure du dépôt

Les principaux répertoires sont :

```text
.
├── src/
│   ├── app/                 # Pages Next.js et routes API
│   ├── components/          # Composants de l'interface
│   └── lib/                 # Clients et utilitaires partagés
├── scripts/                 # Scripts de développement et maintenance
├── supabase/
│   ├── functions/           # Supabase Edge Functions
│   ├── migrations/          # Migrations SQL versionnées
│   └── schema.sql           # Schéma SQL de référence
├── .github/workflows/       # Contrôles automatisés
├── .env.example             # Exemple de configuration locale
└── package.json             # Dépendances et scripts npm
```

Le scanner de production se trouve dans `supabase/functions/polymarket-hourly-scan/`. Le fichier `scripts/scan.ts` correspond à l'ancien lanceur local et est volontairement désactivé : il ne faut pas l'utiliser pour lancer la collecte de production.

---

## Démarrage local

### Prérequis

- Node.js compatible avec Next.js 14 ;
- npm ;
- un projet Supabase configuré ;
- un compte Polymarket n'est pas nécessaire pour consulter les API publiques ;
- pour tester les notifications, un bot Telegram et un webhook configurés.

### Installation

```bash
git clone https://github.com/Rakick/polymarket-radar.git
cd polymarket-radar
npm install
cp .env.example .env.local
```

Renseignez les variables d'environnement décrites ci-dessous, puis démarrez le serveur :

```bash
npm run dev
```

L'application est accessible sur [http://localhost:3000](http://localhost:3000).

### Base de données

Pour une nouvelle instance :

1. Créez un projet Supabase.
2. Configurez les variables Supabase dans l'environnement local.
3. Appliquez les migrations SQL du répertoire `supabase/migrations/` dans l'ordre chronologique, avec Supabase CLI ou l'outil SQL adapté.
4. Vérifiez les politiques RLS, les fonctions SQL et les extensions utilisées par les migrations.
5. Déployez les Edge Functions et configurez leurs secrets avant d'activer les tâches planifiées.

Le fichier `supabase/schema.sql` fournit le schéma de référence, mais les migrations contiennent également les évolutions fonctionnelles et opérationnelles. Pour une base existante, utilisez le mécanisme de migration et évitez de rejouer aveuglément un schéma initial sur des données en production.

---

## Configuration des variables

### Variables Next.js

Le fichier `.env.example` documente les variables principales :

| Variable | Utilisation | Exposition |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL du projet Supabase utilisée par le navigateur | Publique |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Clé publishable/anon Supabase utilisée côté client | Publique |
| `SUPABASE_URL` | URL Supabase utilisée côté serveur | Serveur |
| `SUPABASE_SERVICE_ROLE_KEY` | Accès administratif Supabase côté serveur | **Secret** |
| `CRON_SECRET` | Secret associé à l'ancien endpoint protégé `/api/scan` | **Secret** |

Exemple de configuration :

```dotenv
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=YOUR_SUPABASE_PUBLISHABLE_OR_ANON_KEY

SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=YOUR_SUPABASE_SERVICE_ROLE_KEY

CRON_SECRET=GENERATE_A_LONG_RANDOM_SECRET
```

### Secrets supplémentaires pour Telegram

Si les notifications Telegram sont activées, configurez également côté serveur :

```dotenv
TELEGRAM_BOT_TOKEN=YOUR_TELEGRAM_BOT_TOKEN
TELEGRAM_WEBHOOK_SECRET=GENERATE_ANOTHER_LONG_RANDOM_SECRET
```

- `TELEGRAM_BOT_TOKEN` est le jeton du bot créé avec BotFather. Il est utilisé exclusivement côté serveur.
- `TELEGRAM_WEBHOOK_SECRET` est le secret partagé qui permet de vérifier les appels entrants du webhook Telegram.

Ces deux variables ne sont pas des variables publiques et ne doivent jamais être préfixées par `NEXT_PUBLIC_`.

**Ne commitez jamais de vraies clés, de jetons, de mots de passe ou de secrets.** En production, configurez-les dans les variables d'environnement de l'hébergeur et dans les secrets Supabase appropriés.

---

## Supabase et collecte planifiée

La fonction Edge principale est :

```text
supabase/functions/polymarket-hourly-scan/index.ts
```

Elle utilise notamment les secrets Supabase suivants :

- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `TELEGRAM_BOT_TOKEN` si l'envoi Telegram est activé

Le déclenchement planifié est géré côté Supabase par les migrations qui configurent `pg_cron` et `pg_net`. Le calendrier exact dépend de la dernière migration appliquée à l'instance. Certaines installations utilisent des exécutions fréquentes par lots ; ne supposez pas qu'un nom historique comme « hourly » implique une exécution une fois par heure.

La fonction vérifie le secret de déclenchement en base via la fonction SQL `validate_scan_cron_secret`. Configurez et stockez ce secret conformément aux migrations de votre instance. Ne publiez pas l'URL de déclenchement avec ses en-têtes d'autorisation.

Les modes opérationnels disponibles dans la fonction comprennent :

- exécution normale : collecte du catalogue et des transactions ;
- `?mode=score-queue` : traitement d'un lot de candidats en attente et envoi des notifications en file ;
- `?mode=backfill` : recalcul d'un lot de signaux historiques en attente.

Ces modes ne doivent être appelés que par un ordonnanceur ou un opérateur autorisé.

---

## Notifications Telegram

### Mise en place

1. Créez un bot avec [@BotFather](https://t.me/BotFather).
2. Ajoutez `TELEGRAM_BOT_TOKEN` côté serveur dans l'environnement Next.js et dans les secrets Supabase si la fonction Edge en a besoin.
3. Définissez un secret webhook `TELEGRAM_WEBHOOK_SECRET`.
4. Configurez le webhook Telegram vers l'URL de la route `/api/telegram/webhook`, en transmettant le secret dans l'en-tête Telegram prévu à cet effet.
5. Connectez-vous à Polymarket Radar, ouvrez la page **Notifications**, puis cliquez sur **Connecter Telegram**.
6. Ouvrez le lien généré dans Telegram et démarrez le bot. Le code de liaison est à usage unique et expire après dix minutes.
7. Une fois la connexion active, utilisez le bouton **Test** de la page Notifications pour vérifier l'envoi d'un message.

Le webhook valide le secret Telegram et le code de liaison avant d'associer le chat à l'utilisateur. Le jeton du bot n'est jamais transmis au navigateur.

### Dépannage

- Vérifiez que le bot a bien été démarré dans Telegram.
- Vérifiez que le webhook pointe vers la bonne URL HTTPS.
- Vérifiez les variables `TELEGRAM_BOT_TOKEN` et `TELEGRAM_WEBHOOK_SECRET` dans le bon environnement.
- Si le lien a expiré ou a déjà été utilisé, générez-en un nouveau depuis la page Notifications.
- Si le bouton Test échoue, consultez les journaux de la route API et vérifiez que la connexion Telegram est toujours activée.

---

## Commandes et contrôles

Les scripts npm disponibles sont :

| Commande | Description |
|---|---|
| `npm run dev` | Lance Next.js en mode développement |
| `npm run build` | Construit l'application pour la production |
| `npm start` | Démarre le serveur Next.js construit |
| `npm test` | Exécute les tests Vitest |
| `npm run test:watch` | Lance Vitest en mode watch |
| `npm run scan` | **Désactivé** : ancien scanner local retiré |

Avant de proposer une modification :

```bash
npm test
npm run build
```

Le workflow GitHub Actions exécute également les tests, le build et une vérification Deno de l'Edge Function.

---

## Sécurité

Quelques règles essentielles :

- Ne jamais exposer `SUPABASE_SERVICE_ROLE_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` ou les secrets de scan au navigateur.
- N'utiliser `NEXT_PUBLIC_` que pour les valeurs qui peuvent réellement être publiques.
- Conserver les politiques RLS activées et vérifier les droits de chaque table et fonction SQL.
- Protéger les routes API avec l'authentification ou un secret dédié selon leur usage.
- Vérifier le secret des requêtes entrantes du webhook Telegram.
- Limiter l'accès aux fonctions administratives et aux tâches planifiées.
- Ne pas ajouter de données personnelles, jetons ou journaux sensibles dans les issues ou commits publics.

Le dépôt contient le code de l'application ; cela ne signifie pas que les environnements hébergés, les comptes ou les données de production sont publics.

---

## Limites connues

Les résultats dépendent de la qualité et de la disponibilité des données externes. Plusieurs facteurs peuvent affecter l'analyse :

- la couverture partielle de l'univers de marchés suivi ;
- les limites de débit, retards ou changements des API Polymarket ;
- les historiques de portefeuille incomplets ou impossibles à vérifier intégralement ;
- les transactions qui ne sont plus disponibles dans la fenêtre d'historique consultée ;
- les marchés dont la résolution est retardée ou dont le résultat n'est pas encore confirmé ;
- les candidats dont le calcul de score est incomplet ;
- le nombre parfois limité de signaux résolus pour produire des statistiques robustes.

Les scores et statistiques sont descriptifs et dépendent des paramètres du modèle. Ils ne permettent pas de conclure qu'un portefeuille dispose d'informations non publiques. Les performances historiques ne préjugent pas des résultats futurs.

---

## Contribution

Les propositions d'amélioration et rapports de bugs peuvent être soumis via les [issues GitHub](https://github.com/Rakick/polymarket-radar/issues) ou sous forme de pull requests.

Pour faciliter l'analyse d'un bug, indiquez :

- les étapes permettant de reproduire le problème ;
- le comportement attendu et le comportement observé ;
- les journaux pertinents après suppression des secrets et données personnelles ;
- l'environnement concerné (local, preview ou production).

Ne publiez jamais de jetons, clés API, identifiants de compte ou données sensibles dans une issue.

## Licence

Aucun fichier de licence open source n'est actuellement déclaré dans ce dépôt. En l'absence de licence explicite, les droits restent réservés à leur titulaire : la consultation du code public n'accorde pas automatiquement le droit de le réutiliser, le modifier ou le redistribuer.
