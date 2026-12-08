import { vehicleTitle } from './vehicle-title';

describe('vehicleTitle', () => {
  it('joins make and model', () => {
    expect(vehicleTitle({ make: 'Toyota', model: 'Camry' })).toBe('Toyota Camry');
  });

  // A model is optional: «приеду на Тойоте» is a legitimate booking, and it must print without a tail.
  it('prints the make alone when the model is unknown', () => {
    expect(vehicleTitle({ make: 'Toyota', model: null })).toBe('Toyota');
  });

  // The whole reason this helper exists: a template string would put this word on a signed act.
  it('never renders the literal null', () => {
    expect(vehicleTitle({ make: 'Toyota', model: null })).not.toContain('null');
  });

  it('treats a blank model as no model at all', () => {
    expect(vehicleTitle({ make: 'Toyota', model: '   ' })).toBe('Toyota');
  });
});
