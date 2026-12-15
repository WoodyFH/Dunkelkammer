# Dunkelkammer

PWA, die RAW-Fotos wie analogen Film entwickelt (Belichtung, Entwicklung, Abzug, Scan). Keine Filter-App. Alles läuft lokal im Browser.

Stand: Phase 0 (Machbarkeit). Nach jeder Phase wird gestoppt und auf das Okay gewartet.

## Zusammenarbeit

- Antworten, Oberfläche und Doku auf Deutsch.
- Für Design den Skill `clean-design`, für Texte den Skill `humanizer`.
- Keine Filmdaten erfinden. Geschätzte Werte stehen im Code und in der App als „Näherung“.
- Was technisch nicht geht, offen sagen und eine Alternative vorschlagen.

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver auf Port 5173 |
| `npm run lan` | Build bauen und im WLAN ausliefern (Test am iPhone) |
| `npm run build` | Typprüfung und Build |
| `npm test` | Vitest, dekodiert auch die Dateien in `testdata/` |
| `npm run test:e2e` | Playwright im installierten Chrome, mit Screenshots und Zeiten |
| `.\reference\run.ps1` | Referenzwerte mit spektrafilm nach `reference/out/` rechnen |

`testdata/` enthält private Fotos und steht in `.gitignore`. Tests, die sie brauchen, werden ohne den Ordner übersprungen. Screenshots in `test-results/` zeigen diese Fotos und kommen ebenfalls nie ins Repo.

## Architektur

```
src/raw/decode.ts          LibRaw neutral: linear, Rec.2020, 16 Bit (läuft auch in Node)
src/raw/decoder.worker.ts  Web Worker um decode.ts
src/raw/decodeInWorker.ts  Ein Worker pro Lauf, danach beendet
src/raw/sniff.ts           Erkennt JPEG, PNG und HEIC mit Fehlermeldung
src/display/toDisplay.ts   Verkleinern im linearen Licht, Rec.2020 nach P3 oder sRGB
src/App.tsx                Testseite der Phase 0
reference/                 Python 3.13 mit uv, spektrafilm auf Commit 3bb2c2d
tests/helpers/makeDng.ts   Erzeugt ein Bayer-DNG mit bekannten Farben
```

## Entscheidungen

- **Decoder** ist `@colorhythm/libraw-wasm` 1.1.1 (LibRaw 0.22.1). Die X-T1 steht in `cameraList()`, Demosaicing, Gamma, 16 Bit und Aufhellung sind einstellbar.
- **Neutrale Entwicklung.** Weißabgleich der Kamera, `gamma 1/1`, `noAutoBright`, `adjustMaximumThr 0`, `highlight 0`.
- **X-Trans** nutzt Markesteijn aus LibRaw, wahlweise ein Durchgang (`setDemosaic(1)`) oder drei (`setDemosaic(3)`). Bayer nutzt AHD.
- **Ein Worker pro Dekodierung.** WASM-Speicher schrumpft nie, erst `terminate()` gibt ihn frei.
- **Arbeitsfarbraum** ist lineares Rec.2020.
- **Kein `SharedArrayBuffer`**, weil GitHub Pages keine COOP/COEP-Header setzt. LibRaw rechnet auf einem Kern.
- **Vite** bündelt den Decoder im Dev-Server nicht vor, sonst findet er `libraw.wasm` nicht. Der Dependency-Scan ist auf `index.html` begrenzt, sonst durchsucht er `reference/`.
- **Playwright** nutzt das installierte Chrome und lädt keinen eigenen Browser.
- **Referenz** ohne die GUI-Pakete von spektrafilm, per `override-dependencies`. Eingabe ist lineares Rec.2020, Ausgabe sRGB, Belichtungsautomatik aus. Korn und Glare sind aus, räumliche Effekte nur beim Nachtpunkt an.

## Gemessen (einfacher Windows-Laptop mit integrierter Grafik, Chrome, X-T1-RAF)

| Stufe | Ergebnis | Gesamt | WASM-Speicher |
|---|---|---|---|
| Halbe Größe | 2467 × 1648 | 1,1 s | 139 MiB |
| Voll, 1 Durchgang | 4934 × 3296 | 7,8 s | 283 MiB |
| Voll, 3 Durchgänge | 4934 × 3296 | 25,0 s | 283 MiB |

Am iPhone noch nicht gemessen.

## Offen

- Eine echte Bayer-DNG vom iPhone 12 fehlt. Der Bayer-Weg ist nur mit dem selbst erzeugten DNG geprüft. Ob das iPhone-DNG eine GainMap gegen Randabdunklung mitbringt, die LibRaw übergeht, ist ungeprüft.
- Drei Durchgänge verbrauchen fast das ganze Export-Ziel von 30 s. In Phase 1 bei 100 % vergleichen, ob einer genügt.
- Lizenz der Daten zur spektralen Rekonstruktion (`data/luts/spectral_upsampling`, von hanatos) ist in spektrafilm nicht eindeutig. Vorläufig wie der Code unter GPL-3.0.

## Lizenzen

- Unser Code: GPL-3.0-only (`LICENSE`).
- spektrafilm von Andrea Volpato: Code GPLv3, Profile CC BY-SA 4.0 (`SPEKTRAFILM_LICENSE.txt`). Änderungen an Profilen kommen in eine `CHANGELOG.txt` daneben. Die README von spektrafilm nennt eine abweichende LUT-Lizenz, maßgeblich ist die Lizenzdatei.
- LibRaw: unter LGPL 2.1 genutzt (CDDL passt nicht zur GPL). Wrapper MIT.
