# MakerBench

3D-Planung für Heimwerker als Webapp für PC und Tablet: Holzteile mit Gehrungen, Bohrungen und Lochreihen, Winkel, Schrauben mit Größenempfehlung (einzeln oder gleichmäßig verteilt), Holzdübel, Leimflächen, Stückliste und optimierter Schnittplan.

## Starten

```bash
npm install
npm run build
npm start         # zeigt die Adressen für PC und Tablet an
```

Zum Entwickeln: `npm run dev` (gleicher Port, gleicher Projektspeicher; nicht gleichzeitig mit `npm start`) und `npm test`.

Port und Speicherort lassen sich ändern: `PORT=8080 MAKERBENCH_DATA=/pfad/zu/projekten npm start`.

## Auf der NAS (Docker)

Projektordner auf die NAS kopieren, dann per SSH in diesem Ordner:

```bash
cp .env.example .env      # PUID/PGID eintragen (Ausgabe von: id)
mkdir -p data
docker compose up -d --build
```

Danach auf allen Geräten `http://<NAS-Adresse>:8090` öffnen. Die Projekte liegen in `data/` und überstehen Updates. Zum Aktualisieren neuen Stand kopieren und `docker compose up -d --build` wiederholen.

## Zwischen PC und Tablet wechseln

Das Gerät, auf dem der Server läuft (NAS oder PC mit `npm start`), ist der gemeinsame Speicher. Alle Geräte öffnen dessen Netzwerkadresse und sehen dieselben Projekte; Änderungen erscheinen sofort.

- Projekte liegen als JSON in `data/`. Für ein Backup diesen Ordner kopieren.
- Jedes Gerät hat zusätzlich eine lokale Kopie. Ist der Server weg, geht die Arbeit in der geöffneten App weiter und wird später abgeglichen.
- Wurde ein Projekt auf zwei Geräten getrennt geändert, bleiben beide Fassungen erhalten, eine davon als „Kopie“.
- Gelöschte Projekte bleiben in `data/` mit `"deleted": true` erhalten.
- Es gibt keine Anmeldung: Jeder im selben Netz hat Zugriff. Den Port nicht ins Internet freigeben.

Als App installieren und offline nutzen geht nur, wenn die App über HTTPS (oder localhost) ausgeliefert wird.

## Aufbau

| Ordner | Inhalt |
| --- | --- |
| `src/model` | Datenmodell, Geometrie, Schraubenregeln, Stückliste (ohne Oberfläche, getestet) |
| `src/optimizer` | Zuschnitt für Stangen (1D) und Platten (2D, durchgehende Schnitte) |
| `src/three` | 3D-Szene und Bohrungen |
| `src/ui` | Oberfläche |
| `src/sync` | Abgleich zwischen Gerät und Server |
| `src/store.ts` | Zustand, Rückgängig, lokale Speicherung |
| `server` | Projektspeicher und Auslieferung der App |

Maße in mm, Winkel in Grad. Lokale Achsen eines Holzteils: X = Länge, Y = Dicke, Z = Breite.

## Grenzen

- Die Preise im Startkatalog sind Beispielwerte. Beschläge und Schrauben werden nicht eingepreist.
- Der Optimierer ist eine Heuristik: sehr gut, aber bei großen Projekten ohne Optimalitätsbeweis.
- Schraubenempfehlungen sind Faustregeln für Möbel und Hobbybau, kein statischer Nachweis.
