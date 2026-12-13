import { registerRootComponent } from 'expo';

import App from './App';

// registerRootComponent calls AppRegistry.registerComponent('main', () => App);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(App);

if (process.env.NODE_ENV === 'production' && typeof document !== 'undefined' && navigator.serviceWorker) {
  navigator.serviceWorker.register('/training-log-worker.js').catch(() => {
    // The online app still works when the browser doesn't allow offline caching.
  });
}
