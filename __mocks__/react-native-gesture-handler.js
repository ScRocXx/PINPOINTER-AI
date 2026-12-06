/**
 * Mock of react-native-gesture-handler.
 *
 * - GestureHandlerRootView passes its children through.
 * - Gesture.* builders record their settings (`config`) and callbacks
 *   (`handlers`); composed gestures keep their parts in `gestures`.
 * - GestureDetector passes its child through with the gesture on it as a
 *   `gesture` prop, so a test can find a view's gestures and fire them:
 *     const tap = findGesture(screen.getByTestId('x').props.gesture, g => g.type === 'Tap');
 *     tap.handlers.onEnd({ x: 10, y: 10 }, true);
 */
const React = require('react');

const GestureHandlerRootView = (props) =>
  React.createElement(React.Fragment, null, props.children);

const CONFIG_METHODS = [
  'runOnJS', 'enabled', 'shouldCancelWhenOutside', 'hitSlop', 'withTestId', 'withRef',
  'cancelsTouchesInView', 'manualActivation', 'simultaneousWithExternalGesture',
  'requireExternalGestureToFail', 'blocksExternalGesture', 'minPointers', 'maxPointers',
  'activeOffsetX', 'activeOffsetY', 'failOffsetX', 'failOffsetY', 'minDistance',
  'minVelocity', 'minVelocityX', 'minVelocityY', 'averageTouches', 'activateAfterLongPress',
  'numberOfTaps', 'maxDistance', 'maxDuration', 'maxDelay', 'maxDeltaX', 'maxDeltaY',
  'minDuration', 'direction', 'numberOfPointers', 'disallowInterruption',
];
const HANDLER_METHODS = [
  'onBegin', 'onStart', 'onUpdate', 'onChange', 'onEnd', 'onFinalize',
  'onTouchesDown', 'onTouchesMove', 'onTouchesUp', 'onTouchesCancelled',
];

function MockGesture(type) {
  this.type = type;
  this.config = {};
  this.handlers = {};
}
CONFIG_METHODS.forEach((name) => {
  MockGesture.prototype[name] = function (value) {
    this.config[name] = value;
    return this;
  };
});
HANDLER_METHODS.forEach((name) => {
  MockGesture.prototype[name] = function (callback) {
    this.handlers[name] = callback;
    return this;
  };
});

function MockComposed(type, gestures) {
  this.type = type;
  this.gestures = gestures;
}

const make = (type) => () => new MockGesture(type);
const compose = (type) => (...gestures) => new MockComposed(type, gestures);

const Gesture = {
  Tap: make('Tap'),
  Pan: make('Pan'),
  Pinch: make('Pinch'),
  Rotation: make('Rotation'),
  Fling: make('Fling'),
  LongPress: make('LongPress'),
  ForceTouch: make('ForceTouch'),
  Native: make('Native'),
  Manual: make('Manual'),
  Hover: make('Hover'),
  Simultaneous: compose('Simultaneous'),
  Exclusive: compose('Exclusive'),
  Race: compose('Race'),
};

const GestureDetector = ({ gesture, children }) =>
  React.cloneElement(React.Children.only(children), { gesture });

module.exports = {
  GestureHandlerRootView,
  GestureDetector,
  Gesture,
  State: { UNDETERMINED: 0, BEGAN: 1, ACTIVE: 4, END: 5 },
  Directions: { RIGHT: 1, LEFT: 2, UP: 4, DOWN: 8 },
  default: { GestureHandlerRootView },
};
