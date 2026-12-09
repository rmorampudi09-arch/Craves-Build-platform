import {photoTextFor} from './photoText';

it('gives Telugu words on a Telugu phone and English otherwise', () => {
  expect(photoTextFor('te-IN').menuRead).toBe('మెనూ ఫోటో నుండి వంటకాలు చదవండి');
  expect(photoTextFor('en-IN').menuRead).toBe('Read dishes from a menu photo');
  expect(photoTextFor('hi-IN').use).toBe('Use');
});
