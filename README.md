# Dunkelkammer

Eine Web-App, die RAW-Fotos wie analogen Film entwickelt. Belichtung, Entwicklung, Abzug und Scan werden simuliert, komplett auf dem eigenen Gerät. Kein Server, kein Konto, kein Tracking.

Das Projekt steht am Anfang. Bisher entwickelt es RAW-Dateien auf Kodak Portra 400 mit Abzug auf Portra Endura, noch ohne Korn und Halation. Nötig ist ein Browser mit WebGPU.

## Starten

```powershell
npm install
```

```powershell
npm run dev
```

## Lizenz und Dank

Der Code steht unter [GPL-3.0](LICENSE).

Das Filmmodell ist eine Portierung von [spektrafilm](https://github.com/andreavolpato/spektrafilm) von Andrea Volpato. Dessen Profile stehen unter [CC BY-SA 4.0](SPEKTRAFILM_LICENSE.txt). Die Tabellen in `public/data/` sind daraus umgerechnet und stehen unter derselben Lizenz, was geändert wurde, steht in der [CHANGELOG.txt](public/data/CHANGELOG.txt). Die Spektralrekonstruktion geht auf Arbeit von hanatos zurück.

RAW-Dateien liest [LibRaw](https://www.libraw.org/) (LGPL 2.1) über [@colorhythm/libraw-wasm](https://github.com/colorhythm/libraw-wasm) (MIT).
