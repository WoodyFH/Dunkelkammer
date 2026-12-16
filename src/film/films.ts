/**
 * Die wählbaren Filme, alle Profile aus spektrafilm, nach Art geordnet.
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
  /** Startwert des Halation-Reglers, falls er vom Profil abweicht. */
  halation?: number;
  /** Echte Profile für Push-Stufen statt der Näherung. */
  push?: Record<number, string>;
  group: 'negative' | 'bw' | 'cine' | 'slide';
  /** Kürzel im Dateinamen des Exports. */
  suffix: string;
}

/** Alle Papiere aus spektrafilm, wählbar im Expertenmodus. */
export const PAPERS = [
  { id: 'kodak_portra_endura', name: 'Portra Endura' },
  { id: 'kodak_endura_premier', name: 'Endura Premier' },
  { id: 'kodak_supra_endura', name: 'Supra Endura' },
  { id: 'kodak_ultra_endura', name: 'Ultra Endura' },
  { id: 'kodak_ektacolor_edge', name: 'Ektacolor Edge' },
  { id: 'fujifilm_crystal_archive_typeii', name: 'Crystal Archive' },
  { id: 'kodak_2383', name: 'Kopierfilm 2383' },
  { id: 'kodak_2393', name: 'Kopierfilm 2393' },
  { id: 'kodak_2302', name: 'Printfilm 2302' },
  { id: 'ilford_multigrade', name: 'Multigrade Fotopapier' },
];

const ENDURA = { paper: 'kodak_portra_endura' };
const ARCHIVE = { paper: 'fujifilm_crystal_archive_typeii' };
const CINE = { paper: 'kodak_2383' };
const SLIDE = { paper: null };
const SILVER = { paper: 'kodak_2302', group: 'bw' as const };

