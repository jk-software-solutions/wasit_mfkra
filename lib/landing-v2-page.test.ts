import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const landingPath = join(process.cwd(), 'public', 'marketing-v2', 'index.html');
const source = () => readFileSync(landingPath, 'utf8');

describe('approved public landing page', () => {
  it('serves the approved design to signed-out visitors', () => {
    const proxy = readFileSync(join(process.cwd(), 'proxy.ts'), 'utf8');
    const html = source();

    expect(proxy).toContain("landing.pathname = '/marketing-v2/index.html'");
    expect(html).toContain('كل شغلك العقاري.');
    expect(html).toContain('ثلاث خطوات تغيّر يومك العقاري.');
    expect(html).toContain('grid-template-columns:1.05fr .95fr');
    expect(html).toContain('href="/pwa-icon.svg"');
  });

  it('keeps the approved page navigation in source order', () => {
    const html = source();
    const tryIndex = html.indexOf('href="#try"');
    const featuresIndex = html.indexOf('href="#features"');
    const offerIndex = html.indexOf('href="#offer"');
    expect(tryIndex).toBeGreaterThan(-1);
    expect(featuresIndex).toBeGreaterThan(tryIndex);
    expect(offerIndex).toBeGreaterThan(featuresIndex);
    expect(html).toContain('id="offer"');
  });

  it('turns the approved demo into a real same-origin analysis', () => {
    const html = source();

    expect(html).toContain('<textarea id="ad">');
    expect(html).toContain("fetch('/api/public/property-extract'");
    expect(html).toContain("credentials:'omit'");
    expect(html).toContain("cache:'no-store'");
    expect(html).toContain("schema_version:'broker-property.v1'");
    expect(html).toContain('راجع البيانات قبل اعتمادها.');
    expect(html).not.toContain('معاينة تصميم فقط');
    expect(html).not.toContain('لا تتصل بمحرك التحليل');
  });

  it('sends calls to action into the real registration flow', () => {
    const html = source();

    expect((html.match(/href="\/\?register=1"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(html).not.toContain('نموذج بصري مستقل');
  });
});
