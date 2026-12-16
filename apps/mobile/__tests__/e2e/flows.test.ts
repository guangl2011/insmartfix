/**
 * Structural checks for the Maestro flows (they only RUN in the nightly emulator/simulator job):
 * every flow is tagged with TEST_PLAN IDs that exist, every runFlow target exists, and flows that
 * use Android-only commands are excluded from the iOS run.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const E2E = resolve(__dirname, '../../e2e');
const PLAN = readFileSync(resolve(__dirname, '../../../../docs/testing/TEST_PLAN.md'), 'utf8');
const flows = readdirSync(E2E).filter((f) => f.endsWith('.yaml') && f !== 'config.yaml');
const text = (f: string) => readFileSync(join(E2E, f), 'utf8');

describe('maestro flows are well formed', () => {
  it('finds the flows', () => {
    expect(flows.length).toBeGreaterThan(8);
  });

  it.each(flows)('%s has appId, name and tags', (f) => {
    const t = text(f);
    expect(t).toMatch(/^appId: ai\.insmart\.fix$/m);
    expect(t).toMatch(/^name: .+$/m);
    expect(t).toMatch(/^tags:\n( {2}- .+\n)+/m);
  });

  it.each(flows)('%s only cites test ids that exist in the test plan', (f) => {
    const tags = [...text(f).matchAll(/^ {2}- (T-[A-Z0-9]+-\d+)$/gm)].map((m) => m[1]!);
    for (const id of tags) expect(PLAN).toContain(`| ${id} |`);
  });

  it.each(flows)('%s: every runFlow target exists', (f) => {
    for (const m of text(f).matchAll(/^- runFlow: (\S+)$/gm))
      expect(existsSync(join(E2E, m[1]!))).toBe(true);
  });

  it.each(flows)('%s: Android-only commands are tagged android-only', (f) => {
    const t = text(f);
    if (/^- setAirplaneMode:/m.test(t)) expect(t).toMatch(/^ {2}- android-only$/m);
  });

  it('the iOS nightly run excludes android-only flows', () => {
    const wf = readFileSync(
      resolve(__dirname, '../../../../.github/workflows/nightly.yml'),
      'utf8',
    );
    expect(wf).toMatch(
      /maestro test "apps\/mobile\/e2e(\$\{FLOW:\+\/\$FLOW\})?" --exclude-tags android-only .*maestro-ios\.xml/,
    );
  });
});
