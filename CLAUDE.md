# Dunkelkammer

PWA, die RAW-Fotos wie analogen Film entwickelt (Belichtung, Entwicklung, Abzug, Scan). Keine Filter-App. Alles läuft lokal im Browser.

Stand: Phase 1 (neutrale Entwicklung). Nach jeder Phase wird gestoppt und auf das Okay gewartet.

## Zusammenarbeit

- Antworten, Oberfläche und Doku auf Deutsch.
- Für Design den Skill `clean-design`, für Texte den Skill `humanizer`.
- Keine Filmdaten erfinden. Geschätzte Werte stehen im Code und in der App als „Näherung“.
- Was technisch nicht geht, offen sagen und eine Alternative vorschlagen.

## Befehle

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver auf Port 5173 |
| `npm run lan` | Build bauen und per HTTPS im WLAN ausliefern (Test am iPhone, selbst signiertes Zertifikat) |
| `npm run build` | Typprüfung und Build |
| `npm test` | Vitest, dekodiert auch die Dateien in `testdata/` |
| `npm run test:e2e` | Playwright im installierten Chrome, mit Screenshots und Zeiten |
| `.\reference\run.ps1` | Referenzwerte mit spektrafilm nach `reference/out/` rechnen |
| `node reference/dump_ours.mjs full`, dann `compare_rawpy.py` | Dekodierung pixelweise mit rawpy vergleichen (`preview`, `full`, `fine`) |

`testdata/` enthält private Fotos und steht in `.gitignore`. Tests, die sie brauchen, werden ohne den Ordner übersprungen. Screenshots in `test-results/` zeigen diese Fotos und kommen ebenfalls nie ins Repo.

## Architektur

```
src/raw/decode.ts          LibRaw neutral: linear, Rec.2020, 16 Bit (läuft auch in Node)
src/raw/decoder.worker.ts  Web Worker um decode.ts
src/raw/decodeInWorker.ts  Ein Worker pro Lauf, danach beendet
src/raw/sniff.ts           Erkennt JPEG, PNG und HEIC mit Fehlermeldung
src/color/spaces.ts        Rec.2020 nach P3 oder sRGB, sRGB-Kennlinie
src/view/renderer.ts       WebGPU: Textur mit Mip-Stufen, Farbwandlung im Shader
src/view/viewport.ts       Zoom und Verschieben als reine Rechnung
src/view/PhotoView.tsx     Gesten, Mausrad, Tastatur, Knöpfe
src/view/Thumbnail.tsx     Eingebettetes JPEG, solange entwickelt wird
src/App.tsx                Testseite mit Messwerten
reference/                 Python 3.13 mit uv, spektrafilm auf Commit 3bb2c2d
tests/helpers/makeDng.ts   Erzeugt ein Bayer-DNG mit bekannten Farben und Ausrichtung
```

**Ablauf je Datei.** Eingebettetes JPEG, dann Vorschau, ab 50 % Zoom die volle Auflösung. Das lineare Bild geht als `rgba16float` auf die Grafikkarte und wird danach verworfen.

## Entscheidungen

