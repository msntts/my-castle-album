import { useEffect, useState, type ReactNode } from 'react';
import styles from './AppLayout.module.css';

interface Props {
  mapContent: ReactNode;
  overlayContent?: ReactNode;
  panelContent?: ReactNode;
  mascot?: ReactNode;
}

export function AppLayout({ mapContent, overlayContent, panelContent, mascot }: Props) {
  const [isWide, setIsWide] = useState(() => window.innerWidth >= 1100);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1100px)');
    const handler = (e: MediaQueryListEvent) => setIsWide(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  if (isWide) {
    return (
      <div className={styles.layoutWide}>
        <div className={styles.mapWrapper}>
          <div className={styles.mapArea}>{mapContent}</div>
          <div className={styles.overlay}>{overlayContent}</div>
          {mascot && <div className={styles.mascot}>{mascot}</div>}
        </div>
        <div className={styles.sidebar}>
          {panelContent ?? (
            <div className={styles.sidebarEmpty}>
              お城のピンをクリックして詳細を表示
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={styles.layout}>
      <div className={styles.mapArea}>{mapContent}</div>
      {(overlayContent || panelContent) && (
        <div className={styles.overlay}>
          {overlayContent}
          {panelContent}
        </div>
      )}
      {mascot && <div className={styles.mascot}>{mascot}</div>}
    </div>
  );
}
