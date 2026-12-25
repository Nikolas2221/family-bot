import { createMusicService } from './modules/music/service';
import fs from 'node:fs';
import { createDataBackups, runtimeBackupSources, validateStateVersion } from './services/data-backups';
import { createAiBudget } from './services/ai-budget';
import { pruneClosedRecords } from './services/privacy';
import { AdminChanges } from './services/admin-changes';
﻿import 'dotenv/config';

import path from 'node:path';
import { createRuntimeHealthServer } from './services/runtime-health';
import { ActionJournal } from './services/action-journal';
import { drainWork, isStopping, trackWork } from './services/shutdown';
import { registerFatalHandlers } from './services/fatal-errors';
import { Client, DefaultRestOptions, EmbedBuilder, GatewayIntentBits, Partials, PermissionFlagsBits, type Guild, type GuildMember } from 'discord.js';
import { protectDiscordRequests } from './services/discord-request-safety';
import { createOwnChannelDeletions } from './services/own-channel-deletions';
import { isWithinRolelessGrace } from './activity-policy';
import { webSearchHealthLines } from './services/web-search';
import { createUpdateArtworkRenderer } from './services/update-artwork';
import { createAIService } from './ai';
import { watchDiscordStartup } from './services/discord-startup';
import { createDiscordRateLimitGuard, retryAfterMs } from './services/discord-rate-limit';
import { evaluateAutomodMessage, evaluateSpamActivity, normalizeAutomodConfig } from './automod';
import { createApplicationsService } from './applications';
import { createConfig, printStartupDiagnostics, summarizeConfig, validateConfig } from './config';
import copy from './copy';
import { createDatabase, defaultModulesForMode } from './database';
import embeds from './embeds';
import { createRankService } from './ranks';
import ROLES from './roles';
import { containsDiscordInvite, detectScamGift, explainKickFailure, fetchDeletedChannelExecutor, restoreDeletedChannel } from './security';
import { createStorage } from './storage';
import { createTelegramNotificationService } from './telegram';
import { createStyledEmbeds, applyCardStyle } from './card-style';
import { createTelegramBot, startTelegramBot, stopTelegramBot, telegramHealth } from './telegram/bot';
import { registerTelegramHandlers } from './telegram/handlers';
import { buildDiscordOnlineMembersText } from './services/online-members';
import { createTicketService } from './services/tickets';
import { canSendDiscordAnnouncement, createAnnouncementService } from './services/announcements';
import { createLawService } from './services/law';
import { createDeepSeekService, createOpenRouterChatCompletion } from './services/deepseek';
import { configureLockdownStorage } from './services/security-lockdown';
import { createSupportTicketService } from './services/support-tickets';
import { afkDayStart, afkLeaveEnd, createAfkLeaveService } from './services/afk-leave';
import { createReportRequestService } from './services/report-requests';
import { createMediaShareService } from './services/media-share';
import { createServerBackupService } from './services/server-backups';
import { createVoiceRoomsService } from './modules/voiceRooms';
import { createMajesticApiService } from './modules/majesticApi';
import { createFamilyCabinetService } from './modules/familyCabinet';
import { refreshLegacyBrandMessages } from './services/brand-refresh';
import { createAccessApi } from './access';
import { registerClientReadyRuntime } from './client-ready-runtime';
import { configureActionJournal, registerEventRuntime } from './event-runtime';
import { registerInteractionRuntime } from './interaction-runtime';
import { handleCommandRuntime } from './command-runtime';
import {
  buildAiCommandsOverview as buildAiCommandsOverviewHelper,
  buildAutomodRulePatch,
  getAutomodStateKey,
  getAutomodTargetLimits,
  getUpdateChangeGroups,
  isAiCommandOverviewQuery,
  isPremiumAutomodRule,
  isPremiumAutomodTarget
} from './runtime-command-helpers';
import {
  canApplications as canApplicationsHelper,
  canBypassChannelGuard as canBypassChannelGuardHelper,
  canBypassLeakGuard as canBypassLeakGuardHelper,
  canDebugConfig as canDebugConfigHelper,
  canDiscipline as canDisciplineHelper,
  canManageNicknames as canManageNicknamesHelper,
  canManageRanks as canManageRanksHelper,
  canManageTargetChannel as canManageTargetChannelHelper,
  canModerate as canModerateHelper,
  canUseSecurity as canUseSecurityHelper,
  fetchTextChannel as fetchTextChannelHelper,
  formatModerationTimestamp as formatModerationTimestampHelper,
  resolveTargetTextChannel as resolveTargetTextChannelHelper
} from './runtime-access-helpers';
import { createAutomationRuntimeHelpers } from './runtime-automation-helpers';
import { createFamilyRuntimeHelpers } from './runtime-family-helpers';
import { isMemberInactive } from './runtime-family-helpers';
import { createRuntimeLifecycleHelpers } from './runtime-lifecycle-helpers';
import { createNotificationRuntimeHelpers } from './runtime-notification-helpers';
import { createGuildRuntimeApi, memberSessionKey as buildMemberSessionKey } from './guild-runtime';
import {
  editReplyAndAutoDelete as editReplyAndAutoDeleteHelper,
  ephemeral as makeEphemeral,
  replyAndAutoDelete as replyAndAutoDeleteHelper
} from './interaction-helpers';
import {
  PRODUCT_VERSION_LABEL,
  PRODUCT_VERSION_SEMVER,
  buildCurrentBuildSignature,
  getCurrentReleaseChangeGroups
} from './runtime-meta';

const config = createConfig(process.env);
const diagnostics = validateConfig(config);
const DATA_FILE = config.storageFile || path.join(__dirname, 'storage.json');
const DATABASE_FILE = config.databaseFile || path.join(__dirname, 'database.json');

printStartupDiagnostics(config, diagnostics);

if (diagnostics.errors.length) {
  process.exit(1);
}

const GUILD_ID = config.guildId;
const CHANNEL_ID = config.channelId;
const APPLICATIONS_CHANNEL_ID = config.applicationsChannelId;
const LOG_CHANNEL_ID = config.logChannelId;
const DISCIPLINE_LOG_CHANNEL_ID = config.disciplineLogChannelId;
const MESSAGE_ID = config.messageId;
const UPDATE_INTERVAL_MS = config.updateIntervalMs;
const APPLICATION_COOLDOWN_MS = config.applicationCooldownMs;
const APPLICATION_DEFAULT_ROLE = config.applicationDefaultRole;
const GUEST_ROLE_ID = config.guestRoleId;
const FAMILY_TITLE = config.familyTitle;
const ACCESS_APPLICATIONS = config.accessApplications;
const ACCESS_DISCIPLINE = config.accessDiscipline;
const ACCESS_RANKS = config.accessRanks;
const AI_ENABLED = config.aiEnabled;
const AUTO_RANKS = config.autoRanks;
const LEAK_GUARD = config.leakGuard;
const SCAM_GUARD = config.scamGuard;
const CHANNEL_GUARD = config.channelGuard;
const ROLELESS_CLEANUP_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const AFK_WARNING_THRESHOLD_MS = 3 * 24 * 60 * 60 * 1000;
const AFK_WARNING_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const REPORT_SCHEDULE_CHECK_INTERVAL_MS = 15 * 60 * 1000;
const DEPLOY_COMMIT_SHA = (process.env.RAILWAY_GIT_COMMIT_SHA || process.env.GIT_COMMIT_SHA || '').trim();
const DEPLOY_COMMIT_MESSAGE = (process.env.RAILWAY_GIT_COMMIT_MESSAGE || process.env.GIT_COMMIT_MESSAGE || '').trim();
const DEPLOY_BUILD_ID = (DEPLOY_COMMIT_SHA ? DEPLOY_COMMIT_SHA.slice(0, 7) : (process.env.RAILWAY_DEPLOYMENT_ID || PRODUCT_VERSION_SEMVER));
const CURRENT_BUILD_SIGNATURE = buildCurrentBuildSignature(DEPLOY_BUILD_ID);

const discordRateLimit = createDiscordRateLimitGuard(`${DATA_FILE}.discord-rate-limit.json`, {
  networkChangeId: process.env.DISCORD_NETWORK_CHANGE_ID
});
const ownChannelDeletions = createOwnChannelDeletions();
const discordSafeRequest = protectDiscordRequests(ownChannelDeletions.wrap(DefaultRestOptions.makeRequest), {
      blocked: () => discordRateLimit.blocked(),
      pause: ms => discordRateLimit.defer(ms),
      stopping: isStopping
    });
