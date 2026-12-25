import { ChannelType, PermissionFlagsBits } from 'discord.js';
import type { LockdownChannelSnapshot, LockdownRecord, StorageApi } from '../types';

const LOCKED_PERMISSIONS = [
  'SendMessages',
  'SendMessagesInThreads',
  'CreatePublicThreads',
  'CreatePrivateThreads',
  'AddReactions',
  'CreateInstantInvite'
] as const;
const LOCKED_OVERWRITE = Object.fromEntries(LOCKED_PERMISSIONS.map(name => [name, false]));

type LockdownStorage = Pick<StorageApi, 'getStore' | 'flush'>;

let storage: LockdownStorage | null = null;
const guildQueues = new Map<string, Promise<unknown>>();

// Previous permissions must outlive a restart, otherwise unlock cannot restore them.
export function configureLockdownStorage(value: LockdownStorage): void {
  storage = value;
}

function records(): Record<string, LockdownRecord> {
  if (!storage) throw new Error('Lockdown storage is not configured');
  const store = storage.getStore();
  store.lockdowns = store.lockdowns || {};
  return store.lockdowns;
}

export function getActiveLockdown(guildId: string): LockdownRecord | null {
  if (!storage) return null;
  const record = records()[String(guildId || '').trim()];
  return record?.active ? record : null;
}

function isLockdownTargetChannel(channel: any): boolean {
  return [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.GuildForum].includes(channel?.type);
}

function everyoneOverwrite(channel: any, guild: any): any {
  return channel.permissionOverwrites?.cache?.get?.(guild.id);
}

function takeSnapshot(channel: any, guild: any): LockdownChannelSnapshot {
  const overwrite = everyoneOverwrite(channel, guild);
  const permissions: Record<string, boolean | null> = {};
  for (const name of LOCKED_PERMISSIONS) {
    const flag = PermissionFlagsBits[name];
    permissions[name] = overwrite?.allow?.has?.(flag) ? true : overwrite?.deny?.has?.(flag) ? false : null;
  }
  return { permissions, slowmodeSeconds: Number(channel.rateLimitPerUser) || 0 };
}

async function applyToChannel(channel: any, guild: any, permissions: Record<string, boolean | null>, slowmodeSeconds: number, reason: string): Promise<{ permissionsOk: boolean; slowmodeOk: boolean }> {
  const permissionsOk = typeof channel.permissionOverwrites?.edit === 'function'
    && await channel.permissionOverwrites.edit(guild.roles.everyone || guild.id, permissions, { reason }).then(() => true).catch(() => false);
  const slowmodeOk = typeof channel.setRateLimitPerUser !== 'function'
    || (Number(channel.rateLimitPerUser) || 0) === slowmodeSeconds
    || await channel.setRateLimitPerUser(slowmodeSeconds, reason).then(() => true).catch(() => false);
  return { permissionsOk, slowmodeOk };
}

async function lockChannel(channel: any, guild: any, record: LockdownRecord): Promise<boolean> {
  // The first snapshot wins: a repeated lockdown would otherwise save its own restrictions.
  if (!record.channels[channel.id]) {
    record.channels[channel.id] = takeSnapshot(channel, guild);
    storage?.flush();
  }
  const reason = `Emergency lockdown by ${record.actorId}`;
  return (await applyToChannel(channel, guild, LOCKED_OVERWRITE, record.slowmodeSeconds, reason)).permissionsOk;
}

export interface LockdownResult {
  touched: number;
  failed: number;
  /** The lockdown predates saved permissions, so the previous state is unknown. */
  unknownBefore: boolean;
}

async function changeLockdown(guild: any, locked: boolean, actorId: string, slowmodeSeconds: number): Promise<LockdownResult> {
  const fetched = await guild.channels.fetch?.().catch(() => null);
  const channels = (Array.from((fetched || guild.channels.cache).values()) as any[]).filter(isLockdownTargetChannel);
  const previous = records()[guild.id];
  const unknownBefore = !locked && !previous;
  const record: LockdownRecord = { active: locked, actorId, slowmodeSeconds, updatedAt: Date.now(), channels: previous?.channels || {} };
  records()[guild.id] = record;
  let touched = 0;
  let failed = 0;

  if (locked) {
    for (const channel of channels) {
      if (!record.channels[channel.id]) record.channels[channel.id] = takeSnapshot(channel, guild);
    }
    storage?.flush();
    for (const channel of channels) {
      if (await lockChannel(channel, guild, record)) touched += 1;
      else failed += 1;
    }
    return { touched, failed, unknownBefore };
  }

  storage?.flush();
  if (unknownBefore) {
    for (const channel of channels) {
      const deny = everyoneOverwrite(channel, guild)?.deny;
      if (!LOCKED_PERMISSIONS.every(name => deny?.has?.(PermissionFlagsBits[name]))) continue;
      record.channels[channel.id] = { permissions: Object.fromEntries(LOCKED_PERMISSIONS.map(name => [name, null])), slowmodeSeconds: 0 };
    }
  }
  const byId = new Map(channels.map(channel => [String(channel.id), channel]));
  for (const [channelId, snapshot] of Object.entries(record.channels)) {
    const channel = byId.get(channelId);
    if (!channel) {
      if (fetched) delete record.channels[channelId];
      continue;
    }
    const result = await applyToChannel(channel, guild, snapshot.permissions, snapshot.slowmodeSeconds, `Emergency unlock by ${actorId}`);
    if (result.permissionsOk && result.slowmodeOk) {
      delete record.channels[channelId];
      touched += 1;
    } else {
      failed += 1;
    }
  }
  storage?.flush();
  return { touched, failed, unknownBefore };
}

export function applyServerLockdown(guild: any, locked: boolean, actorId: string, slowmodeSeconds: number): Promise<LockdownResult> {
  const previous = guildQueues.get(guild.id) || Promise.resolve();
  const next = previous.catch(() => null).then(() => changeLockdown(guild, locked, actorId, slowmodeSeconds));
  guildQueues.set(guild.id, next);
  return next;
}

/** Returns null when no lockdown applies to the channel. */
export async function lockNewChannel(channel: any): Promise<boolean | null> {
  const guild = channel?.guild;
  const record = guild && isLockdownTargetChannel(channel) ? getActiveLockdown(guild.id) : null;
  return record ? lockChannel(channel, guild, record) : null;
}
