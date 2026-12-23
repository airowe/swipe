import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { PanResponder, type PanResponderInstance } from 'react-native';
import { reorderList, type AdjustModel, type AdjustValues, type ReorderChild } from '../../shared/adjust';
import type { OverlayFrame } from './designOverlay';
import type { ResizePan } from './FrameOverlays';
import { childIndexAt, evenChildBands, reorderTargetIndex, type ChildBand } from './reorderDrag';
import { RESIZE_DIRS, resizeFromDrag, type ResizeDir } from './resizeHandles';

const MIN_ADJUST_WIDTH = 40;
const MIN_ADJUST_HEIGHT = 24;

export type ReorderDrag = { from: number; pointerY: number };

type AdjustGesturesInput = {
  frame: OverlayFrame;
  model: AdjustModel | null;
  values: AdjustValues;
  modelRef: RefObject<AdjustModel | null>;
  valuesRef: RefObject<AdjustValues>;
  applyValues: (next: AdjustValues) => void;
};

export type AdjustGestures = {
  resizePans: ResizePan[];
  reorderChildren: ReorderChild[];
  reorderBands: ChildBand[];
  reorderDrag: ReorderDrag | null;
  reorderPan: PanResponderInstance;
};

// Direct manipulation on the component's frame while styling: resize handles on
// its edges and corners, and dragging its children into a new order.
export function useAdjustGestures({
  frame,
  model,
  values,
  modelRef,
  valuesRef,
  applyValues,
}: AdjustGesturesInput): AdjustGestures {
  const [reorderDrag, setReorderDrag] = useState<ReorderDrag | null>(null);
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const widthDragStartRef = useRef(0);
  const heightDragStartRef = useRef(0);

  const resizeHandle = useCallback(
    (dir: ResizeDir) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          const current = modelRef.current;
          const start = valuesRef.current;
          widthDragStartRef.current = start.width ?? current?.width?.value ?? Math.round(frameRef.current.width);
          heightDragStartRef.current = start.height ?? current?.height?.value ?? Math.round(frameRef.current.height);
        },
        onPanResponderMove: (_, gesture) => {
          const next = resizeFromDrag({
            startWidth: widthDragStartRef.current,
            startHeight: heightDragStartRef.current,
            minWidth: MIN_ADJUST_WIDTH,
            minHeight: MIN_ADJUST_HEIGHT,
            dir,
            dx: gesture.dx,
            dy: gesture.dy,
          });
          applyValues({ ...valuesRef.current, width: next.width, height: next.height });
        },
      }),
    [applyValues, modelRef, valuesRef],
  );
  const resizePans = useMemo(
    () => RESIZE_DIRS.map((dir) => ({ dir, panHandlers: resizeHandle(dir).panHandlers })),
    [resizeHandle],
  );

  const reorderChildren = model?.reorder.reorderable ? model.reorder.children : [];
  const reorderBands = evenChildBands(frame.top, frame.height, reorderChildren.length);
  const reorderOrder = values.order ?? reorderChildren.map((child) => child.index);
  const reorderStateRef = useRef({ bands: reorderBands, order: reorderOrder });
  reorderStateRef.current = { bands: reorderBands, order: reorderOrder };
  const applyValuesRef = useRef(applyValues);
  applyValuesRef.current = applyValues;
  const reorderPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          const pointerY = event.nativeEvent.pageY;
          setReorderDrag({ from: childIndexAt(pointerY, reorderStateRef.current.bands), pointerY });
        },
        onPanResponderMove: (event) => {
          const pointerY = event.nativeEvent.pageY;
          setReorderDrag((current) => (current ? { ...current, pointerY } : current));
        },
        onPanResponderRelease: (event) => {
          const pointerY = event.nativeEvent.pageY;
          setReorderDrag((current) => {
            if (current) {
              const state = reorderStateRef.current;
              const target = reorderTargetIndex(current.from, pointerY, state.bands);
              if (target !== current.from) {
                applyValuesRef.current({
                  ...valuesRef.current,
                  order: reorderList(state.order, current.from, target),
                });
              }
            }
            return null;
          });
        },
        onPanResponderTerminate: () => setReorderDrag(null),
      }),
    [valuesRef],
  );

  return { resizePans, reorderChildren, reorderBands, reorderDrag, reorderPan };
}