export const FILMS: Film[] = [
  {
    id: 'portra400',
    name: 'Portra 400',
    description: 'Ausgewogen, natürliche Hauttöne',
    film: 'kodak_portra_400',
    ...ENDURA,
    group: 'negative',
    suffix: 'portra400',
  },
  {
    id: 'portra160',
    name: 'Portra 160',
    description: 'Etwas zarter als Portra 400',
    film: 'kodak_portra_160',
    ...ENDURA,
    group: 'negative',
    suffix: 'portra160',
  },
  {
    id: 'portra800',
    name: 'Portra 800',
    description: 'Wie 400, für wenig Licht mit Push',
    film: 'kodak_portra_800',
    push: { 1: 'kodak_portra_800_push1', 2: 'kodak_portra_800_push2' },
    ...ENDURA,
    group: 'negative',
    suffix: 'portra800',
  },
  {
    id: 'gold200',
    name: 'Gold 200',
    description: 'Nah an Portra, kräftigeres Rot',
    film: 'kodak_gold_200',
    ...ENDURA,
    group: 'negative',
    suffix: 'gold200',
  },
  {
    id: 'ultramax400',
    name: 'UltraMax 400',
    description: 'Nah an Portra, kräftigeres Blau',
    film: 'kodak_ultramax_400',
    ...ENDURA,
    group: 'negative',
    suffix: 'ultramax400',
  },
  {
    id: 'ektar100',
    name: 'Ektar 100',
    description: 'Etwas satter, für Landschaft',
    film: 'kodak_ektar_100',
    ...ENDURA,
    group: 'negative',
    suffix: 'ektar100',
  },
  {
    id: 'pro400h',
    name: 'Pro 400H',
    description: 'Kräftiges Blau, bläuliches Grün',
    film: 'fujifilm_pro_400h',
    ...ARCHIVE,
    group: 'negative',
    suffix: 'pro400h',
  },
  {
    id: 'c200',
    name: 'Fuji C200',
    description: 'Satt und kontrastreich, Alltag',
    film: 'fujifilm_c200',
    ...ARCHIVE,
    group: 'negative',
    suffix: 'c200',
  },
  {
    id: 'xtra400',
    name: 'Fuji X-Tra 400',
    description: 'Sehr satt und hart, starkes Blau',
    film: 'fujifilm_xtra_400',
    ...ARCHIVE,
    group: 'negative',
    suffix: 'xtra400',
  },
  {
    id: 'trix400',
    name: 'Tri-X 400',
    description: 'Kräftiges Korn, klassische Reportage',
    film: 'bw_trix400',
    ...SILVER,
    suffix: 'trix400',
  },
  {
    id: 'hp5',
    name: 'HP5 Plus',
    description: 'Ausgewogen, mittleres Korn',
    film: 'bw_hp5',
    ...SILVER,
    suffix: 'hp5',
  },
  {
    id: 'tmax400',
    name: 'T-Max 400',
    description: 'Feines Korn, offene Schatten',
    film: 'bw_tmax400',
    ...SILVER,
    suffix: 'tmax400',
  },
  {
    id: 'delta100',
    name: 'Delta 100',
    description: 'Sehr feines Korn, klare Lichter',
    film: 'bw_delta100',
    ...SILVER,
    suffix: 'delta100',
  },
  {
    id: 'fomapan400',
    name: 'Fomapan 400',
    description: 'Grobes Korn, tiefes Schwarz',
    film: 'bw_fomapan400',
    ...SILVER,
    suffix: 'fomapan400',
  },
  {
    id: 'doublex',
    name: 'Double-X 5222',
    description: 'Kino, satte Schatten',
    film: 'bw_doublex',
    ...SILVER,
    suffix: 'doublex',
  },
  {
    id: '500t',
    name: 'Vision3 500T',
    description: 'Kino, gedeckt, Kunstlicht und Nacht',
    film: 'kodak_vision3_500t',
    ...CINE,
    group: 'cine',
    suffix: '500t',
  },
  {
    id: '500t-ohne',
    name: '500T ohne Lichtschutz',
    description: 'Wie 500T, mit Halo um Lichter',
    film: 'kodak_vision3_500t',
    halation: 100,
    ...CINE,
    group: 'cine',
    suffix: '500t-ohne-lichtschutz',
  },
  {
    id: 'vision200t',
    name: 'Vision3 200T',
    description: 'Kino, gedeckt, für Kunstlicht',
    film: 'kodak_vision3_200t',
    ...CINE,
    group: 'cine',
    suffix: 'vision3-200t',
  },
  {
    id: 'vision250d',
    name: 'Vision3 250D',
    description: 'Kino, gedeckt, für Tageslicht',
    film: 'kodak_vision3_250d',
    ...CINE,
    group: 'cine',
    suffix: 'vision3-250d',
  },
  {
    id: 'vision50d',
    name: 'Vision3 50D',
    description: 'Kino, gedeckt, für pralle Sonne',
    film: 'kodak_vision3_50d',
    ...CINE,
    group: 'cine',
    suffix: 'vision3-50d',
  },
  {
    id: 'verita200d',
    name: 'Verita 200D',
    description: 'Kino, weich, blasses Blau',
    film: 'kodak_verita_200d',
    ...CINE,
    group: 'cine',
    suffix: 'verita200d',
  },
  {
    id: 'velvia100',
    name: 'Velvia 100',
    description: 'Dia, satt und hart, Landschaft',
    film: 'fujifilm_velvia_100',
    ...SLIDE,
    group: 'slide',
    suffix: 'velvia100',
  },
  {
    id: 'provia100f',
    name: 'Provia 100F',
    description: 'Dia, zurückhaltend und klar',
    film: 'fujifilm_provia_100f',
    ...SLIDE,
    group: 'slide',
    suffix: 'provia100f',
  },
  {
    id: 'ektachrome100',
    name: 'Ektachrome 100',
    description: 'Dia, gedeckt, leicht warm',
    film: 'kodak_ektachrome_100',
    ...SLIDE,
    group: 'slide',
    suffix: 'ektachrome100',
  },
  {
    id: 'kodachrome64',
    name: 'Kodachrome 64',
    description: 'Dia, sehr gedeckt, warm',
    film: 'kodak_kodachrome_64',
    ...SLIDE,
    group: 'slide',
    suffix: 'kodachrome64',
  },
];

/** Die Gruppen in der Reihenfolge von Liste und Kontaktbogen. */
export const GROUPS = [
  { id: 'negative', title: 'Farbnegativ' },
  { id: 'bw', title: 'Schwarz-Weiß' },
  { id: 'cine', title: 'Kinofilm' },
  { id: 'slide', title: 'Diafilm' },
] as const;
