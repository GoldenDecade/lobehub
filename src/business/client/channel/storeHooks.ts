import { channelActions } from '@/store/channel';

export { refreshChannelListIfEnabled } from '@/store/channel/refreshIfEnabled';

/** Lets restored threads show again after the store hid them as removed. */
export const forgetThreadRemovals = (threadIds: string[]): void => {
  channelActions.forgetThreadRemovals(threadIds);
};

/** Drops the signed-in user's channel data. */
export const resetChannelUserData = (): void => {
  channelActions.reset();
};
