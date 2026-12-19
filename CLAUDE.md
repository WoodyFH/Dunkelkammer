# Dunkelkammer

PWA, die RAW-Fotos wie analogen Film entwickelt (Belichtung, Entwicklung, Abzug, Scan). Keine Filter-App. Alles läuft lokal im Browser.

Stand: Phase 5, E3 (Licht, Farbe, Details), die Filmrolle, die Masken, der Fokus und die Filter vor dem Objektiv sind fertig. Als Nächstes die übrigen Punkte aus dem Auftrag (Teststreifen, Doppelbelichtung, Kornmikroskop, Rezepte, 16-Bit-TIFF). Die App-Tests laufen mit reduzierter Bewegung, `tests/e2e/motion.spec.ts` schaltet sie ein. Live unter https://woodyfh.github.io/Dunkelkammer/, jeder Push auf `main` veröffentlicht neu (`.github/workflows/deploy.yml`). Nach jeder Phase wird gestoppt und auf das Okay gewartet.

Am 16.12.2026 kam der Zusatz „Dunkelkammer Erweiterungen“ dazu. Bei Widersprüchen gilt er vor dem ursprünglichen Auftrag.

## Zusatz

**Architektur, ab sofort verbindlich**
- **Geometrie vor der Simulation.** Zuschnitt, Drehung und Entzerrung passieren in einer einzigen Umrechnung im linearen Bild, vor der Filmbelichtung. Korn wird nie verzogen. Die Pixelgröße in µm bezieht sich auf das ungeschnittene Bild, ein enger Ausschnitt zeigt also gröberes Korn.
- **Licht von außerhalb.** Um den Ausschnitt wird ein Rand in Größe des größten Filterradius mitgerechnet.
- **Masken.** Filmbelichtung, Druckbelichtung und Druckfilter sind je Pixel über eine Maskentextur steuerbar. Masken wirken vor dem jeweiligen Schritt, nie auf das fertige Bild. Sie liegen in Koordinaten des ungeschnittenen Bilds.
- **Belichtung bleibt sichtbar.** Der Abzug gleicht nur Push/Pull aus, nicht „Belichtung“. Der Referenzvergleich nutzt dieselben Einstellungen.

**Pakete, je eines nach dem anderen, danach wird gestoppt.** Reihenfolge und Wünsche vom Nutzer, Stand 16.12.2026. Erledigt sind Expertenmodus, E1, E2, E3, die Filmrolle, die Masken, der Fokus und die Filter vor dem Objektiv.
- Danach die übrigen Punkte aus dem Auftrag.

**Nicht bauen:** Leuchttisch, Retusche, Objektentfernung, automatische Motiverkennung.

