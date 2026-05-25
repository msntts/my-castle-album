import { AwsBackend } from './AwsBackend';
import { LocalBackend } from './LocalBackend';
import type { AppBackend } from './AppBackend';

export type { AppBackend };

export function createBackend(getAccessToken: () => string | null): AppBackend {
  return import.meta.env.VITE_USE_AWS === 'true'
    ? new AwsBackend(getAccessToken)
    : new LocalBackend();
}
