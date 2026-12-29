# Geräteprobe

Eigenständige Testseite. Sie zeigt, was iPhone und iPad beim Speichern, Teilen und Öffnen von Dateien und beim Wachhalten des
Bildschirms wirklich erlauben.

- Nur erfundene Testdaten, kein Code der Darts-App, keine fremden Bibliotheken, keine Übertragung an einen Server.
- Daten liegen nur im Browser: Datenbanken `geraeteprobe-db` und `geraeteprobe-menge` (Prüfungen 16 und 17),
  `localStorage`-Schlüssel mit dem Anfang `geraeteprobe.`.
- Kein Service Worker: Zum Öffnen braucht die Seite Internet.

| Datei | Zweck |
| --- | --- |
| `index.html` | Aufbau der Seite |
| `style.css` | Aussehen |
| `probe.js` | die 17 Prüfungen und der Ergebnistext |
| `manifest.webmanifest` | macht die Seite als App installierbar |
| `icon-180.png`, `icon-512.png` | Symbole |

Fassung 2 (29.12.2026): Prüfungen 16 und 17 schreiben, lesen und teilen 30.000 und 90.000 erfundene Darts. Die Prüfungen 1 bis 15
und ihre gespeicherten Ergebnisse sind unverändert.

Veröffentlicht wird über GitHub Pages aus dem Zweig `main`, Ordner `/ (root)`.
