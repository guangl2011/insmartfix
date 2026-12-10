/** The real `PhotoPort`: expo-image-picker, expo-image-manipulator and expo-file-system. */
import { newIdempotencyKey } from '@insmartfix/contracts';
import { Directory, File, Paths } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { PHOTO_QUALITY, type PhotoPort } from './photos';

/** Per-user directory, so a sign-out can remove exactly this user's photos (FR-8.1). */
const userDir = (userId: string) => {
  // Hex-encode the name: an id such as `..` must never reach the path (removeAll deletes the dir).
  const name = Array.from(userId, (c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  if (!name) throw new Error('A user id is required for photo storage');
  return new Directory(Paths.document, 'completion-photos', name);
};

const tryDelete = (uri: string) => {
  try {
    const f = new File(uri);
    if (f.exists) f.delete();
  } catch {
    // best effort: a missing file is already gone
  }
};

export function createExpoPhotoPort(): PhotoPort {
  return {
    async pick(source) {
      const perm =
        source === 'camera'
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return 'denied';
      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      const a = res.canceled ? null : res.assets[0];
      return a ? { uri: a.uri, width: a.width, height: a.height } : null;
    },
    async store(uri, target, userId) {
      let outUri: string | null = null;
      try {
        // Re-encode as JPEG at the target size: the stored copy carries no EXIF / GPS.
        const out = await manipulateAsync(uri, [{ resize: target }], {
          compress: PHOTO_QUALITY,
          format: SaveFormat.JPEG,
        });
        outUri = out.uri;
        const d = userDir(userId);
        if (!d.exists) d.create({ intermediates: true });
        const dest = new File(d, `${newIdempotencyKey()}.jpg`);
        new File(out.uri).copy(dest);
        return dest.uri;
      } finally {
        // The original (may hold GPS EXIF) and the manipulator output never outlive this call.
        if (outUri) tryDelete(outUri);
        tryDelete(uri);
      }
    },
    async read(localId) {
      const res = await fetch(localId);
      return res.blob();
    },
    async remove(localId) {
      tryDelete(localId);
    },
    async removeAll(userId) {
      const d = userDir(userId);
      if (d.exists) d.delete();
    },
  };
}
