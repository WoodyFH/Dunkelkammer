import { useId, useState } from 'react';

/** Was ein Regler ändert und was man davon sieht. */
export const HELP = {
  exposure:
    'Wie viel Licht der Film bekommt. Mehr macht das Bild heller und die Schatten voller. Zu viel lässt helle Stellen ausbleichen.',
  push: 'Der Film wird absichtlich zu knapp belichtet und dafür länger entwickelt. Plus bringt mehr Kontrast und dunklere Schatten. Minus macht das Bild weicher.',
  grain:
    'Größe der Silberkristalle im Film. Höhere Werte machen das Korn gröber. Genau beurteilen kannst du es bei 100 % Zoom.',
  halation:
    'Licht prallt an der Rückseite des Films zurück und legt einen Schein um sehr helle Stellen, bei Farbfilm einen rötlichen. 0 steht für guten Lichtschutz, 100 für gar keinen.',
  warm: 'Ein Filter im Vergrößerer. Nach rechts wird der Abzug wärmer und gelblicher, nach links kühler und bläulicher.',
  tint: 'Der zweite Filter im Vergrößerer. Nach rechts geht der Abzug ins Magenta, nach links ins Grüne. Damit gleichst du Farbstiche aus.',
  grade:
    'Härte des Abzugs. Höhere Werte trennen Hell und Dunkel stärker, niedrigere bringen mehr Grautöne. Mittelgrau bleibt gleich.',
  format:
    'Die Größe des Negativs. Ein kleines Format wird stärker vergrößert, dadurch wirkt das Korn gröber und der Schein um Lichter breiter. 35 mm ist Kleinbild.',
  paper:
    'Auf dieses Material wird das Negativ abgezogen. Jedes Papier hat eigene Farben und eigenen Kontrast.',
  printEv:
    'Wie lange das Papier im Vergrößerer belichtet wird. Länger macht den Abzug dunkler, der Film bleibt unverändert.',
  preflash:
    'Ein schwaches, gleichmäßiges Licht auf das Papier vor dem Abzug. Sehr helle Stellen bekommen wieder Zeichnung, dafür sinkt der Kontrast.',
  couplers:
    'Chemische Bremsen im Farbfilm, die beim Entwickeln Farben trennen und Kanten betonen. Weniger macht das Bild flauer.',
  saturation:
    'Wie stark die Kuppler auf die benachbarten Farbschichten wirken. Höhere Werte machen die Farben satter.',
  halationSize: 'Wie weit der Schein um helle Lichter reicht.',
  boost:
    'Wo der Sensor ausgebrannt ist, fehlt die wahre Helligkeit. Die App schätzt sie, damit Lampen genug Licht für einen Schein haben. Ohne ausgebrannte Stellen ändert sich nichts.',
  exposureOff:
    'Macht das Foto heller oder dunkler. Ohne Film ist das eine reine Aufhellung der RAW-Daten.',
  aspect:
    'Form des Ausschnitts. „Frei“ lässt jede Seite einzeln ziehen, die anderen halten ihr Verhältnis.',
  angle:
    'Richtet schiefe Horizonte gerade. Leere Ecken werden automatisch weggeschnitten.',
  vertical:
    'Gegen stürzende Linien. Plus zieht den oberen Rand auseinander, hohe Häuser stehen dann wieder gerade.',
  horizontal:
    'Für schräg fotografierte Fassaden. Plus zieht den rechten Rand auseinander, Minus staucht ihn.',
  contrast:
    'Spreizt Hell und Dunkel um das Mittelgrau. Mehr macht das Bild kräftiger, weniger flauer.',
  highlights: 'Hellt die hellen Bildteile auf oder dunkelt sie ab, ohne die Schatten zu ändern.',
  shadows: 'Hellt die dunklen Bildteile auf oder dunkelt sie ab, ohne die Lichter zu ändern.',
  whites: 'Verschiebt nur die hellsten Stellen. Nach rechts leuchten sie stärker.',
  blacks: 'Verschiebt nur die tiefsten Schatten. Nach rechts wird das Schwarz heller.',
  temperature: 'Macht das Foto wärmer und gelblicher oder kühler und bläulicher, wie ein anderer Weißabgleich.',
  tone: 'Verschiebt zwischen Grün und Magenta. Damit gleichst du einen Farbstich aus.',
  colorSaturation: 'Wie kräftig alle Farben sind. Ganz links bleibt Grau übrig.',
  vibrance: 'Hebt vor allem blasse Farben, schon satte ändern sich kaum. Haut bleibt natürlicher als mit Sättigung.',
  sharpness: 'Betont feine Kanten und Details, bevor der Film das Bild belichtet.',
  structure: 'Betont mittlere und große Kontraste und macht Oberflächen plastischer. Nach links wirkt das Bild weicher.',
  colorNoise: 'Glättet bunte Flecken im Rauschen und lässt die Helligkeit stehen.',
  lensStrength:
    'Wie viel Licht der Filter streut, in Filterstufen. Eine halbe Stufe ist dezent, zwei Stufen sind kräftig.',
  lensSize: 'Wie weit der Hof um helle Stellen reicht. Das Verhältnis zum Bild bleibt wie bei einem echten Filter.',
  lensWarmth: 'Färbt den Hof. Nach rechts wird er außen gelblich und innen kühl, nach links umgekehrt.',
  lensMired:
    'Ein Farbfilter vor dem Objektiv. Nach rechts wird das Licht wärmer, wie bei den Wratten-Filtern der 81er und 85er Reihe, nach links kühler, wie bei der 82er und 80er Reihe. Der Lichtverlust des Filters ist ausgeglichen.',
  focusBlur:
    'Wie stark alles außerhalb des scharfen Bereichs verschwimmt. Das ist echte Objektivunschärfe vor dem Film, helle Lichter werden zu Scheiben.',
  focusTransition: 'Wie weich der Bereich vom Scharfen ins Unscharfe übergeht. Niedrige Werte ziehen eine feste Grenze.',
  focusSharpen: 'Schärft nur den Bereich, der im Fokus bleibt. Außerhalb ändert sich nichts.',
  maskFilm:
    'Wie viel Licht der Film an dieser Stelle bekommt. Plus macht sie heller, minus dunkler. Der Film verarbeitet das wie eine echte Belichtung, helle Stellen laufen weich aus.',
  maskPrint:
    'Wie lange das Papier an dieser Stelle belichtet wird. Plus macht sie dunkler (nachbelichten), minus heller (abwedeln). Das Negativ bleibt gleich.',
  maskWarm:
    'Ein Druckfilter, der nur an dieser Stelle wirkt. Nach rechts wird sie wärmer und gelblicher, nach links kühler und bläulicher.',
  maskTint:
    'Der zweite Druckfilter, nur an dieser Stelle. Nach rechts geht sie ins Magenta, nach links ins Grüne.',
  maskFeather:
    'Wie weich die Kante ausläuft. Bei null ist sie hart, bei hundert geht die Maske über eine große Fläche ins Bild über.',
  brushSize: 'Wie breit der Pinsel malt. Beim Zoomen wird er im Bild feiner, die Größe gilt immer für das Foto.',
  brushOpacity: 'Wie kräftig ein Strich deckt. Wer mehrmals übermalt, verstärkt die Maske.',
  sharpen: 'Nachschärfen beim Scannen. Höhere Werte betonen Kanten und auch das Korn.',
};

/** Beschriftung, die beim Antippen ihre Erklärung zeigt. */
export function useHelp(label: string, text: string | undefined) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return {
    button: text ? (
      <button
        type="button"
        className="help"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
    ) : (
      <span>{label}</span>
    ),
    text: text && open && (
      <p id={id} className="explain">
        {text}
      </p>
    ),
  };
}
