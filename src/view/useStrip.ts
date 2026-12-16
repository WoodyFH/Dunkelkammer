/**
 * Am Handy bleibt beim Scrollen ein schmaler Streifen des Fotos oben stehen, mit
 * der Bildmitte, damit man sieht, was die Regler ändern. Die Fläche klebt per
 * CSS, hier wird nur ihr Inhalt so nachgeschoben, dass die Mitte sichtbar bleibt.
 */
import { useEffect, type RefObject } from 'react';

export function useStrip(stage: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const update = () => {
      const viewer = element.querySelector<HTMLElement>('.viewer');
      const surface = element.querySelector<HTMLElement>('.surface');
      if (!viewer || !surface) return;
      const style = getComputedStyle(element);
      const hidden = style.position === 'sticky' ? Math.max(0, -element.getBoundingClientRect().top) : 0;
      if (hidden === 0) {
        viewer.style.translate = '';
        delete element.dataset.scrolled;
        return;
      }
      const height = element.offsetHeight;
      // Wie weit die Fläche höchstens verschwindet, steht als negatives top im CSS.
      const most = Math.max(1, -parseFloat(style.top));
      const center = viewer.offsetTop + surface.offsetTop + surface.offsetHeight / 2;
      const shift = hidden / 2 + Math.min(1, hidden / most) * (height / 2 - center);
      viewer.style.translate = `0 ${shift}px`;
      element.dataset.scrolled = 'true';
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [stage]);
}
