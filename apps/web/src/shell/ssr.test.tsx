// @vitest-environment node
import { renderToString } from 'react-dom/server';
import { AppShell } from './AppShell';

vi.mock('next/navigation', () => ({ usePathname: () => '/inbox', useRouter: () => ({}) }));

describe('T-NAV-1: the shell renders on the server (no window)', () => {
  it('renders the nav and an empty offline region', () => {
    const html = renderToString(
      <AppShell>
        <main>content</main>
      </AppShell>,
    );
    expect(html).toContain('aria-label="Primary"');
    expect(html).toContain('Voice intake');
    expect(html).not.toContain('You&#x27;re offline');
  });
});
