import type { RESTOptions } from 'discord.js';

const DELETION_TTL_MS = 60_000;

// Discord can report a deletion before the audit log names its author, so the bot remembers its own requests.
export function createOwnChannelDeletions(now: () => number = Date.now) {
  const deletions = new Map<string, number>();

  function wrap(makeRequest: RESTOptions['makeRequest']): RESTOptions['makeRequest'] {
    return async (url, init) => {
      const channelId = init.method === 'DELETE' ? /\/channels\/(\d+)$/u.exec(new URL(url).pathname)?.[1] : undefined;
      if (!channelId) return makeRequest(url, init);
      for (const [id, expiresAt] of deletions) if (expiresAt <= now()) deletions.delete(id);
      deletions.set(channelId, now() + DELETION_TTL_MS);
      const response = await makeRequest(url, init);
      if (!response.ok) deletions.delete(channelId);
      return response;
    };
  }

  return { wrap, has: (channelId: string) => (deletions.get(channelId) || 0) > now() };
}
