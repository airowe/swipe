export type LoadOrder = {
  start: () => () => boolean;
};

// Each load calls start, then asks once when it finishes whether its result may
// be shown: false once a load that started later has been shown.
export function createLoadOrder(): LoadOrder {
  let started = 0;
  let shown = 0;
  return {
    start() {
      started += 1;
      const turn = started;
      return () => {
        if (turn < shown) return false;
        shown = turn;
        return true;
      };
    },
  };
}
