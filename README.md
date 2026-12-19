# Dunkelkammer

Eine Web-App, die RAW-Fotos wie analogen Film entwickelt. Belichtung, Entwicklung, Abzug und Scan werden simuliert, komplett auf dem eigenen Gerät. Kein Server, kein Konto, kein Tracking.

Ausprobieren: https://woodyfh.github.io/Dunkelkammer/

Alle Filme und Papiere aus spektrafilm, nach Art geordnet, dazu sechs Schwarz-Weiß-Filme, mit Korn, Halation, fünf Reglern, Expertenmodus, Zuschneiden und Entzerren, Belichtungsmesser, Masken (Pinsel, Radial, Lasso) für Film und Abzug, Fokus mit Objektivunschärfe und Nachschärfen, Filter vor dem Objektiv (Diffusion, Warm und Kalt), Kontaktbogen und Export als JPEG. Nötig ist ein Browser mit WebGPU, also aktuelles Chrome oder Edge oder Safari ab iOS 26.

Nach dem ersten Besuch läuft die App offline. Am iPhone legst du sie in Safari über Teilen und „Zum Home-Bildschirm“ ab.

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
