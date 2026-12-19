# Design

Richtung „Apple-clean“ in dunkel, Motion-Level dezent. Die Richtung steht fest, keine Alternativen vorschlagen.

**Leitidee.** Das Foto ist das Einzige, was leuchtet. Die Oberfläche tritt zurück.

## Tokens

```css
:root {
  --bg: #161616;          /* Hintergrund, neutrales Grau */
  --surface: #1F1F1F;     /* Leisten, Panels */
  --surface-2: #2A2A2A;   /* Auswahl, gedrückt */
  --line: #3A3A3A;        /* nur dekorative Trennlinien */
  --control: #757575;     /* Reglerbahn, Rahmen von Bedienelementen */
  --text: #EDEDED;
  --text-muted: #A3A3A3;
  --accent: #E5654B;      /* Dunkelkammerlicht */
  --on-accent: #161616;
  --warning: #E0B84C;
  --error: #F08A8A;
  --radius-s: 2px;
  --radius-m: 4px;
  --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
```

## Aufbau seit E2

- Oben drei Reiter, „Öffnen“, „Film“ und „Bearbeiten“. Der Kontaktbogen sitzt neben der Filmauswahl.
- „Bearbeiten“ hat Filmschalter, Belichtung, Belichtungsmesser, Zuschneiden, Drehen und Perspektive, Rückgängig.
- Am Handy bleibt beim Scrollen ein Streifen von rund 8 mm mit der Bildmitte oben stehen.
- Anfasser sind weiße Quadrate mit dunklem Rand und 44 px Trefferfläche.

## Licht, Farbe, Details

Drei Bereiche unter „Bearbeiten“, die wie die anderen Werkzeuge aufklappen. Alle Regler gehen von −100 bis 100 mit dem Nullpunkt in der Mitte, Schärfe und Farbrauschen nur von 0 an.

## Masken

Ein Bereich unter „Bearbeiten“ wie die anderen. Oben vier Knöpfe für die Form (Pinsel, Radial, Lasso frei, Lasso mit Ecken), darunter die Liste mit Auge und Papierkorb, darunter die Regler der gewählten Maske. Die Fläche der gewählten Maske liegt rot und halbtransparent über dem Foto, Linien und Anfasser sind weiß mit dunkler Kontur. Der Anfasser zum Drehen und der erste Lassopunkt tragen den Akzent. Beim Schließen des Lassos weitet sich ein Kreisring vom ersten Punkt aus (450 ms, ohne Bewegung sofort weg). Beim Malen gehört die Berührung dem Pinsel.

## Fokus

Ein Bereich unter „Bearbeiten“, der beim Öffnen sofort wirkt. Zwei Knöpfe für Radial und Linear, drei Regler (Unschärfe, Übergang, Nachschärfen), „Fokus zurücksetzen“. Im Foto stehen der Rand des scharfen Bereichs (weiß gestrichelt mit dunkler Kontur), der Übergang als feinere Linie und die Anfasser wie bei den Masken. Der obere Punkt dreht den Bereich.

## Filter vor dem Objektiv

Unter „Bearbeiten“ wie Licht, Farbe und Details, ohne Werkzeug im Foto. Oben fünf Knöpfe für die Diffusion (Aus und die vier Filter) mit einer Zeile zum gewählten Filter, darunter Stärke, Größe und Wärme des Hofs. Darunter der Farbfilter als ein Regler in Mired mit dem Namen des nächsten Wratten-Filters.

## Vergleich

Neben „Neutral“ unter dem Foto, nur im Bearbeiten-Reiter. Wie „Neutral“ ein Halteknopf, mit Maus, Finger und Tastatur.

## Mehrere Fotos

Unter dem Foto eine schmale Leiste mit kleinen Bildern, „+“, „×“ und „Alle exportieren“. Ein Haken zeigt exportierte, ein gelber Punkt eigene Einstellungen. Der Kontaktbogen richtet die Spaltenzahl nach dem Format des Fotos. Über der Zeichenfläche der normale Zeiger, beim Vergrößern die Hand. Während des Ladens läuft ein Band unter dem Hinweis.

## Bewegung

Level „dezent“. Bewegung antwortet auf eine Geste oder macht einen Wechsel verständlich. Mit „Bewegung reduzieren“ entfällt alles.

- Beim Öffnen geht das Vorschaubild in 600 ms in den Abzug über (bewusst länger als sonst, wie im Entwickler).
- Filmwechsel blendet in 250 ms über. Reglerziehen blendet nie, es soll direkt wirken. „Neutral halten“ schaltet hart um, so sieht man den Unterschied.
- Der Reiterstrich gleitet, der Inhalt darunter blendet ein.
- Die Werkzeuge unter „Bearbeiten“ klappen in 250 ms aus ihrem Knopf auf und zu, mit Pfeil und Strich in Akzentfarbe. Hier wächst ausnahmsweise die Höhe mit, sonst sähe man die Herkunft nicht.
- Zoom fährt ans Ziel, Verschieben läuft nach und federt am Rand zurück.
- Die Filmliste lässt sich als Blatt nach unten wegwischen. Das angetippte Bild im Kontaktbogen wächst ins Foto.
- Der Exportknopf zeigt den Fortschritt (beim Demosaicing als laufendes Band, weil es keinen Zwischenstand gibt) und danach ein Häkchen.
- Nicht gewünscht: Wert groß über dem Foto beim Ziehen, Einrasten am Startwert.

