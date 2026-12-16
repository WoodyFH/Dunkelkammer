import { useLayoutEffect, useRef } from 'react';

interface Props {
  editing: boolean;
  editDisabled: boolean;
  onOpen: () => void;
  onTab: (editing: boolean) => void;
}

/** Die Reiter oben. Der Strich gleitet zum gewählten. */
export function Tabs({ editing, editDisabled, onOpen, onTab }: Props) {
  const nav = useRef<HTMLElement>(null);
  const line = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const place = () => {
      const active = nav.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (!active || !line.current) return;
      line.current.style.transform = `translateX(${active.offsetLeft}px) scaleX(${active.offsetWidth})`;
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(nav.current!);
    return () => observer.disconnect();
  }, [editing]);

  return (
    <nav ref={nav} aria-label="Bereiche">
      <button type="button" onClick={onOpen}>
        Öffnen
      </button>
      <button type="button" aria-pressed={!editing} onClick={() => onTab(false)}>
        Film
      </button>
      <button type="button" aria-pressed={editing} disabled={editDisabled} onClick={() => onTab(true)}>
        Bearbeiten
      </button>
      <span ref={line} className="indicator" aria-hidden="true" />
    </nav>
  );
}
