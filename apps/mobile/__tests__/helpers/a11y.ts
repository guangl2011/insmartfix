/**
 * Screen-reader label audit over a rendered host tree (NFR-3, T-A11Y-2): every interactive element
 * and every image must have an accessible name, and nothing is announced as a bare role.
 */
import type { TestInstance } from 'test-renderer';

const ROLES = new Set(['button', 'link', 'radio', 'checkbox', 'switch', 'tab', 'togglebutton']);

function textOf(n: TestInstance): string {
  return n.children
    .map((c) => (typeof c === 'string' ? c : textOf(c as TestInstance)))
    .join(' ')
    .trim();
}

const describeNode = (n: TestInstance) =>
  `${n.type}${n.props.testID ? `#${n.props.testID}` : ''}${n.props.accessibilityRole ? `[${n.props.accessibilityRole}]` : ''}`;

/** Interactive elements, inputs and images without an accessible name. */
export function unnamedA11yElements(root: TestInstance): string[] {
  const out: string[] = [];
  for (const n of root.queryAll(() => true)) {
    const role = (n.props.accessibilityRole ?? n.props.role) as string | undefined;
    const label = (n.props.accessibilityLabel ?? n.props['aria-label']) as string | undefined;
    const named = !!label?.trim() || textOf(n) !== '';
    if (n.type === 'TextInput' && !label?.trim())
      out.push(`${describeNode(n)} (input without label)`);
    else if (n.type === 'Image' && !label?.trim())
      out.push(`${describeNode(n)} (image without label)`);
    else if (role && ROLES.has(role) && n.type !== 'Text' && !named)
      out.push(`${describeNode(n)} (no accessible name)`);
  }
  return out;
}
