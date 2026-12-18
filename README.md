# darkey-desktop

App desktop de [Darkey](https://github.com/darkey-dev), en Rust avec Tauri 2 (interface React + TypeScript + Tailwind 4).
Darkey stocke les secrets (clés d'API, tokens) de vos agents IA pour qu'ils puissent s'en servir **sans jamais les voir**.

L'app embarque l'API Darkey (`darkey-api`) en mode local : elle crée et ouvre votre coffre, et la sert en HTTPS sur `127.0.0.1:7700` pour que la CLI `darkey` puisse s'y connecter. Elle peut aussi se connecter à un serveur Darkey distant (par exemple sur un VPS) : voir [Serveur local ou distant](#serveur-local-ou-distant).

## Fonctionnalités

- **Coffre** : création avec un nom d'utilisateur (1 à 64 caractères) et un mot de passe maître (12 caractères minimum), phrase de secours de 13 mots affichée une seule fois, déverrouillage par mot de passe ou phrase de secours, verrouillage, changement de mot de passe.
- **Projets** : création, suppression, rotation de la clé de projet (les secrets sont re-chiffrés).
- **Secrets** : noms et dates uniquement ; ajout et mise à jour, affichage sur clic explicite (masqué après 10 s), copie dans le presse-papiers (vidé après 30 s), suppression.
- **Agents** : création d'un token limité à des projets choisis, avec expiration optionnelle ; le token n'est affiché qu'une fois ; révocation.
- **Journal d'audit** : chaque accès, autorisé ou refusé, sans jamais la valeur des secrets.
- **Réglages** : état de l'API locale, empreinte SHA-256 du certificat à épingler avec `darkey login --fingerprint …`, dossier des données.

## Sécurité : comment l'interface parle à l'API

```
┌──────────── processus Darkey ─────────────────────────────────┐
│ webview (React) ──invoke──▶ commandes Tauri (Rust)             │
│                              │ token propriétaire gardé ici    │
│                              ▼ tower::oneshot (en mémoire)     │
│                         routeur axum de darkey-api ◀── même état
│                              ▲                                 │
│   HTTPS TLS 1.3 127.0.0.1:7700 (certificat auto-signé) ────────┘
└───────────────────────────────▲───────────────────────────────┘
                                │
                         CLI darkey (épingle l'empreinte)
```

- **Pas de réseau entre l'interface et l'API.** Les commandes Tauri appellent le routeur axum directement en mémoire (`tower::ServiceExt::oneshot`). La webview ne fait aucune requête HTTP, ne manipule pas TLS et n'a pas besoin de faire confiance au certificat auto-signé.
- **Le token de session propriétaire ne quitte jamais Rust.** Il est conservé côté Rust (effacé de la mémoire à la libération) et n'est jamais renvoyé à la webview : un script injecté dans l'interface ne pourrait pas le voler pour l'utiliser ailleurs.
- **Copier un secret ne le fait pas passer par la webview** : Rust le lit et l'écrit directement dans le presse-papiers, puis le vide après 30 s s'il n'a pas changé. Seul le bouton « Révéler » renvoie la valeur à l'interface, pour 10 s.
- **CSP stricte** : `default-src 'self'`, aucun script ni style en ligne, aucune connexion réseau en dehors de l'IPC Tauri, `object-src`, `base-uri`, `form-action` et `frame-ancestors` désactivés. La webview n'a aucune permission de plugin (ni presse-papiers, ni fichiers, ni shell).
- **Même état pour l'app et la CLI** : l'API servie en HTTPS partage le même coffre. Verrouiller depuis la CLI verrouille aussi l'app (qui revient à l'écran de déverrouillage), et inversement.
- Si le port 7700 est déjà pris (par exemple par un `darkey-api` lancé à la main), l'app fonctionne quand même et l'indique dans les réglages.

## Serveur local ou distant

Au premier lancement, l'app ne démarre rien et demande quel serveur utiliser. Le choix est enregistré dans `server.json` (droits `0600`) dans le dossier de données, et peut être changé ou oublié depuis les réglages.

- **Local** : l'API embarquée décrite ci-dessus, servie aussi sur `127.0.0.1:7700` pour la CLI. Elle démarre à chaque lancement tant que ce mode est choisi.
- **Distant** : un `darkey-api` sur une autre machine, joint en `https://hôte[:port]`. L'API embarquée ne démarre pas. Les commandes Tauri envoient les requêtes en HTTPS depuis Rust (TLS 1.3 uniquement, aws-lc-rs, sans suivre de redirection) ; la webview ne fait toujours aucune requête réseau et le token propriétaire reste côté Rust.
  - **Confiance au premier usage** : avant de se connecter, l'app lit le certificat du serveur et affiche son empreinte SHA-256, ainsi que l'état du coffre lu en épinglant ce certificat. Une fois l'empreinte confirmée, elle est épinglée : un autre certificat est refusé (la signature de la poignée de main reste vérifiée, le serveur doit détenir la clé privée).
  - Sans empreinte, le certificat doit être valide pour les autorités de certification du système (Let's Encrypt, etc.).
- Changer de serveur ou l'oublier ferme la session propriétaire. L'API embarquée, si elle a démarré, continue de servir la CLI jusqu'à la fermeture de l'app.

Les données (base SQLite chiffrée, certificat et clé TLS) sont dans le dossier de données de l'app :
`~/.local/share/dev.darkey.desktop` (Linux), `~/Library/Application Support/dev.darkey.desktop` (macOS), `%APPDATA%\dev.darkey.desktop` (Windows).

## Développer

Prérequis : Rust stable, Node 22, pnpm, et sous Linux :

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev
```

`darkey-api` et `darkey-core` sont récupérés par git. Tant que les dépôts sont privés :

```bash
export CARGO_NET_GIT_FETCH_WITH_CLI=true
```

```bash
pnpm install
pnpm tauri dev      # app en développement
pnpm build          # vérification TypeScript + build du front
pnpm tauri build    # installeurs
cd src-tauri && cargo test   # tests de la couche Rust (API embarquée et distante, TLS, sessions)
```

## Organisation

| Chemin | Rôle |
|---|---|
| `src-tauri/src/backend.rs` | Démarrage de l'API locale (base, certificat, serveur HTTPS), transport en mémoire ou HTTPS selon le serveur choisi, session propriétaire |
| `src-tauri/src/server.rs` | Choix du serveur (`server.json`), client HTTPS vers un serveur distant, sonde de confiance au premier usage |
| `src-tauri/src/tls.rs` | TLS client : épinglage de l'empreinte du certificat ou validation par les autorités du système |
| `src-tauri/src/commands.rs` | Commandes Tauri appelées par l'interface, presse-papiers avec effacement automatique |
| `src/api.ts` | Appels typés aux commandes |
| `src/i18n/fr.ts` | Tous les textes de l'interface (français par défaut ; ajouter une langue = ajouter un fichier du même format) |
| `src/screens/`, `src/pages/` | Écrans (création, déverrouillage) et pages (projets, secrets, agents, audit, réglages) |

- Conception : voir `docs/DESIGN.md` dans `darkey-core`
- Licence : MIT