const client = new Client({
  rest: {
    globalRequestsPerSecond: 8,
    offset: 250,
    invalidRequestWarningInterval: 10,
    makeRequest: discordSafeRequest
  },
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

validateStateVersion(DATABASE_FILE);
if (fs.existsSync(DATA_FILE) && fs.existsSync(DATABASE_FILE)) {
  try { createDataBackups(process.env.DATA_BACKUP_DIR || path.join(path.dirname(DATA_FILE), 'data-backups'), runtimeBackupSources(DATA_FILE, DATABASE_FILE, config.voiceRooms.dataFile)).create(); }
  catch { console.error('Предстартовый backup не создан; загрузка данных продолжится только через штатную проверку и восстановление.'); }
}
const storage = createStorage({ dataFile: DATA_FILE });
const database = createDatabase({ dataFile: DATABASE_FILE });
const positive = (name: string, fallback: number) => { const value = Number(process.env[name]); return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback; };
const aiBudget = createAiBudget(DATA_FILE + '.ai-usage.json', { dailyTokens: positive('AI_DAILY_TOKENS', 200000), userRequests: positive('AI_USER_DAILY_REQUESTS', 50), channelRequests: positive('AI_CHANNEL_DAILY_REQUESTS', 200) });
const budgetedFetch = aiBudget.guardedFetch(fetch);
const aiApiKey = config.openRouterApiKey || config.deepSeekApiKey;
const aiBaseUrl = config.openRouterBaseUrl || config.deepSeekBaseUrl;
const aiModel = config.openRouterModel || config.deepSeekModel;
const aiChatCompletion = createOpenRouterChatCompletion({
  apiKey: AI_ENABLED ? aiApiKey : '',
  baseUrl: aiBaseUrl,
  model: aiModel,
  timeoutMs: config.aiTimeoutMs,
  fetchImpl: budgetedFetch
});
const aiService = createAIService({ enabled: AI_ENABLED, chatCompletion: aiChatCompletion });
const deepSeekService = createDeepSeekService({
  apiKey: AI_ENABLED ? aiApiKey : '',
  baseUrl: aiBaseUrl,
  model: aiModel,
  timeoutMs: config.aiTimeoutMs,
  fetchImpl: budgetedFetch
});
const lawService = createLawService(deepSeekService.enabled ? deepSeekService : null);
configureLockdownStorage(storage);
const supportTicketService = createSupportTicketService({ storage, client, config: config.supportTickets });
const reportRequestService = createReportRequestService({
  database,
  fetchTextChannel,
  resolveGuildSettings,
  canManageReports: canDebugConfig
});
const mediaShareService = createMediaShareService({
  database,
  fetchTextChannel,
  resolveGuildSettings,
  canManageMedia: canDebugConfig
});
const telegramBot = createTelegramBot(config.telegramBotToken && config.telegramAdminChatId ? config.telegramBotToken : '');
const renderUpdateArtwork = createUpdateArtworkRenderer();
const telegramNotifications = createTelegramNotificationService({
  renderUpdateArtwork,
  adminChatId: config.telegramAdminChatId,
  announcementsChatId: config.telegramAnnouncementsChatId,
  allowedGuildIds: config.telegramAllowedGuildIds,
  sender: telegramBot?.telegram || null,
  getCardStyle: (guildId: string, category: string) => resolveGuildSettings(guildId).visuals.cards?.[category]?.telegram || {}
});
const afkLeaveService = createAfkLeaveService({
  storage,
  client,
  config: config.afkLeave,
  telegramNotifications
});
const ticketService = createTicketService({ storage, client, telegramNotifications });
const announcementService = createAnnouncementService({
  storage,
  client,
  telegramNotifications,
  discordChannelId: config.discordAnnouncementsChannelId
});
const serverBackupService = createServerBackupService({
  client,
  config: config.serverBackup
});
const musicService = createMusicService(client, guildId => resolveGuildSettings(guildId).modules.music);
const voiceRoomsService = createVoiceRoomsService({
  client,
  config: config.voiceRooms,
  beforeDelete: (guildId, channelId) => musicService.stopChannel(guildId, channelId)
});
const majesticApiService = createMajesticApiService(config.majesticApi);
const familyCabinetService = createFamilyCabinetService(client, config.familyCabinet);
registerTelegramHandlers(telegramBot, {
  adminChatId: config.telegramAdminChatId,
  tickets: ticketService,
  announcements: announcementService,
  afkLeave: afkLeaveService,
  aiService,
  aiCooldownSeconds: config.aiMentionCooldownSeconds,
  aiMaxChars: config.aiMentionMaxChars,
  getOnlineMembers: async () => {
    const guildId = config.discordOnlineGuildId;
    const guild = client.guilds.cache.get(guildId)
      || await client.guilds.fetch(guildId).catch(() => null);
    return guild ? buildDiscordOnlineMembersText(guild) : '❌ Discord-сервер не найден.';
  },
  verifyWelcomeMember: verifyWelcomeMemberFromTelegram
});

async function notifyTelegramMemberJoined(member: any) {
  return telegramNotifications.notifyMemberJoined({
    guild: { id: member.guild.id, name: member.guild.name, memberCount: member.guild.memberCount },
    member: {
      id: member.id,
      username: member.user?.username,
      globalName: member.user?.globalName,
      tag: member.user?.tag,
      createdAt: member.user?.createdAt
    }
  });
}

async function notifyTelegramScamBlocked(input: Record<string, any>) {
  return telegramNotifications.notifyScamBlocked(input);
}

async function notifyTelegramSecurityAlert(input: Record<string, any>) {
  return telegramNotifications.notifySecurityAlert(input);
}

async function verifyWelcomeMemberFromTelegram(guildId: string, userId: string, actorName: string) {
  const guild = client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null);
  if (!guild) return 'not_found' as const;
  const member = guild.members.cache.get(userId) || await guild.members.fetch(userId).catch(() => null);
  if (!member) return 'not_found' as const;
  const roleId = getVerificationRoleId(guildId);
  if (!roleId) return 'role_missing' as const;
  if (member.roles.cache.has(roleId)) return 'already' as const;
  const result = await applyVerificationRole(member);
  if (!result.ok) return 'failed' as const;
  getGuildStorage(guildId).setVerificationConfirmation?.({
    userId,
    roleId: result.roleId || roleId,
    type: 'member',
    confirmedBy: actorName,
    confirmedAt: new Date().toISOString()
  });

  const settings = resolveGuildSettings(guildId);
  const logChannel = await fetchTextChannel(guild, settings.channels.logs).catch(() => null);
  await logChannel?.send({
    content: `✅ <@${userId}> подтверждён через Telegram администратором ${actorName}. Выдана роль <@&${result.roleId}>.`
  }).catch(() => null);
  return 'ok' as const;
}
const ROLE_TEMPLATES = ROLES.map((role: any) => ({ ...role }));
const automodState = new Map();
const voiceSessions = new Map();
const guildRuntime = createGuildRuntimeApi({
  database,
  storage,
  roleTemplates: ROLE_TEMPLATES,
  defaults: {
    guildId: GUILD_ID,
    channelId: CHANNEL_ID,
    applicationsChannelId: APPLICATIONS_CHANNEL_ID,
    logChannelId: LOG_CHANNEL_ID,
    disciplineLogChannelId: DISCIPLINE_LOG_CHANNEL_ID,
    familyTitle: FAMILY_TITLE,
    accessApplications: ACCESS_APPLICATIONS,
    accessDiscipline: ACCESS_DISCIPLINE,
    accessRanks: ACCESS_RANKS,
    applicationDefaultRole: APPLICATION_DEFAULT_ROLE,
    guestRoleId: GUEST_ROLE_ID,
    features: {
      aiEnabled: AI_ENABLED,
      autoRanksEnabled: AUTO_RANKS.enabled,
      leakGuardEnabled: LEAK_GUARD.enabled,
      channelGuardEnabled: CHANNEL_GUARD.enabled
    },
    normalizeAutomodConfig
  }
});
const accessApi = createAccessApi({
  ownerIds: config.ownerIds,
  leakGuard: LEAK_GUARD,
  channelGuard: CHANNEL_GUARD,
  resolveGuildSettings: guildRuntime.resolveGuildSettings
});

function ephemeral<T extends object>(payload: T) {
  return makeEphemeral(payload);
}


async function replyAndAutoDelete(interaction: any, payload: any, delayMs = 5000) {
  return replyAndAutoDeleteHelper(interaction, payload, delayMs);
}

async function editReplyAndAutoDelete(interaction: any, payload: any, delayMs = 5000) {
  return editReplyAndAutoDeleteHelper(interaction, payload, delayMs);
}

function memberSessionKey(guildId: any, memberId: any) {
  return buildMemberSessionKey(guildId, memberId);
}

function resolveGuildSettings(guildId: any) {
  return guildRuntime.resolveGuildSettings(guildId);
}

function getRoleIds(guildId: any) {
  return guildRuntime.getRoleIds(guildId);
}

function getGuildStorage(guildId: any) {
  return guildRuntime.getGuildStorage(guildId);
}

function getRankService(guildId: any) {
  return createRankService({
    roles: resolveGuildSettings(guildId).roles,
    storage: getGuildStorage(guildId),
    autoRanks: AUTO_RANKS
  });
}

function hasPermission(member: any, permission: any) {
  return accessApi.hasPermission(member, permission);
}


function isOwner(userId: any) {
  return accessApi.isOwner(userId);
}

function getGuildPlan(guildId: any) {
  return guildRuntime.getGuildPlan(guildId);
}

function isPremiumGuild(guildId: any) {
  return guildRuntime.isPremiumGuild(guildId);
}

function buildGuildSettingsSnapshot(guild: any) {
  return guildRuntime.buildGuildSettingsSnapshot(guild);
}

const {
  buildFamilyDashboardStats,
  buildLeaderboardLines,
  buildLeaderboardSummary,
  buildPremiumActivityReportEmbed,
  buildVoiceActivityLines,
  buildVoiceActivitySummary,
  getLiveVoiceMinutes,
  hasFamilyRole
} = createFamilyRuntimeHelpers({
  copy,
  voiceSessions,
  afkWarningThresholdMs: AFK_WARNING_THRESHOLD_MS,
  getGuildStorage,
  getRoleIds,
  getRankService,
  isPremiumGuild,
  resolveGuildSettings,
  memberSessionKey,
  EmbedBuilderCtor: EmbedBuilder,
  isActivityExempt
});

const {
  announceBuildUpdate,
  applyAutorole,
  applyVerificationRole,
  getVerificationRoleId,
  sendAcceptLog,
  sendAcceptanceDm,
  sendRejectionDm,
  sendAfkWarningDm,
  sendAutomodLog,
  sendBlacklistDm,
  sendDisciplineDm,
  sendDisciplineLog,
  sendRankDm,
  sendSecurityLog,
  sendWelcomeInvite
} = createNotificationRuntimeHelpers({
  renderUpdateArtwork,
  copy,
  embeds,
  database,
  EmbedBuilderCtor: EmbedBuilder,
  fetchTextChannel,
  isPremiumGuild,
  resolveGuildSettings,
  currentBuildSignature: CURRENT_BUILD_SIGNATURE,
  productVersionLabel: PRODUCT_VERSION_LABEL,
  productVersionSemver: PRODUCT_VERSION_SEMVER,
  deployBuildId: DEPLOY_BUILD_ID,
  deployCommitMessage: DEPLOY_COMMIT_MESSAGE,
  getUpdateChangeGroups,
  getCurrentReleaseChangeGroups,
  telegramNotifications,
  aiService
});

const {
  getRoleMenuEntries,
  findRoleMenu,
  saveRoleMenu,
  removeRoleMenuItem,
  getCustomCommands,
  handleCustomTriggerMessage,
  sendScheduledReport,
  runScheduledReports,
  handleAutomodMessage
} = createAutomationRuntimeHelpers({
  database,
  automodState,
  copy,
  resolveGuildSettings,
  isModuleEnabled,
  isPremiumGuild,
  getGuildStorage,
  fetchTextChannel,
  buildServerStatsReportEmbed,
  getWeeklyReportKey,
  getMonthlyReportKey,
  isScheduledReportDue,
  fetchGuild: async (guildId: any) =>
    client.guilds.cache.get(guildId) || await client.guilds.fetch(guildId).catch(() => null),
  evaluateAutomodMessage,
  evaluateSpamActivity,
  getAutomodStateKey,
  canBypassAutomod,
  sendAutomodLog
});

const {
  startVoiceSession,
  stopVoiceSession,
  flushVoiceSessions,
  doPanelUpdate,
  doPanelUpdateAll,
  syncAutoRanks,
  syncAutoRanksAll
} = createRuntimeLifecycleHelpers({
  client,
  storage,
  embeds,
  voiceSessions,
  autoRanks: AUTO_RANKS,
  fixedGuildId: GUILD_ID,
  fixedMessageId: MESSAGE_ID,
  updateIntervalMs: UPDATE_INTERVAL_MS,
  memberSessionKey,
  getGuildStorage,
  getRankService,
  isPremiumGuild,
  resolveGuildSettings,
  fetchTextChannel,
  buildFamilyDashboardStats,
  sendRankDm
});

function formatPeriodLabel(period: any) {
  return period === 'monthly' ? 'Ежемесячный статистический отчёт' : 'Еженедельный статистический отчёт';
}

function formatPeriodRangeLabel(analytics: any) {
  return analytics.dayCount >= 30
    ? `Отчёт за период с ${analytics.fromDayKey}`
    : `Отчёт за период: ${analytics.fromDayKey} - ${analytics.toDayKey}`;
}

function medal(index: any) {
  return `${index + 1}.`;
}

function formatMinutesLong(totalMinutes: any) {
  const safe = Math.max(0, Math.floor(Number(totalMinutes) || 0));
  const hours = Math.floor(safe / 60);
  const minutes = safe % 60;
  return `${hours}ч ${minutes}м`;
}

function normalizeReactionEmoji(emojiValue = '') {
  const raw = String(emojiValue || '').trim();
  if (!raw) return '';

  const customMatch = raw.match(/^<?a?:[\w~]+:(\d+)>?$/i);
  if (customMatch) {
    return customMatch[1];
  }

  return raw;
}

function getReactionEmojiKey(emoji: any) {
  if (!emoji) return '';
  return String(emoji.id || emoji.name || '').trim();
}

function getReactionRoleEntries(guildId: any) {
  return resolveGuildSettings(guildId).reactionRoles || [];
}

function findReactionRoleEntry(guildId: any, messageId: any, emojiKey: any) {
  const normalizedEmoji = normalizeReactionEmoji(emojiKey);
  return getReactionRoleEntries(guildId).find(
    (entry: any) => entry.messageId === String(messageId) && normalizeReactionEmoji(entry.emoji) === normalizedEmoji
  ) || null;
}

function getWeeklyReportKey(date = new Date()) {
  const value = new Date(date);
  const weekday = value.getDay() || 7;
  value.setHours(0, 0, 0, 0);
  value.setDate(value.getDate() - weekday + 1);
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, '0');
  const day = String(value.getDate()).padStart(2, '0');
  return `${year}-W-${month}-${day}`;
}

function getMonthlyReportKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function isScheduledReportDue(period: any, now = new Date()) {
  if (now.getHours() !== 2) return false;

  if (period === 'monthly') {
    return now.getDate() === 1;
  }

  return (now.getDay() || 7) === 1;
}

function getMemberLabel(guild: any, memberId: any) {
  const member = guild.members.cache.get(memberId);
  if (member) {
    return `<@${memberId}> | ${member.displayName}`;
  }

  return `<@${memberId}>`;
}

function getChannelLabel(guild: any, channelId: any) {
  const channel = guild.channels.cache.get(channelId);
  return channel ? `<#${channelId}>` : `#${channelId}`;
}

function buildRankedLines(entries: any, formatter: any, limit = 5) {
  return entries.slice(0, limit).map((entry: any, index: any) => `${medal(index)} ${formatter(entry)}`);
}

function buildServerStatsReportEmbed(guild: any, period = 'weekly') {
  const guildStorage = getGuildStorage(guild.id);
  const settings = resolveGuildSettings(guild.id);
  const analytics = guildStorage.getPeriodAnalytics(period === 'monthly' ? 30 : 7);
  const memberEntries = Object.entries(analytics.members || {}) as Array<[string, any]>;

  const topMessages = buildRankedLines(
    memberEntries
      .map(([memberId, stats]) => ({ memberId, value: stats.messages || 0 }))
      .filter(item => item.value > 0)
      .sort((left, right) => right.value - left.value),
    (item: any) => `${getMemberLabel(guild, item.memberId)} - ${item.value} сообщений`
  );

  const topVoice = buildRankedLines(
    memberEntries
      .map(([memberId, stats]) => ({ memberId, value: stats.voiceMinutes || 0 }))
      .filter(item => item.value > 0)
      .sort((left, right) => right.value - left.value),
    (item: any) => `${getMemberLabel(guild, item.memberId)} - ${formatMinutesLong(item.value)}`
  );

  const topReactions = buildRankedLines(
    memberEntries
      .map(([memberId, stats]) => ({ memberId, value: stats.reactions || 0 }))
      .filter(item => item.value > 0)
      .sort((left, right) => right.value - left.value),
    (item: any) => `${getMemberLabel(guild, item.memberId)} - ${item.value} реакций`
  );

  const topChannels = buildRankedLines(
    (Object.entries(analytics.channels || {}) as Array<[string, any]>)
      .map(([channelId, value]) => ({ channelId, value }))
      .filter(item => item.value > 0)
      .sort((left, right) => right.value - left.value),
    (item: any) => `${getChannelLabel(guild, item.channelId)} - ${item.value} сообщений`
  );

  const topVoiceChannels = buildRankedLines(
    (Object.entries(analytics.voiceChannels || {}) as Array<[string, any]>)
      .map(([channelId, value]) => ({ channelId, value }))
      .filter(item => item.value > 0)
      .sort((left, right) => right.value - left.value),
    (item: any) => `${getChannelLabel(guild, item.channelId)} - ${formatMinutesLong(item.value)}`
  );

  return applyCardStyle(new EmbedBuilder()
    .setColor(period === 'monthly' ? 0xf59e0b : 0x2563eb)
    .setTitle(`📊 ${formatPeriodLabel(period)}`)
    .setDescription(formatPeriodRangeLabel(analytics))
    .setThumbnail(client.user?.displayAvatarURL?.() || null)
    .setImage(settings.visuals.familyBanner || null)
    .addFields(
      {
        name: '💬 Топ по сообщениям',
        value: topMessages.length ? topMessages.join('\n').slice(0, 1024) : 'Нет данных за период.'
      },
      {
        name: '🎤 Топ по голосовой активности',
        value: topVoice.length ? topVoice.join('\n').slice(0, 1024) : 'Нет данных за период.'
      },
      {
        name: '✨ Топ по реакциям',
        value: topReactions.length ? topReactions.join('\n').slice(0, 1024) : 'Нет данных за период.'
      },
      {
        name: '📌 Самые активные каналы',
        value: topChannels.length ? topChannels.join('\n').slice(0, 1024) : 'Нет данных за период.'
      },
      {
        name: '🔊 Топ по голосовым каналам',
        value: topVoiceChannels.length ? topVoiceChannels.join('\n').slice(0, 1024) : 'Нет данных за период.'
      },
      {
        name: '👋 Участники',
        value: [`Новые участники: **${analytics.joins}**`, `Ушедшие участники: **${analytics.leaves}**`].join('\n'),
        inline: true
      },
      {
        name: '📈 Общая статистика',
        value: [
          `Всего сообщений: **${analytics.messagesTotal}**`,
          `Время в войсе: **${formatMinutesLong(analytics.voiceMinutesTotal)}**`,
          `Всего реакций: **${analytics.reactionsTotal}**`
        ].join('\n'),
        inline: true
      }
    )
    .setFooter({ text: `KLAIZ - ${period === 'monthly' ? 'Monthly Stats' : 'Weekly Stats'}` })
    .setTimestamp(), settings.visuals.cards?.reports?.discord);
}

