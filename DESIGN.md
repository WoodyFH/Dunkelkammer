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
  --radius-s: 8px;
  --radius-m: 12px;
  --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
```

## Regeln

- Neutrale Grautöne ohne Farbstich, ein getönter Rahmen verfälscht die Beurteilung der Bildfarben.
- Der Akzent ist rar. Nur Hauptaktion, gewählter Film und aktiver Regler. Nie als Fläche neben dem Foto. Als Text nur auf `--bg` und `--surface`.
- Nur dunkel.
- Eine Schrift, Gewichte 400 und 600, Größen 14, 16, 20 und 24 px. Reglerwerte mit `tabular-nums`. Satzschreibung, keine Versalien.
- Abstände 4, 8, 12, 16, 24, 32, 48 px. Trennung über Abstand, dann Fläche, dann Linie. Keine Schatten.
- Icons nur Lucide, Strichstärke 1,5 px, immer mit Text oder `aria-label`.
- Zustände 150 ms, Panels 200 bis 250 ms, nur `transform` und `opacity`. `prefers-reduced-motion` beachten.
- Keine Verläufe, Glow-Effekte, Glassmorphism, Karten in Karten, Emojis oder Retro-Deko.

## Aufbau

- **Handy.** Foto oben, darunter waagrecht scrollbare Filmleiste, darunter ein Regler zur Zeit. „Foto exportieren“ oben rechts. Safe Areas beachten.
- **Laptop.** Foto links und groß, rechts eine 320 px breite Spalte mit Filmliste und allen fünf Reglern. Export unten in der Spalte.

## Zustände

- **Leer.** Ein Satz, was die App tut, und der Button „RAW-Datei öffnen“.
- **Laden.** Zuerst das eingebettete Vorschaubild, darüber der aktuelle Schritt als Text. Nur echte Schritte.
- **Fehler.** Konkret und mit Ausweg.

## Untergrenze

WCAG 2.2 AA, sichtbarer Fokus, vollständig per Tastatur bedienbar, Touch-Ziele mindestens 44 × 44 px, kein horizontales Scrollen ab 320 px.

## Stand

Phase 3 hat eine schlichte Oberfläche mit Filmwahl, fünf Reglern und Export. Die Messwerte liegen zugeklappt darunter. Das endgültige Design mit Filmleiste aus eigenen Vorschaubildern und Lucide-Icons kommt in Phase 4.

**Regler.** Name, „Standard“ (nur wenn geändert), Zahlenfeld, darunter die Bahn mit einem Strich beim Startwert. Doppeltippen setzt zurück. Am Handy ein Regler zur Zeit über fünf Reiter, ab 900 px alle untereinander.

„Neutral halten“ zeigt, solange gedrückt, die RAW-Entwicklung ohne Film.

Schon fest ist der Zoom. „Einpassen“ und „100 %“ liegen unter dem Foto, das aktive davon trägt den Akzentrahmen. Der Ladeschritt steht als kurzer Text oben im Foto.
