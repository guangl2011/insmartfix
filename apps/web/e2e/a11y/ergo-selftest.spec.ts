import { expect, test } from '@playwright/test';
import { measureErgonomics } from '../../../../tools/ergo-measure/measure';

// The measurement must be able to fail: a tool that always reports clean proves nothing (T-ERGO-1).
test('T-ERGO-1: the measurement flags a small target and small text', async ({ page }) => {
  await page.setContent(
    `<main><button style="width:30px;height:30px;font-size:16px">x</button>
     <p style="font-size:14px">small body text</p>
     <a href="/x" style="display:inline-block;width:44px;height:44px">ok</a>
     <p style="font-size:16px">fine</p>
     <input aria-label="q" style="font-size:16px;width:200px;height:44px"></main>`,
  );
  const v = await measureErgonomics(page);
  expect(v.map((x) => x.kind).sort()).toEqual(['target', 'text']);
});

test('T-ERGO-1: the measurement flags a small form control font', async ({ page }) => {
  await page.setContent(
    '<main><input aria-label="q" style="font-size:14px;width:200px;height:44px"></main>',
  );
  const v = await measureErgonomics(page);
  expect(v.map((x) => x.kind)).toEqual(['text']);
});
