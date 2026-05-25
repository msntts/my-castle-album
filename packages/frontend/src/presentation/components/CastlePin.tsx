import L from 'leaflet';
import markerIcon2x from 'leaflet/dist/images/marker-icon-2x.png';
import markerIcon from 'leaflet/dist/images/marker-icon.png';
import markerShadow from 'leaflet/dist/images/marker-shadow.png';
import { useEffect, useMemo, useState } from 'react';
import { Marker, Tooltip, useMap } from 'react-leaflet';
import type { Castle } from '../../domain/castle/Castle';
import type { ImageStorage } from '../../domain/photo/ImageStorage';
import { CastlePinHoverCard } from './CastlePinHoverCard';

function iconForZoom(zoom: number): L.Icon {
  let w: number, h: number;
  if (zoom <= 6) { w = 12; h = 20; }
  else if (zoom <= 8) { w = 18; h = 30; }
  else { w = 25; h = 41; }
  return L.icon({
    iconUrl: markerIcon,
    iconRetinaUrl: markerIcon2x,
    shadowUrl: markerShadow,
    iconSize: [w, h],
    iconAnchor: [w / 2, h],
    popupAnchor: [1, -Math.round(h * 0.7)],
    shadowSize: [41, 41],
  });
}

// Vite でビルドすると Leaflet の内部パス解決が壊れるため、_getIconUrl を削除してから上書き
// eslint-disable-next-line @typescript-eslint/no-explicit-any
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconUrl: markerIcon,
  iconRetinaUrl: markerIcon2x,
  shadowUrl: markerShadow,
});

interface CastlePinProps {
  castle: Castle;
  onClick?: (castle: Castle) => void;
  imageStorage: ImageStorage;
  draggable?: boolean;
  onPositionChange?: (lat: number, lng: number) => void;
}

export function CastlePin({ castle, onClick, imageStorage, draggable, onPositionChange }: CastlePinProps) {
  const map = useMap();
  const [zoom, setZoom] = useState(() => map.getZoom());
  const icon = useMemo(() => iconForZoom(zoom), [zoom]);

  useEffect(() => {
    const handler = () => setZoom(map.getZoom());
    map.on('zoom', handler);
    return () => { map.off('zoom', handler); };
  }, [map]);

  const [thumbnailUrl, setThumbnailUrl] = useState<string | undefined>();

  useEffect(() => {
    let cancelled = false;
    const promise = castle.thumbnailPhotoId
      ? imageStorage.getUrl(castle.thumbnailPhotoId)
      : Promise.resolve(undefined);
    promise.then((url) => {
      if (!cancelled) setThumbnailUrl(url ?? undefined);
    });
    return () => { cancelled = true; };
  }, [castle.thumbnailPhotoId, imageStorage]);

  const position: [number, number] = [
    castle.location.latitude,
    castle.location.longitude,
  ];

  return (
    <Marker
      position={position}
      icon={icon}
      draggable={draggable}
      eventHandlers={{
        click: () => onClick?.(castle),
        dragend: (e) => {
          const { lat, lng } = (e.target as L.Marker).getLatLng();
          onPositionChange?.(lat, lng);
        },
      }}
    >
      <Tooltip>
        <CastlePinHoverCard name={castle.name} thumbnailUrl={thumbnailUrl} />
      </Tooltip>
    </Marker>
  );
}
