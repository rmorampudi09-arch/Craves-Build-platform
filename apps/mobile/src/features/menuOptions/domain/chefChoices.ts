import type {ChefDishOptionsInput} from '../api/menuOptionsApi';
import type {DishOptions, MealPeriod, OptionGroup} from './menuOptions';

export const GROUPS_MAX = 10;
export const CHOICES_MAX = 20;
export const NAME_MAX = 40;
const PRICE_MAX_PAISE = 1_000_000;

/** What the chef is editing. New groups and choices carry a "new:" id that is dropped when they are sent. */
export interface ChefChoicesDraft {
  groups: OptionGroup[];
  mealPeriods: MealPeriod[];
}
export const EMPTY_CHOICES: ChefChoicesDraft = {groups: [], mealPeriods: []};

let nextId = 0;
export const newId = () => `new:${++nextId}`;
const keptId = (id: string) => (id.startsWith('new:') ? {} : {id});

/** One choice as it is typed: the price is text until the group is saved. */
export interface ChoiceForm {
  id: string;
  name: string;
  price: string;
  available: boolean;
}
export interface GroupForm {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  choices: ChoiceForm[];
}

export const newChoice = (): ChoiceForm => ({id: newId(), name: '', price: '', available: true});
export const newGroup = (): GroupForm => ({id: newId(), name: '', minSelect: 1, maxSelect: 1, choices: [newChoice(), newChoice()]});
export const groupForm = (group: OptionGroup): GroupForm => ({
  ...group,
  choices: group.choices.map(({id, name, priceDeltaPaise, available}) => ({
    id,
    name,
    available,
    price: priceDeltaPaise ? String(priceDeltaPaise / 100) : '',
  })),
});

/** "60" or "60.50" in paise; empty is free, null is not a price. */
function paise(price: string): number | null {
  const typed = price.trim();
  if (!typed) {
    return 0;
  }
  const value = /^\d{1,5}(\.\d{1,2})?$/.test(typed) ? Math.round(Number(typed) * 100) : NaN;
  return value <= PRICE_MAX_PAISE ? value : null;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The group as it will be saved, or the first thing to fix. Choices left without a name are dropped. */
export function finishGroup(form: GroupForm, others: readonly OptionGroup[]): {group: OptionGroup} | {problem: string} {
  const name = form.name.trim();
  if (!name) {
    return {problem: 'Give the group a name, such as Size.'};
  }
  if (others.some(other => other.id !== form.id && same(other.name, name))) {
    return {problem: `This dish already has a group called ${name}.`};
  }
  const typed = form.choices.filter(choice => choice.name.trim() || choice.price.trim());
  if (!typed.length) {
    return {problem: 'Add at least one choice.'};
  }
  for (const [index, choice] of typed.entries()) {
    if (!choice.name.trim()) {
      return {problem: 'Every choice needs a name.'};
    }
    if (typed.findIndex(other => same(other.name, choice.name)) !== index) {
      return {problem: `${choice.name.trim()} is there twice.`};
    }
    if (paise(choice.price) === null) {
      return {problem: `Check the extra price of ${choice.name.trim()}. It can be 0 to 10,000 rupees.`};
    }
  }
  if (form.minSelect > form.maxSelect) {
    return {problem: 'The most a customer can pick is lower than the least.'};
  }
  if (form.maxSelect > typed.length) {
    return {problem: `Customers can pick up to ${form.maxSelect}, but the group has only ${typed.length} ${typed.length === 1 ? 'choice' : 'choices'}.`};
  }
  return {
    group: {
      id: form.id,
      name,
      minSelect: form.minSelect,
      maxSelect: form.maxSelect,
      choices: typed.map(choice => ({
        id: choice.id,
        name: choice.name.trim(),
        priceDeltaPaise: paise(choice.price) ?? 0,
        available: choice.available,
      })),
    },
  };
}

/** "Customer must pick exactly 1", "Customer may pick up to 2". */
export function chefGroupRule({minSelect, maxSelect}: Pick<OptionGroup, 'minSelect' | 'maxSelect'>): string {
  if (minSelect === 0) {
    return `Customer may pick up to ${maxSelect}`;
  }
  return minSelect === maxSelect ? `Customer must pick exactly ${minSelect}` : `Customer must pick ${minSelect} to ${maxSelect}`;
}

export const choicesInput = ({groups, mealPeriods}: ChefChoicesDraft): ChefDishOptionsInput => ({
  groups: groups.map(group => ({
    ...keptId(group.id),
    name: group.name,
    minSelect: group.minSelect,
    maxSelect: group.maxSelect,
    choices: group.choices.map(({id, name, priceDeltaPaise, available}) => ({...keptId(id), name, priceDeltaPaise, available})),
  })),
  mealPeriods,
});

export const choicesDraft = ({groups, mealPeriods}: DishOptions): ChefChoicesDraft => ({groups, mealPeriods});

export const sameChoices = (a: ChefChoicesDraft, b: ChefChoicesDraft) =>
  JSON.stringify(a.groups) === JSON.stringify(b.groups) &&
  [...a.mealPeriods].sort().join() === [...b.mealPeriods].sort().join();
