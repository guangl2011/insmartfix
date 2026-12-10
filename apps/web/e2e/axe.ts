import { createRequire } from 'node:module';
import type { Page } from '@playwright/test';

// Playwright loads specs as CommonJS (no `import.meta`); resolve from the package root it runs in.
const require = createRequire(`${process.cwd()}/package.json`);

/** axe-core on the current page: serious/critical violations (TEST_PLAN: axe in every e2e). */
export async function seriousViolations(page: Page) {
  await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
  const results = await page.evaluate(async () => {
    // @ts-expect-error axe is injected above
    return (await window.axe.run(document, { resultTypes: ['violations'] })).violations;
  });
  return (results as { id: string; impact: string | null }[]).filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
}
