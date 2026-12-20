// Path exclusions (PLAN §4.7): sensitive file paths never appear in a record.

/** Always applied. A repo's own patterns are added to these, so it can't switch them off. */
export const DEFAULT_EXCLUDE: readonly string[] = ['.env*', '**/*.pem', '**/*.key', 'secrets/**'];

/**
 * A subset of gitignore: `*`, `?` and `**`. A pattern without "/" matches a name at any
 * depth; one with "/" is relative to the repo root. A matched folder covers its contents.
 */
function toRegExp(pattern: string): RegExp {
  const body = pattern.replace(/^\//, '').replace(/\/(\*\*)?$/, '');
  // Judged before the trailing "/**" is dropped, so `secrets/**` stays at the root.
  const anchored = pattern.replace(/\/$/, '').includes('/');
  const source = body.replace(/\*\*\/|\*\*|\*|\?|[.+^${}()|[\]\\]/g, (token) => {
    if (token === '**/') return '(?:.*/)?';
    if (token === '**') return '.*';
    if (token === '*') return '[^/]*';
    if (token === '?') return '[^/]';
    return `\\${token}`;
  });
  // Ignores case: macOS and Windows treat `.ENV` and `.env` as the same file.
  return new RegExp(`${anchored ? '^' : '(?:^|/)'}${source}(?:/|$)`, 'i');
}

export function excludePaths(
  paths: readonly string[],
  patterns: readonly string[] = [],
): { kept: string[]; excluded: string[] } {
  const matchers = [...DEFAULT_EXCLUDE, ...patterns].map(toRegExp);
  const kept: string[] = [];
  const excluded: string[] = [];
  for (const path of paths) {
    const clean = path
      .split('/')
      .filter((part) => part !== '' && part !== '.')
      .join('/');
    (matchers.some((m) => m.test(clean)) ? excluded : kept).push(path);
  }
  return { kept, excluded };
}