function normalizeMemberQuery(value: any) {
  return String(value || '').trim().toLowerCase();
}

async function resolveMemberQuery(guild: any, query: any, fallbackUserId = '') {
  const rawQuery = String(query || '').trim();
  if (!rawQuery) {
    return fallbackUserId ? fetchMemberFast(guild, fallbackUserId) : null;
  }

  const mentionMatch = rawQuery.match(/^<@!?(\d+)>$/);
  const directId = mentionMatch?.[1] || (/^\d{5,25}$/.test(rawQuery) ? rawQuery : '');
  if (directId) {
    return fetchMemberFast(guild, directId);
  }

  const lookup = normalizeMemberQuery(rawQuery);
  const findIn = (members: any) =>
    members.find((member: any) => normalizeMemberQuery(member.displayName) === lookup) ||
    members.find((member: any) => normalizeMemberQuery(member.user.username) === lookup) ||
    members.find((member: any) => normalizeMemberQuery(member.displayName).includes(lookup)) ||
    members.find((member: any) => normalizeMemberQuery(member.user.username).includes(lookup)) ||
    null;

  const cachedMembers = Array.from(guild.members.cache.values()).filter((member: any) => !member.user?.bot);
  const cachedMatch = findIn(cachedMembers);
  if (cachedMatch) return cachedMatch;

  await guild.members.fetch().catch(() => {});
  const fetchedMembers = Array.from(guild.members.cache.values()).filter((member: any) => !member.user?.bot);
  return findIn(fetchedMembers);
}

function getVisibleDiscordRoles(member: any, guild: any) {
  const roleCache = member?.roles?.cache;
  const roles = roleCache?.values
    ? Array.from(roleCache.values()) as any[]
    : [];
  return roles
    .filter((role: any) => role?.id && role.id !== guild.id && role.name !== '@everyone')
    .sort((left: any, right: any) => (Number(right.position) || 0) - (Number(left.position) || 0));
}

async function buildAiAdvisorEmbed(guild: any, member: any) {
  const freshMember = await guild.members.fetch(member.id).catch(() => member);
  const memberForAnalysis = freshMember || member;
  const guildStorage = getGuildStorage(guild.id);
  const memberData = guildStorage.ensureMemberRecord(memberForAnalysis.id);
  const rankInfo = getRankService(guild.id).describeMember(memberForAnalysis);
  const discordRoles = getVisibleDiscordRoles(memberForAnalysis, guild);
  const currentRoleName = rankInfo.currentRole?.name || discordRoles[0]?.name || copy.profile.noRoles;
  const analysis = await aiService.analyzeMember({
    displayName: memberForAnalysis.displayName,
    currentRoleName,
    autoTargetRoleName: rankInfo.autoTargetRole?.name || '',
    allRoleNames: discordRoles.map((role: any) => role.name),
    activityScore: guildStorage.getActivityScore(memberForAnalysis.id),
    points: guildStorage.getPointsScore(memberForAnalysis.id),
    warns: memberData.warns || 0,
    commends: memberData.commends || 0,
    messageCount: memberData.messageCount || 0,
    voiceMinutes: getLiveVoiceMinutes(memberForAnalysis),
    lastSeenAt: memberData.lastSeenAt || 0
  });

  return new EmbedBuilder()
    .setColor(0x7c3aed)
    .setTitle(copy.ai.advisorTitle(memberForAnalysis.displayName))
    .setDescription(analysis.slice(0, 3900))
    .setFooter({ text: copy.ai.advisorFooter })
    .setTimestamp();
}

function getGuildRecord(guild: any) {
  return database.ensureGuild(guild.id, {
    guildName: guild.name,
    ownerId: guild.ownerId || ''
  });
}


function getCommandModule(commandName: any) {
  switch (commandName) {
    case 'family':
    case 'profile':
      return 'family';
    case 'apply':
    case 'applypanel':
    case 'applications':
    case 'close':
      return 'applications';
    case 'warn':
    case 'commend':
    case 'purge':
    case 'purgeuser':
    case 'clearallchannel':
    case 'kickroless':
    case 'mute':
    case 'unmute':
    case 'lockchannel':
    case 'unlockchannel':
    case 'slowmode':
    case 'warnhistory':
    case 'clearwarns':
      return 'moderation';
    case 'blacklistadd':
    case 'blacklistremove':
    case 'blacklistlist':
    case 'banlist':
    case 'unbanid':
    case 'security':
      return 'security';
    case 'leaderboard':
    case 'music':
      return 'music';
    case 'voiceactivity':
    case 'activityreport':
    case 'serverreport':
    case 'reportschedule':
      return 'analytics';
    case 'ai':
    case 'aiadvisor':
    case 'aimember':
    case 'aidaily':
    case 'aistaff':
    case 'aiannounce':
    case 'law':
      return 'ai';
    case 'welcome':
    case 'autorole':
    case 'reactionrole':
    case 'verification':
    case 'rolemenu':
      return 'welcome';
    case 'automod':
      return 'automod';
    case 'customcommand':
      return 'customCommands';
    default:
      return null;
  }
}

function isModuleEnabled(guildId: any, moduleName: any) {
  return guildRuntime.isModuleEnabled(guildId, moduleName);
}

function getHelpCatalog(interaction: any) {
  const guildId = interaction.guild.id;
  const userId = interaction.user.id;
  const regularFree = [
    { name: 'music', description: 'Поиск песни по названию и музыка в голосовом канале' },
    { name: 'family', description: copy.commands.familyDescription },
    { name: 'apply', description: copy.commands.applyDescription },
    { name: 'applications', description: copy.commands.applicationsDescription },
    { name: 'profile', description: copy.commands.profileDescription },
    { name: 'law', description: 'Разобрать ситуацию по законодательной базе Majestic RP' },
    { name: 'ticket', description: 'Создать или управлять обращением в поддержку' },
    { name: 'afk', description: 'Подать или проверить заявку на АФК-отпуск' },
    { name: 'capabilities', description: 'Показать полное описание возможностей бота' },
    { name: 'help', description: copy.commands.helpDescription }
  ];

  const adminFree = [
    { name: 'workqueue', description: 'Очередь зависших обращений и однократные напоминания' },
    { name: 'settings', description: 'Каналы, роли, модули, проверка прав и откат изменений' },
    { name: 'applypanel', description: copy.commands.applyPanelDescription },
    { name: 'setrole', description: copy.commands.setRoleDescription },
    { name: 'setpanelroles', description: 'Задать роли, которые показываются в панели состава' },
    { name: 'setchannel', description: copy.commands.setChannelDescription },
    { name: 'setfamilytitle', description: copy.commands.setFamilyTitleDescription },
    { name: 'welcome', description: copy.commands.welcomeDescription },
    { name: 'autorole', description: copy.commands.autoroleDescription },
    { name: 'setmode', description: copy.commands.setModeDescription },
    { name: 'setmodule', description: copy.commands.setModuleDescription },
    { name: 'setart', description: copy.commands.setArtDescription },
    { name: 'setup', description: copy.commands.setupDescription },
    { name: 'adminpanel', description: copy.commands.adminPanelDescription },
    { name: 'announce', description: 'Отправить семейное объявление в Telegram' },
    { name: 'event', description: 'Отправить семейное событие в Telegram' },
    { name: 'serverbackup', description: 'Создать или восстановить backup структуры Discord-сервера' },
    { name: 'close', description: 'Закрыть текущий ticket' },
    { name: 'warn', description: copy.commands.warnDescription },
    { name: 'commend', description: copy.commands.commendDescription },
    { name: 'purge', description: copy.commands.purgeDescription },
    { name: 'mute', description: copy.commands.muteDescription },
    { name: 'unmute', description: copy.commands.unmuteDescription },
    { name: 'lockchannel', description: copy.commands.lockChannelDescription },
    { name: 'unlockchannel', description: copy.commands.unlockChannelDescription },
    { name: 'security', description: 'Экстренная защита сервера' },
    { name: 'slowmode', description: copy.commands.slowmodeDescription },
    { name: 'warnhistory', description: copy.commands.warnHistoryDescription },
    { name: 'serverreport', description: copy.commands.serverReportDescription },
    { name: 'automod', description: copy.commands.automodDescription },
    { name: 'debugconfig', description: copy.commands.debugConfigDescription }
  ];

  const regularPremium = [
    { name: 'leaderboard', description: copy.commands.leaderboardDescription },
    { name: 'voiceactivity', description: copy.commands.voiceActivityDescription },
    { name: 'ai', description: copy.commands.aiDescription }
  ];

  const adminPremium = [
    { name: 'activityreport', description: copy.commands.activityReportDescription },
    { name: 'aiadvisor', description: copy.commands.aiAdvisorDescription },
    { name: 'aimember', description: 'AI-анализ участника по активности, баллам и рискам' },
    { name: 'aidaily', description: 'AI-итоги дня по активности и рискам' },
    { name: 'aistaff', description: 'AI-вопрос для старшего состава' },
    { name: 'aiannounce', description: 'AI-шаблон объявления или события' },
    { name: 'blacklistadd', description: copy.commands.blacklistAddDescription },
    { name: 'blacklistremove', description: copy.commands.blacklistRemoveDescription },
    { name: 'blacklistlist', description: copy.commands.blacklistListDescription },
    { name: 'banlist', description: copy.commands.banListDescription },
    { name: 'unbanid', description: copy.commands.unbanIdDescription },
    { name: 'testaccept', description: copy.commands.testAcceptDescription },
    { name: 'purgeuser', description: copy.commands.purgeUserDescription },
    { name: 'clearallchannel', description: copy.commands.clearAllChannelDescription },
    { name: 'kickroless', description: copy.commands.kickRolessDescription },
    { name: 'clearwarns', description: copy.commands.clearWarnsDescription },
    { name: 'reactionrole', description: copy.commands.reactionRoleDescription },
    { name: 'reportschedule', description: copy.commands.reportScheduleDescription }
  ];

  if (isOwner(userId)) {
    adminFree.push({ name: 'subscription', description: copy.commands.subscriptionDescription });
  }

  const premium = isPremiumGuild(guildId);
  const availableRegularBase = premium ? [...regularFree, ...regularPremium] : regularFree;
  const availableRegular = availableRegularBase.filter(command => canUseCommandInContext(command.name, interaction));
  const availableAdminBase = premium ? [...adminFree, ...adminPremium] : adminFree;
  const availableAdmin = availableAdminBase.filter(command => canUseCommandInContext(command.name, interaction));
  const lockedPremiumRegular = premium ? [] : regularPremium.filter(command => isModuleEnabled(guildId, getCommandModule(command.name)));
  const lockedPremiumAdmin = premium ? [] : adminPremium.filter(command => isModuleEnabled(guildId, getCommandModule(command.name)));

  return {
    plan: getGuildPlan(guildId),
    regularCommands: availableRegular,
    adminCommands: availableAdmin,
    premiumRegularCommands: lockedPremiumRegular,
    premiumAdminCommands: lockedPremiumAdmin
  };
}