**Fertig, wenn** ein gedrehtes und entzerrtes Foto unverzogenes Korn zeigt, eine Laterne knapp außerhalb des Ausschnitts noch hineinleuchtet, die gemessene Stelle höchstens 5 L* vom Ziel abweicht und Vorschau und Export denselben Ausschnitt zeigen.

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
src/film/adjust.ts        Licht, Farbe und Details des Fotos vor dem Film
src/film/lens.ts          Filter vor dem Objektiv: Diffusion (Modell von spektrafilm) und Farbfilter
src/film/focus.ts         Fokus: scharfer Bereich, Objektivunschärfe, Nachschärfen
src/film/masks.ts         Masken: Formen, weiche Kante, Textur mit vier Werten je Pixel
src/film/model.ts          Filmmodell je Pixel in TypeScript (Konstanten und Tests)
src/film/shader.ts         Dasselbe in WGSL, dazu die Schritte je Kachel und das Korn
src/film/blur.ts           Gaußfilter und rekursiver Filter wie in spektrafilm
src/film/engine.ts         Ablauf je Kachel, Vorlauf, Wiederverwendung von Zwischenstufen
src/film/gpu.ts            Tabellen auf der Grafikkarte
src/view/renderer.ts       Vorschau und volle Auflösung, Anzeige mit Zoom
src/view/exportJpeg.ts     JPEG in Streifen aus der Textur
src/ui/                    Filmliste, Regler, Expertenmodus, Kontaktbogen, Versionshinweis, Maskenliste
src/view/MaskOverlay.tsx   Fläche, Lasso und Ellipsen-Anfasser über dem Foto
src/view/useMaskEditor.ts  Auswahl, Malen und Lasso der Masken
src/view/FocusOverlay.tsx  Rand, Übergang und Anfasser des Fokus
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
- **Belichtung** bleibt im Abzug sichtbar. Ausgeglichen wird nur die Unterbelichtung beim Push. Die Referenz rechnet deshalb mit `print_exposure_compensation = False`.
- **Expertenmodus.** Filmformat (lange Kante 8 bis 120 mm), Papier, Druckbelichtung, Vorbelichtung, Kuppler und Sättigung (beide 0 bis 125 %), Halationsradius, Lichterschätzung, Scanschärfe. Die Werte gelten je Film.
- **Kuppler über 125 %** machen bei einigen Filmen die Kurven vor den Kupplern mehrdeutig (am ersten beim Portra 800 Push 2). Dann weichen wir von spektrafilm ab, deshalb endet der Regler dort.
- **Glare** ist nur als Mittelwert enthalten, ohne sein Rauschen.
- **Export** ist ein JPEG (Qualität 0,93) im Anzeigefarbraum, ohne Metadaten.
- **Diafilm** wird ohne Abzug gescannt, unter dem Betrachtungslicht aus dem Filmprofil, ohne Glare. Push ändert dort nur die Steilheit (Näherung), die Belichtung bleibt.
- **Portra 800** nimmt für +1 und +2 die Profile `_push1` und `_push2` ohne Gamma. Sie halten das Mittelgrau, die Näherung der anderen Filme dunkelt es ab.
- **Beschreibungen** in `films.ts` sind an Graukeil und Farbtafel gemessen. Mittelgrau ist bei allen Negativfilmen neutral.

## Bearbeiten (E2)

- **Geometrie** (`src/film/geometry.ts`) ist eine Homographie vom Ausschnitt ins Bild. Der Shader liest in `tileExpose` durch sie, auch knapp außerhalb, so scheint Licht von dort herein. Korn entsteht danach je Ergebnispixel. Ohne Änderung läuft der alte, bitgleiche Weg.
- **Ausschnitt** wird relativ zur Bildmitte in Anteilen der langen Kante gespeichert. So behält er beim Drehen Form und Größe und wird nur um seine Mitte verkleinert.
- **Während Zuschneiden und Ausrichten** ist der Film einmal auf dem ganzen Bild gerechnet, die Anzeige dreht und verzerrt ihn auf der Grafikkarte. Erst beim Schließen wird mit Ausschnitt neu gerechnet. Beim Ausrichten steht der Rahmen still (Vergrößerung dann auch über 100 %).
- **Film aus** ist ein eigener Rechenschritt (`tileNeutral`): Belichtung und Ausgabefarbraum, ohne Automatik.
- **Belichtungsmesser** (`src/film/meter.ts`): Mittel einer Fläche (0,8 % der langen Kante), Ziele L* 30, 50 und 75, gesucht durch das TypeScript-Modell ohne Korn und Halation. Die Marke gibt es nur bei offenem Messer.
- **Kontaktbogen** wurde bei hohen Bildern zum Streifen, weil jeder gelesene Streifen den vorigen ersetzte.
- **iPhone-Kennung** `iPhone13,2` ist das iPhone 12, `src/raw/camera.ts` übersetzt.

## Licht, Farbe und Details (E3)

- `src/film/adjust.ts` rechnet im linearen Arbeitsfarbraum vor der Filmbelichtung. Alle Regler stehen auf −100 bis 100, null ist bitgleich unverändert (Schalter im Shader), der Referenzvergleich bleibt also gültig.
- **Licht.** Kontrast, Lichter, Tiefen, Weiß und Schwarz verschieben die Helligkeit in Blendenstufen um Mittelgrau (18,4 %), die Farbe bleibt im Verhältnis. Die Kurve steigt immer, sonst werden Lichter, Tiefen, Weiß und Schwarz gemeinsam zurückgenommen.
- **Farbe.** Temperatur als Verschiebung der angenommenen Lichtfarbe in Mired (Planck-Kurve nach Kim), Tönung als Grünverstärkung, Sättigung und Dynamik in der Helligkeit-Farbe-Zerlegung des linearen Bilds. Näherung, nicht Lightrooms Kurven.
- **Details** laufen über Nachbarn, vor dem Film, in µm auf dem Film (Schärfe 9, Struktur 280, Farbrauschen 22) und damit unabhängig von Auflösung und Ausschnitt. Farbrauschen glättet nur die Farbe, Schärfe und Struktur sind unscharfe Masken.
- Die Werte gehören zum einzelnen Bild (`Photo.edit`). „Auf alle Fotos übertragen“ kopiert sie.
- Der Belichtungsmesser und die Lichterschätzung rechnen die Bearbeitung mit.

