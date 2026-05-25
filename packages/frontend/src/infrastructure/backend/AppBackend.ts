import type { Castle, CastleId } from '../../domain/castle/Castle';
import type { CastleRepository } from '../../domain/castle/CastleRepository';
import type { ImageStorage } from '../../domain/photo/ImageStorage';

export interface AppBackend {
  readonly repository: CastleRepository;
  readonly requiresAuth: boolean;
  getImageStorage(castleId: CastleId): ImageStorage;
  initialize(): Promise<void>;
  loadCastleDetail(castle: Castle): Promise<Castle>;
}
