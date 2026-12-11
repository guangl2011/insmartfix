/** The slice of Playwright's `Page` used here (keeps this tool free of a dependency of its own). */
export interface MeasurablePage {
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>;
}

/**
 * Ergonomics measurement for a rendered web page (T-ERGO-1, NFR-2): every interactive element is at
 * least 44 x 44 CSS px and every visible text run is at least 16 px. Pure measurement: the
 * thresholds are constants, not options, so a screen cannot opt out of them.
 */
export const MIN_TARGET = 44;
export const MIN_TEXT = 16;

export interface ErgoViolation {
  kind: 'target' | 'text';
  /** Element description: tag#testid "text". */
  node: string;
  detail: string;
}

export async function measureErgonomics(page: MeasurablePage): Promise<ErgoViolation[]> {
  return page.evaluate(
    ({ MIN_TARGET, MIN_TEXT }) => {
      const out: { kind: 'target' | 'text'; node: string; detail: string }[] = [];
      const describe = (el: Element) => {
        const id = el.getAttribute('data-testid');
        const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30);
        return `${el.tagName.toLowerCase()}${id ? `#${id}` : ''} "${label}"`;
      };
      const visible = (el: Element) => {
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
        const r = el.getBoundingClientRect();
        return r.width > 1 && r.height > 1;
      };

      const SELECTOR =
        'a[href], button, input:not([type=hidden]), select, textarea, summary, ' +
        '[role=button], [role=link], [role=checkbox], [role=switch], [role=radio], [role=tab], ' +
        '[tabindex]:not([tabindex="-1"])';
      for (const el of Array.from(document.querySelectorAll(SELECTOR))) {
        if (!visible(el)) continue;
        // The skip link is off-screen until focused; nothing a finger can hit.
        if (el.matches('a[href^="#"]') && el.getBoundingClientRect().bottom <= 0) continue;
        // A link that is a run of body text is exempt (WCAG 2.5.8 inline exception).
        const cs = getComputedStyle(el);
        if (el.tagName === 'A' && cs.display === 'inline') continue;
        // Scrollable regions are focusable for keyboard scrolling only; they are not targets.
        if (el.matches('[tabindex]') && !el.matches('a, button, input, select, textarea, [role]'))
          continue;
        const r = el.getBoundingClientRect();
        if (r.width < MIN_TARGET - 0.5 || r.height < MIN_TARGET - 0.5)
          out.push({
            kind: 'target',
            node: describe(el),
            detail: `${r.width.toFixed(1)} x ${r.height.toFixed(1)}`,
          });
      }

      // Typed values and placeholders are not text nodes: check the controls themselves.
      for (const el of Array.from(
        document.querySelectorAll('input:not([type=hidden]), textarea, select'),
      )) {
        if (!visible(el)) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < MIN_TEXT) out.push({ kind: 'text', node: describe(el), detail: `${size}px` });
      }

      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const seen = new Set<Element>();
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement;
        if (!el || seen.has(el) || !n.textContent?.trim()) continue;
        if (el.closest('script, style, noscript, next-route-announcer')) continue;
        seen.add(el);
        if (!visible(el)) continue;
        const size = parseFloat(getComputedStyle(el).fontSize);
        if (size < MIN_TEXT) out.push({ kind: 'text', node: describe(el), detail: `${size}px` });
      }
      return out;
    },
    { MIN_TARGET, MIN_TEXT },
  );
}