function canUseCommandInContext(commandName: any, interaction: any) {
  if (!isModuleEnabled(interaction.guild.id, getCommandModule(commandName))) {
    return false;
  }

  switch (commandName) {
    case 'applypanel':
      return canApplications(interaction.member);
    case 'setup':
    case 'adminpanel':
    case 'setrole':
    case 'setchannel':
    case 'setfamilytitle':
    case 'welcome':
    case 'autorole':
    case 'reactionrole':
    case 'setmode':
    case 'setmodule':
    case 'setart':
    case 'debugconfig':
    case 'aiadvisor':
    case 'aimember':
    case 'aidaily':
    case 'aistaff':
    case 'aiannounce':
    case 'testaccept':
    case 'automod':
      return canDebugConfig(interaction);
    case 'announce':
    case 'event':
      return canSendDiscordAnnouncement(
        interaction.member,
        interaction.memberPermissions,
        config.discordAnnouncerRoleIds
      );
    case 'close':
      return canApplications(interaction.member);
    case 'warn':
    case 'commend':
      return canDiscipline(interaction.member);
    case 'warnhistory':
    case 'clearwarns':
      return canDiscipline(interaction.member) || canModerate(interaction.member);
    case 'purge':
    case 'purgeuser':
    case 'clearallchannel':
    case 'mute':
    case 'unmute':
    case 'lockchannel':
    case 'unlockchannel':
    case 'slowmode':
    case 'kickroless':
      return canModerate(interaction.member);
    case 'blacklistadd':
    case 'blacklistremove':
    case 'blacklistlist':
    case 'banlist':
    case 'unbanid':
    case 'security':
      return canUseSecurity(interaction.member);
    case 'subscription':
      return isOwner(interaction.user.id);
    case 'serverreport':
    case 'activityreport':
    case 'reportschedule':
      return canDebugConfig(interaction);
    default:
      return true;
  }
}

function buildAiCommandsOverview(interaction: any) {
  return buildAiCommandsOverviewHelper({
    catalog: getHelpCatalog(interaction),
    isPremium: isPremiumGuild(interaction.guild.id),
    userId: interaction.user.id,
    copy
  });
}

function canBypassAutomod(member: any) {
  return Boolean(member?.user?.bot);
}

function canApplications(member: any) {
  return canApplicationsHelper(accessApi, member);
}

function canDiscipline(member: any) {
  return canDisciplineHelper(accessApi, member);
}

function canManageRanks(member: any) {
  return canManageRanksHelper(accessApi, member);
}

function canModerate(member: any) {
  return canModerateHelper(accessApi, member);
}

function canManageNicknames(member: any) {
  return canManageNicknamesHelper(accessApi, member);
}

function canDebugConfig(interaction: any) {
  return canDebugConfigHelper(interaction);
}

function canUseSecurity(member: any) {
  return canUseSecurityHelper(accessApi, member);
}

function canBypassLeakGuard(member: any) {
  return canBypassLeakGuardHelper(accessApi, member);
}

function canBypassScamGuard(member: any) {
  if (!SCAM_GUARD.enabled) return true;
  if (!member) return false;
  if (member.id && member.guild?.ownerId === member.id) return true;
  if (member.permissions?.has?.(PermissionFlagsBits.Administrator)) return true;
  return Boolean(SCAM_GUARD.allowedRoles.length && member.roles?.cache?.some((role: any) => SCAM_GUARD.allowedRoles.includes(role.id)));
}

function canBypassChannelGuard(member: any) {
  return canBypassChannelGuardHelper(accessApi, member);
}

async function fetchTextChannel(guild: any, id: any) {
  return fetchTextChannelHelper(guild, id);
}

function resolveTargetTextChannel(interaction: any) {
  return resolveTargetTextChannelHelper(interaction, copy.commands.channelOptionName);
}

function canManageTargetChannel(member: any, channel: any, permission: bigint) {
  return canManageTargetChannelHelper(accessApi, member, channel, permission);
}

function formatModerationTimestamp(timestamp: any) {
  return formatModerationTimestampHelper(timestamp);
}

async function deleteMessagesFast(messages: any) {
  if (!messages.length) return 0;

  const now = Date.now();
  const fresh = messages.filter((message: any) => now - message.createdTimestamp < 14 * 24 * 60 * 60 * 1000);
  const stale = messages.filter((message: any) => now - message.createdTimestamp >= 14 * 24 * 60 * 60 * 1000);
  let deleted = 0;

  for (let index = 0; index < fresh.length; index += 100) {
    const batch = fresh.slice(index, index + 100);
    if (!batch.length) continue;
    const result = await batch[0].channel.bulkDelete(batch.map((message: any) => message.id), true).catch(() => null);
    if (result?.size) {
      deleted += result.size;
      continue;
    }

    for (const message of batch) {
      const ok = await message.delete().then(() => true).catch(() => false);
      if (ok) {
        deleted += 1;
      }
    }
  }

  for (const message of stale) {
    const ok = await message.delete().then(() => true).catch(() => false);
    if (ok) {
      deleted += 1;
    }
  }

  return deleted;
}

async function fetchRecentDeletableMessages(channel: any, count: any) {
  const collected = [];
  let before;

  while (collected.length < count) {
    const batch: any = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || !batch.size) break;

    for (const message of batch.values()) {
      if (message.pinned) continue;
      if (message.deletable === false) continue;
      collected.push(message);
      if (collected.length >= count) {
        break;
      }
    }

    before = batch.last()?.id;
  }

  return collected;
}

async function fetchAllDeletableMessages(channel: any, { includePinned = true } = {}) {
  const collected = [];
  let skippedSystem = 0;
  let skippedBlocked = 0;
  let before;

  while (true) {
    const batch: any = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || !batch.size) break;

    for (const message of batch.values()) {
      if (!includePinned && message.pinned) continue;
      if (message.deletable === false) {
        if (message.system || message.type !== 0) {
          skippedSystem += 1;
        } else {
          skippedBlocked += 1;
        }
        continue;
      }
      collected.push(message);
    }

    before = batch.last()?.id;
  }

  return { messages: collected, skippedSystem, skippedBlocked };
}

function messageBelongsToUser(message: any, userId: any) {
  if (message.author?.id === userId) {
    return true;
  }

  if (message.interactionMetadata?.user?.id === userId) {
    return true;
  }

  if (message.interaction?.user?.id === userId) {
    return true;
  }

  if (message.mentions?.users?.has?.(userId) && message.type !== 0) {
    return true;
  }

  return false;
}

