const assert = require('node:assert/strict');

const { createNotificationRuntimeHelpers } = require('../dist-ts/runtime-notification-helpers');

async function main() {
  const sentPayloads = [];
  const maintenanceUpdates = [];

  const embeds = {
    buildAcceptLogEmbed: (payload) => ({ type: 'accept', payload }),
    buildAutomodActionEmbed: (payload) => ({ type: 'automod', payload }),
    buildUpdateAnnouncementEmbed: (payload) => ({ type: 'update', payload }),
    buildWelcomeEmbed: () => ({ type: 'welcome' }),
    buildWelcomeButtons: () => ['buttons']
  };

  const channel = {
    send: async (payload) => {
      sentPayloads.push(payload);
      return { id: 'message-1' };
    }
  };

  const member = {
    id: 'user-1',
    guild: {
      id: 'guild-1',
      name: 'Phoenix',
      roles: {
        cache: new Map(),
        fetch: async () => null
      }
    },
    user: {
      id: 'user-1',
      createDM: async () => ({
        send: async (payload) => {
          sentPayloads.push(payload);
          return { id: 'dm-1' };
        }
      })
    },
    roles: {
      cache: new Map(),
      add: async () => true
    },
    send: async (payload) => {
      sentPayloads.push(payload);
      return { id: 'member-dm-1' };
    }
  };

  let lastAnnouncement = '';
  const helpers = createNotificationRuntimeHelpers({
    copy: {
      applications: {
        acceptReason: 'Собес',
        acceptRank: '1'
      }
    },
    embeds,
    database: {
      getGuild: () => ({ maintenance: { lastUpdateAnnouncementId: lastAnnouncement } }),
      updateGuildMaintenance: (guildId, patch) => { lastAnnouncement = patch.lastUpdateAnnouncementId; maintenanceUpdates.push({ guildId, patch }); }
    },
    EmbedBuilderCtor: require('discord.js').EmbedBuilder,
    fetchTextChannel: async () => channel,
    isPremiumGuild: () => true,
    resolveGuildSettings: () => ({
      familyTitle: 'Phoenix',
      channels: {
        logs: 'logs-1',
        updates: 'updates-1',
        automod: 'automod-1',
        welcome: 'welcome-1',
        applications: 'applications-1',
        panel: 'panel-1',
        rules: 'rules-1',
        disciplineLogs: 'discipline-1'
      },
      visuals: {
        applicationsBanner: 'https://example.com/banner.png'
      },
      welcome: {
        enabled: true,
        dmEnabled: true,
        message: 'Добро пожаловать'
      },
      verification: {
        enabled: true,
        roleId: 'verify-1'
      },
      verificationRoleId: '',
      autoroleRoleId: 'autorole-1'
    }),
    currentBuildSignature: '1.0.16:abc1234',
    productVersionLabel: 'KLAIZ BOT 1.0 RELEASE',
    productVersionSemver: '1.0.16',
    deployBuildId: 'abc1234',
    deployCommitMessage: 'Release 1.0.16: notification helpers',
    getUpdateChangeGroups: () => ({ added: ['notification helper'], updated: [], fixed: [] }),
    getCurrentReleaseChangeGroups: () => ({ added: ['notification helper'], updated: [], fixed: [] })
  });

  assert.equal(helpers.getVerificationRoleId('guild-1'), 'verify-1');

  const accepted = await helpers.sendAcceptanceDm({
    guild: member.guild,
    member,
    moderatorUser: { id: 'mod-1' },
    reason: 'Собеседование',
    rankName: 'Лидер'
  });
  assert.equal(accepted, true);

  const rejected = await helpers.sendRejectionDm({
    guild: member.guild,
    user: member.user,
    moderatorUser: { id: 'mod-1' },
    reason: 'Не подходит'
  });
  assert.equal(rejected, true);

  await helpers.announceBuildUpdate(member.guild);
  assert.equal(maintenanceUpdates.length, 1);
  lastAnnouncement = '1.0.16:old-commit-hash';
  await helpers.announceBuildUpdate(member.guild);
  assert.equal(maintenanceUpdates.length, 1, 'a different commit must not repeat an announced version');
  for (const [version, commit] of [['1.3.0', 'Fix storage recovery'], ['99.0.0', 'Release 99.0.0']]) {
    const silent = createNotificationRuntimeHelpers({ productVersionSemver: version, deployCommitMessage: commit,
      database: { getGuild() { throw new Error('no announcement should be prepared'); } } });
    if (!commit.startsWith('Release')) {
      const log = console.log;
      const messages = [];
      console.log = (...args) => messages.push(args.join(' '));
      try { await silent.announceBuildUpdate(member.guild); } finally { console.log = log; }
      assert.deepEqual(messages, [], 'ordinary deploys skip cards silently');
    } else await silent.announceBuildUpdate(member.guild);
  }
  assert.equal(sentPayloads.length >= 2, true);

  const telegramOnlyUpdates = [];
  const telegramOnlyHelpers = createNotificationRuntimeHelpers({
    copy: {},
    embeds,
    database: {
      getGuild: () => ({ maintenance: {} }),
      updateGuildMaintenance: (guildId, patch) => telegramOnlyUpdates.push({ guildId, patch })
    },
    EmbedBuilderCtor: require('discord.js').EmbedBuilder,
    fetchTextChannel: async () => null,
    isPremiumGuild: () => true,
    resolveGuildSettings: () => ({
      familyTitle: 'KLAIZ',
      channels: {},
      visuals: {},
      welcome: { enabled: false, dmEnabled: false, message: '' },
      verification: { enabled: false, roleId: '' }
    }),
    currentBuildSignature: '1.0.57:def5678',
    productVersionLabel: 'KLAIZ BOT 1.0.57',
    productVersionSemver: '1.0.57',
    deployBuildId: 'def5678',
    deployCommitMessage: 'Release 1.0.57: capabilities update',
    getUpdateChangeGroups: () => ({ added: ['capabilities'], updated: [], fixed: [] }),
    getCurrentReleaseChangeGroups: () => ({ added: ['capabilities'], updated: [], fixed: [] }),
    telegramNotifications: {
      notifyUpdateAnnouncement: async () => true
    }
  });

  await telegramOnlyHelpers.announceBuildUpdate(member.guild);
  assert.equal(telegramOnlyUpdates.length, 1);

  const originalWarn = console.warn;
  const warningLines = [];
  console.warn = (...args) => warningLines.push(args.join(' '));
  try {
    const skippedUpdates = [];
    const skippedHelpers = createNotificationRuntimeHelpers({
      copy: {},
      embeds,
      database: {
        getGuild: () => ({ maintenance: {} }),
        updateGuildMaintenance: (guildId, patch) => skippedUpdates.push({ guildId, patch })
      },
      EmbedBuilderCtor: require('discord.js').EmbedBuilder,
      fetchTextChannel: async () => null,
      isPremiumGuild: () => true,
      resolveGuildSettings: () => ({
        familyTitle: 'KLAIZ',
        channels: {},
        visuals: {},
        welcome: { enabled: false, dmEnabled: false, message: '' },
        verification: { enabled: false, roleId: '' }
      }),
      currentBuildSignature: '1.0.58:ghi9012',
      productVersionLabel: 'KLAIZ BOT 1.0.58',
      productVersionSemver: '1.0.58',
      deployBuildId: 'ghi9012',
      deployCommitMessage: 'quiet update card skips',
      getUpdateChangeGroups: () => ({ added: [], updated: [], fixed: ['quiet skips'] }),
      getCurrentReleaseChangeGroups: () => ({ added: [], updated: [], fixed: ['quiet skips'] }),
      telegramNotifications: {
        enabled: true,
        allowsGuild: () => false,
        notifyUpdateAnnouncement: async () => {
          throw new Error('should not send to disallowed guild');
        }
      }
    });

    await skippedHelpers.announceBuildUpdate(member.guild);
    assert.equal(skippedUpdates.length, 0);
    assert.equal(warningLines.length, 0);
  } finally {
    console.warn = originalWarn;
  }

  await helpers.sendWelcomeInvite(member);
  const welcomePayload = sentPayloads.find(payload => payload.embeds?.[0]?.type === 'welcome' && payload.components);
  assert.equal(welcomePayload.content, '<@user-1>');
  assert.doesNotMatch(welcomePayload.content, /Добро пожаловать/u);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { main };
