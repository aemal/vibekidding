import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newSession, setupAccount } from '../src/lib/v2-auth/session';
import { authorize } from '../src/lib/v2/http';
import { setAccountPaused } from '../src/lib/v2-admin/controls';
import { createProject, getJob } from '../src/lib/v2/store';
import { enqueueProjectJob } from '../src/lib/v2/jobs';
import { GET as sessionState } from '../src/app/api/v2/auth/session/route';

test('paused accounts retain read/export access but cannot start new mutations or queued jobs', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'vk-pause-'));
  const previous = { root: process.env.VIBEKIDDING_V2_DATA_DIR, mode: process.env.VIBEKIDDING_PUBLIC_MODE, admins: process.env.VIBEKIDDING_ADMIN_USERNAMES };
  process.env.VIBEKIDDING_V2_DATA_DIR = root;
  process.env.VIBEKIDDING_PUBLIC_MODE = '0';
  process.env.VIBEKIDDING_ADMIN_USERNAMES = 'owner';
  try {
    const user = await setupAccount('owner', 'fixture password');
    const token = newSession(user);
    const request = new Request('http://localhost:3230/api/v2/projects', { headers: { cookie: `vk_studio_session=${token}` } });
    const project = await createProject(user.userId, 'Paused fixture', 'No provider calls');
    setAccountPaused(user.userId, true, user.userId);
    assert.equal((await authorize(request, true)).response?.status, 423);
    assert.equal((await authorize(request)).session?.userId, user.userId);
    await assert.rejects(enqueueProjectJob(project, 'generate', 'No provider calls'), /paused/);
    assert.equal(await getJob(project.id), null);
    const state = await (await sessionState(request)).json();
    assert.equal(state.paused, true);
    assert.equal(state.canManageStudio, true);
    setAccountPaused(user.userId, false, user.userId);
    assert.equal((await authorize(request, true)).session?.userId, user.userId);
  } finally {
    for (const [key, value] of Object.entries({ VIBEKIDDING_V2_DATA_DIR: previous.root, VIBEKIDDING_PUBLIC_MODE: previous.mode, VIBEKIDDING_ADMIN_USERNAMES: previous.admins })) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  }
});
