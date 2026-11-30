import React from 'react';
import {Text, TextInput} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import type {PlanRequestMeal} from '../../customPlans/api/customPlanApi';
import {SuggestChangeSheet} from './SuggestChangeSheet';

let mockWeek: unknown[] = [];
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));
jest.mock('../../../design/reducedMotion', () => ({useReducedMotionPreference: () => true}));
jest.mock('../query/chefPlanRequestQueries', () => ({
  useChefPlanWeekQuery: () => ({
    data: mockWeek,
    isLoading: false,
    isError: false,
    refetch: jest.fn(),
  }),
}));

const meal = {
  id: 'm1',
  isoDayOfWeek: 3,
  mealSlotCode: 'LUNCH',
  itemName: 'Paneer Butter Masala',
  menuItemId: 'd0',
} as unknown as PlanRequestMeal;
const dishes = [
  {id: 'd1', itemName: 'Veg Thali'},
  {id: 'd2', itemName: 'Dal Rice'},
];

let tree: renderer.ReactTestRenderer;
const onSend = jest.fn(async (_input: unknown) => undefined);
const textOf = (node: ReactTestInstance) =>
  [node.props.children].flat().filter(c => typeof c === 'string').join('');
const texts = () => tree.root.findAllByType(Text).map(textOf);
const render = (props: {dishes?: typeof dishes} = {}) => {
  act(() => {
    tree = renderer.create(
      <SuggestChangeSheet
        dishes={props.dishes ?? dishes}
        meal={meal}
        onClose={jest.fn()}
        onSend={onSend}
        requestId="r1"
        visible
      />,
    );
  });
};
const byLabel = (label: string) =>
  tree.root.findAll(
    n => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function',
  )[0];
const press = async (label: string) => {
  await act(async () => {
    byLabel(label).props.onPress();
  });
};
const sendButton = () => byLabel('Send suggestion');

describe('SuggestChangeSheet', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockWeek = [
      {isoDayOfWeek: 1, mealSlotCode: 'LUNCH', state: 'YOURS'},
      {isoDayOfWeek: 2, mealSlotCode: 'LUNCH', state: 'TAKEN'},
      {isoDayOfWeek: 3, mealSlotCode: 'LUNCH', state: 'CURRENT'},
      {isoDayOfWeek: 4, mealSlotCode: 'LUNCH', state: 'SWAPPABLE'},
      {isoDayOfWeek: 5, mealSlotCode: 'LUNCH', state: 'FREE'},
    ];
  });
  afterEach(() => act(() => tree?.unmount()));

  it('sheetSendsADishSuggestion', async () => {
    render();
    expect(texts()).toContain('Suggest a change');
    expect(texts()).toContain('Wednesday lunch · Paneer Butter Masala');
    await press('Dal Rice');
    await press('Send suggestion');
    expect(onSend).toHaveBeenCalledWith({menuItemId: 'd2'});
  });

  it('sheetSendsASlotSuggestionFromTheGrid', async () => {
    render();
    await press('Another day or time');
    expect(texts()).toEqual(expect.arrayContaining(['Breakfast', 'Lunch', 'Dinner', 'Mon', 'Sat']));
    await press('Friday lunch, Free');
    act(() => {
      tree.root.findByType(TextInput).props.onChangeText('  Out of paneer  ');
    });
    await press('Send suggestion');
    expect(onSend).toHaveBeenCalledWith({
      isoDayOfWeek: 5,
      mealSlotCode: 'LUNCH',
      note: 'Out of paneer',
    });
  });

  it('takenAndOwnCellsCannotBeChosen', async () => {
    render();
    await press('Another day or time');
    for (const label of ['Monday lunch, Yours', 'Tuesday lunch, Taken', 'Wednesday lunch, Now']) {
      const cell = tree.root.findAll(n => n.props.accessibilityLabel === label)[0];
      expect(cell.props.accessibilityState.disabled).toBe(true);
      act(() => cell.props.onPress?.());
    }
    expect(sendButton().props.accessibilityState.disabled).toBe(true);
  });

  it('aSwapCellExplainsBothMustAgree', async () => {
    render();
    await press('Another day or time');
    await press('Thursday lunch, Swap');
    expect(texts()).toContain(
      "Thursday lunch is another chef's meal. The customer and that chef must both agree to swap with you.",
    );
  });

  it('sendIsDisabledUntilSomethingIsChosen', async () => {
    render();
    expect(sendButton().props.accessibilityState.disabled).toBe(true);
    expect(texts()).toContain('You can suggest once for this meal.');
    await press('Veg Thali');
    expect(sendButton().props.accessibilityState.disabled).toBe(false);
  });

  it('theNoteIsLimitedToTwoHundredCharacters', () => {
    render();
    const input = tree.root.findByType(TextInput);
    expect(input.props.maxLength).toBe(200);
    act(() => input.props.onChangeText('x'.repeat(37)));
    expect(texts()).toContain('37/200');
  });

  it('showsTheServerMessageAndStaysOpenWhenSendFails', async () => {
    onSend.mockRejectedValueOnce(new Error('boom'));
    render();
    await press('Veg Thali');
    await press('Send suggestion');
    expect(tree.root.findAllByProps({accessibilityRole: 'alert'}).length).toBeGreaterThan(0);
  });

  it('aSecondPressOnSendIsIgnored', async () => {
    let release!: () => void;
    onSend.mockImplementationOnce(() => new Promise<undefined>(r => (release = () => r(undefined))));
    render();
    await press('Veg Thali');
    await act(async () => {
      byLabel('Send suggestion').props.onPress();
      byLabel('Send suggestion').props.onPress();
    });
    expect(onSend).toHaveBeenCalledTimes(1);
    await act(async () => release());
  });

  it('aPickOnTheOtherTabStaysVisible', async () => {
    render();
    await press('Veg Thali');
    await press('Another day or time');
    expect(texts()).toContain('With dish: Veg Thali');
    await press('Friday lunch, Free');
    await press('Another dish');
    expect(texts()).toContain('With day: Friday lunch');
    expect(byLabel('Veg Thali').props.accessibilityRole).toBe('radio');
    expect(byLabel('Veg Thali').props.accessibilityState.checked).toBe(true);
  });

  it('saysSoWhenThereIsNoOtherDish', () => {
    render({dishes: []});
    expect(texts()).toContain('You have no other dish on sale.');
  });
});
