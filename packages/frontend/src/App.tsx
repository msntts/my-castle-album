import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Castle } from './domain/castle/Castle';
import { createBackend } from './infrastructure/backend';
import { AddCastleForm } from './presentation/components/AddCastleForm';
import { AppLayout } from './presentation/components/AppLayout';
import { CastleDetail } from './presentation/components/CastleDetail';
import { CastleMap } from './presentation/components/CastleMap';
import { CastlePin } from './presentation/components/CastlePin';
import { LoginModal } from './presentation/components/LoginModal';
import { MascotCharacter } from './presentation/components/MascotCharacter';
import { useAuth } from './presentation/hooks/useAuth';

function useIsWide() {
  const [isWide, setIsWide] = useState(() => window.innerWidth >= 1100);
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1100px)');
    const handler = (e: MediaQueryListEvent) => setIsWide(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);
  return isWide;
}

function App() {
  const { isAuthenticated, error: authError, login, completeMfa, logout, getAccessToken } = useAuth();
  const backend = useMemo(() => createBackend(getAccessToken), [getAccessToken]);
  const isWide = useIsWide();

  const [castles, setCastles] = useState<Castle[]>([]);
  const [selectedCastle, setSelectedCastle] = useState<Castle | null>(null);
  const [isLoadingCastle, setIsLoadingCastle] = useState(false);
  const [isAdminMode, setIsAdminMode] = useState(false);
  const [showLogin, setShowLogin] = useState(false);

  useEffect(() => {
    const load = async () => {
      await backend.initialize();
      setCastles(await backend.repository.findAll());
    };
    load();
  }, [backend]);

  const getPinImageStorage = useCallback(
    (castleId: string) => backend.getImageStorage(castleId),
    [backend],
  );

  const imageStorage = useMemo(
    () => backend.getImageStorage(selectedCastle?.castleId ?? ''),
    [backend, selectedCastle?.castleId],
  );

  async function handleLogin(email: string, password: string) {
    const result = await login(email, password);
    if (!result.mfaRequired) {
      setShowLogin(false);
      setIsAdminMode(true);
    }
    return result;
  }

  async function handleMfa(code: string) {
    await completeMfa(code);
    setShowLogin(false);
    setIsAdminMode(true);
  }

  async function handleCastleSelect(castle: Castle) {
    setIsLoadingCastle(true);
    try {
      setSelectedCastle(await backend.loadCastleDetail(castle));
    } finally {
      setIsLoadingCastle(false);
    }
  }

  function handleAdminToggle() {
    if (isAdminMode) {
      if (backend.requiresAuth) logout();
      setIsAdminMode(false);
    } else {
      if (backend.requiresAuth && !isAuthenticated) {
        setShowLogin(true);
      } else {
        setIsAdminMode(true);
      }
    }
  }

  return (
    <AppLayout
      panelContent={
        selectedCastle && !isLoadingCastle ? (
          <CastleDetail
            castle={selectedCastle}
            isAdminMode={isAdminMode}
            onClose={() => setSelectedCastle(null)}
            onCastleUpdated={(updated) => {
              setCastles((prev) =>
                prev.map((c) => (c.castleId === updated.castleId ? updated : c))
              );
              setSelectedCastle(updated);
            }}
            onDelete={async () => {
              await backend.repository.delete(selectedCastle.castleId);
              setCastles((prev) => prev.filter((c) => c.castleId !== selectedCastle.castleId));
              setSelectedCastle(null);
            }}
            imageStorage={imageStorage}
            castleRepository={backend.repository}
            inSidebar={isWide}
          />
        ) : null
      }
      mapContent={
        <CastleMap>
          {castles.map((castle) => (
            <CastlePin
              key={castle.castleId}
              castle={castle}
              onClick={handleCastleSelect}
              imageStorage={getPinImageStorage(castle.castleId)}
              draggable={isAdminMode}
              suppressed={!!selectedCastle && !isWide}
              onPositionChange={async (lat, lng) => {
                const updated: Castle = {
                  ...castle,
                  location: { latitude: lat, longitude: lng },
                };
                await backend.repository.save(updated);
                setCastles((prev) =>
                  prev.map((c) => (c.castleId === castle.castleId ? updated : c))
                );
                if (selectedCastle?.castleId === castle.castleId) {
                  setSelectedCastle(updated);
                }
              }}
            />
          ))}
        </CastleMap>
      }
      overlayContent={
        <>
          <button
            onClick={handleAdminToggle}
            style={{
              position: 'absolute',
              top: 16,
              left: 16,
              zIndex: 1000,
              padding: '8px 14px',
              borderRadius: '6px',
              border: 'none',
              cursor: 'pointer',
              fontWeight: 'bold',
              background: isAdminMode ? '#c0392b' : '#2c3e50',
              color: 'white',
            }}
          >
            {isAdminMode
              ? backend.requiresAuth ? 'ログアウト' : '管理モード中'
              : '管理モードへ'}
          </button>

          {isAdminMode && (
            <AddCastleForm
              onAdd={async (castleWithoutPhotos) => {
                const castle: Castle = { ...castleWithoutPhotos, photos: [] };
                await backend.repository.save(castle);
                setCastles((prev) => [...prev, castle]);
              }}
            />
          )}

          {isLoadingCastle && (
            <div
              style={{
                position: 'absolute',
                top: 16,
                right: 16,
                zIndex: 2000,
                background: 'white',
                padding: '16px',
                borderRadius: '8px',
                boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
                minWidth: '260px',
              }}
            >
              読み込み中...
            </div>
          )}

          {showLogin && (
            <LoginModal
              onLogin={handleLogin}
              onMfa={handleMfa}
              error={authError}
              onClose={() => setShowLogin(false)}
            />
          )}
        </>
      }
      mascot={(!selectedCastle || isWide) ? <MascotCharacter /> : undefined}
    />
  );
}

export default App;
