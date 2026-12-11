/**
 * E2E: the second React Native runtime the brownfield host shows under the
 * example when a scenario turns it on. Its native Hot Updater instance is
 * named `widget`, so its bundles, channel, and crash recovery stay apart from
 * the example's.
 *
 * @format
 */

import { AppRegistry } from 'react-native';

// A widget crash bundle throws while this runtime loads, before its first
// content, so the fatal belongs to the widget alone. The guard runs before the
// widget's app is required, so a `crash-at-load` bundle throws before this
// runtime's HotUpdater module exists.
const { maybeCrashForE2E } = require('./src/widgetApp/patchSurface');

maybeCrashForE2E();

const { WidgetApp } = require('./src/widgetApp');

AppRegistry.registerComponent('HotUpdaterWidget', () => WidgetApp);
