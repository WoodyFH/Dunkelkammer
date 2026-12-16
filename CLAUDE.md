# Dunkelkammer

PWA, die RAW-Fotos wie analogen Film entwickelt (Belichtung, Entwicklung, Abzug, Scan). Keine Filter-App. Alles läuft lokal im Browser.

Stand: Phase 4 (Version 1). Live unter https://woodyfh.github.io/Dunkelkammer/, jeder Push auf `main` veröffentlicht neu (`.github/workflows/deploy.yml`). Nach jeder Phase wird gestoppt und auf das Okay gewartet.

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
| `npm run test:e2e` | Playwright im installierten Chrome. Projekt `app` prüft die gebaute App (Port 4180), `gpu` den Shader gegen spektrafilm (Port 5190) |
| `.\reference\run.ps1` | Referenzwerte nach `reference/out/` und `tests/fixtures/reference.json` rechnen |
| `uv run --project reference python reference/export_data.py` | Tabellen für die App nach `public/data/` exportieren |
| `node reference/dump_ours.mjs full`, dann `compare_rawpy.py` | Dekodierung pixelweise mit rawpy vergleichen (`preview`, `full`, `fine`) |

`testdata/` enthält private Fotos und steht in `.gitignore`. Tests, die sie brauchen, werden ohne den Ordner übersprungen. Screenshots in `test-results/` zeigen diese Fotos und kommen ebenfalls nie ins Repo.

## Architektur

```
src/raw/decode.ts          LibRaw neutral: linear, Rec.2020, 16 Bit (läuft auch in Node)
src/raw/decoder.worker.ts  Dekodieren, Korrekturen, Belichtungsautomatik, hellste Pixel
src/raw/dng.ts             DNG-Opcodes, Randaufhellung
src/film/data.ts           Lädt die Tabellen aus public/data/
src/film/films.ts          Alle Filme mit Beschreibung, Papier und Push-Profilen
src/film/setup.ts          Regler, Vergrößererlicht, Abzugsbelichtung, Push-Näherung
src/film/model.ts          Filmmodell je Pixel in TypeScript (Konstanten und Tests)
src/film/shader.ts         Dasselbe in WGSL, dazu die Schritte je Kachel und das Korn
src/film/blur.ts           Gaußfilter und rekursiver Filter wie in spektrafilm
src/film/engine.ts         Ablauf je Kachel, Vorlauf, Wiederverwendung von Zwischenstufen
src/film/gpu.ts            Tabellen auf der Grafikkarte
src/view/renderer.ts       Vorschau und volle Auflösung, Anzeige mit Zoom
src/view/exportJpeg.ts     JPEG in Streifen aus der Textur
src/ui/                    Filmliste, Regler, Kontaktbogen, Versionshinweis
src/App.tsx                Zusammenspiel von Dekodieren, Regler, Abzug und Export
reference/                 Python 3.13 mit uv, spektrafilm auf Commit 3bb2c2d
tests/gpu/                 Shader gegen spektrafilm
```

**Ablauf je Datei.** Eingebettetes JPEG, dann Vorschau (längste Kante höchstens 1600), die volle Auflösung erst ab 1,5-facher Vergrößerung der Vorschau oder für den Export. Liegt sie vor, zeigt sie jede Zoomstufe, mit demselben Korn wie der Export.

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

## Filmmodell

- **Aufteilung.** Was nur am Film oder Papier hängt, rechnet `reference/export_data.py` mit spektrafilm selbst (vor allem die Tabelle der Spektralrekonstruktion). Was an Reglern hängt, rechnet `setup.ts`, je Pixel `shader.ts`.
- **Reihenfolge je Kachel.** Belichtung mit Lichterschätzung, Streuung, Halation, Dichtekurven, Diffusion der Kuppler, Korn, Abzug, Scan, Schärfung.
- **Filter wie in spektrafilm.** Unter Sigma 3 ein Gaußfilter mit Radius 3σ, darüber der rekursive Filter nach Young und van Vliet. Eine abgeschnittene Gaußkurve ergab neben hellen Lichtern bis zu 0,3 Dichte Abweichung.
- **Korn.** Poisson über die Körner und Binomial über die Entwicklung sind zusammen wieder Poisson, der Shader zieht deshalb nur einmal. Unter 20 Körnern exakt, darüber als Normalverteilung.
- **Weiter Ausläufer der Kuppler** (Sigma bis 80 Pixel) wird einmal über das ganze Bild in kleiner Auflösung gerechnet, damit die Kachelränder klein bleiben.
- **Global vor den Kacheln:** Belichtungsautomatik, höchster Rohwert für die Lichterschätzung, der Ausläufer.
- **Kacheln** sind ohne Korn identisch (Abweichung 0,00001). Mit Korn kippt in etwa einem von 100 000 Werten eine Ziehung um ein Korn, weil die Dichten in der letzten Gleitkommastelle abweichen. Eine Kante entsteht nicht.
- **Vorschau und Korn.** In der verkleinerten Vorschau wird das Korn für die größeren Pixel gezogen. Es ist statistisch richtig, aber nicht Pixel für Pixel dasselbe wie im Export. Ab der vollen Auflösung zeigt jede Zoomstufe das Korn des Exports.
- **Näherungen**, auch in der App genannt: Spektrum aus RGB, Kupplerstärken geschätzt, Korngröße für alle Filme gleich (spektrafilm hat keine Werte je Film), Halation-Presets, Push/Pull, Lichterschätzung mit +2 EV bei übersteuertem Sensor.
- **Push/Pull** ist Unterbelichtung plus `density_curve_gamma` (1,17 und 1,25, abgelesen an den Portra-800-Profilen). Bei +2 werden die Schatten flau und das Mittelgrau dunkler. Mit Portra 800 in Phase 4 kommen die echten Push-Profile.
- **Belichtung** wird im Abzug ausgeglichen, wie in spektrafilm.
- **Glare** ist nur als Mittelwert enthalten, ohne sein Rauschen.
- **Export** ist ein JPEG (Qualität 0,93) im Anzeigefarbraum, ohne Metadaten.
- **Diafilm** wird ohne Abzug gescannt, unter dem Betrachtungslicht aus dem Filmprofil, ohne Glare. Push ändert dort nur die Steilheit (Näherung), die Belichtung bleibt.
- **Portra 800** nimmt für +1 und +2 die Profile `_push1` und `_push2` ohne Gamma. Sie halten das Mittelgrau, die Näherung der anderen Filme dunkelt es ab.
- **Beschreibungen** in `films.ts` sind an Graukeil und Farbtafel gemessen. Mittelgrau ist bei allen Negativfilmen neutral.

