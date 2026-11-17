/* global jest -- this file runs inside jest, which supplies it */
// React Native's own test stand-in for AppState has no real state. The app checks that it is on screen right before
// any outward step (rule 43l), so tests start "active"; a test sets AppState.currentState to 'background' to check
// that nothing is shown once the person has left.
jest.mock('react-native/Libraries/AppState/AppState', () => ({
  __esModule: true,
  default: {
    currentState: 'active',
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
    removeEventListener: jest.fn(),
  },
}));
