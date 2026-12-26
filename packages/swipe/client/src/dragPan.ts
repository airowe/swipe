import { PanResponder, type PanResponderInstance } from 'react-native';

type DragPan = {
  enabled?: () => boolean;
  onDrag: (x: number, y: number) => void;
  onEnd?: () => void;
};

// Reports a drag in the coordinates of the view it started on. Android measures
// locationX from whatever view is under the finger now, so only the first touch
// can be trusted and the rest is added to it.
export function createDragPan({ enabled = () => true, onDrag, onEnd }: DragPan): PanResponderInstance {
  const start = { x: 0, y: 0 };
  return PanResponder.create({
    onStartShouldSetPanResponder: enabled,
    onMoveShouldSetPanResponder: enabled,
    onPanResponderGrant: (event) => {
      start.x = event.nativeEvent.locationX;
      start.y = event.nativeEvent.locationY;
      onDrag(start.x, start.y);
    },
    onPanResponderMove: (_, gesture) => onDrag(start.x + gesture.dx, start.y + gesture.dy),
    onPanResponderRelease: onEnd,
    onPanResponderTerminate: onEnd,
  });
}
