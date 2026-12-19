/**
 * @vitest-environment happy-dom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, type PropsWithChildren } from 'react';
import useSWR, { SWRConfig } from 'swr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useUserStore } from '@/store/user';

import SWRMutateInitializer from './SWRMutateInitializer.desktop';

const mocks = vi.hoisted(() => ({
  applyDesktopBootstrapIdentity: vi.fn(),
  broadcastHandlers: new Map<string, (...args: any[]) => void>(),
}));

vi.mock('@lobechat/electron-client-ipc', () => ({
  useWatchBroadcast: (channel: string, handler: (...args: any[]) => void) => {
    mocks.broadcastHandlers.set(channel, handler);
  },
}));

vi.mock('@/spa/initialize/desktopIdentity', () => ({
  applyDesktopBootstrapIdentity: mocks.applyDesktopBootstrapIdentity,
}));

const initialUserState = useUserStore.getState();

describe('SWRMutateInitializer (desktop)', () => {
  beforeEach(() => {
    mocks.applyDesktopBootstrapIdentity.mockClear();
    mocks.broadcastHandlers.clear();
    useUserStore.setState({ ...initialUserState, isUserStateInit: false }, true);
  });

  afterEach(() => {
    useUserStore.setState(initialUserState, true);
  });

  const createWrapper = () => {
    const cache = new Map();
    const Wrapper = ({ children }: PropsWithChildren) =>
      createElement(
        SWRConfig,
        { value: { dedupingInterval: 0, provider: () => cache, shouldRetryOnError: false } },
        createElement(SWRMutateInitializer, null, children),
      );
    return Wrapper;
  };

  it('revalidates errored queries and uninitialized userState on tokenRefreshed without clearing healthy data', async () => {
    const healthyFetcher = vi.fn().mockResolvedValue('healthy-value');
    const failedFetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('401 jwt_expired'))
      .mockResolvedValueOnce('recovered-value');
    const userStateFetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('401 jwt_expired'))
      .mockResolvedValueOnce({ userId: 'u1' });

    const { result } = renderHook(
      () => ({
        failed: useSWR(['test:failed'], failedFetcher),
        healthy: useSWR(['test:healthy'], healthyFetcher),
        userState: useSWR(
          ['replica:sync', 'userState', 1, 'u1:personal', 'current', {}],
          userStateFetcher,
        ),
      }),
      { wrapper: createWrapper() },
    );

    await waitFor(() => {
      expect(result.current.healthy.data).toBe('healthy-value');
      expect(result.current.failed.error).toBeInstanceOf(Error);
      expect(result.current.userState.error).toBeInstanceOf(Error);
    });

    await act(async () => {
      mocks.broadcastHandlers.get('tokenRefreshed')?.();
    });

    await waitFor(() => {
      expect(result.current.failed.data).toBe('recovered-value');
      expect(result.current.userState.data).toEqual({ userId: 'u1' });
    });

    expect(mocks.applyDesktopBootstrapIdentity).toHaveBeenCalledTimes(1);
    expect(healthyFetcher).toHaveBeenCalledTimes(1);
    expect(failedFetcher).toHaveBeenCalledTimes(2);
    expect(userStateFetcher).toHaveBeenCalledTimes(2);
  });

  it('skips userState revalidation on tokenRefreshed when userState already initialized without error', async () => {
    useUserStore.setState({ isUserStateInit: true });
    const userStateFetcher = vi.fn().mockResolvedValue({ userId: 'u1' });

    const { result } = renderHook(
      () =>
        useSWR(['replica:sync', 'userState', 1, 'u1:personal', 'current', {}], userStateFetcher),
      { wrapper: createWrapper() },
    );

    await waitFor(() => expect(result.current.data).toEqual({ userId: 'u1' }));

    await act(async () => {
      mocks.broadcastHandlers.get('tokenRefreshed')?.();
    });

    expect(userStateFetcher).toHaveBeenCalledTimes(1);
  });
});
