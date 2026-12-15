const startsWith = (bytes: Uint8Array, signature: number[], offset = 0): boolean =>
  signature.every((value, i) => bytes[offset + i] === value);

const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

/**
 * Erkennt Bildformate, die kein RAW sind, an den ersten Bytes. Liefert eine
 * Fehlermeldung mit Ausweg oder null, wenn der Decoder es versuchen soll.
 */
export function rejectNonRaw(bytes: Uint8Array): string | null {
  const hint =
    'Wähle das RAW über die Dateien-App, weil die Fotoauswahl am iPhone Bilder umwandeln kann.';

  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return `Diese Datei ist ein JPEG. ${hint}`;
  if (startsWith(bytes, [0x89, ...ascii('PNG')])) return `Diese Datei ist ein PNG. ${hint}`;
  if (startsWith(bytes, ascii('ftyp'), 4)) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    // CR3 nutzt denselben Container wie HEIC und muss durchgelassen werden.
    if (brand !== 'crx ') return `Diese Datei ist ein HEIC oder ein Video. ${hint}`;
  }
  return null;
}
