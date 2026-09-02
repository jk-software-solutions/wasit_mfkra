import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('PWA service worker', () => {
  it('uses a new cache version and refreshes navigations from the network', () => {
    const source = readFileSync(resolve(process.cwd(), 'public/sw.js'), 'utf8');
    expect(source).toContain('wasit-shell-v4');
    expect(source).toContain('request.mode === "navigate"');
    expect(source).toContain('fetch(request)');
  });
});
