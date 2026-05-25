import type { Castle, CastleId } from '../../domain/castle/Castle';
import type { ImageStorage } from '../../domain/photo/ImageStorage';
import { LocalStorageCastleRepository } from '../localStorage/LocalStorageCastleRepository';
import { LocalStorageImageStorage } from '../localStorage/LocalStorageImageStorage';
import { seedIfEmpty } from '../localStorage/seedData';
import type { AppBackend } from './AppBackend';

export class LocalBackend implements AppBackend {
  readonly repository = new LocalStorageCastleRepository();
  readonly requiresAuth = false;

  getImageStorage(_castleId: CastleId): ImageStorage {
    return new LocalStorageImageStorage();
  }

  async initialize(): Promise<void> {
    await seedIfEmpty();
  }

  async loadCastleDetail(castle: Castle): Promise<Castle> {
    return castle;
  }
}