async function fetchMessagesForUser(channel: any, userId: any, count: any) {
  const collected = [];
  let matched = 0;
  let blocked = 0;
  let system = 0;
  let before;

  while (collected.length < count) {
    const batch: any = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || !batch.size) break;

    for (const message of batch.values()) {
      if (!messageBelongsToUser(message, userId)) continue;

      matched += 1;

      if (message.pinned) continue;

      if (message.deletable === false) {
        if (message.system || message.type !== 0) {
          system += 1;
        } else {
          blocked += 1;
        }
        continue;
      }

      collected.push(message);
      if (collected.length >= count) {
        break;
      }
    }

    before = batch.last()?.id;
  }

  return { messages: collected, matched, blocked, system };
}

async function clearChannelByMessages(channel: any) {
  const { messages, skippedSystem, skippedBlocked } = await fetchAllDeletableMessages(channel);
  const deleted = await deleteMessagesFast(messages);

  return {
    deleted,
    requested: messages.length,
    skippedSystem,
    skippedBlocked
  };
}

function remapConfiguredChannelIds(guildId: any, oldChannelId: any, newChannelId: any) {
  const settings = resolveGuildSettings(guildId);
  const channelPatch: Record<string, any> = {};

  for (const [key, value] of Object.entries(settings.channels || {})) {
    if (value === oldChannelId) {
      channelPatch[key] = newChannelId;
    }
  }

  if (Object.keys(channelPatch).length) {
    database.updateGuildSettings(guildId, { channels: channelPatch });
  }

  return channelPatch;
}

async function fetchMemberFast(guild: any, userId: any) {
  return guild.members.cache.get(userId) || guild.members.fetch(userId).catch(() => null);
}

function getApplicationsService(guildId: any) {
  const settings = resolveGuildSettings(guildId);

  return createApplicationsService({
    storage: getGuildStorage(guildId),
    fetchTextChannel,
    applicationsChannelId: settings.channels.applications,
    applicationDefaultRole: settings.applicationDefaultRole,
    logChannelId: settings.channels.logs,
    applicationsBanner: settings.visuals.applicationsBanner,
    familyTitle: settings.familyTitle,
    familyRoles: settings.roles,
    applicationAccessRoleIds: settings.access.applications,
    client,
    embeds: createStyledEmbeds(embeds, () => resolveGuildSettings(guildId).visuals),
    sendAcceptLog,
    getCardStyle: () => resolveGuildSettings(guildId).visuals.cards?.applications?.discord || {},
    sendAcceptanceDm,
    sendRejectionDm,
    telegramNotifications,
    ticketService,
    ticketDeleteDelayMs: config.applicationTicketDeleteDelaySeconds * 1000
  });
}

async function refreshMember(member: any) {
  if (typeof member.fetch !== 'function') return member;
  return member.fetch().catch(() => member);
}

function buildProfilePayload(member: any, allowRankButtons: any, content = '') {
  const styled = createStyledEmbeds(embeds, () => resolveGuildSettings(member.guild.id).visuals);
  const guildStorage = getGuildStorage(member.guild.id);
  const rankService = getRankService(member.guild.id);
  const memberData = { ...guildStorage.ensureMemberRecord(member.id), voiceMinutes: getLiveVoiceMinutes(member) };
  const weeklyStats = guildStorage.getPeriodAnalytics(7).members?.[member.id] || {};
  const rankInfo = {
    ...rankService.describeMember(member),
    autoEnabled: isPremiumGuild(member.guild.id) && AUTO_RANKS.enabled
  };
  const payload: any = {
    embeds: [
      styled.buildProfileEmbed(member, {
        activityScore: guildStorage.getActivityScore,
        memberData,
        familyRoleIds: getRoleIds(member.guild.id),
        rankInfo,
        weeklyStats
      })
    ],
    components: allowRankButtons
      ? embeds.buildRankButtons({
          userId: member.id,
          canPromote: rankInfo.canPromote,
          canDemote: rankInfo.canDemote,
          canWarn: true,
          canAddPoints: true
        })
      : []
  };

  if (content) {
    payload.content = content;
  }

  return payload;
}

function formatRankResult(userId: any, result: any) {
  switch (result.code) {
    case 'promoted':
      return copy.ranks.promoted(userId, result.fromRole.name, result.toRole.name);
    case 'demoted':
      return copy.ranks.demoted(userId, result.fromRole.name, result.toRole.name);
    case 'auto_applied':
      return copy.ranks.autoApplied(userId, result.fromRole.name, result.toRole.name, result.score);
    case 'top_rank':
      return copy.ranks.topRank(result.currentRole.name);
    case 'bottom_rank':
      return copy.ranks.bottomRank(result.currentRole.name);
    case 'manual_only':
      return copy.ranks.manualOnly(result.currentRole.name);
    case 'already_synced':
      return copy.ranks.alreadySynced(result.currentRole.name, result.score);
    case 'auto_keep_current':
      return typeof copy.ranks.autoKeepCurrent === 'function'
        ? copy.ranks.autoKeepCurrent(result.currentRole.name, result.score)
        : `Авто-ранг сохранил текущую роль ${result.currentRole.name}. Понижение вниз автоматически не применяется (${result.score} очк.).`;
    case 'auto_disabled':
      return copy.ranks.autoDisabled;
    case 'auto_unavailable':
      return copy.ranks.autoUnavailable;
    case 'no_family_role':
    default:
      return copy.ranks.noFamilyRole;
  }
}

async function enforceBlacklist(member: any) {
  const guildStorage = getGuildStorage(member.guild.id);
  const entry = guildStorage.getBlacklistEntry(member.id);
  if (!entry) return false;

  const reason = copy.security.blacklistBanReason(entry.reason);
  await sendBlacklistDm(member.user, member.guild, entry.reason).catch(() => {});
  const banned = await member.ban({ reason }).then(() => true).catch(() => false);
  if (banned) {
    await sendSecurityLog(member.guild, copy.security.blacklistAdded(member.id, entry.reason));
    return true;
  }

  const kicked = await member.kick(reason).then(() => true).catch(() => false);
  if (kicked) {
    await sendSecurityLog(member.guild, copy.security.blacklistAdded(member.id, entry.reason));
  }
  return kicked;
}

function buildMaintenanceEmbed({ title, description, color, fieldName, lines }: any) {
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
      .setFooter({ text: 'KLAIZ - Maintenance' })
    .setTimestamp();

  if (lines?.length) {
    embed.addFields({
      name: fieldName,
      value: lines.join('\n').slice(0, 1024)
    });
  }

  return embed;
}

function isServerBooster(member: any) {
  return Boolean(member?.premiumSince || member?.premiumSinceTimestamp);
}


async function runRolelessCleanupDetailed(guildId: any, reason = 'interval', options: any = {}) {
  const { force = false } = options;
  if (!isPremiumGuild(guildId)) return;

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  const record = database.getGuild(guildId);
  const lastRunAt = record.maintenance?.lastRolelessCleanupAt ? Date.parse(record.maintenance.lastRolelessCleanupAt) : 0;
  if (!force && lastRunAt && Date.now() - lastRunAt < ROLELESS_CLEANUP_INTERVAL_MS) {
    return { skipped: true, kicked: [], failed: [] };
  }

  await guild.members.fetch().catch(() => {});

  const kicked = [];
  const failed = [];
  const botMember = guild.members.me || (client.user ? guild.members.cache.get(client.user.id) : null);

  for (const member of guild.members.cache.values()) {
    if (member.user?.bot) continue;
    if (member.id === guild.ownerId) continue;
    if (hasPermission(member, PermissionFlagsBits.Administrator)) continue;
    if (isServerBooster(member)) continue;

    const nonEveryoneRoles = member.roles.cache.filter((role: any) => role.id !== guild.id);
    if (nonEveryoneRoles.size > 0) continue;
    if (!force && isWithinRolelessGrace(member.joinedTimestamp)) continue;

    const blockedReason = explainKickFailure({ id: member.id, guild: { ownerId: guild.ownerId }, permissions: member.permissions, roles: member.roles, kickable: member.kickable }, botMember ? { id: botMember.id, permissions: botMember.permissions, roles: botMember.roles } : null);
    if (blockedReason) {
      failed.push(`${member.user.username} (\`${member.id}\`) - ${blockedReason}`);
      continue;
    }

    try {
      await member.kick('Еженедельная очистка участников без ролей');
      kicked.push(member.user.username);
    } catch (error: any) {
      const fallbackReason = error?.code === 50013
        ? 'у бота не хватает прав Discord для кика'
        : (error?.message || 'неизвестная ошибка кика');
      failed.push(`${member.user.username} (\`${member.id}\`) - ${fallbackReason}`);
    }
  }

  database.updateGuildMaintenance(guildId, { lastRolelessCleanupAt: new Date().toISOString() });

  const { channels } = resolveGuildSettings(guildId);
  const logChannel = await fetchTextChannel(guild, channels.logs);
  await logChannel?.send({
    embeds: [
      buildMaintenanceEmbed({
        title: 'Еженедельная очистка без ролей',
        description: [`Режим: ${reason}`, `Кикнуто: ${kicked.length}`, `Ошибок: ${failed.length}`].join('\n'),
        color: 0xe11d48,
        fieldName: 'Отчёт',
        lines: [...kicked.slice(0, 15), ...failed.slice(0, 10)].length ? [...kicked.slice(0, 15), ...failed.slice(0, 10)] : ['Никого не пришлось кикать.']
      })
    ]
  }).catch(() => {});
  return { skipped: false, kicked, failed };
}

