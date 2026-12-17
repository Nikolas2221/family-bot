const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EmbedBuilder } = require('discord.js');
const { updateArtworkHtml } = require('../dist-ts/services/update-artwork');
const { createTelegramNotificationService } = require('../dist-ts/telegram');
const { createNotificationRuntimeHelpers } = require('../dist-ts/runtime-notification-helpers');
const { buildUpdateAnnouncementEmbed } = require('../dist-ts/embeds-source');

async function main() {
  const banner = fs.readFileSync(path.join(__dirname, '../assets/vice-city/banner.png'));
  assert.ok(banner.length > 10000);
  const html = updateArtworkHtml({ semver: '2.7.9', buildId: '<script>bad</script>', changeLines: { added: ['<img src=x onerror=bad()>'] } }, banner);
  assert.match(html, /2\.7\.9/);
  assert.doesNotMatch(html, /<script>|onerror=bad\(\)>/);
  assert.match(html, /&lt;img/);
  assert.throws(() => updateArtworkHtml({ semver: '1', buildId: 'a' }, banner), /requires release notes/);
  const attachmentEmbed = buildUpdateAnnouncementEmbed({ semver: '2', buildId: 'x', versionLabel: 'test', imageUrl: 'attachment://klaiz-update.png' });
  assert.equal(attachmentEmbed.toJSON().image.url, 'attachment://klaiz-update.png');
  const files = [];
  const photoOptions = [];
  const messages = [];
  let renders = 0;
  let custom = false;
  let fail = false;
  const telegram = createTelegramNotificationService({ adminChatId: 'admin', getCardStyle: () => custom ? { imageUrl: 'https://example.com/custom.png' } : {},
    renderUpdateArtwork: async () => { renders++; if (fail) throw Error('render unavailable'); return Buffer.from('image'); },
    sender: { sendPhoto: async (_chat, photo, extra) => { files.push(photo); photoOptions.push(extra); }, sendMessage: async (_chat, text) => messages.push(text) }, logger: { warn() {} }
  });
  const input = { guildId: 'guild', semver: '1.5.0', buildId: 'abc', versionLabel: 'KLAIZ', changeLines: { added: ['New style'] } };
  assert.equal(await telegram.notifyUpdateAnnouncement(input), true);
  assert.ok(Buffer.isBuffer(files[0].source));
  assert.equal(messages.length, 0);
  assert.equal(photoOptions[0]?.caption, undefined);
  fail = true;
  assert.equal(await telegram.notifyUpdateAnnouncement(input), true);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /New style/);
  custom = true;
  fail = false;
  const before = renders;
  assert.equal(await telegram.notifyUpdateAnnouncement(input), true);
  assert.equal(renders, before + 1);
  assert.ok(Buffer.isBuffer(files.at(-1).source), 'new artwork wins over legacy Telegram image');
  const photoCount = files.length;
  fail = true;
  await telegram.notifyUpdateAnnouncement(input);
  assert.equal(files.length, photoCount, 'render failure must not resend the legacy banner');
  const discordPayloads = [];
  let announced = false;
  let canAttach = true;
  let failRender = false;
  const helper = createNotificationRuntimeHelpers({ productVersionSemver: '1.5.0', deployCommitMessage: 'Release 1.5.0: Vice City', deployBuildId: 'abc', productVersionLabel: 'KLAIZ',
    database: { getGuild: () => ({ maintenance: {} }), updateGuildMaintenance: () => { announced = true; } },
    resolveGuildSettings: () => ({ channels: { updates: 'updates' }, visuals: {
      familyBanner: 'https://example.com/old-family.png',
      cards: { updates: { discord: { imageUrl: 'https://example.com/old-update.png', title: 'Custom title', color: '#12abcd' } } }
    } }),
    fetchTextChannel: async () => ({ permissionsFor: () => ({ has: () => canAttach }), send: async payload => { discordPayloads.push(payload); } }),
    embeds: { buildUpdateAnnouncementEmbed }, EmbedBuilderCtor: EmbedBuilder,
    getUpdateChangeGroups: () => ({ added: ['New style'], updated: [], fixed: [] }), getCurrentReleaseChangeGroups: () => ({}),
    renderUpdateArtwork: async () => { if (failRender) throw Error('Renderer failed'); return Buffer.from('image'); }
  });
  const discordGuild = { id: 'guild', client: { user: { id: 'bot' } } };
  await helper.announceBuildUpdate(discordGuild);
  assert.equal(announced, true);
  assert.ok(Buffer.isBuffer(discordPayloads[0].files[0].attachment));
  assert.equal(discordPayloads[0].embeds, undefined);
  assert.equal(discordPayloads[0].content, undefined);
  canAttach = false;
  await helper.announceBuildUpdate({ ...discordGuild, id: 'no-attachment-permission' });
  assert.equal(discordPayloads.at(-1).files, undefined);
  assert.equal(discordPayloads.at(-1).embeds[0].toJSON().image, undefined);
  assert.equal(discordPayloads.at(-1).embeds[0].toJSON().image, undefined);
  failRender = true;
  await helper.announceBuildUpdate({ ...discordGuild, id: 'renderer-failure' });
  assert.equal(discordPayloads.at(-1).files, undefined);
  assert.match(JSON.stringify(discordPayloads.at(-1).embeds[0].toJSON()), /New style/);
  console.log('PASS Vice City artwork priority, dynamic version, Discord attachment, Telegram upload and text fallback');
}
module.exports = { main };
