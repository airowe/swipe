import { describe, expect, it } from 'bun:test';
import { PILL_TOOLS, initialPillState, pillReducer, pillToolVisible } from './pillState';

describe('pillState', () => {
  it('lists the four toolbar tools in order', () => {
    expect(PILL_TOOLS).toEqual(['Ask', 'Style', 'Scope', 'More']);
  });

  it('starts with the toolbar only and no tool open', () => {
    expect(initialPillState).toEqual({ active: null });
    for (const tool of PILL_TOOLS) expect(pillToolVisible(initialPillState, tool)).toBe(false);
  });

  it('opens a tool when its icon is tapped', () => {
    const state = pillReducer(initialPillState, { type: 'pressTool', tool: 'Ask' });
    expect(state.active).toBe('Ask');
    expect(pillToolVisible(state, 'Ask')).toBe(true);
    expect(pillToolVisible(state, 'Style')).toBe(false);
  });

  it('closes the open tool when its icon is tapped again', () => {
    const open = pillReducer(initialPillState, { type: 'pressTool', tool: 'Style' });
    expect(pillReducer(open, { type: 'pressTool', tool: 'Style' })).toEqual({ active: null });
  });

  it('switches directly between tools', () => {
    let state = pillReducer(initialPillState, { type: 'pressTool', tool: 'Ask' });
    state = pillReducer(state, { type: 'pressTool', tool: 'Scope' });
    expect(state.active).toBe('Scope');
  });

  it('collapses to the toolbar only', () => {
    let state = pillReducer(initialPillState, { type: 'pressTool', tool: 'More' });
    state = pillReducer(state, { type: 'collapse' });
    expect(state).toEqual({ active: null });
  });

  it('can open a tool explicitly', () => {
    const state = pillReducer(initialPillState, { type: 'openTool', tool: 'Ask' });
    expect(state.active).toBe('Ask');
  });
});
