'use client';

import { useWatchBroadcast } from '@lobechat/electron-client-ipc';
import { isReplicaSyncKey } from 'local-replica';
import { type PropsWithChildren, useEffect } from 'react';
import { unstable_serialize, useSWRConfig } from 'swr';

import { setScopedMutate } from '@/libs/swr';
import { applyDesktopBootstrapIdentity } from '@/spa/initialize/desktopIdentity';
import { useUserStore } from '@/store/user';

/**
 * Initialize scoped mutate for use outside React components (e.g., Zustand stores)
 * Desktop variant: also listens to Electron IPC for remote server config updates
 * and background OIDC token refreshes.
 */
const SWRMutateInitializer = ({ children }: PropsWithChildren) => {
  const { cache, mutate } = useSWRConfig();

  useEffect(() => {
    setScopedMutate(mutate);
  }, [mutate]);

  useWatchBroadcast('remoteServerConfigUpdated', () => {
    try {
      // Token changes can switch the local cache partition. Apply the new
      // safe-storage identity before revalidating any SWR key.
      applyDesktopBootstrapIdentity();
      const result = mutate(() => true, undefined, { revalidate: true });
      void result?.catch?.(() => {});
    } catch {
      // Ignore: SWR cache may not be ready yet in early boot.
    }
  });

  useWatchBroadcast('tokenRefreshed', () => {
    try {
      // A proactive or auto refresh may settle after early boot queries already
      // raced out with the previous expired token and failed with non-retryable 401.
      // Revalidate only errored keys (plus userState when bootstrap has not landed)
      // so routine token rotations never clear healthy cached views.
      applyDesktopBootstrapIdentity();
      const needsUserBootstrap = !useUserStore.getState().isUserStateInit;
      const result = mutate((key) => {
        if (needsUserBootstrap && isReplicaSyncKey(key, 'userState')) return true;
        return cache.get(unstable_serialize(key))?.error !== undefined;
      });
      void result?.catch?.(() => {});
    } catch {
      // Ignore: SWR cache may not be ready yet in early boot.
    }
  });

  return <>{children}</>;
};

export default SWRMutateInitializer;
