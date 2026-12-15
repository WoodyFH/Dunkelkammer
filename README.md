# Dunkelkammer

Eine Web-App, die RAW-Fotos wie analogen Film entwickelt. Belichtung, Entwicklung, Abzug und Scan werden simuliert, komplett auf dem eigenen Gerät. Kein Server, kein Konto, kein Tracking.

Das Projekt steht am Anfang. Bisher entwickelt es RAW-Dateien neutral und zeigt sie mit Zoom bis 100 % an, die Filmsimulation folgt. Nötig ist ein Browser mit WebGPU.

## Starten

```powershell
npm install
```

```powershell
npm run dev
```

## Lizenz und Dank

Der Code steht unter [GPL-3.0](LICENSE).

Das Filmmodell entsteht als Portierung von [spektrafilm](https://github.com/andreavolpato/spektrafilm) von Andrea Volpato. Dessen Profile stehen unter [CC BY-SA 4.0](SPEKTRAFILM_LICENSE.txt).

RAW-Dateien liest [LibRaw](https://www.libraw.org/) (LGPL 2.1) über [@colorhythm/libraw-wasm](https://github.com/colorhythm/libraw-wasm) (MIT).
