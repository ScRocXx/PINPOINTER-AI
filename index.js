/**
 * @format
 */
import 'react-native-gesture-handler';
import {AppRegistry} from 'react-native';
import App from './src/App';
import {name as appName} from './app.json';
import {
  BACKGROUND_TASK_KEY,
  runBackgroundIndexing,
} from './src/services/BackgroundIndexingTask';
import {KEEP_TASK_KEY, runKeepAliveTask} from './src/services/ForegroundIndexing';

AppRegistry.registerComponent(appName, () => App);
// Started by Android's IndexingJobService while the phone is charging.
AppRegistry.registerHeadlessTask(BACKGROUND_TASK_KEY, () => runBackgroundIndexing);
// Started by IndexingForegroundService: keeps indexing going after the person leaves the app.
AppRegistry.registerHeadlessTask(KEEP_TASK_KEY, () => runKeepAliveTask);