## Masken

- `src/film/masks.ts`. Eine Maske hat eine Form (Pinsel, Ellipse, Lasso), eine weiche Kante (0 bis 1, stufenlos), Umkehren, Ausblenden und vier Wirkungen: Belichtung des Films (EV, mehr ist heller), Belichtung des Abzugs (EV, mehr ist dunkler, wie der Expertenregler), Druckfilter Gelb (Kühl/Warm) und Magenta (Grün/Magenta) in CC. Mehrere Masken addieren sich.
- Orte und Längen stehen in Anteilen der langen Kante des ungeschnittenen Bilds, Ursprung links oben. Daraus entsteht eine Textur `rgba16float` mit längster Kante 1536 (R Film, G Abzug, B Gelb, A Magenta). Sie liegt in Koordinaten des Bilds, der Shader findet sie über `sourceUv()` auch im Ausschnitt.
- **Film** wirkt in `exposed()` und in `tileNeutral`, also noch vor Streuung, Halation und Korn. **Abzug und Filter** wirken nur in `printAndScan()`, das Negativ bleibt unberührt. Die Filter laufen über `printThrough()` mit den Tabellen `lamp` und `paperSensitivity`, genau wie `paperLight` in `setup.ts`. Ohne Filterwert nimmt der Shader den alten Weg.
- Beim Diafilm und ohne Film gibt es keinen Abzug, dort zählt nur die Belichtung des Films. Bei Schwarz-Weiß gibt es keine Druckfilter. `buildField(masks, size, { print, filter })` setzt das um.
- Zwischenstufen der Engine: `Look.masks.filmKey` steckt im Schlüssel der vorgelagerten Stufen, die Abzugswerte nicht. Ein Regler für den Abzug rechnet deshalb nur Abzug und Scan neu.
- Eine neue Maske ändert nichts, bis ein Regler bewegt wird. Masken haben einen eigenen Namen (ein Klick auf den Namen der gewählten Maske schreibt ihn um).
- „Rückgängig“ nimmt Schritte an Ausschnitt, Masken und Fokus in der Reihenfolge zurück (`Photo.undo`, Regler im Zug zählen als ein Schritt).
- Die Maske gehört zum Foto (`Photo.masks`), sie wird nicht auf andere übertragen. Der Belichtungsmesser und die Lichterschätzung rechnen sie nicht mit.
- **Bedienung.** Pinsel (Größe, Deckkraft, Radierer, Strich zurück), Radial (Mitte, Seiten, oberer Punkt zum Drehen, auch mit Pfeiltasten), Lasso frei (schließt beim Loslassen) und Lasso mit Ecken (Tipp auf den ersten Punkt schließt). Der kleine Ring zeigt, wo sich das Lasso schloss. Ein zweiter Finger bricht den Strich ab und zoomt. Die gewählte Maske ist rot eingefärbt, das lässt sich abschalten.
- Gemalt wird ohne Wirkung, bis der Strich fertig ist, dann rechnet die Vorschau neu. Rechenzeit der Textur in Node: Ellipse 100 bis 170 ms beim ersten Mal, bei geändertem Wert rund 50 ms. Ein neuer Strich kommt dank gemerktem Stand ohne die alten aus.

## Fokus

