import React from 'react';
import {Text} from 'react-native';
import renderer, {act, type ReactTestInstance} from 'react-test-renderer';
import type {DraftMeal} from '../domain/customPlanPresentation';
import {CustomPlanDraftProvider, useCustomPlanDraft} from '../state/CustomPlanDraftContext';
import {CustomPlanBuilderScreen} from './CustomPlanBuilderScreen';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({top: 0, bottom: 0, left: 0, right: 0}),
}));

jest.mock('../../../design/reducedMotion', () => ({
  useReducedMotionPreference: () => true,
}));

const meal = (over: Partial<DraftMeal> = {}): DraftMeal => ({
  isoDayOfWeek: 1,
  mealSlotCode: 'LUNCH',
  chefIdentityId: 'chef-1',
  kitchenId: 'k-1',
  kitchenName: 'Lakshmi',
  menuItemId: 'm-1',
  itemName: 'Veg Thali',
  unitPrice: 140,
  quantity: 1,
  imageUrl: null,
  ...over,
});

const navigation = {navigate: jest.fn(), popTo: jest.fn(), goBack: jest.fn()};

function Seed({meals}: {meals: DraftMeal[]}) {
  const {putMeal} = useCustomPlanDraft();
  React.useEffect(() => {
    meals.forEach(putMeal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

let tree: renderer.ReactTestRenderer | undefined;
function render(meals: DraftMeal[] = []) {
  act(() => {
    tree = renderer.create(
      <CustomPlanDraftProvider>
        <Seed meals={meals} />
        <CustomPlanBuilderScreen
          navigation={navigation as never}
          route={{key: 'r', name: 'CustomPlanBuilder'} as never}
        />
      </CustomPlanDraftProvider>,
    );
  });
  return tree!.root;
}
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.clearAllMocks();
});

const texts = (root: ReactTestInstance) =>
  root
    .findAllByType(Text)
    .map(n => [n.props.children].flat().filter(c => typeof c === 'string' || typeof c === 'number').join(''));
const byLabel = (root: ReactTestInstance, label: string) =>
  root.findAll(n => typeof n.type !== 'string' && n.props.accessibilityLabel === label)[0];

describe('CustomPlanBuilderScreen', () => {
  it('builderShowsSixDaysAndNoSunday', () => {
    const t = texts(render());
    ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].forEach(d =>
      expect(t).toContain(d),
    );
    expect(t).not.toContain('Sunday');
    expect(t).toContain('Your own plan');
    expect(t).toContain('The same menu repeats every week. Sunday is off.');
  });

  it('continueIsDisabledWithoutMeals', () => {
    const root = render();
    expect(byLabel(root, 'Continue').props.disabled).toBe(true);
  });

  it('shows the price, summary and goes to review', () => {
    const root = render([meal(), meal({isoDayOfWeek: 2, quantity: 2, chefIdentityId: 'chef-2'})]);
    const t = texts(root);
    expect(t).toContain('₹420');
    expect(t).toContain('per week');
    expect(t).toContain('2 meals · 2 chefs');
    expect(t).toContain('× 2');
    act(() => byLabel(root, 'Continue').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('CustomPlanReview');
  });

  it('addMealOpensTheChefPickerForThatDay', () => {
    const root = render();
    act(() => byLabel(root, 'Add meal on Tuesday').props.onPress());
    expect(navigation.navigate).toHaveBeenCalledWith('CustomPlanPickChef', {isoDayOfWeek: 2});
  });

  it('aFullDayDisablesAddMeal', () => {
    const root = render([
      meal({mealSlotCode: 'BREAKFAST'}),
      meal({mealSlotCode: 'LUNCH'}),
      meal({mealSlotCode: 'DINNER'}),
    ]);
    expect(byLabel(root, 'Add meal on Monday').props.disabled).toBe(true);
    expect(byLabel(root, 'Add meal on Tuesday').props.disabled).toBeFalsy();
  });

  it('removes a meal', () => {
    const root = render([meal()]);
    act(() => byLabel(root, 'Remove Monday lunch').props.onPress());
    expect(texts(root)).not.toContain('Veg Thali');
  });

  it('longNamesWrapInTheDayCard', () => {
    const root = render([meal({itemName: 'Very long dish '.repeat(8), kitchenName: 'Long kitchen '.repeat(8)})]);
    const long = root.findAllByType(Text).filter(n => String(n.props.children).startsWith('Very long'));
    expect(long[0].props.numberOfLines).toBeUndefined();
    expect(long).toHaveLength(1);
  });
});
