const assert = require('node:assert/strict');

const { createServerBackupService } = require('../dist-ts/services/server-backups');

function buildGuild(id) {
  return {
    id,
    name: `Guild ${id}`,
    ownerId: 'owner-1',
    roles: {
      cache: new Map(),
      fetch: async () => null
    },
    channels: {
      cache: new Map(),
      fetch: async () => null
    }
  };
}

function buildService() {
  return createServerBackupService({
    client: {
      guilds: {
        cache: new Map()
      }
    },
    config: {
      enabled: true,
      intervalHours: 48,
      githubToken: 'token',
      githubOwner: 'owner',
      githubRepo: 'repo',
      githubBranch: 'main',
      githubBasePath: 'backups/server'
    }
  });
}

async function main() {
  const originalFetch = global.fetch;
  let putCalls = 0;

  global.fetch = async (url, options = {}) => {
    if (url === 'https://api.github.com/repos/owner/repo') {
      return Response.json({ private: true, visibility: 'private' });
    }
    if (options.method === 'PUT') {
      putCalls += 1;
      await new Promise(resolve => setTimeout(resolve, 5));
      return {
        ok: true,
        json: async () => ({ content: { html_url: `https://github.test/backup-${putCalls}` } }),
        text: async () => ''
      };
    }

    return {
      ok: false,
      json: async () => ({}),
      text: async () => ''
    };
  };

  try {
    const service = buildService();
    const firstGuild = buildGuild('guild-1');
    const secondGuild = buildGuild('guild-2');

    const firstBackup = service.createBackup(firstGuild, 'manual');
    const duplicateBackup = await service.createBackup(firstGuild, 'manual');

    assert.equal(duplicateBackup.ok, false);
    assert.equal(duplicateBackup.skipped, true);
    assert.match(duplicateBackup.error || '', /already running/i);

    assert.equal((await firstBackup).ok, true);

    const [left, right] = await Promise.all([
      service.createBackup(firstGuild, 'auto'),
      service.createBackup(secondGuild, 'auto')
    ]);

    assert.equal(left.ok, true);
    assert.equal(right.ok, true);
    for (const metadata of [
      () => Response.json({ private: false, visibility: 'public' }),
      () => Response.json({ private: true, visibility: 'internal' }),
      () => Response.json({ message: 'Unknown fields' }),
      () => new Response('Forbidden', { status: 403 }),
      () => { throw Error('network unavailable'); }
    ]) {
      const calls = [];
      global.fetch = async (url, options) => {
        calls.push([url, options?.method]);
        if (options?.method === 'PUT') return Response.json({});
        return metadata();
      };
      assert.equal((await buildService().createBackup(firstGuild)).ok, false);
      assert.deepEqual(calls, [['https://api.github.com/repos/owner/repo', undefined]]);
    }
    let rejectedCalls = 0;
    global.fetch = async () => { rejectedCalls++; return { ok: false, status: 401, text: async () => 'Bad credentials' }; };
    const rejected = buildService();
    const failed = await rejected.createBackup(firstGuild);
    assert.equal(failed.ok, false);
    assert.match(failed.error, /GITHUB_BACKUP_TOKEN/u);
    const count = rejectedCalls;
    await rejected.createBackup(secondGuild);
    assert.equal(rejectedCalls, count, 'rejected token must stop further requests');
    assert.match(rejected.healthLines().join('\n'), /токен отклонён/u);
  } finally {
    global.fetch = originalFetch;
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exit(1);
  });
}

module.exports = { main };
