export interface ChannelStopThreadParams {
  reason?: string;
  threadId: string;
}

export interface ChannelStoppedThread {
  /** Replies that were queued or running and are now stopped. */
  stopped: number;
  threadId: string;
}

/** A correction for your reply in another Thread of the current Channel. */
export interface ChannelSteerThreadParams {
  content: string;
  threadId: string;
}

export interface ChannelSteeredThread {
  /**
   * `steered`: the running reply reads it at its next step. `queued`: nothing was running (or it
   * could not be reached), so it was posted in the Thread as a new request for you.
   */
  delivery: 'queued' | 'steered';
  messageId?: string;
  threadId: string;
}

/** Periodic progress reports on Threads, posted to the main timeline as requests for you. */
export interface ChannelWatchThreadsParams {
  /** Minutes between reports, 1–120. */
  intervalMinutes: number;
  /** Reports at most this many times (default 12, max 48); stops earlier when all are done. */
  maxReports?: number;
  /**
   * What each report should cover, in your requester's language. It is posted on the main
   * timeline as their request to you, followed by the watched Threads.
   */
  prompt?: string;
  threadIds: string[];
}

export interface ChannelWatchedThreads {
  intervalMinutes: number;
  maxReports: number;
  threadIds: string[];
  watchId: string;
}

export interface ChannelUnwatchThreadsParams {
  watchId: string;
}
