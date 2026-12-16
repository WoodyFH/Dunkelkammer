import { ChevronDown } from 'lucide-react';
import { useId, type ReactNode } from 'react';

interface Props {
  open: boolean;
  onToggle: () => void;
  icon: ReactNode;
  label: string;
  children: ReactNode;
}

/**
 * Ein Werkzeug, das aus seinem Knopf aufklappt und dorthin zurück. Der Inhalt
 * bleibt im Dokument, damit auch das Zuklappen zu sehen ist.
 */
export function Section({ open, onToggle, icon, label, children }: Props) {
  const id = useId();
  return (
    <div className="section" data-open={open || undefined}>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        {icon}
        <span>{label}</span>
        <ChevronDown className="chevron" aria-hidden="true" size={16} strokeWidth={1.5} />
      </button>
      <div id={id} className="reveal" inert={!open}>
        <div>
          <div className="reveal-body">{children}</div>
        </div>
      </div>
    </div>
  );
}
