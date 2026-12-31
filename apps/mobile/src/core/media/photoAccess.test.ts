import {Platform} from 'react-native';
import {photoAccessGranted} from './photoAccess';

const mockAsk = jest.fn();
jest.mock('expo-image-picker', () => ({requestMediaLibraryPermissionsAsync: () => mockAsk()}));

describe('photoAccessGranted', () => {
  const os = Platform.OS;
  afterEach(() => {
    Platform.OS = os;
    mockAsk.mockReset();
  });

  it('never asks an iPhone for the whole photo library', async () => {
    Platform.OS = 'ios';
    await expect(photoAccessGranted()).resolves.toBe(true);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  it.each([true, false])('passes on what the Android phone answers: %s', async granted => {
    Platform.OS = 'android';
    mockAsk.mockResolvedValue({granted});
    await expect(photoAccessGranted()).resolves.toBe(granted);
  });
});
