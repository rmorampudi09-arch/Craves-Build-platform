import {Alert, Linking} from 'react-native';
import {callPhone} from './callPhone';

describe('callPhone', () => {
  afterEach(() => jest.restoreAllMocks());

  it('starts the call without a message', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await callPhone('+919000000000');
    expect(open).toHaveBeenCalledWith('tel:+919000000000');
    expect(alert).not.toHaveBeenCalled();
  });

  it('shows the number on a device that cannot call', async () => {
    jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('Unable to open URL'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await callPhone('+919000000000');
    expect(alert).toHaveBeenCalledWith('Calling is not available here', 'Call +919000000000 from your phone.');
  });
});
