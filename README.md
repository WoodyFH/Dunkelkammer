# Dunkelkammer

Eine Web-App, die RAW-Fotos wie analogen Film entwickelt. Belichtung, Entwicklung, Abzug und Scan werden simuliert, komplett auf dem eigenen Gerät. Kein Server, kein Konto, kein Tracking.

Ausprobieren: https://woodyfh.github.io/Dunkelkammer/

Bisher gibt es Portra 400, Vision3 500T und 500T ohne Lichtschutz, mit Korn, Halation, fünf Reglern und Export als JPEG. Nötig ist ein Browser mit WebGPU, also aktuelles Chrome oder Edge oder Safari ab iOS 26.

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
