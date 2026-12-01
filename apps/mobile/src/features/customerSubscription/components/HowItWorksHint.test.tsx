import React from 'react';
import {Text} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {HOW_HINT_VISIBLE_MS, HowItWorksHint} from './HowItWorksHint';

const shownTexts = (tree: renderer.ReactTestRenderer) =>
  tree.root.findAllByType(Text).map(n => String(n.props.children));

describe('HowItWorksHint', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('showsOnOpeningAndLeavesAfterThreeSeconds', () => {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<HowItWorksHint onPress={jest.fn()} />);
    });
    expect(shownTexts(tree)).toContain('How it works');
    act(() => {
      jest.advanceTimersByTime(HOW_HINT_VISIBLE_MS - 1);
    });
    expect(shownTexts(tree)).toContain('How it works');
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(shownTexts(tree)).toEqual([]);
  });

  it('opensThePageWhenTapped', () => {
    const onPress = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(<HowItWorksHint onPress={onPress} />);
    });
    act(() => tree.root.findByProps({accessibilityLabel: 'How it works'}).props.onPress());
    expect(onPress).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
  });
});
