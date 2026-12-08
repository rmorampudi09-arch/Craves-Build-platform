// The redesign's visual pass (R1): the green "go" button and the slide's red fill.
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { colors } from '../theme';
import { BottomAction } from './BottomAction';
import { SlideToConfirm } from './SlideToConfirm';

let tree: renderer.ReactTestRenderer;

async function render(node: React.ReactElement) {
  await act(async () => {
    tree = renderer.create(node);
  });
}

const host = (testID: string) =>
  tree.root.find(
    node => node.props.testID === testID && typeof node.type === 'string',
  );
const style = (testID: string) => StyleSheet.flatten(host(testID).props.style);
const track = () =>
  tree.root.find(
    node =>
      node.props.testID === 'slide' &&
      node.props.accessibilityRole === 'button' &&
      typeof node.props.onPress === 'function',
  );
const labels = (label: string) =>
  tree.root.findAllByType(Text).filter(node => node.props.children === label);
// The red fill: the one host view painted flame red.
const fill = () =>
  tree.root.find(
    node =>
      typeof node.type === 'string' &&
      StyleSheet.flatten(node.props.style)?.backgroundColor === colors.flameRed,
  );
const layout = {
  nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 68 } },
};

describe('BottomAction go', () => {
  it('is the deep green with a white label, for Navigate and the finish', async () => {
    await render(
      <BottomAction
        label="Navigate"
        variant="go"
        onPress={jest.fn()}
        testID="go"
      />,
    );
    expect(style('go').backgroundColor).toBe(colors.doneHead);
    expect(
      StyleSheet.flatten(tree.root.findByType(Text).props.style).color,
    ).toBe(colors.white);
  });
});

describe('SlideToConfirm, as drawn', () => {
  it('is a light track with a dark knob, and adds a red fill with a white copy of the label once it knows its width', async () => {
    await render(
      <SlideToConfirm label="Picked up" onConfirm={jest.fn()} testID="slide" />,
    );
    expect(labels('Picked up')).toHaveLength(1);
    act(() => track().props.onLayout(layout));
    expect(labels('Picked up')).toHaveLength(2);
    expect(style('slide')).toMatchObject({
      backgroundColor: colors.surface,
      borderColor: colors.borderStrong,
      borderWidth: 2,
    });
    expect(style('slide-knob').backgroundColor).toBe(colors.inverse);
  });

  it('covers the whole track in red while the step sends, also after a tap where the knob never moved', async () => {
    await render(
      <SlideToConfirm
        label="Picked up"
        onConfirm={() => new Promise(() => undefined)}
        testID="slide"
      />,
    );
    act(() => track().props.onLayout(layout));
    act(() => track().props.onPress());
    act(() => track().props.onPress());
    expect(StyleSheet.flatten(fill().props.style)).toMatchObject({
      opacity: 1,
      transform: [{ translateX: 0 }],
    });
    expect(style('slide-knob').backgroundColor).toBe(colors.white);
    // The step never answers here: unmount so the spinner's own timer can't fire after the test.
    act(() => tree.unmount());
  });

  it('draws no fill while disabled', async () => {
    await render(
      <SlideToConfirm
        label="Picked up"
        onConfirm={jest.fn()}
        disabled
        testID="slide"
      />,
    );
    act(() => track().props.onLayout(layout));
    expect(labels('Picked up')).toHaveLength(1);
    expect(style('slide').backgroundColor).toBe(colors.muted);
  });
});
