/** The label audit itself must catch what it claims to (otherwise a passing audit means nothing). */
import { render, screen } from '@testing-library/react-native';
import { Image, Pressable, Text, TextInput, View } from 'react-native';
import { unnamedA11yElements } from '../helpers/a11y';

describe('label audit helper', () => {
  it('flags unnamed buttons, inputs and images, and accepts named ones', async () => {
    await render(
      <View>
        <Pressable accessibilityRole="button" testID="bare" />
        <TextInput testID="bare-input" />
        <Image source={{ uri: 'x' }} testID="bare-image" />
        <Pressable accessibilityRole="button" testID="ok-text">
          <Text>Save</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Close" testID="ok-label" />
        <TextInput accessibilityLabel="Email" testID="ok-input" />
      </View>,
    );
    const bad = unnamedA11yElements(screen.container);
    expect(bad.some((b) => b.includes('#bare[button]'))).toBe(true);
    expect(bad.some((b) => b.includes('#bare-input'))).toBe(true);
    expect(bad.some((b) => b.includes('#bare-image'))).toBe(true);
    expect(bad.some((b) => b.includes('#ok-'))).toBe(false);
  });
});
