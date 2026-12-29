import React from 'react';
import {Keyboard, Platform, StyleSheet} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {KeyboardSpace} from './KeyboardSpace';

const keyboard = {screenX: 0, screenY: 600, width: 400, height: 300};

describe('KeyboardSpace on Android', () => {
  const os = Platform.OS;
  let events: Record<string, (event?: unknown) => void>;

  beforeEach(() => {
    Platform.OS = 'android';
    events = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: () => void) => {
      events[name] = listener;
      return {remove: jest.fn()};
    }) as never);
  });
  afterEach(() => {
    Platform.OS = os;
    jest.restoreAllMocks();
  });

  function open() {
    let tree: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<KeyboardSpace style={{flex: 1}} />);
    });
    const view = () => tree.root.findByType('View' as never).props;
    act(() => view().onLayout({nativeEvent: {layout: {x: 0, y: 40, width: 400, height: 860}}}));
    return () => StyleSheet.flatten(view().style).paddingBottom;
  }

  it('gives space for a keyboard that was open before the page', () => {
    jest.spyOn(Keyboard, 'metrics').mockReturnValue(keyboard);
    expect(open()()).toBe(300);
  });

  it('gives the space back when the keyboard closes', () => {
    jest.spyOn(Keyboard, 'metrics').mockReturnValue(undefined);
    const space = open();
    expect(space()).toBe(0);
    act(() => events.keyboardDidShow({endCoordinates: keyboard}));
    expect(space()).toBe(300);
    act(() => events.keyboardDidHide());
    expect(space()).toBe(0);
  });
});
