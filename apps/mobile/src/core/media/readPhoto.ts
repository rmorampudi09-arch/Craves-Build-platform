import * as ImagePicker from 'expo-image-picker';
import {httpClient} from '../http/httpClient';
import {shrinkPhoto} from './shrinkPhoto';

/**
 * The person picks a photo and the server reads the words in it (Telugu, English or another language).
 * Null when they cancelled or have not allowed photo access. Throws when the photo could not be read.
 * The answer is only ever a suggestion: the person checks it before anything is saved.
 */
export async function readPhoto(kind: 'MENU' | 'CHEF_DOCUMENT'): Promise<unknown | null> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    return null;
  }
  const result = await ImagePicker.launchImageLibraryAsync({mediaTypes: ['images'], quality: 0.9});
  const photo = result.canceled ? undefined : result.assets[0];
  if (!photo) {
    return null;
  }
  const formData = new FormData();
  formData.append('kind', kind);
  formData.append('photo', (await shrinkPhoto(photo, 'craves-photo.jpg')) as unknown as Blob);
  // Reading a photo takes longer than the default 12 s.
  return (await httpClient.post<unknown>('/api/v1/ocr/read', formData, {timeout: 60000})) ?? {};
}
