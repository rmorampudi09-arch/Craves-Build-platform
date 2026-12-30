import {cardColumns, pageMargin} from '../../design/responsive';

it.each([
  // window width, cards per row, side margin
  [320, 1, 0], // iPad split view, small phone
  [430, 1, 0], // largest iPhone
  [744, 2, 12], // iPad mini upright
  [1024, 2, 152], // 13-inch iPad upright
  [1133, 3, 207], // iPad mini sideways
  [1366, 3, 323], // 13-inch iPad sideways
])('fits a %i wide window', (width, columns, margin) => {
  expect(cardColumns(width)).toBe(columns);
  expect(pageMargin(width)).toBe(margin);
});
