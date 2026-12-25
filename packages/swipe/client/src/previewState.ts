import type { HomeLinkResult, PullRequestResult, VersionPayload } from './redesignClient';

export type PreviewStatus = 'idle' | 'streaming' | 'ready' | 'keeping' | 'kept' | 'error';

export type KeptVersion = {
  file: string;
  files?: string[];
  diff: string;
  tokenUsage?: { fromTheme: number; total: number };
  pullRequest?: PullRequestResult;
  link?: HomeLinkResult;
};

export type PreviewState = {
  status: PreviewStatus;
  jobId: string | null;
  versions: VersionPayload[];
  selected: number;
  userMoved: boolean;
  dropped: number;
  probeDropped: number;
  error: string | null;
  kept: KeptVersion | null;
  plan: string | null;
  question: string | null;
  failureReason?: string;
};

export type PreviewAction =
  | { type: 'start' }
  | { type: 'plan'; plan: string }
  | { type: 'question'; question: string }
  | { type: 'version'; jobId: string; version: VersionPayload; dropped: number }
  | { type: 'done'; jobId: string; dropped: number; failureReason?: string }
  | { type: 'drop' }
  | { type: 'move'; delta: number }
  | { type: 'keepStart' }
  | {
      type: 'keepDone';
      file: string;
      diff: string;
      files?: string[];
      tokenUsage?: { fromTheme: number; total: number };
      pullRequest?: PullRequestResult;
      link?: HomeLinkResult;
    }
  | { type: 'keepError'; error: string }
  | { type: 'discard' }
  | { type: 'streamError'; error: string };

export const initialState: PreviewState = {
  status: 'idle',
  jobId: null,
  versions: [],
  selected: -1,
  userMoved: false,
  dropped: 0,
  probeDropped: 0,
  error: null,
  kept: null,
  plan: null,
  question: null,
};

function wrap(index: number, count: number): number {
  return ((index % count) + count) % count;
}

export function previewReducer(state: PreviewState, action: PreviewAction): PreviewState {
  switch (action.type) {
    case 'start':
      return { ...initialState, status: 'streaming' };
    case 'plan':
      return { ...state, plan: action.plan };
    case 'question':
      return {
        ...state,
        question: action.question,
        plan: null,
        versions: [],
        selected: -1,
        userMoved: false,
        status: 'ready',
      };
    case 'version': {
      if (state.status === 'kept') return state;
      const versions = [...state.versions, action.version];
      const stay = (state.userMoved || state.status === 'keeping') && state.selected >= 0;
      return {
        ...state,
        jobId: action.jobId,
        versions,
        selected: stay ? state.selected : versions.length - 1,
        dropped: action.dropped + state.probeDropped,
      };
    }
    case 'done':
      return {
        ...state,
        jobId: action.jobId,
        dropped: action.dropped + state.probeDropped,
        failureReason: action.failureReason,
        status: state.status === 'streaming' ? 'ready' : state.status,
      };
    case 'drop':
      return { ...state, dropped: state.dropped + 1, probeDropped: state.probeDropped + 1 };
    case 'move': {
      if (state.versions.length === 0) return state;
      if (state.status !== 'streaming' && state.status !== 'ready' && state.status !== 'error') {
        return state;
      }
      return {
        ...state,
        selected: wrap(state.selected + action.delta, state.versions.length),
        userMoved: true,
      };
    }
    case 'keepStart':
      if (state.selected < 0 || state.versions.length === 0) return state;
      if (state.status === 'keeping' || state.status === 'kept') return state;
      return { ...state, status: 'keeping', error: null };
    case 'keepDone':
      return {
        ...state,
        status: 'kept',
        kept: {
          file: action.file,
          ...(action.files ? { files: action.files } : {}),
          diff: action.diff,
          ...(action.tokenUsage ? { tokenUsage: action.tokenUsage } : {}),
          ...(action.pullRequest ? { pullRequest: action.pullRequest } : {}),
          ...(action.link ? { link: action.link } : {}),
        },
        error: null,
      };
    case 'keepError':
      return { ...state, status: 'ready', error: action.error };
    case 'discard':
      return initialState;
    case 'streamError':
      if (state.status === 'keeping' || state.status === 'kept') return state;
      return { ...state, status: 'error', error: action.error };
  }
}

export function currentVersion(state: PreviewState): VersionPayload | null {
  if (state.selected < 0 || state.selected >= state.versions.length) return null;
  return state.versions[state.selected];
}

export function versionsShowing(state: PreviewState): boolean {
  return state.versions.length > 0;
}

export function counterText(state: PreviewState): string {
  if (state.versions.length === 0 || state.selected < 0) return '';
  return `${state.selected + 1} / ${state.versions.length}`;
}

export function stripLabel(state: PreviewState): string {
  const version = currentVersion(state);
  if (!version) return '';
  return `${state.selected + 1} of ${state.versions.length} · ${version.direction}`;
}
