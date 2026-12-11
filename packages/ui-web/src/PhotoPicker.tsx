'use client';
import { useId, useRef } from 'react';
import { Button } from './Button';
import { cx } from './cx';

export interface PickerPhoto {
  id: string;
  /** Object URL (or data URL) of the stored copy, for the thumbnail. */
  url: string;
}

export interface PhotoPickerProps {
  photos: readonly PickerPhoto[];
  max: number;
  /** A new file was chosen (camera or library); the screen resizes and stores it. */
  onAdd: (file: File) => void;
  onRemove: (id: string) => void;
  busy?: boolean;
  /** Short message under the picker (e.g. the last add failed). */
  error?: string | null;
  disabled?: boolean;
  assetName: string;
}

/**
 * Photo picker (FR-7.7): "Take photo" opens the camera on a phone, "Choose photo" the library. At most
 * `max` photos; thumbnails have a Remove button. Files are validated and resized by the caller.
 */
export function PhotoPicker({
  photos,
  max,
  onAdd,
  onRemove,
  busy,
  error,
  disabled,
  assetName,
}: PhotoPickerProps) {
  const id = useId();
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const full = photos.length >= max;
  const handle = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // the same file can be picked again
    if (file) onAdd(file);
  };
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-3" data-testid="photo-picker">
      <h2 id={`${id}-h`} className="m-0 text-headline text-primary">
        Photos (optional)
      </h2>
      <p className="m-0 text-body text-secondary" data-testid="photo-count">
        {photos.length} of {max}
      </p>
      {photos.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {photos.map((p, i) => (
            <li
              key={p.id}
              data-testid={`photo-${i}`}
              className="flex items-center gap-3 rounded-lg border border-border p-2"
            >
              <img
                src={p.url}
                alt={`Photo ${i + 1} of ${assetName}`}
                className="h-16 w-16 rounded object-cover"
              />
              <span className="flex-1 text-body text-primary">Photo {i + 1}</span>
              <Button
                variant="quiet"
                data-testid={`photo-${i}-remove`}
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => onRemove(p.id)}
                disabled={disabled}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex gap-3">
        <Button
          variant="secondary"
          data-testid="photo-camera"
          busy={busy}
          busyLabel="Adding…"
          disabled={disabled || full}
          onClick={() => camera.current?.click()}
          className="flex-1"
        >
          Take photo
        </Button>
        <Button
          variant="secondary"
          data-testid="photo-library"
          disabled={disabled || full || busy}
          onClick={() => library.current?.click()}
          className="flex-1"
        >
          Choose photo
        </Button>
      </div>
      {full ? (
        <p className="m-0 text-body text-secondary" data-testid="photo-full">
          You can attach up to {max} photos.
        </p>
      ) : null}
      {error ? (
        <p role="alert" data-testid="photo-error" className={cx('m-0 text-body text-primary')}>
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      ) : null}
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-testid="photo-camera-input"
        onChange={handle}
      />
      <input
        ref={library}
        type="file"
        accept="image/*"
        hidden
        tabIndex={-1}
        aria-hidden="true"
        data-testid="photo-library-input"
        onChange={handle}
      />
    </section>
  );
}
