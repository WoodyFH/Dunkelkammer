/** Die wählbaren Filme. Phase 3: Portra 400 und Vision3 500T. */
export interface Film {
  id: string;
  name: string;
  film: string;
  paper: string;
  paperName: string;
  /** Startwert des Halation-Reglers, falls er vom Profil abweicht. */
  halation?: number;
  /** Kürzel im Dateinamen des Exports. */
  suffix: string;
}

export const FILMS: Film[] = [
  {
    id: 'portra400',
    name: 'Portra 400',
    film: 'kodak_portra_400',
    paper: 'kodak_portra_endura',
    paperName: 'Portra Endura',
    suffix: 'portra400',
  },
  {
    id: '500t',
    name: 'Vision3 500T',
    film: 'kodak_vision3_500t',
    paper: 'kodak_2383',
    paperName: 'Kopierfilm 2383',
    suffix: '500t',
  },
  {
    id: '500t-ohne',
    name: '500T ohne Lichtschutz',
    film: 'kodak_vision3_500t',
    paper: 'kodak_2383',
    paperName: 'Kopierfilm 2383',
    halation: 100,
    suffix: '500t-ohne-lichtschutz',
  },
];