async function runAfkWarnings(guildId: any) {
  if (!isPremiumGuild(guildId)) return;

  const guild = client.guilds.cache.get(guildId);
  if (!guild) return;

  await guild.members.fetch().catch(() => {});
  const guildStorage = getGuildStorage(guildId);
  const warned = [];

  for (const member of guild.members.cache.values()) {
    if (member.user?.bot || !hasFamilyRole(member) || member.voice?.channelId || isActivityExempt(guildId, member.id)) continue;

    const memberData = guildStorage.ensureMemberRecord(member.id);
    if (!isMemberInactive(memberData, member.joinedTimestamp, AFK_WARNING_THRESHOLD_MS)) {
      guildStorage.clearAfkWarningSent(member.id);
      continue;
    }

    if (memberData.afkWarningSentAt) {
      continue;
    }

    const delivered = await sendAfkWarningDm(member).catch(() => false);
    if (!delivered) continue;
    guildStorage.markAfkWarningSent(member.id);
    warned.push(`<@${member.id}>`);
  }

  if (!warned.length) return;

  const { channels } = resolveGuildSettings(guildId);
  const logChannel = await fetchTextChannel(guild, channels.logs);
  if (!logChannel) return;

  await logChannel.send({
    embeds: [
      buildMaintenanceEmbed({
        title: 'AFK-предупреждения',
        description: `Отправлены предупреждения за неактивность 3+ дня: ${warned.length}`,
        color: 0xf59e0b,
        fieldName: 'Участники',
        lines: warned
      })
    ]
  }).catch(() => {});
}

registerClientReadyRuntime({
  client,
  database,
  updateIntervalMs: UPDATE_INTERVAL_MS,
  autoRanks: AUTO_RANKS,
  afkWarningCheckIntervalMs: AFK_WARNING_CHECK_INTERVAL_MS,
  reportScheduleCheckIntervalMs: REPORT_SCHEDULE_CHECK_INTERVAL_MS,
  syncAutoRanks,
  syncAutoRanksAll,
  doPanelUpdate,
  doPanelUpdateAll,
  refreshLegacyBrandMessages,
  announceBuildUpdate: guild => announceBuildUpdate(guild as Guild),
  runRolelessCleanupDetailed,
  runAfkWarnings,
  runScheduledReports,
  startVoiceSession
});

let applicationRecoveryRunning = false;
async function recoverApplicationDeliveries(): Promise<void> {
  if (applicationRecoveryRunning || !client.isReady()) return;
  applicationRecoveryRunning = true;
  try {
    for (const guild of client.guilds.cache.values()) {
      await getApplicationsService(guild.id).retryPending(guild).catch((error: unknown) => {
        console.warn('Application recovery failed:', error);
      });
    }
  } finally { applicationRecoveryRunning = false; }
}
const applicationRecoveryTimer = setInterval(() => { void trackWork(recoverApplicationDeliveries); }, 60000);
applicationRecoveryTimer.unref();

async function runRecordMaintenance(): Promise<void> {
  if (!client.isReady()) return;
  await supportTicketService.reconcile().catch((error: unknown) => console.warn('Support ticket reconciliation failed:', error));
  await afkLeaveService.expireLeaves().catch((error: unknown) => console.warn('AFK leave expiry failed:', error));
}
const recordMaintenanceTimer = setInterval(() => { void trackWork(runRecordMaintenance); }, 3600000);
recordMaintenanceTimer.unref();

client.once('clientReady', () => {
  void recoverApplicationDeliveries();
  void trackWork(runRecordMaintenance);
  serverBackupService.startAutoBackups();
  familyCabinetService.startAutoSync();
  voiceRoomsService.reconcileAll().catch((error: unknown) => {
    console.error('Voice Rooms startup reconciliation failed:', error);
  });
});

function isActivityExempt(guildId: string, userId: string): boolean {
  return storage.getStore().afkRequests.some((request: import('./types').AfkRequestRecord) => {
    return request.guildId === guildId && request.userId === userId && request.status === 'approved'
      && afkDayStart(request.startDate) <= Date.now() && afkLeaveEnd(request) > Date.now();
  });
}

const adminChanges = new AdminChanges(`${DATA_FILE}.admin-changes.json`);
const actionJournal = new ActionJournal(`${DATA_FILE}.actions.json`);
configureActionJournal(actionJournal);
const dataBackups = createDataBackups(process.env.DATA_BACKUP_DIR || path.join(path.dirname(DATA_FILE), 'data-backups'), runtimeBackupSources(DATA_FILE, DATABASE_FILE, config.voiceRooms.dataFile), positive('DATA_BACKUP_RETAIN', 14));
const maintenanceFailures = new Set<string>();
aiBudget.onWarning(async () => {
  for (const guild of client.guilds.cache.values()) {
    const channel = guild.channels.cache.get(resolveGuildSettings(guild.id).channels.logs);
    if (channel?.isTextBased() && 'send' in channel) await channel.send({ content: 'Использовано не менее 80% дневного бюджета ИИ. Проверьте /health. При достижении лимита новые запросы будут остановлены.', allowedMentions: { parse: [] } });
  }
});
function runDataMaintenance(): void {
  try {
    const store = storage.getStore();
    store.applications = pruneClosedRecords(store.applications, positive('CLOSED_RECORD_RETENTION_DAYS', 180));
    store.supportTickets = pruneClosedRecords(store.supportTickets, positive('CLOSED_RECORD_RETENTION_DAYS', 180));
    storage.flush(); database.flush(); dataBackups.create(); maintenanceFailures.delete('data-backup');
  } catch { maintenanceFailures.add('data-backup'); console.error('Проверка/копирование рабочих данных не выполнено; см. /health.'); }
}
runDataMaintenance();
const dataMaintenanceTimer = setInterval(runDataMaintenance, 6 * 3600000);
dataMaintenanceTimer.unref();
for (const job of actionJournal.list().filter(job => job.status === 'interrupted')) {
  console.warn(`Interrupted action ${job.id}: guild=${job.guildId}, delivered=${Object.values(job.recipients).filter(status => status === 'delivered').length}, uncertain=${Object.values(job.recipients).filter(status => status === 'sending').length}`);
}
registerEventRuntime({
  isActivityExempt,
  client,
  aiMention: {
    enabled: config.aiEnabled && config.aiMentionEnabled,
    cooldownSeconds: config.aiMentionCooldownSeconds,
    maxChars: config.aiMentionMaxChars
  },
  aiService,
  announcementService,
  familyAnnouncementRoleId: config.applicationDefaultRole,
  database,
  leakGuard: LEAK_GUARD,
  scamGuard: SCAM_GUARD,
  channelGuard: CHANNEL_GUARD,
  copySecurity: copy.security,
  getGuildStorage,
  isPremiumGuild,
  isModuleEnabled,
  hasFamilyRole: member => Boolean(member && hasFamilyRole(member as GuildMember)),
  containsDiscordInvite,
  detectScamGift,
  canBypassLeakGuard,
  canBypassScamGuard,
  canBypassAutomod,
  handleAutomodMessage,
  handleCustomTriggerMessage,
  sendSecurityLog: (guild, content) => sendSecurityLog(guild as Guild, content),
  notifyTelegramScamBlocked,
  notifyTelegramSecurityAlert,
  startVoiceSession,
  stopVoiceSession,
  enforceBlacklist,
  sendWelcomeInvite: (member, count) => sendWelcomeInvite(member as GuildMember, count),
  notifyTelegramMemberJoined,
  applyAutorole: member => applyAutorole(member as GuildMember),
  resolveGuildSettings,
  findReactionRoleEntry,
  getReactionEmojiKey,
  canBypassChannelGuard,
  isOwnChannelDeletion: ownChannelDeletions.has,
  fetchDeletedChannelExecutor,
  restoreDeletedChannel,
  doPanelUpdate,
  handleDiscordTicketMessage: ticketService.handleDiscordTicketMessage,
  handleAfkMessage: afkLeaveService.handleMessage,
  handleVoiceRoomsVoiceStateUpdate: (oldState: any, newState: any) => voiceRoomsService.handleVoiceStateUpdate(oldState, newState)
});

let shutdownStarted = false;
let fatalExitRequested = false;
async function shutdown(signal: string): Promise<void> {
  if (shutdownStarted) return;
  shutdownStarted = true;
  const hardDeadline = setTimeout(() => process.exit(1), 25000);
  hardDeadline.unref();
  const drained = drainWork();
  clearInterval(applicationRecoveryTimer);
  clearInterval(dataMaintenanceTimer);
  const results = await Promise.allSettled([
    () => stopTelegramBot(telegramBot, signal),
    () => ticketService.stop(),
    () => serverBackupService.stopAutoBackups(),
    () => familyCabinetService.stop(),
    () => musicService.stop(),
    () => voiceRoomsService.stop()
  ].map(stop => Promise.resolve().then(stop)));
  let failed = results.some(result => result.status === 'rejected');
  if (!(await drained)) { failed = true; console.error('Shutdown drain timed out; inspect interrupted action journal.'); }
  for (const flush of [flushVoiceSessions, () => database.flush(), () => storage.flush()]) {
    try { flush(); } catch (error) { failed = true; console.error('Shutdown flush failed:', error); }
  }
  await client.destroy();
  if (healthServer?.listening) await new Promise<void>(resolve => healthServer.close(() => resolve()));
  clearTimeout(hardDeadline);
  process.exit(failed || fatalExitRequested ? 1 : 0);
}
process.once('SIGINT', () => { void shutdown('SIGINT'); });
process.once('SIGTERM', () => { void shutdown('SIGTERM'); });

