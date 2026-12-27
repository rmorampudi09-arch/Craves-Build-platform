import {setObservabilitySink} from './observability';

const CLIENT_ERRORS_URL = 'https://craves.in/api/client-errors';

/**
 * Sends each captured error to Craves's own log through the website (POST /api/client-errors). Only what
 * captureException already allows leaves the phone: the error's name and type and its cleaned attributes, never a
 * message or a stack. Screen and action events are not sent.
 */
export function installClientErrorSink(app: 'craves' | 'rider'): void {
  if (__DEV__) {
    return; // a developer's build must not write to production's log
  }
  setObservabilitySink({
    recordEvent() {},
    recordError(event) {
      // A failed send is dropped: reporting must never be the thing that breaks the app.
      return fetch(CLIENT_ERRORS_URL, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          app,
          name: event.name,
          errorType: event.errorType,
          attributes: event.attributes,
        }),
      }).then(
        () => undefined,
        () => undefined,
      );
    },
  });
}