- `src/film/focus.ts`. Wie in Snapseed: ein scharfer Bereich (radial als Ellipse oder linear als Streifen, mit Mitte, Größe und Drehung), außen Unschärfe, dazu ein weicher Übergang, innen Nachschärfen. Öffnet man das Werkzeug, wirkt er sofort (Unschärfe 50).
- Die **Unschärfe** ist eine Scheibe aus dem Licht der Szene vor dem Film (`scene()` im Shader, 40 Abtastpunkte auf einer Spirale, je Pixel gedreht, gröbere Mip-Stufen füllen die Lücken). Lichter werden so zu Scheiben, das Licht bleibt erhalten. Der größte Radius ist 2,5 % der langen Kante und gilt unabhängig von Auflösung und Ausschnitt. Gemittelt wird das Sensor-RGB, dann folgt `adjustPixel`, dann der Film. Näherung: Die Scheibe ist gleichmäßig hell und hat keine Blendenlamellen oder Randüberhöhung.
- Das **Nachschärfen** ist die unscharfe Maske von „Schärfe“, gewichtet mit (1 − Unschärfe), gilt also nur im scharfen Bereich.
- Der Mittelpunkt steht in Anteilen von Breite und Höhe des ungeschnittenen Bilds, Längen in Anteilen der langen Kante. Der Bereich liegt damit auch im Ausschnitt an derselben Stelle (`sourceUv()`).
- Der Fokus gehört zum Foto (`Photo.focus`). Er wirkt auch bei ausgeschaltetem Film. Belichtungsmesser und Lichterschätzung rechnen ihn nicht mit.

## Filter vor dem Objektiv

- `src/film/lens.ts`, Bereich „Filter vor dem Objektiv“ unter „Bearbeiten“. Gehört zum Foto (`Photo.lens`).
- **Diffusion** ist spektrafilms `camera.diffusion_filter`: Vier Familien (Glimmerglass, Black Pro-Mist, Pro-Mist, CineBloom), Stärke in Filterstufen (1/8 bis 2), Größe des Hofs, Wärme des Hofs. `E = (1 − p)·E + p·(K ∗ E)` mit p aus Stärke und Familie, K je Farbkanal eine Summe aus Exponentialkernen für Kern, Hof und Schleier. `profileAt` und `scatterOf` stimmen auf 1e-9 mit Python überein (`reference/export_diffusion.py`, `tests/fixtures/diffusion.json`).
- Die Engine rechnet K als Summe von **Gaußkernen** (11 Breiten von 6 bis 7680 µm, nichtnegativ an das Profil angepasst, `diffusionOf`). Näherung: Die Energie je Größenordnung stimmt auf rund 20 %. Kerne bis 60 µm rechnet jede Kachel selbst (Pass nach `tileExpose`, vor der Streuung im Film). Die weiten Kerne laufen einmal über das ganze Bild in 30-µm-Pixeln, mit Rand von bis zu 256 Pixeln (`diffSource`, `tileDiffuse`), damit auch Licht von außerhalb des Ausschnitts streut und die Kachelränder klein bleiben. Reihenfolge wie in spektrafilm: Lichterschätzung, Diffusion, Streuung, Halation.
- Im Vergleich zur Referenz fehlt das Rauschen nicht, es gibt keines. Ohne Film (`filmOff`) wirkt die Diffusion nicht, der Farbfilter schon.
- **Farbfilter** in Mired, plus ist wärmer (Wratten 81er und 85er Reihe), minus kühler (82er und 80er). Er geht als Verstärkung je Kanal in `adjustOf` ein, wirkt also vor der Tonkurve und im Belichtungsmesser. Der Lichtverlust des Filters ist ausgeglichen. Die Namen stammen aus den veröffentlichten Mired-Verschiebungen der Kodak-Wratten-Filter, die App zeigt den nächsten.
- Rechenzeit: Diffusion kostet in der Vorschau rund 110 ms mehr, in voller Auflösung rund 1,5 s (4000 × 3000, integrierte Grafik).
- Nicht im Kontaktbogen (wie Fokus und Bearbeitungen).

## Vergleich

Im Bearbeiten-Reiter steht neben „Neutral“ der Knopf „Vergleich“. Gehalten zeigt er den Abzug mit Film und Ausschnitt, aber ohne Belichtung, Licht, Farbe, Details, Masken und Fokus (`beforeLook` in `App.tsx`, `Show = 'before'` im Renderer). Der Film ist dabei immer an. Gerechnet wird in der Vorschau erst beim Drücken und dann gemerkt, solange sich Film und Ausschnitt nicht ändern. Beim Halten verschwinden die Anfasser.

## Filmrolle