process.on('beforeExit', () => {
  flushVoiceSessions();
  database.flush();
  storage.flush();
});

registerFatalHandlers(() => {
  fatalExitRequested = true;
  process.exitCode = 1;
  void shutdown('fatal').catch(error => {
    console.error('Fatal shutdown failed:', error);
    process.exit(1);
  });
});

musicService.registerEvents();
registerInteractionRuntime({
  musicService,
  adminChanges,
  client,
  handleCommand: (interaction: any) => {
    const guildId = interaction.guild?.id || interaction.guildId || GUILD_ID;
    const guildStorage = getGuildStorage(guildId);
    const applicationsService = getApplicationsService(guildId);
    const rankService = getRankService(guildId);

    return handleCommandRuntime(interaction, {
    musicService,
    adminChanges,
    APPLICATION_COOLDOWN_MS,
    AUTO_RANKS,
    aiService,
    buildAiAdvisorEmbed,
    buildGuildSettingsSnapshot,
    buildLeaderboardLines,
    buildLeaderboardSummary,
    buildPremiumActivityReportEmbed,
    buildServerStatsReportEmbed,
    buildVoiceActivityLines,
    buildVoiceActivitySummary,
    canApplications,
    canDebugConfig,
    canDiscipline,
    canManageNicknames,
    canManageRanks,
    canManageTargetChannel,
    canModerate,
    canUseSecurity,
    clearChannelByMessages,
    copy,
    createConfig,
    database,
    defaultModulesForMode,
    deleteMessagesFast,
    doPanelUpdate,
    editReplyAndAutoDelete,
    EmbedBuilderCtor: EmbedBuilder,
    embeds: createStyledEmbeds(embeds, () => resolveGuildSettings(guildId).visuals),
    ephemeral,
    enforceBlacklist,
    fetchMemberFast,
    fetchMessagesForUser,
    fetchRecentDeletableMessages,
    formatModerationTimestamp,
    getHelpCatalog,
    getGuildRecord: (guild: any) => database.getGuild(guild.id),
    guildStorage,
    isOwner,
    isAiCommandOverviewQuery,
    isPremiumGuild,
    isPremiumAutomodRule,
    isPremiumAutomodTarget,
    rankService,
    replyAndAutoDelete,
    resolveGuildSettings,
    resolveTargetTextChannel,
    remapConfiguredChannelIds,
    runRolelessCleanupDetailed,
    applicationsService,
    sendAcceptLog,
    sendBlacklistDm,
    sendRankDm,
    sendDisciplineDm,
    sendDisciplineLog,
    sendSecurityLog,
    notifyTelegramSecurityAlert,
    storage,
    summarizeConfig,
    validateConfig,
    getAutomodTargetLimits,
    buildAutomodRulePatch,
    buildAiCommandsOverview,
    buildFamilyDashboardStats,
    buildProfilePayload,
    announcementService,
    discordAnnouncerRoleIds: config.discordAnnouncerRoleIds,
    ticketService,
    lawService,
    serverBackupService,
    voiceRoomsService,
    majesticApiService,
    familyCabinetService,
    healthLines: () => [
      `Discord: ${client.isReady() ? 'подключён' : 'нет соединения'}; ping ${client.ws.ping} мс`,
      `Telegram: ${telegramHealth(telegramBot)}`,
      ...(aiService.healthLines?.() || []),
      ...webSearchHealthLines(),
      ...discordSafeRequest.healthLines(),
      ...adminChanges.healthLines(),
      ...dataBackups.healthLines(),
      ...aiBudget.healthLines(),
      `Обслуживание данных: ${maintenanceFailures.size ? 'требует внимания' : 'работает'}`,
      ...storage.healthLines(),
      `База настроек: ${database.healthStatus().writable && !database.healthStatus().hasWriteError ? 'доступна' : 'ошибка записи'}`,
      ...actionJournal.healthLines(),
      ...serverBackupService.healthLines(),
      ...musicService.healthLines(),
      ...familyCabinetService.statusLines().filter((line: string) => !line.startsWith('Файл') && !line.startsWith('Scraper'))
    ],
    previewTelegramCard: (guildId: string, category: string) => telegramNotifications.previewCard(guildId, category)
  });
  },
  applicationCooldownMs: APPLICATION_COOLDOWN_MS,
  ephemeral,
  copy,
  embeds,
  database,
  aiService,
  EmbedBuilderCtor: EmbedBuilder,
  resolveGuildSettings,
  getGuildRecord,
  getGuildStorage,
  getApplicationsService,
  getRankService,
  canDebugConfig,
  canApplications,
  canManageRanks,
  canUseSecurity,
  isPremiumGuild,
  fetchTextChannel,
  fetchMemberFast,
  refreshMember,
  sendWelcomeInvite,
  sendRankDm,
  getVerificationRoleId,
  applyVerificationRole,
  getRoleMenuEntries,
  findRoleMenu,
  saveRoleMenu,
  removeRoleMenuItem,
  getCustomCommands,
  getReactionRoleEntries,
  normalizeReactionEmoji,
  buildProfilePayload,
  buildLeaderboardLines,
  buildLeaderboardSummary,
  buildVoiceActivityLines,
  buildVoiceActivitySummary,
  buildPremiumActivityReportEmbed,
  buildAiAdvisorEmbed,
  getHelpCatalog,
  supportTicketService,
  afkLeaveService,
  reportRequestService,
  mediaShareService,
  voiceRoomsService,
  resolveMemberQuery,
  formatRankResult,
  syncAutoRanks,
  doPanelUpdate,
  sendScheduledReport
});

const healthPort = Number(process.env.PORT || 0);
const healthServer = healthPort ? createRuntimeHealthServer(() => ({
  ready: client.isReady() && !isStopping(),
  storageWritable: storage.healthStatus().writable && !storage.healthStatus().hasWriteError,
  databaseWritable: database.healthStatus().writable && !database.healthStatus().hasWriteError,
  journalWritable: actionJournal.healthStatus()
})) : null;
if (healthServer) {
  healthServer.on('error', (error) => {
    console.error('Health server failed:', error);
    process.exit(1);
  });
  healthServer.listen(healthPort, '0.0.0.0');
}

let stopStartupWatch: () => void = () => {};
function armStartupWatch(): void {
  stopStartupWatch();
  if (client.isReady() || isStopping()) return;
  stopStartupWatch = watchDiscordStartup(() => client.isReady() || discordRateLimit.blocked(), () => {
  console.error(`[discord] Startup timed out: clientReady not received within 120s; gateway status=${client.ws.status}. Check network access to Discord and privileged intents. Exiting for supervisor recovery.`);
  process.exit(1);
  });
}
client.rest.on('response', (request, response) => {
  const isGlobal = response.headers.get('x-ratelimit-global') === 'true';
  const retryAfter = response.headers.get('retry-after');
  if ([401, 403, 429].includes(response.status)) {
    const route = /^\/channels\/\d+$/.test(request.path) ? 'channel'
      : /^\/channels\/\d+\/messages(?:\/\d+)?$/.test(request.path) ? 'message'
      : /^\/webhooks\//.test(request.path) ? 'webhook'
      : /^\/guilds\/\d+\/members\//.test(request.path) ? 'member'
      : 'other';
    const retry = retryAfter ? `; retryAfterMs=${retryAfterMs(retryAfter)}` : '';
    console.warn(`[discord-rest] HTTP ${response.status}; method=${request.method}; route=${route}; global=${isGlobal}${retry}.`);
  }
  if (response.status !== 429) return;
  const isHtmlBlock = response.headers.get('content-type')?.includes('text/html');
  if (!isHtmlBlock && !isGlobal) return;
  discordRateLimit.defer(retryAfterMs(retryAfter));
  client.rest.globalRemaining = 0;
  client.rest.globalReset = Math.max(client.rest.globalReset, discordRateLimit.deadline());
  stopStartupWatch();
  void discordRateLimit.wait(isStopping).then(ready => { if (ready) armStartupWatch(); }).catch(error => {
    console.error('[discord] Restriction wait failed:', error);
    process.exit(1);
  });
});
client.once('clientReady', () => {
  stopStartupWatch();
  console.log('[discord] Gateway ready.');
});
client.on('shardReady', shardId => console.log(`[discord] Shard ${shardId} ready.`));
client.on('shardReconnecting', shardId => console.warn(`[discord] Shard ${shardId} reconnecting.`));
client.on('shardDisconnect', (event, shardId) => console.warn(`[discord] Shard ${shardId} disconnected; code=${event.code}.`));
client.on('shardError', (error, shardId) => console.error(`[discord] Shard ${shardId} error; type=${error.name}.`));
client.on('error', error => console.error(`[discord] Client error; type=${error.name}.`));
void (async () => {
  if (!(await discordRateLimit.beforeLogin(config.token, isStopping))) return;
  console.log('[discord] Preflight passed. Connecting; waiting for clientReady (timeout 120s).');
  armStartupWatch();
  await client.login(config.token);
  await startTelegramBot(telegramBot);
})().catch((error: unknown) => {
  stopStartupWatch();
  console.error('Discord login failed:', error);
  process.exit(1);
});
