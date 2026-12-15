import { useEffect, useRef } from 'react';

interface Props {
  jpeg: Uint8Array<ArrayBuffer>;
  /** LibRaw-Code: 3 = 180°, 5 = 90° links, 6 = 90° rechts. */
  flip: number;
  label: string;
}

/**
 * Das eingebettete JPEG, solange entwickelt wird. Die meisten tragen ihre
 * Ausrichtung in EXIF, dann dreht der Browser. Fehlt sie, dreht diese Ansicht.
 */
export function Thumbnail({ jpeg, flip, label }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let gone = false;
    createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' })).then((bitmap) => {
      const element = canvas.current;
      if (gone || !element) return bitmap.close();
      const sideways = (flip === 5 || flip === 6) && bitmap.width > bitmap.height;
      element.width = sideways ? bitmap.height : bitmap.width;
      element.height = sideways ? bitmap.width : bitmap.height;
      const context = element.getContext('2d')!;
      context.translate(element.width / 2, element.height / 2);
      if (sideways) context.rotate(flip === 5 ? -Math.PI / 2 : Math.PI / 2);
      context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
      bitmap.close();
    });
    return () => {
      gone = true;
    };
  }, [jpeg, flip]);

  return <canvas ref={canvas} className="thumbnail" role="img" aria-label={label} />;
}
