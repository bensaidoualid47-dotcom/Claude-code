# VoltHacking v1.0 – Guide Complet

## Architecture des fichiers

```
.
├── index.html      ← UI / shell HTML
├── styles.css      ← Thème dark neo-tech (CSS Variables)
├── app.js          ← State Manager + UI Controller
├── ble-driver.js   ← BLE Connection Manager (scan, connect, notify)
├── protocol.js     ← Payload Builder + CRC16 + Parser
├── sw.js           ← Service Worker (PWA offline)
└── manifest.json   ← PWA manifest
```

---

## 1. Lancer en local (HTTPS obligatoire)

L'API Web Bluetooth n'est disponible que sur `https://` ou `localhost`.

### Option A – `npx serve` (le plus simple)

```bash
cd volthacking
npx serve . -l 5000
# → http://localhost:5000
```

### Option B – Python avec HTTPS self-signed

```bash
# Générer un certificat auto-signé
openssl req -x509 -newkey rsa:2048 -keyout key.pem -out cert.pem -days 365 -nodes \
  -subj "/CN=localhost"

# Lancer le serveur HTTPS
python3 -c "
import ssl, http.server
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain('cert.pem', 'key.pem')
srv = http.server.HTTPServer(('0.0.0.0', 8443), http.server.SimpleHTTPRequestHandler)
srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
print('→ https://localhost:8443')
srv.serve_forever()
"
```

Puis accepter l'exception de sécurité dans Chrome/Edge.

### Option C – Vite (recommandé pour développement)

```bash
npm create vite@latest volthacking -- --template vanilla
# Copier les fichiers dans src/
npm run dev   # HTTPS automatique sur localhost
```

### Option D – ngrok (accès depuis mobile)

```bash
npx serve . -l 5000 &
npx ngrok http 5000
# → https://xxxx.ngrok.io  (Web BT fonctionne sur HTTPS ngrok)
```

---

## 2. Injecter les bons UUIDs après capture BLE

### Étape 1 – Capturer les trames

**Sur Android :**
1. Paramètres → Options développeur → Activer le journal HCI Bluetooth.
2. Lancer l'app officielle, effectuer les actions (régler vitesse, etc.).
3. Paramètres → Options développeur → Désactiver journal HCI → partager le fichier `.log`.

**Sur Linux :**
```bash
sudo btmon -w /tmp/hci_capture.log
# Dans un autre terminal: utiliser l'app officielle (depuis un téléphone paired)
# Ctrl+C pour arrêter, puis ouvrir le .log dans Wireshark
```

### Étape 2 – Analyser dans Wireshark

1. Ouvrir `/tmp/hci_capture.log` dans Wireshark.
2. Filtre: `btatt`
3. Chercher **"ATT Write Request"** → noter le Handle de la caractéristique WRITE.
4. Chercher **"ATT Handle Value Notification"** → noter le Handle NOTIFY.
5. Clic droit sur un paquet → Follow → ATT Stream pour voir l'échange complet.

### Étape 3 – Résoudre les Handles → UUIDs

Dans Wireshark, filtrer: `btatt.opcode == 0x0a` (Read By Type Request).
Ou utiliser `gatttool` sur Linux:
```bash
# Lister tous les services et caractéristiques
gatttool -b <MAC_ADDRESS> --primary
gatttool -b <MAC_ADDRESS> --characteristics
```

### Étape 4 – Mettre à jour `protocol.js`

```js
// Dans protocol.js, section BLE_CONFIG:
export const BLE_CONFIG = {
  SERVICE_UUID:      'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', // ← remplacer
  WRITE_CHAR_UUID:   'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', // ← remplacer
  NOTIFY_CHAR_UUID:  'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx', // ← remplacer
  NAME_PREFIXES: ['VotrePréfixe', 'Navee', 'Ninebot'],       // ← adapter
};
```

---

## 3. Reverse-engineer les opcodes

### Structure d'un paquet Ninebot/Navee

```
Offset  Taille  Valeur     Description
──────  ──────  ─────────  ───────────────────────────────
0       1       0x55       Header octet 1 (magic)
1       1       0xAA       Header octet 2 (magic)
2       1       N          Longueur du corps (src→payload)
3       1       0x3E       Source = App mobile
4       1       0x20       Destination = ESC (0x25 = BMS)
5       1       0x01/0x03  Commande : 0x01=lecture, 0x03=écriture
6       1       REG        Registre cible (opcode)
7..N+4  N-3     DATA       Données (little-endian uint16 pour vitesse)
N+5     1       CRC_LO     CRC-16 octet bas
N+6     1       CRC_HI     CRC-16 octet haut
```

### Exemple – Trame de lecture vitesse max (décodée)

```
55 AA 04 3E 20 01 64 02 00  XX XX
│  │  │  │  │  │  │  │  │
│  │  │  │  │  │  │  └──┘ → 0x0002 = 2 octets demandés
│  │  │  │  │  │  └─────── Registre 0x64 = Speed Limit
│  │  │  │  │  └────────── 0x01 = Read
│  │  │  │  └───────────── 0x20 = ESC
│  │  │  └──────────────── 0x3E = App
│  │  └─────────────────── len = 4
└──┘  ──────────────────── Header 0x55 0xAA
```

### Exemple – Trame d'écriture vitesse 35 km/h

```
Valeur brute = 35 * 100 = 3500 = 0x0DAC
55 AA 05 3E 20 03 64 AC 0D  XX XX
                       └──┘ → 0x0DAC little-endian
```

### Identifier un registre inconnu

1. Dans le Raw Hex Viewer, noter la valeur d'un octet avant et après une action.
2. Comparer avec les registres connus: vitesse (0x64), zero-start (0x65), etc.
3. Tester en écriture avec des valeurs progressives et observer la réponse.

---

## 4. Navigateurs supportés

| Navigateur         | Web Bluetooth | Notes                              |
|--------------------|---------------|------------------------------------|
| Chrome ≥ 56        | ✅             | Support complet (Windows/Mac/Linux/Android) |
| Edge ≥ 79          | ✅             | Basé Chromium                      |
| Android Chrome     | ✅             | Meilleur support mobile            |
| Safari / Firefox   | ❌             | Web Bluetooth non implémenté       |
| iOS Chrome         | ❌             | Apple bloque Web BT sur iOS        |

**Recommandation :** Chrome sur Android ou Chrome sur PC pour les tests.

---

## 5. Avertissements légaux

> ⚠ La modification des paramètres d'un engin de mobilité électrique peut être
> contraire aux réglementations locales (limitation à 25 km/h en France/EU).
> Ce logiciel est fourni à des fins éducatives et de diagnostic.
> L'utilisateur est seul responsable de l'usage qu'il en fait.