## Regeln

- Kantig und fein. Radien 2 und 4 px, Linien 1 px, Reglerbahn 2 px mit schmalem Knopf.
- Bedienelemente sind mit der Maus 36 px hoch, am Finger 44 px.
- Jeder Reglername ist antippbar (gepunktet unterstrichen) und klappt eine Erklärung darunter auf.
- Schwarz-Weiß hat statt der Druckfarbe einen Regler „Gradation“.

- Neutrale Grautöne ohne Farbstich, ein getönter Rahmen verfälscht die Beurteilung der Bildfarben.
- Der Akzent ist rar. Nur Hauptaktion, gewählter Film und aktiver Regler. Nie als Fläche neben dem Foto. Als Text nur auf `--bg` und `--surface`.
- Nur dunkel.
- Eine Schrift, Gewichte 400 und 600, Größen 14, 16, 20 und 24 px. Reglerwerte mit `tabular-nums`. Satzschreibung, keine Versalien.
- Abstände 4, 8, 12, 16, 24, 32, 48 px. Trennung über Abstand, dann Fläche, dann Linie. Keine Schatten.
- Icons nur Lucide, Strichstärke 1,5 px, immer mit Text oder `aria-label`.
- Zustände 150 ms, Panels 200 bis 250 ms, nur `transform` und `opacity`. `prefers-reduced-motion` beachten.
- Keine Verläufe, Glow-Effekte, Glassmorphism, Karten in Karten, Emojis oder Retro-Deko.

## Aufbau

- **Kopfzeile.** „Öffnen“, „Kontaktbogen“ und am Handy „Foto exportieren“. Unter 600 px und quer sind die ersten beiden nur Symbole mit `aria-label`.
- **Handy hoch.** Foto oben (52 % der Höhe), darunter Zoomleiste, Filmknopf, ein Regler zur Zeit über fünf Reiter.
- **Handy quer** (Höhe bis 540 px). Foto links über die volle Höhe, rechts 360 px mit Kopfzeile und Reglern, ein Regler zur Zeit. Die Seite scrollt nicht.
- **Laptop** (ab 900 × 541 px). Foto links, rechts 320 px mit Filmknopf und allen fünf Reglern, Export unten in der Spalte.

**Filmauswahl** ist eine Aufklappliste mit Namen und einer Zeile Beschreibung je Film, gruppiert in „Farbnegativ“, „Kinofilm“ und „Diafilm“, jede Überschrift mit einer Trennlinie. Am Handy kommt sie als Blatt von unten, sonst liegt sie rechts. Sie ersetzt auf Wunsch die Filmleiste aus dem Auftrag, weil es viele Filme sind.

**Kontaktbogen** ist ein Vollbild-Dialog mit dem eigenen Foto auf allen Filmen, in denselben Gruppen, zwei Spalten, ab 620 px vier.

## Expertenmodus

Eingeklappt unter den fünf Reglern, mit denselben Reglerzeilen. Er sammelt Filmformat, Papier, Druckbelichtung, Vorbelichtung, Kuppler, Sättigung, Halationsradius, Lichterschätzung und Scanschärfe. Geschätzte Werte tragen „Näherung“.

## Werkzeuge im Foto

Ausschnitt, Belichtungsmesser und Masken bedient man im Foto. Solange ein Werkzeug offen ist, ersetzen seine Regler die Filmregler, und „Fertig“ und „Zurücksetzen“ stehen fest an derselben Stelle. Alles lässt sich rückgängig machen. Messmarke, Raster und Maskenränder sind in Weiß mit dunkler Kontur gezeichnet, nie im Akzent, damit sie die Bildfarben nicht stören.

## Zustände

- **Leer.** Ein Satz, was die App tut, und der Button „RAW-Datei öffnen“.
- **Laden.** Zuerst das eingebettete Vorschaubild, darüber der aktuelle Schritt als Text. Nur echte Schritte.
- **Fehler.** Konkret und mit Ausweg.

## Untergrenze

WCAG 2.2 AA, sichtbarer Fokus, vollständig per Tastatur bedienbar, Touch-Ziele mindestens 44 × 44 px, kein horizontales Scrollen ab 320 px.

## Regler

Name, gegebenenfalls „Näherung“, Pfeil zum Zurücksetzen (nur wenn geändert), Zahlenfeld, darunter die Bahn mit einem Strich beim Startwert. Doppeltippen setzt zurück. Der gerade bediente Regler trägt den Akzent. „Neutral“ zeigt, solange gedrückt, das Foto ohne Film.

## App-Symbol

Ein Dunkelkammerlicht, ein Kreis in Akzentfarbe mit grauem Ring auf `--bg` (`public/icon.svg`).
