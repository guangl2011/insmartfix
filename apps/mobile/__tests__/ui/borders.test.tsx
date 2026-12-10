import { colors, contrastRatio } from '@insmartfix/tokens';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { Button, Sheet } from '../../src/ui';
import { ThemeProvider } from '../../src/theme';

const border = (id: string) =>
  (StyleSheet.flatten(screen.getByTestId(id).props.style) as { borderColor?: string }).borderColor;

describe('control boundaries (WCAG 1.4.11)', () => {
  it.each(['light', 'dark'] as const)('%s: secondary Button uses borderInput', async (mode) => {
    await render(
      <ThemeProvider mode={mode}>
        <Button label="Decline" onPress={() => {}} testID="b" />
      </ThemeProvider>,
    );
    expect(border('b')).toBe(colors(mode).borderInput);
  });

  it('dark: the Sheet panel edge uses borderInput', async () => {
    await render(
      <ThemeProvider mode="dark">
        <Sheet visible title="t" onDismiss={() => {}} testID="s">
          <></>
        </Sheet>
      </ThemeProvider>,
    );
    expect(border('s')).toBe(colors('dark').borderInput);
    expect(
      contrastRatio(colors('dark').borderInput, colors('dark').surface2),
    ).toBeGreaterThanOrEqual(3);
  });
});