- **Decoder** ist `@colorhythm/libraw-wasm` 1.1.1 (LibRaw 0.22.1). Die X-T1 steht in `cameraList()`, Demosaicing, Gamma, 16 Bit und Aufhellung sind einstellbar.
- **Neutrale Entwicklung.** Weißabgleich der Kamera, `gamma 1/1`, `noAutoBright`, `adjustMaximumThr 0`, `highlight 0`.
- **LibRaws Qualitätsnummern** bedeuten je nach Sensor Verschiedenes. Bei X-Trans ist 0 linear, 1 VNG, 2 Markesteijn mit einem und ab 3 mit drei Durchgängen. Bayer nutzt 3 (AHD).
- **X-Trans in voller Auflösung** läuft mit einem Durchgang Markesteijn. Drei Durchgänge zeigen bei 400 % an Nadeln, Gitter und Wiese keinen sichtbaren Unterschied und dauern doppelt so lang. Linear und VNG erzeugen bunte Sprenkel an Kanten.
- **Vorschau.** Bayer in halber Größe. X-Trans linear in voller Größe, weil LibRaws `half_size` dort Sensorwerte verwirft (selbst zwei Läufe mit rawpy unterscheiden sich).
- **Zoom** endet bei 100 %, das ist ein Bildpixel je Gerätepixel. Verkleinert wird über Mip-Stufen im linearen Licht.
- **Ein Worker pro Dekodierung.** WASM-Speicher schrumpft nie, erst `terminate()` gibt ihn frei.
- **Arbeitsfarbraum** ist lineares Rec.2020.
- **WebGPU ist Voraussetzung** und braucht eine sichere Umgebung, also HTTPS oder localhost. Kein Canvas-Ersatzweg.
- **Kein `SharedArrayBuffer`**, weil GitHub Pages keine COOP/COEP-Header setzt. LibRaw rechnet auf einem Kern.
- **Vite** bündelt den Decoder im Dev-Server nicht vor, sonst findet er `libraw.wasm` nicht. Der Dependency-Scan ist auf `index.html` begrenzt, sonst durchsucht er `reference/`.
- **Playwright** nutzt das installierte Chrome und lädt keinen eigenen Browser.
- **Referenz** ohne die GUI-Pakete von spektrafilm, per `override-dependencies`. Eingabe ist lineares Rec.2020, Ausgabe sRGB, Belichtungsautomatik aus. Korn und Glare sind aus, räumliche Effekte nur beim Nachtpunkt an.

## Vergleich mit rawpy (0.26.1)

Acht Dateien, gleiche Einstellungen, pixelweise. Die Vorschau ist bitgleich. Die volle Auflösung stimmt mit rawpy auf einem Thread bis auf einzelne Pixel überein (mittleres ΔE00 0,0000, Maximum 0,66). Mit mehreren Threads ist rawpy selbst nicht wiederholbar (rund 0,1 % der Werte). Beide nutzen LibRaw, der Vergleich prüft also unseren Build und unsere Einstellungen, nicht LibRaws Verfahren.

## Gemessen (einfacher Windows-Laptop mit integrierter Grafik, Chrome, X-T1-RAF)

| Schritt | Zeit |
|---|---|
| Vorschau sichtbar | 4 bis 5 s |
| Volle Auflösung, ein Durchgang | 17 bis 20 s |
| davon Grafikspeicher füllen | unter 1 s |

WASM-Speicher 284 MiB. Die Zeiten schwanken stark mit dem Zustand des Geräts, dieselbe Messung lag früher am Tag rund 30 % niedriger. Am iPhone noch nicht gemessen.

## Offen

- Eine echte Bayer-DNG vom iPhone 12 fehlt. Der Bayer-Weg ist nur mit dem selbst erzeugten DNG geprüft. Ob das iPhone-DNG eine GainMap gegen Randabdunklung mitbringt, die LibRaw übergeht, ist ungeprüft.
- Das Demosaicing braucht den größten Teil des Export-Ziels von 30 s. Möglichkeiten sind ein eigener LibRaw-Build oder ein Demosaicing auf der Grafikkarte.
- Die X-Trans-Vorschau ist mit 4 bis 5 s träge. Ein eigenes 3×3-Zusammenfassen der Sensorwerte wäre schneller.
- Lizenz der Daten zur spektralen Rekonstruktion (`data/luts/spectral_upsampling`, von hanatos) ist in spektrafilm nicht eindeutig. Vorläufig wie der Code unter GPL-3.0.

## Lizenzen

- Unser Code: GPL-3.0-only (`LICENSE`).
- spektrafilm von Andrea Volpato: Code GPLv3, Profile CC BY-SA 4.0 (`SPEKTRAFILM_LICENSE.txt`). Änderungen an Profilen kommen in eine `CHANGELOG.txt` daneben. Die README von spektrafilm nennt eine abweichende LUT-Lizenz, maßgeblich ist die Lizenzdatei.
- LibRaw: unter LGPL 2.1 genutzt (CDDL passt nicht zur GPL). Wrapper MIT.
