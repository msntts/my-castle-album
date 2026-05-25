import type { Castle, CastleId } from '../../domain/castle/Castle';
import type { ImageStorage } from '../../domain/photo/ImageStorage';
import { AwsCastleRepository } from '../aws/AwsCastleRepository';
import { AwsImageStorage } from '../aws/AwsImageStorage';
import type { AppBackend } from './AppBackend';

export class AwsBackend implements AppBackend {
  readonly repository: AwsCastleRepository;
  readonly requiresAuth = true;
  private readonly _getAccessToken: () => string | null;
  private readonly _storageCache = new Map<CastleId, AwsImageStorage>();

  constructor(getAccessToken: () => string | null) {
    this._getAccessToken = getAccessToken;
    this.repository = new AwsCastleRepository(getAccessToken);
  }

  getImageStorage(castleId: CastleId): ImageStorage {
    if (!this._storageCache.has(castleId)) {
      this._storageCache.set(castleId, new AwsImageStorage(castleId, this._getAccessToken));
    }
    return this._storageCache.get(castleId)!;
  }

  async initialize(): Promise<void> {}

  async loadCastleDetail(castle: Castle): Promise<Castle> {
    return (await this.repository.findById(castle.castleId)) ?? castle;
  }
}
