const assert = require('node:assert/strict');
const { PermissionFlagsBits: P, PermissionsBitField } = require('discord.js');
const { createAccessApi } = require('../dist-ts/access');

const {
  canApplications,
  canBypassChannelGuard,
  canBypassLeakGuard,
  canDebugConfig,
  canDiscipline,
  canManageNicknames,
  canManageRanks,
  canManageTargetChannel,
  canModerate,
  canUseSecurity,
  formatModerationTimestamp,
  resolveTargetTextChannel
} = require('../dist-ts/runtime-access-helpers');
const { canConfirmWelcome, getMemberVerificationRoleIdFromEnv } = require('../dist-ts/interaction-runtime');

async function main() {
  const permissions = createAccessApi({});
  const actor = { permissions: new PermissionsBitField() };
  const channelWith = (...flags) => ({ permissionsFor: () => new PermissionsBitField(flags) });
  const target = channelWith(P.ViewChannel, P.ManageMessages);
  assert.equal(permissions.canManageTargetChannel(actor, target, P.ManageChannels), false);
  assert.equal(permissions.canManageTargetChannel(actor, target, P.ManageRoles), false);
  assert.equal(permissions.canManageTargetChannel(actor, target, P.ManageMessages), true);
  assert.equal(permissions.canManageTargetChannel(actor, channelWith(P.ManageChannels), P.ManageChannels), false);
  assert.equal(permissions.canManageTargetChannel(actor, channelWith(P.ViewChannel, P.ManageRoles), P.ManageRoles), true);
  assert.equal(permissions.canManageTargetChannel(actor, channelWith(P.ViewChannel, P.ManageChannels), P.ManageMessages), false);
  const accessApi = {
    canApplications: () => true,
    canDiscipline: () => true,
    canManageRanks: () => false,
    canModerate: () => true,
    canManageNicknames: () => false,
    canUseSecurity: () => true,
    canBypassLeakGuard: () => false,
    canBypassChannelGuard: () => true,
    canManageTargetChannel: (_member, channel, permission) => channel?.id === 'ok' && permission === P.ManageMessages
  };

  assert.equal(canApplications(accessApi, {}), true);
  assert.equal(canDiscipline(accessApi, {}), true);
  assert.equal(canManageRanks(accessApi, {}), false);
  assert.equal(canModerate(accessApi, {}), true);
  assert.equal(canManageNicknames(accessApi, {}), false);
  assert.equal(canUseSecurity(accessApi, {}), true);
  assert.equal(canBypassLeakGuard(accessApi, {}), false);
  assert.equal(canBypassChannelGuard(accessApi, {}), true);
  assert.equal(canManageTargetChannel(accessApi, {}, { id: 'ok' }, P.ManageMessages), true);
  assert.equal(canManageTargetChannel(accessApi, {}, { id: 'bad' }, P.ManageMessages), false);

  const fakePermissions = {
    has(flag) {
      return flag === 8n || flag === 32n || flag === 268435456n;
    }
  };
  assert.equal(canDebugConfig({ memberPermissions: fakePermissions }), true);
  assert.equal(canDebugConfig({}), false);
  const startRole = { position: 1 };
  assert.equal(canConfirmWelcome({
    guild: { ownerId: 'owner' },
    member: { id: 'admin', permissions: { has: flag => flag === 8n }, roles: { highest: { position: 2 } } }
  }, startRole), true);
  assert.equal(canConfirmWelcome({
    guild: { ownerId: 'owner' },
    member: { id: 'senior', permissions: { has: () => false }, roles: { highest: { position: 99 } } }
  }, startRole), false);

  const previousApplicationRole = process.env.APPLICATION_DEFAULT_ROLE;
  process.env.APPLICATION_DEFAULT_ROLE = '1522317438228627528';
  assert.equal(getMemberVerificationRoleIdFromEnv(), '1522317438228627528');
  if (previousApplicationRole === undefined) {
    delete process.env.APPLICATION_DEFAULT_ROLE;
  } else {
    process.env.APPLICATION_DEFAULT_ROLE = previousApplicationRole;
  }

  const channel = { id: 'chan', type: 0 };
  assert.equal(
    resolveTargetTextChannel(
      {
        options: { getChannel: () => null },
        channel
      },
      'канал'
    ),
    channel
  );
  assert.equal(
    resolveTargetTextChannel(
      {
        options: { getChannel: () => ({ id: 'voice', type: 2 }) },
        channel: null
      },
      'канал'
    ),
    null
  );

  assert.match(formatModerationTimestamp(Date.now()), /\d{2}\.\d{2}\.\d{4}/u);
  assert.equal(formatModerationTimestamp('not-a-date'), 'неизвестно');
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { main };
