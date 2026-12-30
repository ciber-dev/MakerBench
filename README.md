# MakerBench

3D-Planung für Heimwerker als Webapp für PC und Tablet: Holzteile mit Gehrungen, Bohrungen und Lochreihen, gefräste Kanten (rund, Fase, Schräge), Winkel, Schrauben mit Größenempfehlung (einzeln oder gleichmäßig verteilt), Holzdübel, Topf- und normale Scharniere, Leimflächen, Ausrichten zweier Teile aneinander, Stückliste und optimierter Schnittplan.

## Starten

```bash
npm install
npm run build
npm start         # zeigt die Adressen für PC und Tablet an
```

Zum Entwickeln: `npm run dev` (gleicher Port, gleicher Projektspeicher; nicht gleichzeitig mit `npm start`) und `npm test`.

Port und Speicherort lassen sich ändern: `PORT=8080 MAKERBENCH_DATA=/pfad/zu/projekten npm start`.

## Auf der NAS (Docker)

Das fertige Image liegt unter `ghcr.io/ciber-dev/makerbench` (Intel/AMD und ARM). Auf der NAS genügen `compose.yaml` und `.env.example` in einem Ordner; dort per SSH:

```bash
cp .env.example .env      # PUID/PGID eintragen (Ausgabe von: id)
mkdir -p data
docker compose up -d
```

Danach auf allen Geräten `http://<NAS-Adresse>:8090` öffnen. Die Projekte liegen in `data/` und überstehen Updates. Der Container startet als root, übergibt den Datenordner samt Inhalt an `PUID:PGID` und läuft dann als dieser Benutzer. In der `compose.yaml` daher kein `user:` setzen.

Aktualisieren: `docker compose pull && docker compose up -d`. Für eine ältere Fassung `MAKERBENCH_VERSION` in der `.env` setzen.

Selbst bauen: `docker build -t makerbench .`

### Pipeline

`.github/workflows/ci.yml` testet jeden Push auf `main` und jeden Pull Request, baut das Image und startet es probeweise. Bei `main` wird es danach als `latest` und `sha-…` veröffentlicht, bei einem Git-Tag wie `v1.2.0` als `1.2.0` und `1.2`.

## Zwischen PC und Tablet wechseln

Das Gerät, auf dem der Server läuft (NAS oder PC mit `npm start`), ist der gemeinsame Speicher. Alle Geräte öffnen dessen Netzwerkadresse und sehen dieselben Projekte; Änderungen erscheinen sofort.

- Projekte liegen als JSON in `data/`. Für ein Backup diesen Ordner kopieren.
- Jedes Gerät hat zusätzlich eine lokale Kopie. Ist der Server weg, geht die Arbeit in der geöffneten App weiter und wird später abgeglichen.
- Wurde ein Projekt auf zwei Geräten getrennt geändert, bleiben beide Fassungen erhalten, eine davon als „Kopie“.
- Gelöschte Projekte bleiben in `data/` mit `"deleted": true` erhalten.
- Es gibt keine Anmeldung: Jeder im selben Netz hat Zugriff. Den Port nicht ins Internet freigeben.

Als App installieren und offline nutzen geht nur, wenn die App über HTTPS (oder localhost) ausgeliefert wird.

## Mit Claude planen (MCP)

Der Server bringt unter `/mcp` einen MCP-Server (Streamable HTTP) mit. Darüber kann Claude Projekte lesen, anlegen und ändern: Teile, Bohrungen, gefräste Kanten, Schrauben, Dübel, Winkel, Scharniere, Leim, Stückliste und Schnittplan. Änderungen erscheinen sofort auf allen Geräten. Projekte löschen kann Claude nicht.

In Claude Code einrichten (Adresse der NAS oder `localhost:5173` bei `npm start`):

```bash
claude mcp add --transport http --scope user makerbench http://<NAS-Adresse>:8090/mcp
```

Danach zum Beispiel: „Plane in MakerBench ein Regal 80 × 180 × 30 cm mit fünf Böden aus Leimholz.“

Auch hier gibt es keine Anmeldung. Der Zugang funktioniert nur aus dem eigenen Netz, also nicht als Connector auf claude.ai.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `src/model` | Datenmodell, Geometrie, Schraubenregeln, Stückliste (ohne Oberfläche, getestet) |
| `src/optimizer` | Zuschnitt für Stangen (1D) und Platten (2D, durchgehende Schnitte) |
| `src/three` | 3D-Szene und Bohrungen |
| `src/ui` | Oberfläche |
| `src/sync` | Abgleich zwischen Gerät und Server |
| `src/store.ts` | Zustand, Rückgängig, lokale Speicherung |
| `server` | Projektspeicher, MCP-Server und Auslieferung der App |

Maße in mm, Winkel in Grad. Lokale Achsen eines Holzteils: X = Länge, Y = Dicke, Z = Breite.

## Grenzen

- Die Preise im Startkatalog sind Beispielwerte. Beschläge und Schrauben werden nicht eingepreist.
- Der Optimierer ist eine Heuristik: sehr gut, aber bei großen Projekten ohne Optimalitätsbeweis.
- Gefräste Kanten zählen bei Leimflächen, Überschneidungen und Schrauben nicht mit; dort gilt das ungefräste Teil.
- Scharniere rechnen mit üblichen Maßen. Vor dem Bohren mit dem Datenblatt des gekauften Scharniers vergleichen.
- Schraubenempfehlungen sind Faustregeln für Möbel und Hobbybau, kein statischer Nachweis.
