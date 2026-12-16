/** Ein Blatt von unten lässt sich mit dem Finger nach unten wegwischen. */
import { useEffect, type RefObject } from 'react';
import { reduced } from '../view/motion.ts';

/** Ab diesem Weg oder Tempo (Pixel je ms) wird geschlossen. */
const FAR = 110;
const FAST = 0.5;

export function useSwipeDown(sheet: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = sheet.current;
    if (!element) return;
    let from: number | null = null;
    let last = { y: 0, time: 0 };
    let speed = 0;
    let moved = 0;

    const start = (event: TouchEvent) => {
      // Nur als Blatt von unten und nur, wenn die Liste ganz oben steht.
      const bottom = element.getBoundingClientRect().bottom >= window.innerHeight - 1;
      const full = element.offsetWidth >= window.innerWidth - 1;
      from = bottom && full && element.scrollTop <= 0 ? event.touches[0]!.clientY : null;
      moved = 0;
      speed = 0;
      last = { y: event.touches[0]!.clientY, time: event.timeStamp };
    };
    const move = (event: TouchEvent) => {
      if (from === null) return;
      const y = event.touches[0]!.clientY;
      speed = (y - last.y) / Math.max(1, event.timeStamp - last.time);
      last = { y, time: event.timeStamp };
      moved = Math.max(0, y - from);
      if (moved === 0) return;
      event.preventDefault();
      element.style.transition = 'none';
      element.style.translate = `0 ${moved}px`;
    };
    const clear = () => {
      element.style.transition = '';
      element.style.translate = '';
    };
    const end = () => {
      if (from === null || moved === 0) return;
      from = null;
      const close = moved > FAR || speed > FAST;
      if (reduced()) {
        clear();
        if (close) element.hidePopover();
        return;
      }
      element.style.transition = 'translate 200ms ease-out';
      element.style.translate = close ? '0 100%' : '0 0';
      window.setTimeout(() => {
        if (close) element.hidePopover();
        clear();
      }, 200);
    };

    element.addEventListener('touchstart', start, { passive: true });
    element.addEventListener('touchmove', move, { passive: false });
    element.addEventListener('touchend', end);
    element.addEventListener('touchcancel', end);
    return () => {
      element.removeEventListener('touchstart', start);
      element.removeEventListener('touchmove', move);
      element.removeEventListener('touchend', end);
      element.removeEventListener('touchcancel', end);
    };
  }, [sheet]);
}