- `src/roll.ts`: Film, Regler und Filmschalter gelten für die ganze Rolle. Belichtung und Ausschnitt gehören zum Bild. „Eigene Einstellungen“ löst ein Foto aus der Rolle.
- Immer nur ein `Developer` ist aktiv, beim Wechsel wird das Grafikgerät freigegeben. So liegt nie mehr als ein Bild in voller Auflösung im Speicher.
- „Alle exportieren“ geht die Fotos der Reihe nach durch und überspringt fertige, „Rest exportieren“ setzt fort. Am Touch-Gerät wird in Portionen zu 10 über das Teilen-Menü gesichert.
- Rückfrage vor dem Verwerfen, sobald ein Foto so noch nicht exportiert ist. Das Neuladen fragt nur bei geänderten.
- Der einfarbige Rahmen ums Foto kam von der automatischen Wahl der Mip-Stufe am Bildrand. Die Anzeige bestimmt die Stufe jetzt selbst.

## Schwarz-Weiß

- Tri-X 400, HP5 Plus, T-Max 400, Delta 100 und Fomapan 400 sind aus den Datenblättern digitalisiert (`reference/bw/`, Näherung). Double-X und der Printfilm 2302 stammen aus spektrafilms Zweig `dev`. `reference/export_bw.py` schreibt daraus die Tabellen.
- Abgelegt als drei gleiche Farbschichten. Keine Kuppler, Halation in allen Kanälen gleich, das Korn wird einmal gezogen.
- Die Empfindlichkeit ist unter D55 auf Double-X geeicht. Der Empfindlichkeitspunkt (Schleier + 0,1) liegt bei log E = −1,1.
- Korngröße aus der Körnigkeit (RMS) des Datenblatts: Tri-X 17, T-Max 10, Fomapan 17,5. HP5 (16), Delta 100 (9) und Double-X (14) sind geschätzt.
- Push und Pull nutzen echte Entwicklungszeiten: Tri-X −1 bis +2, T-Max −1 bis +1, Fomapan 0 bis +2, Double-X −1 bis +2. Sonst die Gamma-Näherung.
- Zweites Papier „Multigrade Fotopapier“, Gradation 2 aus dem Diagramm abgelesen (Näherung).
- „Gradation“ ersetzt die Druckfarbe und dreht die Papierkurve um das Mittelgrau.
- Ohne Vergleich mit spektrafilm, dessen stabiler Stand kein Schwarz-Weiß hat. `tests/unit/bw.test.ts` prüft Neutralität, Mittelgrau, Anstieg, Push und Gradation.

## Referenzvergleich

Ohne Korn und räumliche Effekte (Ziel ΔE00 Mittel unter 1, Maximum unter 3): 56 Fälle über alle 20 Filme, 8 Papiere und die Werte des Expertenmodus, alle innerhalb des Ziels.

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
| Kontaktbogen, 19 Filme | 1,6 s | 1,6 s |
| Export (Ziel unter 30 s) | 22 bis 34 s | 13 s |

Die Zeiten schwanken mit dem Zustand des Geräts. Am iPhone noch nicht gemessen.

## Offen

- Export der X-T1 liegt je nach Gerätezustand über 30 s. Das Demosaicing braucht davon 15 bis 21 s.
- Belichtung und Halation liegen über 100 ms.
- Die X-Trans-Vorschau ist träge. Ein eigenes 3×3-Zusammenfassen der Sensorwerte wäre schneller.
- Der Halationshof von „500T ohne Lichtschutz“ ist schmal. Er folgt den Werten von spektrafilm (50 µm).
- Lizenz der Daten zur spektralen Rekonstruktion (`data/luts/spectral_upsampling`, von hanatos) ist in spektrafilm nicht eindeutig. Vorläufig wie der Code unter GPL-3.0.

## Lizenzen

- Unser Code: GPL-3.0-only (`LICENSE`).
- spektrafilm von Andrea Volpato: Code GPLv3, Profile CC BY-SA 4.0 (`SPEKTRAFILM_LICENSE.txt`). Änderungen an Profilen kommen in eine `CHANGELOG.txt` daneben. Die README von spektrafilm nennt eine abweichende LUT-Lizenz, maßgeblich ist die Lizenzdatei.
- LibRaw: unter LGPL 2.1 genutzt (CDDL passt nicht zur GPL). Wrapper MIT.
