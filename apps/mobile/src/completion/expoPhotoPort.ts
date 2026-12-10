/** The real `PhotoPort`: expo-image-picker, expo-image-manipulator and expo-file-system. */
import { Directory, File, Paths } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { PHOTO_QUALITY, type PhotoPort } from './photos';

const dir = () => new Directory(Paths.document, 'completion-photos');

export function createExpoPhotoPort(): PhotoPort {
  return {
    async pick(source) {
      const perm =
        source === 'camera'
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return null;
      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 })
          : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
      const a = res.canceled ? null : res.assets[0];
      return a ? { uri: a.uri, width: a.width, height: a.height } : null;
    },
    async store(uri, target) {
      // Re-encode as JPEG at the target size (this also drops EXIF from the device copy).
      const out = await manipulateAsync(uri, [{ resize: target }], {
        compress: PHOTO_QUALITY,
        format: SaveFormat.JPEG,
      });
      const d = dir();
      if (!d.exists) d.create({ intermediates: true });
      const dest = new File(d, `${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`);
      new File(out.uri).copy(dest);
      new File(out.uri).delete();
      return dest.uri;
    },
    async read(localId) {
      const res = await fetch(localId);
      return res.blob();
    },
    async remove(localId) {
      const f = new File(localId);
      if (f.exists) f.delete();
    },
  };
}
