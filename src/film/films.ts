/**
 * Die wählbaren Filme. Zuerst die acht aus dem Auftrag, dann alle weiteren
 * Profile aus spektrafilm.
 *
 * Die Beschreibungen sagen, wofür ein Film gemacht ist und wie er sich in
 * dieser Simulation gegenüber Portra 400 verhält, gemessen an Graukeil und
 * Farbtafel (Sättigung, Kontrast, Haut, Himmel, Laub). Mittelgrau ist bei allen
 * Negativfilmen neutral, weil der Abzug darauf abgeglichen wird. Vom Korn ist
 * nirgends die Rede: spektrafilm hat keine Korndaten je Film.
 */
export interface Film {
  id: string;
  name: string;
  /** Eine Zeile zum Einschätzen. */
  description: string;
  film: string;
  /** null: Diafilm, direkt gescannt. */
  paper: string | null;
  paperName: string;
  /** Startwert des Halation-Reglers, falls er vom Profil abweicht. */
  halation?: number;
  /** Echte Profile für Push-Stufen statt der Näherung. */
  push?: Record<number, string>;
  /** Unter den acht Hauptfilmen. */
  main: boolean;
  /** Kürzel im Dateinamen des Exports. */
  suffix: string;
}

const ENDURA = { paper: 'kodak_portra_endura', paperName: 'Portra Endura' };
const ARCHIVE = { paper: 'fujifilm_crystal_archive_typeii', paperName: 'Crystal Archive' };
const CINE = { paper: 'kodak_2383', paperName: 'Kopierfilm 2383' };
const SLIDE = { paper: null, paperName: 'Direktscan' };

export const FILMS: Film[] = [
  {
    id: 'portra400',
    name: 'Portra 400',
    description: 'Ausgewogen, natürliche Hauttöne',
    film: 'kodak_portra_400',
    ...ENDURA,
    main: true,
    suffix: 'portra400',
  },
  {
    id: 'portra800',
    name: 'Portra 800',
    description: 'Wie 400, für wenig Licht mit Push',
    film: 'kodak_portra_800',
    push: { 1: 'kodak_portra_800_push1', 2: 'kodak_portra_800_push2' },
    ...ENDURA,
    main: true,
    suffix: 'portra800',
  },
  {
    id: 'gold200',
    name: 'Gold 200',
    description: 'Nah an Portra, kräftigeres Rot',
    film: 'kodak_gold_200',
    ...ENDURA,
    main: true,
    suffix: 'gold200',
  },
  {
    id: 'ektar100',
    name: 'Ektar 100',
    description: 'Etwas satter, für Landschaft',
    film: 'kodak_ektar_100',
    ...ENDURA,
    main: true,
    suffix: 'ektar100',
  },
  {
    id: 'pro400h',
    name: 'Pro 400H',
    description: 'Kräftiges Blau, bläuliches Grün',
    film: 'fujifilm_pro_400h',
    ...ARCHIVE,
    main: true,
    suffix: 'pro400h',
  },
  {
    id: 'velvia100',
    name: 'Velvia 100',
    description: 'Dia, satt und hart, Landschaft',
    film: 'fujifilm_velvia_100',
    ...SLIDE,
    main: true,
    suffix: 'velvia100',
  },
  {
    id: '500t',
    name: 'Vision3 500T',
    description: 'Kino, gedeckt, Kunstlicht und Nacht',
    film: 'kodak_vision3_500t',
    ...CINE,
    main: true,
    suffix: '500t',
  },
  {
    id: '500t-ohne',
    name: '500T ohne Lichtschutz',
    description: 'Wie 500T, mit Halo um Lichter',
    film: 'kodak_vision3_500t',
    halation: 100,
    ...CINE,
    main: true,
    suffix: '500t-ohne-lichtschutz',
  },
  {
    id: 'portra160',
    name: 'Portra 160',
    description: 'Etwas zarter als Portra 400',
    film: 'kodak_portra_160',
    ...ENDURA,
    main: false,
    suffix: 'portra160',
  },
  {
    id: 'ultramax400',
    name: 'UltraMax 400',
    description: 'Nah an Portra, kräftigeres Blau',
    film: 'kodak_ultramax_400',
    ...ENDURA,
    main: false,
    suffix: 'ultramax400',
  },
  {
    id: 'c200',
    name: 'Fuji C200',
    description: 'Satt und kontrastreich, Alltag',
    film: 'fujifilm_c200',
    ...ARCHIVE,
    main: false,
    suffix: 'c200',
  },
  {
    id: 'xtra400',
    name: 'Fuji X-Tra 400',
    description: 'Sehr satt und hart, starkes Blau',
    film: 'fujifilm_xtra_400',
    ...ARCHIVE,
    main: false,
    suffix: 'xtra400',
  },
  {
    id: 'verita200d',
    name: 'Verita 200D',
    description: 'Kino, weich, blasses Blau',
    film: 'kodak_verita_200d',
    ...CINE,
    main: false,
    suffix: 'verita200d',
  },
  {
    id: 'vision50d',
    name: 'Vision3 50D',
    description: 'Kino, gedeckt, für pralle Sonne',
    film: 'kodak_vision3_50d',
    ...CINE,
    main: false,
    suffix: 'vision3-50d',
  },
  {
    id: 'vision250d',
    name: 'Vision3 250D',
    description: 'Kino, gedeckt, für Tageslicht',
    film: 'kodak_vision3_250d',
    ...CINE,
    main: false,
    suffix: 'vision3-250d',
  },
  {
    id: 'vision200t',
    name: 'Vision3 200T',
    description: 'Kino, gedeckt, für Kunstlicht',
    film: 'kodak_vision3_200t',
    ...CINE,
    main: false,
    suffix: 'vision3-200t',
  },
  {
    id: 'provia100f',
    name: 'Provia 100F',
    description: 'Dia, zurückhaltend und klar',
    film: 'fujifilm_provia_100f',
    ...SLIDE,
    main: false,
    suffix: 'provia100f',
  },
  {
    id: 'ektachrome100',
    name: 'Ektachrome 100',
    description: 'Dia, gedeckt, leicht warm',
    film: 'kodak_ektachrome_100',
    ...SLIDE,
    main: false,
    suffix: 'ektachrome100',
  },
  {
    id: 'kodachrome64',
    name: 'Kodachrome 64',
    description: 'Dia, sehr gedeckt, warm',
    film: 'kodak_kodachrome_64',
    ...SLIDE,
    main: false,
    suffix: 'kodachrome64',
  },
];
