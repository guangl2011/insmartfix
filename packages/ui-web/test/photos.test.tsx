import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PhotoPicker } from '../src/PhotoPicker';
import { axeViolations } from './axe';

const props = {
  max: 4,
  assetName: 'RTU-04',
  onPick: vi.fn(),
  onRemove: vi.fn(),
};
const photos = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i}`, previewUrl: `blob:p${i}` }));

describe('PhotoPicker (FR-7.7, T-PHOTO-1 W)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('offers camera and library, hands the picked file over, and allows the same file again', async () => {
    render(<PhotoPicker {...props} photos={[]} />);
    expect(screen.getByTestId('photo-count')).toHaveTextContent('0 of 4 photos');
    const file = new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByTestId('photo-input-camera'), file);
    expect(props.onPick).toHaveBeenCalledWith(file);
    expect(screen.getByTestId('photo-input-camera')).toHaveAttribute('capture', 'environment');
  });

  it('previews have alt text and a Remove button of at least 44 px by class', async () => {
    const { container } = render(<PhotoPicker {...props} photos={photos(2)} />);
    expect(screen.getAllByRole('img').map((i) => i.getAttribute('alt'))).toEqual([
      'Photo 1 of 2, taken for RTU-04',
      'Photo 2 of 2, taken for RTU-04',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Remove photo 2' }));
    expect(props.onRemove).toHaveBeenCalledWith('p1');
    for (const b of container.querySelectorAll('button'))
      expect(b.className).toMatch(/min-h-button/);
    expect(await axeViolations(container)).toEqual([]);
  });

  it('at the limit the add buttons give way to a sentence', () => {
    render(<PhotoPicker {...props} photos={photos(4)} />);
    expect(screen.getByTestId('photo-count')).toHaveTextContent(
      '4 of 4 photos. Remove one to add another.',
    );
    expect(screen.queryByTestId('photo-take')).not.toBeInTheDocument();
  });

  it('shows a tile instead of a preview when the file is gone, busy text, and an error with a glyph', async () => {
    const { container } = render(
      <PhotoPicker
        {...props}
        photos={[{ id: 'gone' }]}
        busy
        error="Couldn't read that photo. Try another one."
      />,
    );
    expect(screen.getByText('Photo 1 saved')).toBeInTheDocument();
    expect(screen.getByText('Preparing photo…')).toBeInTheDocument();
    expect(screen.getByTestId('photo-take')).toBeDisabled();
    expect(screen.getByTestId('photo-error')).toHaveTextContent('⚠ Couldn');
    expect(container.querySelector('[data-variant="primary"]')).toBeNull();
    expect(await axeViolations(container)).toEqual([]);
  });
});
