import { describe, expect, it } from 'vitest';
import { excludePaths, newProjectId, RepoConfig } from '../src/index.js';

const excluded = (path: string, patterns?: string[]) =>
  excludePaths([path], patterns).excluded.length === 1;

describe('excludePaths', () => {
  it.each([
    '.env',
    '.env.local',
    'apps/web/.env.production',
    '.ENV',
    'certs/server.pem',
    'server.pem',
    'deploy/id.key',
    'secrets',
    'secrets/',
    'secrets/prod/db.yaml',
    './secrets/token',
    'secrets//token',
  ])('excludes %s by default', (path) => {
    expect(excluded(path)).toBe(true);
  });

  it.each([
    'src/env.ts',
    'src/environment/readme',
    'docs/secrets-rotation.md',
    'src/secrets/loader.ts',
    'src/keys.ts',
    'monkey',
  ])('keeps %s', (path) => {
    expect(excluded(path)).toBe(false);
  });

  it('adds the repo patterns to the defaults, never replacing them', () => {
    const result = excludePaths(
      ['.env', 'infra/prod.tfvars', 'src/a.ts', 'private/x', 'a/private/x'],
      ['*.tfvars', '/private/**'],
    );
    expect(result.kept).toEqual(['src/a.ts', 'a/private/x']);
    expect(result.excluded).toEqual(['.env', 'infra/prod.tfvars', 'private/x']);
  });

  it('matches ?, a middle ** and literal regex characters', () => {
    expect(excluded('logs/a1.log', ['logs/a?.log'])).toBe(true);
    expect(excluded('a/b/c/dump.sql', ['a/**/dump.sql'])).toBe(true);
    expect(excluded('a/dump.sql', ['a/**/dump.sql'])).toBe(true);
    expect(excluded('app/[id]/(x)+.ts', ['app/[id]/(x)+.ts'])).toBe(true);
    expect(excluded('app/i/x.ts', ['app/[id]/x.ts'])).toBe(false);
  });

  it('accepts optional exclude patterns in the repo config', () => {
    const base = { projectId: newProjectId(), remote: 'origin' };
    expect(RepoConfig.parse(base).exclude).toBeUndefined();
    expect(RepoConfig.parse({ ...base, exclude: ['*.tfvars'] }).exclude).toEqual(['*.tfvars']);
    expect(RepoConfig.safeParse({ ...base, exclude: [''] }).success).toBe(false);
  });
});
