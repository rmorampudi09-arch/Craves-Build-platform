/**
 * @format
 */

import React from 'react';
import {Text} from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import {AppErrorBoundary} from '../src/shared/components/AppErrorBoundary';
import {Button} from '../src/shared/components/Button';

let broken = true;

function Screen() {
  if (broken) {
    throw new Error('boom');
  }
  return <Text>Home</Text>;
}

test('a screen that throws shows a way back, and Try again draws it again', async () => {
  const quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
  let app: ReturnType<typeof ReactTestRenderer.create> | undefined;

  await ReactTestRenderer.act(async () => {
    app = ReactTestRenderer.create(
      <AppErrorBoundary>
        <Screen />
      </AppErrorBoundary>,
    );
    await Promise.resolve();
  });
  expect(JSON.stringify(app!.toJSON())).toContain('Something went wrong');

  broken = false;
  await ReactTestRenderer.act(async () => {
    app!.root.findByType(Button).props.onPress();
    await Promise.resolve();
  });
  const drawn = JSON.stringify(app!.toJSON());
  expect(drawn).toContain('Home');
  expect(drawn).not.toContain('Something went wrong');

  await ReactTestRenderer.act(async () => {
    app!.unmount();
  });
  quiet.mockRestore();
});
