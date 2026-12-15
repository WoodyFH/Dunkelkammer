/** Wie gründlich demosaikiert wird. */
export type DecodeQuality =
  /**
   * Schnelle Vorschau. Bayer in halber Kantenlänge, X-Trans in voller Größe mit
   * einfacher Interpolation, weil LibRaws halbe Größe dort Sensorwerte verwirft.
   */
  | 'preview'
  /** Volle Auflösung. Bayer mit AHD, X-Trans mit einem Durchgang Markesteijn. */
  | 'full'
  /** Wie 'full', aber bei X-Trans mit drei Durchgängen Markesteijn. */
  | 'fine';

export interface RawInfo {
  make: string;
  model: string;
  software: string;
  /** Sichtbare Sensorfläche vor der Drehung. */
  sensorWidth: number;
  sensorHeight: number;
  /** Speicherfläche inklusive abgedeckter Ränder. */
  storedWidth: number;
  storedHeight: number;
  /** LibRaw-Code: 0 = keine, 3 = 180°, 5 = 90° links, 6 = 90° rechts. */
  flip: number;
  /** Schwarzwert je Farbkanal in Sensorwerten. */
  blackLevels: number[];
  /** Sättigungswert des Sensors. */
  whiteLevel: number;
  cfa: 'xtrans' | 'bayer' | 'other';
  /** Zeilen des Farbmusters, z. B. ["RG", "GB"]. */
  pattern: string[];
  /** Weißabgleich der Kamera, auf Grün = 1 normiert. */
  whiteBalance: number[];
}

/** Lineares Rec.2020, 16 Bit, RGB verschachtelt, ohne Aufhellung und Gammakurve. */
export interface LinearImage {
  width: number;
  height: number;
  data: Uint16Array<ArrayBuffer>;
}

export interface DecodeHooks {
  /** Das in der Datei eingebettete JPEG, sobald es gelesen ist. */
  onThumbnail?: (jpeg: Uint8Array<ArrayBuffer>, flip: number) => void;
  /** Vor dem Demosaicing, dem längsten Schritt. */
  onDemosaic?: () => void;
}

export interface DecodeTimings {
  openMs: number;
  demosaicMs: number;
  /** Größe des WASM-Speichers nach dem Dekodieren. */
  wasmBytes: number;
}
