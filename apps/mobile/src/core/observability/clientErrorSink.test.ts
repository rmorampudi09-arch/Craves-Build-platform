import {installClientErrorSink} from './clientErrorSink';
import {captureException, setObservabilitySink, trackScreen} from './observability';

const dev = globalThis as unknown as {__DEV__: boolean};
const fetchMock = jest.fn(async () => ({ok: true}));

beforeEach(() => {
  fetchMock.mockClear();
  (globalThis as unknown as {fetch: unknown}).fetch = fetchMock;
  setObservabilitySink(null);
});

afterEach(() => {
  dev.__DEV__ = true;
  setObservabilitySink(null);
});

test('a release build posts the error, and only its name, type and cleaned attributes', async () => {
  dev.__DEV__ = false;
  installClientErrorSink('rider');

  captureException(new TypeError('order 42 for +919999999999 failed'), 'render_error', {
    fatal: true,
    phone: '+919999999999',
  });
  trackScreen('Home');
  await Promise.resolve();

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, {method: string; body: string}];
  expect(url).toBe('https://craves.in/api/client-errors');
  expect(init.method).toBe('POST');
  expect(JSON.parse(init.body)).toEqual({
    app: 'rider',
    name: 'render_error',
    errorType: 'TypeError',
    attributes: {fatal: true},
  });
  expect(init.body).not.toContain('9999999999');
});

test('a failed send does not throw', async () => {
  dev.__DEV__ = false;
  fetchMock.mockRejectedValueOnce(new Error('offline'));
  installClientErrorSink('craves');
  expect(() => captureException(new Error('x'))).not.toThrow();
  await Promise.resolve();
});

test("a developer's build sends nothing", () => {
  dev.__DEV__ = true;
  installClientErrorSink('craves');
  captureException(new Error('x'));
  expect(fetchMock).not.toHaveBeenCalled();
});
