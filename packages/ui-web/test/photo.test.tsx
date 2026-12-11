import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PhotoPicker, StickyActionBar } from '../src';
import { axeViolations } from './axe';

const photos = [{ id: 'a', url: 'blob:a' }];

describe('PhotoPicker (FR-7.7)', () => {
  it('lists photos with Remove, counts them, and is axe clean', async () => {
    const onRemove = vi.fn();
    const { container } = render(
      <PhotoPicker
        photos={photos}
        max={4}
        onAdd={() => {}}
        onRemove={onRemove}
        assetName="RTU-04"
      />,
    );
    expect(screen.getByTestId('photo-count')).toHaveTextContent('1 of 4');
    expect(screen.getByAltText('Photo 1 of RTU-04')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('photo-0-remove'));
    expect(onRemove).toHaveBeenCalledWith('a');
    expect(await axeViolations(container)).toEqual([]);
  });

  it('reports a chosen file from the camera or the library input', () => {
    const onAdd = vi.fn();
    render(<PhotoPicker photos={[]} max={4} onAdd={onAdd} onRemove={() => {}} assetName="x" />);
    const file = new File([new Uint8Array(1)], 'a.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('photo-camera-input'), { target: { files: [file] } });
    fireEvent.change(screen.getByTestId('photo-library-input'), { target: { files: [file] } });
    expect(onAdd).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('photo-camera-input')).toHaveAttribute('capture', 'environment');
  });

  it('opens the inputs from the buttons, and disables them at the limit or when disabled', async () => {
    const { rerender } = render(
      <PhotoPicker photos={[]} max={1} onAdd={() => {}} onRemove={() => {}} assetName="x" />,
    );
    const click = vi.spyOn(screen.getByTestId('photo-camera-input') as HTMLInputElement, 'click');
    await userEvent.click(screen.getByTestId('photo-camera'));
    expect(click).toHaveBeenCalled();
    rerender(
      <PhotoPicker
        photos={[{ id: 'a', url: 'u' }]}
        max={1}
        onAdd={() => {}}
        onRemove={() => {}}
        assetName="x"
        error="Nope"
      />,
    );
    expect(screen.getByTestId('photo-camera')).toBeDisabled();
    expect(screen.getByTestId('photo-full')).toBeInTheDocument();
    expect(screen.getByTestId('photo-error')).toHaveTextContent('Nope');
    rerender(
      <PhotoPicker
        photos={[]}
        max={4}
        disabled
        onAdd={() => {}}
        onRemove={() => {}}
        assetName="x"
      />,
    );
    expect(screen.getByTestId('photo-library')).toBeDisabled();
  });
});

describe('StickyActionBar ariaLabel', () => {
  it('gives the primary a different accessible name than its label', () => {
    render(<StickyActionBar label="Submit" ariaLabel="Retry submit" onPrimary={() => {}} />);
    expect(screen.getByTestId('action-primary')).toHaveAccessibleName('Retry submit');
  });
});
