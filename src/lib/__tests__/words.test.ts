// The word for an estimate follows the phone's region: Quote in the UK, Ireland, Australia and New Zealand.
const load = (tag: string, regionCode?: string) => {
  jest.resetModules();
  jest.doMock('expo-localization', () => ({ getLocales: () => [{ languageTag: tag, regionCode }] }));
  return require('../words') as typeof import('../words');
};

test('UK phone says Quote', () => {
  expect(load('en-GB', 'GB').Est).toBe('Quote');
  expect(load('en-AU', 'AU').est).toBe('quote');
  expect(load('en-GB').Est).toBe('Quote'); // region read from the tag when regionCode is missing
});

test('US and other phones say Estimate', () => {
  expect(load('en-US', 'US').Est).toBe('Estimate');
  expect(load('de-DE', 'DE').est).toBe('estimate');
});

test('UK PDF title says QUOTE', () => {
  load('en-GB', 'GB');
  const { title } = require('../model');
  expect(title('EST')).toBe('Quote');
});

test('rating prompt only at the 1st and 5th send', () => {
  jest.resetModules();
  jest.doMock('expo-store-review', () => ({}));
  const { askedBefore, shouldAsk } = require('../rate');
  expect([0, 1, 2, 4, 5, 6, 50].filter(n => shouldAsk(n, askedBefore(n - 1)))).toEqual([1, 5]);
});

test('tax is VAT in the UK, GST in Australia, Tax in the US', () => {
  expect(load('en-GB', 'GB').Tax).toBe('VAT');
  expect(load('en-AU', 'AU').Tax).toBe('GST');
  expect(load('en-US', 'US').Tax).toBe('Tax');
});
