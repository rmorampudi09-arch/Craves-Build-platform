import {Platform} from 'react-native';
import * as ImagePicker from 'expo-image-picker';

/**
 * Whether the photo library may be opened, asking the phone where that is needed.
 * On iPhone the system picker hands over only the chosen photo, so asking for the whole library is not needed.
 */
export async function photoAccessGranted(): Promise<boolean> {
  return Platform.OS === 'ios' || (await ImagePicker.requestMediaLibraryPermissionsAsync()).granted;
}
