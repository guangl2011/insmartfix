'use client';
import { useId, useRef } from 'react';
import { Button } from './Button';
import { cx } from './cx';

export interface PickerPhoto {
  id: string;
  /** An object URL of the stored copy; absent when the file is not on this device any more. */
  previewUrl?: string;
}

export interface PhotoPickerProps {
  photos: readonly PickerPhoto[];
  /** The limit (FR-7.1: 0 to 4). */
  max: number;
  /** A photo is being resized and stored. */
  busy?: boolean;
  /** Why the last attempt failed (text, not color). */
  error?: string | null;
  /** The asset the job is for, used in the alt text. */
  assetName: string;
  onPick: (file: File) => void;
  onRemove: (id: string) => void;
  disabled?: boolean;
}

/**
 * Completion photos (FR-7.7, design §6.6): "Take photo" (camera on phones) and "Choose photo".
 * Previews carry alt text, each can be removed, and at the limit the add buttons give way to a
 * plain sentence. Neutral tones only; nothing here is a brand action.
 */
export function PhotoPicker({
  photos,
  max,
  busy = false,
  error,
  assetName,
  onPick,
  onRemove,
  disabled,
}: PhotoPickerProps) {
  const headId = useId();
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const full = photos.length >= max;
  const change = (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = ''; // the same file can be picked again after a failure
    if (file) onPick(file);
  };
  return (
    <section aria-labelledby={headId} data-testid="photo-picker" className="flex flex-col gap-3">
      <h2 id={headId} className="m-0 text-headline text-primary">
        Photos (optional)
      </h2>
      <p className="m-0 text-body text-secondary" data-testid="photo-count">
        {full
          ? `${photos.length} of ${max} photos. Remove one to add another.`
          : `${photos.length} of ${max} photos. Resized on this device before upload.`}
      </p>
      {photos.length > 0 ? (
        <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0">
          {photos.map((p, i) => (
            <li
              key={p.id}
              data-testid={`photo-${i}`}
              className="flex flex-col gap-2 rounded-lg border border-border p-2"
            >
              {p.previewUrl ? (
                <img
                  src={p.previewUrl}
                  alt={`Photo ${i + 1} of ${photos.length}, taken for ${assetName}`}
                  className="aspect-[4/3] w-full rounded-md object-cover"
                />
              ) : (
                <p className="m-0 flex aspect-[4/3] items-center justify-center rounded-md bg-surface-1 text-body text-secondary">
                  Photo {i + 1} saved
                </p>
              )}
              <Button
                variant="secondary"
                data-testid={`photo-${i}-remove`}
                aria-label={`Remove photo ${i + 1}`}
                disabled={disabled}
                onClick={() => onRemove(p.id)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {full ? null : (
        <div className="flex flex-wrap gap-3">
          <Button
            variant="secondary"
            data-testid="photo-take"
            disabled={disabled || busy}
            onClick={() => camera.current?.click()}
          >
            Take photo
          </Button>
          <Button
            variant="secondary"
            data-testid="photo-choose"
            disabled={disabled || busy}
            onClick={() => library.current?.click()}
          >
            Choose photo
          </Button>
        </div>
      )}
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        data-testid="photo-input-camera"
        tabIndex={-1}
        onChange={(e) => change(e.currentTarget)}
      />
      <input
        ref={library}
        type="file"
        accept="image/jpeg,image/png,image/heic,image/heif"
        hidden
        data-testid="photo-input-library"
        tabIndex={-1}
        onChange={(e) => change(e.currentTarget)}
      />
      <p role="status" className={cx('m-0 text-body text-secondary', !busy && 'sr-only')}>
        {busy ? 'Preparing photo…' : ''}
      </p>
      {error ? (
        <p role="alert" data-testid="photo-error" className="m-0 text-body text-primary">
          <span aria-hidden="true">⚠ </span>
          {error}
        </p>
      ) : null}
    </section>
  );
}
