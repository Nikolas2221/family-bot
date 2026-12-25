const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { registerEventRuntime } = require('../dist-ts/event-runtime');
const { createOwnChannelDeletions } = require('../dist-ts/services/own-channel-deletions');
const { isWithinRolelessGrace, ROLELESS_GRACE_MS } = require('../dist-ts/activity-policy');
const { createAiBudget } = require('../dist-ts/services/ai-budget');
const { createDeepSeekService } = require('../dist-ts/services/deepseek');
const { createLawService } = require('../dist-ts/services/law');

async function testChannelGuard() {
  let now = 1000;
  const deletions = createOwnChannelDeletions(() => now);
  let status = 200;
  const request = deletions.wrap(async () => new Response('{}', { status }));
  await request('https://discord.com/api/v10/channels/1', { method: 'GET' });
  await request('https://discord.com/api/v10/channels/1/messages/2', { method: 'DELETE' });
  assert.equal(deletions.has('1'), false);
  assert.equal(deletions.has('2'), false);

  const handlers = [];
  const restored = [];
  registerEventRuntime({
    client: { user: { id: 'bot' }, removeAllListeners() {}, on: (name, handler) => { if (name === 'channelDelete') handlers.push(handler); } },
    channelGuard: { enabled: true }, leakGuard: {}, scamGuard: {}, aiMention: {},
    copySecurity: { channelGuardReason: 'guard', channelRestored: name => name },
    isPremiumGuild: () => true,
    canBypassChannelGuard: () => false,
    isOwnChannelDeletion: deletions.has,
    // The audit log has no entry yet: the guard must not depend on it for the bot's own deletions.
    fetchDeletedChannelExecutor: async () => null,
    restoreDeletedChannel: async channel => { restored.push(channel.id); return {}; },
    sendSecurityLog: async () => {},
    resolveGuildSettings: () => ({ channels: {}, aiBrain: {} })
  });
  const remove = async id => { for (const handler of handlers) await handler({ id, name: id, guild: { id: 'g', members: { fetch: async () => null } } }); };

  await request('https://discord.com/api/v10/channels/10', { method: 'DELETE' });
  await remove('10');
  assert.deepEqual(restored, [], 'channel deleted by the bot stays deleted');
  await remove('11');
  assert.deepEqual(restored, ['11'], 'channel deleted by someone else is restored');
  status = 403;
  await request('https://discord.com/api/v10/channels/12', { method: 'DELETE' });
  await remove('12');
  assert.deepEqual(restored, ['11', '12'], 'a refused deletion does not disable the guard');
  now += 60_000;
  assert.equal(deletions.has('10'), false);
}

function testRolelessGrace() {
  const now = Date.parse('2026-12-25T12:00:00Z');
  assert.equal(isWithinRolelessGrace(now - 60_000, now), true);
  assert.equal(isWithinRolelessGrace(now - ROLELESS_GRACE_MS + 1, now), true);
  assert.equal(isWithinRolelessGrace(now - ROLELESS_GRACE_MS, now), false);
  assert.equal(isWithinRolelessGrace(null, now), true, 'unknown join date is not a reason to kick');
}

async function testLawBudget() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-law-budget-'));
  try {
    let calls = 0;
    const budget = createAiBudget(path.join(dir, 'usage.json'), { dailyTokens: 50_000, userRequests: 10, channelRequests: 10 });
    const fetchImpl = budget.guardedFetch(async () => {
      calls++;
      return Response.json({ choices: [{ message: { content: 'Ответ модели' } }], usage: { total_tokens: 49_900 } });
    });
    const law = createLawService(createDeepSeekService({ apiKey: 'fake', fetchImpl }));
    const question = 'Можно ли распивать алкоголь в общественном месте?';
    assert.match((await law.answer(question)).description, /Ответ модели/);
    assert.match(budget.healthLines().join(' '), /токены 49900\/50000/);
    const fallback = await law.answer(question);
    assert.equal(calls, 1, 'an exhausted budget blocks the provider request');
    assert.equal(fallback.found, true);
    assert.doesNotMatch(fallback.description, /Ответ модели/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// index.ts starts the bot on import, so its wiring is checked in the source.
function testWiring() {
  const source = fs.readFileSync(path.resolve(__dirname, '../src-ts/index.ts'), 'utf8');
  for (const factory of ['createDeepSeekService', 'createOpenRouterChatCompletion']) {
    assert.match(source.split(`= ${factory}({`)[1].split('});')[0], /fetchImpl: budgetedFetch/, factory);
  }
  assert.match(source, /!force && isWithinRolelessGrace\(member\.joinedTimestamp\)/);
  assert.match(source, /protectDiscordRequests\(ownChannelDeletions\.wrap\(/);
  assert.match(source, /isOwnChannelDeletion: ownChannelDeletions\.has/);
}

async function main() {
  await testChannelGuard();
  testRolelessGrace();
  await testLawBudget();
  testWiring();
  console.log('ALL GUARD, BUDGET AND CLEANUP TESTS PASSED');
}

if (require.main === module) main().catch(error => { console.error(error); process.exit(1); });

module.exports = { main };
