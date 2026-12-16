const license = (file: string) => `${import.meta.env.BASE_URL}licenses/${file}`;

/** Herkunft und Lizenzen. LibRaw und die Filmprofile verlangen diese Angaben. */
export function About() {
  return (
    <details className="about">
      <summary>Über Dunkelkammer</summary>
      <p>
        Deine Fotos bleiben auf dem Gerät. Die App hat keinen Server, kein Konto und kein Tracking.
      </p>
      <p>
        <a href="https://github.com/WoodyFH/Dunkelkammer">Quellcode</a> unter{' '}
        <a href={license('dunkelkammer-GPL-3.0.txt')}>GPL-3.0</a>.
      </p>
      <p>
        Die Schwarz-Weiß-Kurven außer Double-X sind aus Datenblättern von Kodak, Ilford und Foma
        digitalisiert und damit Näherungen.
      </p>
      <p>
        Das Filmmodell ist eine Portierung von{' '}
        <a href="https://github.com/andreavolpato/spektrafilm">spektrafilm</a> von Andrea Volpato.
        Die Filmdaten stammen aus dessen Profilen und stehen unter{' '}
        <a href={`${import.meta.env.BASE_URL}data/SPEKTRAFILM_LICENSE.txt`}>CC BY-SA 4.0</a>, für
        die App <a href={`${import.meta.env.BASE_URL}data/CHANGELOG.txt`}>umgerechnet</a>. Die
        Spektralrekonstruktion geht auf Arbeit von hanatos zurück.
      </p>
      <p>
        RAW-Dateien liest <a href="https://www.libraw.org/">LibRaw</a> (
        <a href={license('libraw-LGPL-2.1.txt')}>LGPL 2.1</a>,{' '}
        <a href={license('libraw-COPYRIGHT.txt')}>Hinweise</a>) über{' '}
        <a href="https://github.com/colorhythm/libraw-wasm">libraw-wasm</a> (
        <a href={license('libraw-wasm-MIT.txt')}>MIT</a>). Die Oberfläche nutzt React (
        <a href={license('react-MIT.txt')}>MIT</a>) und typed-cstruct (
        <a href={license('typed-cstruct.txt')}>MIT</a>). Die Symbole stammen von Lucide (
        <a href={license('lucide-ISC.txt')}>ISC</a>).
      </p>
    </details>
  );
}
