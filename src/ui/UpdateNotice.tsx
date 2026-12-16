import { useRegisterSW } from 'virtual:pwa-register/react';

/**
 * Meldet den Service Worker an (Offline-Betrieb) und fragt, bevor eine neue
 * Fassung geladen wird.
 */
export function UpdateNotice() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW();

  if (!needRefresh) return null;
  return (
    <div className="update" role="status">
      <span>Neue Version verfügbar</span>
      <button type="button" className="secondary" onClick={() => void updateServiceWorker(true)}>
        Neu laden
      </button>
    </div>
  );
}
