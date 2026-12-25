import { useCallback, useMemo, useRef, useState, type RefObject } from 'react';
import { PanResponder, type PanResponderInstance } from 'react-native';
import { reorderList, type AdjustModel, type AdjustValues, type ReorderChild } from '../../shared/adjust';
import type { StepDirection } from './adjustable';
import type { OverlayFrame } from './designOverlay';
import type { ResizePan } from './FrameOverlays';
import { childIndexAt, evenChildBands, reorderTargetIndex, type ChildBand } from './reorderDrag';
import { RESIZE_DIRS, resizeFromDrag, type ResizeDir } from './resizeHandles';

const MIN_ADJUST_WIDTH = 40;
const MIN_ADJUST_HEIGHT = 24;
const RESIZE_STEP = 8;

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
  reorderLabels: string[];
  moveChildDown: (position: number) => void;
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

  const startSize = useCallback(() => {
    const { width, height } = valuesRef.current;
    const current = modelRef.current;
    return {
      width: width ?? current?.width?.value ?? Math.round(frameRef.current.width),
      height: height ?? current?.height?.value ?? Math.round(frameRef.current.height),
    };
  }, [modelRef, valuesRef]);

  const stepResize = useCallback(
    (dir: ResizeDir, direction: StepDirection) => {
      const start = startSize();
      const next = resizeFromDrag({
        startWidth: start.width,
        startHeight: start.height,
        minWidth: MIN_ADJUST_WIDTH,
        minHeight: MIN_ADJUST_HEIGHT,
        dir,
        dx: (dir.includes('w') ? -1 : 1) * direction * RESIZE_STEP,
        dy: (dir.includes('n') ? -1 : 1) * direction * RESIZE_STEP,
      });
      applyValues({ ...valuesRef.current, ...next });
    },
    [applyValues, startSize, valuesRef],
  );

  const resizeHandle = useCallback(
    (dir: ResizeDir) =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          const start = startSize();
          widthDragStartRef.current = start.width;
          heightDragStartRef.current = start.height;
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
    [applyValues, startSize, valuesRef],
  );
  const resizePans = useMemo(
    () =>
      RESIZE_DIRS.map((dir) => ({
        dir,
        panHandlers: resizeHandle(dir).panHandlers,
        onStep: (direction: StepDirection) => stepResize(dir, direction),
      })),
    [resizeHandle, stepResize],
  );

  const reorderChildren = model?.reorder.reorderable ? model.reorder.children : [];
  const reorderBands = evenChildBands(frame.top, frame.height, reorderChildren.length);
  const reorderOrder = values.order ?? reorderChildren.map((child) => child.index);
  const reorderLabels = reorderOrder.map(
    (index) => reorderChildren.find((child) => child.index === index)?.label ?? `item ${index + 1}`,
  );
  const moveChildDown = (position: number) =>
    applyValues({ ...valuesRef.current, order: reorderList(reorderOrder, position, position + 1) });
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

  return { resizePans, reorderChildren, reorderLabels, moveChildDown, reorderBands, reorderDrag, reorderPan };
}
