import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {ErrorReveal, FieldError} from './OnboardingUi';

describe('error rows ask the form to scroll to them', () => {
  const show = (raised: number, reveal: jest.Mock) => (
    <ErrorReveal.Provider value={{raised, reveal}}>
      <FieldError>Enter your full name.</FieldError>
    </ErrorReveal.Provider>
  );

  it('each time a step is refused, and not before one was', () => {
    const before = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(show(0, before));
    });
    expect(before).not.toHaveBeenCalled();

    const first = jest.fn();
    act(() => tree.update(show(1, first)));
    expect(first).toHaveBeenCalledTimes(1);

    // The same errors refused again: a new attempt, so the form is asked again.
    const second = jest.fn();
    act(() => tree.update(show(2, second)));
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('works outside a scrolling form', () => {
    expect(() =>
      act(() => {
        renderer.create(<FieldError>Required.</FieldError>);
      }),
    ).not.toThrow();
  });
});
