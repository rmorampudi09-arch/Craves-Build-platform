// WORKPLAN P2-08: a live build offers the reviewed languages, shows the rider's saved pick, and tells the native side
// (notifications, the online service's messages) the same language.
import React from 'react';
import {NativeModules, Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {RIDER_LANGUAGES, RiderStringsProvider, useStrings} from './StringsProvider';
import {te} from './te';

jest.mock('../riderConfig', () => ({...jest.requireActual('../riderConfig'), isDemo: false}));

function Probe() {
  const {strings, language} = useStrings();
  return <Text>{`${language}|${strings.common.retry}`}</Text>;
}

it('offers all four languages in a live build, shows the saved pick and tells the native side', async () => {
  const setLanguage = jest.fn();
  NativeModules.CravesRiderOnline = {setLanguage};
  (AsyncStorage.getItem as jest.Mock).mockResolvedValueOnce('te');
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(
      <RiderStringsProvider>
        <Probe />
      </RiderStringsProvider>,
    );
  });

  expect(RIDER_LANGUAGES).toEqual(['en', 'te', 'hi', 'kn']);
  expect(tree.root.findByType(Text).props.children).toBe(`te|${te.common.retry}`);
  expect(setLanguage).toHaveBeenLastCalledWith('te');
  // The pick was saved already, so nothing is written again.
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});
