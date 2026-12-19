export const PILL_TOOLS = ['Ask', 'Style', 'Scope', 'More'] as const;

export type PillTool = (typeof PILL_TOOLS)[number];

export type PillState = {
  active: PillTool | null;
};

export type PillAction =
  | { type: 'pressTool'; tool: PillTool }
  | { type: 'openTool'; tool: PillTool }
  | { type: 'collapse' };

export const initialPillState: PillState = { active: null };

export function pillReducer(state: PillState, action: PillAction): PillState {
  switch (action.type) {
    case 'pressTool':
      return { active: state.active === action.tool ? null : action.tool };
    case 'openTool':
      return { active: action.tool };
    case 'collapse':
      return { active: null };
  }
}

export function pillToolVisible(state: PillState, tool: PillTool): boolean {
  return state.active === tool;
}

export function pillExpanded(state: PillState): boolean {
  return state.active !== null;
}
