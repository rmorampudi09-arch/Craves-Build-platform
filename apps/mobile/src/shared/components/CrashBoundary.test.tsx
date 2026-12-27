import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {setObservabilitySink} from '../../core/observability/observability';
import {CrashBoundary} from './CrashBoundary';

afterEach(() => setObservabilitySink(null));

test('a crashing screen shows the fallback, is reported once, and retry draws the screen again', () => {
  const recordError = jest.fn();
  setObservabilitySink({recordEvent: jest.fn(), recordError});
  jest.spyOn(console, 'error').mockImplementation(() => undefined); // React logs the caught error
  let broken = true;
  const Screen = () => {
    if (broken) {
      throw new Error('boom');
    }
    return <Text>home</Text>;
  };
  let retry: () => void = () => undefined;
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <CrashBoundary
        fallback={again => {
          retry = again;
          return <Text>crashed</Text>;
        }}>
        <Screen />
      </CrashBoundary>,
    );
  });
  expect(tree.root.findByType(Text).props.children).toBe('crashed');
  expect(recordError).toHaveBeenCalledTimes(1);
  expect(recordError.mock.calls[0][0]).toMatchObject({name: 'render_crash'});

  broken = false;
  act(() => retry());
  expect(tree.root.findByType(Text).props.children).toBe('home');
});
