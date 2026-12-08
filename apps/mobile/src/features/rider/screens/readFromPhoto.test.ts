import {readBank, readName, readPlate} from './SignUpForms';

describe('what a document photo fills', () => {
  it('takes a name of two letters or more', () => {
    expect(readName({name: '  Ravi   Kumar '})).toBe('Ravi Kumar');
    expect(readName({name: 'R'})).toBeNull();
    expect(readName({})).toBeNull();
  });
  it('takes a number plate only in a real plate shape', () => {
    expect(readPlate({vehicleNumber: 'ts 09-ab 1234'})).toBe('TS09AB1234');
    expect(readPlate({vehicleNumber: 'HELLO'})).toBeNull();
  });
  it('takes an account number, an IFSC, or both', () => {
    expect(readBank({accountNumber: '3012 4567 8901', ifsc: 'sbin0011234'})).toEqual({account: '301245678901', ifsc: 'SBIN0011234'});
    expect(readBank({accountNumber: '12', ifsc: 'SBIN0011234'})).toEqual({ifsc: 'SBIN0011234'});
    expect(readBank({accountNumber: '12', ifsc: 'nope'})).toBeNull();
  });
});