## Referenzvergleich

Ohne Korn und räumliche Effekte (Ziel ΔE00 Mittel unter 1, Maximum unter 3): 48 Fälle über alle 20 Filme und 8 Papiere, größtes Mittel 0,008, größtes Maximum 0,027.

Heller Punkt mit Halation, Streuung und Kupplern, vier Fälle: Dichte höchstens 0,009 Abweichung, ΔE00 höchstens 0,51.

Korn, sechs Dichtestufen für Portra 400, 500T und Velvia (Ziel 5 %): Mittelwert höchstens 0,4 %, Streuung höchstens 0,71 %. Bei Velvia +4 EV ist die Dichte praktisch null, dort zählt nur die Streuung.

## Offline und Installation

`vite-plugin-pwa` speichert beim ersten Besuch alles (rund 7 MB). Neue Fassungen werden erst nach „Neu laden“ aktiv. Die Spektraltabellen liegen in halber Genauigkeit (`.tc.f16`). Symbole entstehen aus `public/icon.svg`.

## Messen

Mit `?messen` an der Adresse stehen die Zeiten unter „Bildinfo“.

## Randaufhellung

iPhone-DNGs tragen `FixVignetteRadial` in `OpcodeList3`, in den Ecken ein Faktor 3,8. LibRaw wendet das nicht an, `dng.ts` tut es. Von Adobe umgewandelte X-T1-DNGs tragen nur `WarpRectilinear` (Verzeichnung), das nicht angewandt und in der App genannt wird.

## Vergleich mit rawpy (0.26.1)

Elf Dateien, gleiche Einstellungen, pixelweise. Die Vorschau ist bitgleich. Die volle Auflösung stimmt mit rawpy auf einem Thread bis auf einzelne Pixel überein (mittleres ΔE00 0,0000, Maximum 0,66). Mit mehreren Threads ist rawpy selbst nicht wiederholbar (rund 0,1 % der Werte). Beide nutzen LibRaw, der Vergleich prüft also unseren Build und unsere Einstellungen, nicht LibRaws Verfahren.

## Gemessen (einfacher Windows-Laptop mit integrierter Grafik, Chrome)

| Schritt | X-T1-RAF, 16 MP | iPhone-DNG, 12 MP |
|---|---|---|
| Vorschau sichtbar | 6 bis 7 s | 4 s |
| Regler Druckfarbe, Korn | 65 bis 90 ms | |
| Regler Belichtung, Halation (Ziel unter 100 ms) | 140 bis 180 ms | |
| Kontaktbogen, acht Filme | 1 s | 1,5 s |
| Export (Ziel unter 30 s) | 26 bis 34 s | 13 s |

Die Zeiten schwanken mit dem Zustand des Geräts. Am iPhone noch nicht gemessen.

## Offen

- Export der X-T1 liegt je nach Gerätezustand über 30 s. Das Demosaicing braucht davon 15 bis 21 s.
- Belichtung und Halation liegen über 100 ms.
- Die X-Trans-Vorschau ist träge. Ein eigenes 3×3-Zusammenfassen der Sensorwerte wäre schneller.
- Der Halationshof von „500T ohne Lichtschutz“ ist schmal. Er folgt den Werten von spektrafilm (50 µm).
- Die Wahl eines anderen Papiers kommt mit dem Expertenmodus in Phase 5. Die Daten dafür liegen schon vor.
- Lizenz der Daten zur spektralen Rekonstruktion (`data/luts/spectral_upsampling`, von hanatos) ist in spektrafilm nicht eindeutig. Vorläufig wie der Code unter GPL-3.0.

## Lizenzen

- Unser Code: GPL-3.0-only (`LICENSE`).
- spektrafilm von Andrea Volpato: Code GPLv3, Profile CC BY-SA 4.0 (`SPEKTRAFILM_LICENSE.txt`). Änderungen an Profilen kommen in eine `CHANGELOG.txt` daneben. Die README von spektrafilm nennt eine abweichende LUT-Lizenz, maßgeblich ist die Lizenzdatei.
- LibRaw: unter LGPL 2.1 genutzt (CDDL passt nicht zur GPL). Wrapper MIT.
