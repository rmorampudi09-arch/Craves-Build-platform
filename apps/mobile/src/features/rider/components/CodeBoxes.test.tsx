import React, {useState} from 'react';
import {Keyboard, StyleSheet, Text, TextInput} from 'react-native';
import renderer, {act} from 'react-test-renderer';
import {colors} from '../theme';
import {CodeBoxes} from './CodeBoxes';

let tree: renderer.ReactTestRenderer;
const onChange = jest.fn();

function Harness(props: {attemptsLeft?: number; lockedMessage?: string; initial?: string}) {
  const [value, setValue] = useState(props.initial ?? '');
  return (
    <CodeBoxes
      value={value}
      onChangeText={digits => {
        onChange(digits);
        setValue(digits);
      }}
      attemptsLeft={props.attemptsLeft}
      lockedMessage={props.lockedMessage}
      testID="otp"
    />
  );
}

function render(props: React.ComponentProps<typeof Harness> = {}) {
  act(() => {
    tree = renderer.create(<Harness {...props} />);
  });
}

const input = () => tree.root.findByType(TextInput);
const digits = () => [0, 1, 2, 3].map(i => tree.root.findByProps({testID: `otp-box-${i}`}).findByType(Text).props.children);
const boxStyle = (i: number) => StyleSheet.flatten(tree.root.findByProps({testID: `otp-box-${i}`}).props.style);
const texts = () => tree.root.findAllByType(Text).map(node => [node.props.children].flat().join(''));

beforeEach(() => onChange.mockClear());
afterEach(() => act(() => tree?.unmount()));

describe('CodeBoxes', () => {
  it("is one field drawn as four boxes that opens the phone's own number keyboard, with no SMS autofill", () => {
    render();
    expect(tree.root.findAllByType(TextInput)).toHaveLength(1);
    expect(input().props).toMatchObject({
      keyboardType: 'number-pad',
      autoComplete: 'off',
      importantForAutofill: 'no',
      maxLength: 4,
      editable: true,
    });
    // The customer reads the code out at the door: nothing for the phone to fill from an SMS.
    expect(input().props.textContentType).toBeUndefined();
    // The phone's keyboard opens when the rider taps the boxes; the app draws no number pad of its own.
    expect(input().props.showSoftInputOnFocus).toBeUndefined();
    expect(tree.root.findAll(node => typeof node.props.testID === 'string' && node.props.testID.startsWith('otp-key-'))).toHaveLength(0);
    expect(digits()).toEqual(['', '', '', '']);
  });

  it('keeps the caret after the last digit, so Backspace always erases the last one', () => {
    render({initial: '12'});
    expect(input().props.selection).toEqual({start: 2, end: 2});
    act(() => input().props.onChangeText('1'));
    expect(digits()).toEqual(['1', '', '', '']);
    expect(input().props.selection).toEqual({start: 1, end: 1});
  });

  it('fills a box per digit and keeps only digits from a paste', () => {
    render();
    act(() => input().props.onChangeText('4 7-1'));
    expect(onChange).toHaveBeenLastCalledWith('471');
    expect(digits()).toEqual(['4', '7', '1', '']);
    act(() => input().props.onChangeText('47195'));
    expect(onChange).toHaveBeenLastCalledWith('4719');
  });

  it('reads the digits one by one to TalkBack and hides the boxes from it', () => {
    render({initial: '471'});
    expect(input().props.accessibilityLabel).toBe('4-digit OTP from the customer: 4 7 1');
    const hidden = tree.root.findAll(node => node.props.importantForAccessibility === 'no-hide-descendants');
    expect(hidden.length).toBeGreaterThan(0);
  });

  it('puts the keyboard down once all four digits are in', () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    render();
    act(() => input().props.onChangeText('471'));
    expect(dismiss).not.toHaveBeenCalled();
    act(() => input().props.onChangeText('4719'));
    expect(dismiss).toHaveBeenCalledTimes(1);
    dismiss.mockRestore();
  });

  it('marks the next box', () => {
    render({initial: '47'});
    expect(boxStyle(2).borderColor).toBe(colors.textPrimary);
    expect(boxStyle(3).borderColor).toBe(colors.borderStrong);
  });

  it('shows what sits under the boxes', () => {
    act(() => {
      tree = renderer.create(<CodeBoxes value="" onChangeText={onChange} below={<Text>Customer not answering?</Text>} testID="otp" />);
    });
    expect(texts()).toContain('Customer not answering?');
  });

  it('says how many tries are left after a wrong code', () => {
    render({attemptsLeft: 3});
    expect(texts()).toContain('Wrong code. 3 tries left.');
    act(() => tree.update(<Harness attemptsLeft={1} />));
    expect(texts()).toContain('Wrong code. 1 try left.');
  });

  it('stops input and shows the server message once locked', () => {
    render({lockedMessage: 'Too many wrong codes. Wait near the door: Craves is calling the customer.'});
    expect(texts()).toContain('Too many wrong codes. Wait near the door: Craves is calling the customer.');
    expect(input().props.editable).toBe(false);
    expect(input().props.accessibilityState).toEqual({disabled: true});
    expect(boxStyle(0).backgroundColor).toBe(colors.muted);
  });
});
