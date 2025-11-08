import { describe, it, expect } from 'vitest';
import { checkNpm, checkGitHubUser, checkGitHubRepo, checkGitHubWebName } from '../index.js';

describe('NPM-GitNameCheck smoke tests', () => {
  it('checkNpm returns expected shape', async () => {
    const r = await checkNpm('some-very-random-name-xyz-12345');
    expect(r).toHaveProperty('service', 'npm');
    expect(['free','taken','unknown','error']).toContain(r.status);
  });

  it('GitHub user check returns expected shape', async () => {
    const r = await checkGitHubUser('some-very-random-name-xyz-12345');
    expect(r).toHaveProperty('service', 'github:user');
  });

  it('GitHub repo & web checks return expected shape', async () => {
    const r1 = await checkGitHubRepo('some-very-random-name-xyz-12345');
    const r2 = await checkGitHubWebName('some-very-random-name-xyz-12345');
    expect(r1).toHaveProperty('service', 'github:repo');
    expect(r2).toHaveProperty('service', 'github:web');
  });
});
