import { useEffect, useRef, useState } from 'react';
import type { Castle } from '../../domain/castle/Castle';
import type { CastleRepository } from '../../domain/castle/CastleRepository';
import type { ImageStorage } from '../../domain/photo/ImageStorage';
import { PhotoGallery } from './PhotoGallery';

interface CastleDetailProps {
  castle: Castle;
  isAdminMode: boolean;
  onClose: () => void;
  onCastleUpdated: (castle: Castle) => void;
  onDelete?: () => void;
  imageStorage: ImageStorage;
  castleRepository?: CastleRepository;
  /** サイドバー内に配置されるとき true。位置指定なしのブロック表示になる */
  inSidebar?: boolean;
}

export function CastleDetail({
  castle,
  isAdminMode,
  onClose,
  onCastleUpdated,
  onDelete,
  imageStorage,
  castleRepository,
  inSidebar = false,
}: CastleDetailProps) {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth <= 600);
  const [sheetHeightDvh, setSheetHeightDvh] = useState(60);
  const [isDragging, setIsDragging] = useState(false);
  const dragState = useRef<{ startY: number; startHeight: number } | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 600px)');
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  function handleDragStart(clientY: number) {
    dragState.current = { startY: clientY, startHeight: sheetHeightDvh };
    setIsDragging(true);
  }

  useEffect(() => {
    function onMouseMove(e: MouseEvent) {
      if (!dragState.current) return;
      const deltaPx = dragState.current.startY - e.clientY;
      const next = Math.max(30, Math.min(100, dragState.current.startHeight + (deltaPx / window.innerHeight) * 100));
      setSheetHeightDvh(next);
    }
    function onMouseUp() {
      if (!dragState.current) return;
      dragState.current = null;
      setIsDragging(false);
      setSheetHeightDvh((h) => (h > 80 ? 100 : 60));
    }
    function onTouchMove(e: TouchEvent) {
      if (!dragState.current) return;
      const deltaPx = dragState.current.startY - e.touches[0].clientY;
      const next = Math.max(30, Math.min(100, dragState.current.startHeight + (deltaPx / window.innerHeight) * 100));
      setSheetHeightDvh(next);
    }
    function onTouchEnd() {
      if (!dragState.current) return;
      dragState.current = null;
      setIsDragging(false);
      setSheetHeightDvh((h) => (h > 80 ? 100 : 60));
    }
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', onTouchEnd);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
    };
  }, []);

  function handleDelete() {
    if (window.confirm(`「${castle.name}」を削除しますか？`)) {
      onDelete?.();
    }
  }

  const sidebarStyle: React.CSSProperties = {
    padding: '16px',
  };

  const desktopStyle: React.CSSProperties = {
    position: 'absolute',
    top: 16,
    right: 16,
    zIndex: 2000,
    background: 'white',
    padding: '16px',
    borderRadius: '8px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
    minWidth: '260px',
    maxWidth: '420px',
    overflowY: 'auto',
    maxHeight: 'calc(100dvh - 32px)',
  };

  const mobileStyle: React.CSSProperties = {
    position: 'fixed',
    bottom: 0,
    left: 0,
    right: 0,
    top: 'auto',
    zIndex: 2000,
    background: 'white',
    padding: '0 16px 16px',
    borderRadius: sheetHeightDvh >= 100 ? '0' : '12px 12px 0 0',
    boxShadow: '0 -2px 12px rgba(0,0,0,0.2)',
    overflowY: 'auto',
    height: `${sheetHeightDvh}dvh`,
    transition: isDragging ? 'none' : 'height 0.25s ease, border-radius 0.25s ease',
  };

  const style = inSidebar ? sidebarStyle : isMobile ? mobileStyle : desktopStyle;

  return (
    <div style={style}>
      {!inSidebar && isMobile && (
        <div
          onMouseDown={(e) => handleDragStart(e.clientY)}
          onTouchStart={(e) => handleDragStart(e.touches[0].clientY)}
          style={{ display: 'flex', justifyContent: 'center', padding: '10px 0 6px', cursor: 'ns-resize', touchAction: 'none' }}
        >
          <div style={{ width: '40px', height: '4px', borderRadius: '2px', background: '#ccc' }} />
        </div>
      )}
      <button
        onClick={onClose}
        style={{ float: 'right', cursor: 'pointer', border: 'none', background: 'none', fontSize: '1rem' }}
      >
        ✕
      </button>
      <h2 style={{ margin: '0 0 12px' }}>{castle.name}</h2>
      <PhotoGallery
        photos={castle.photos}
        castleId={castle.castleId}
        isAdminMode={isAdminMode}
        thumbnailPhotoId={castle.thumbnailPhotoId}
        onPhotosChanged={(photos) => onCastleUpdated({ ...castle, photos })}
        onThumbnailChanged={(thumbnailPhotoId) => onCastleUpdated({ ...castle, thumbnailPhotoId })}
        imageStorage={imageStorage}
        castleRepository={castleRepository}
      />
      {isAdminMode && (
        <button
          onClick={handleDelete}
          style={{
            marginTop: '12px',
            width: '100%',
            padding: '6px',
            border: '1px solid #c0392b',
            borderRadius: '4px',
            background: 'none',
            color: '#c0392b',
            cursor: 'pointer',
            fontSize: '0.85em',
          }}
        >
          このピンを削除
        </button>
      )}
    </div>
  );
}
