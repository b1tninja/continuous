/**
 * A session scope (plans/design/session-runtime.md, section 3.3): a thunk
 * started in session A goes on reading and writing A after the person
 * switches to B.
 *
 *   - `getState()` is the root state with A's runtime in the `session` slot,
 *     whether A is shown or parked.
 *   - `dispatch` stamps `session/*` actions with `meta.sessionId`, and the
 *     root reducer wrapper (`middleware.ts`) routes them to A. A thunk
 *     function dispatched through it runs under the same scope.
 *   - When A has been closed, `getState()` is a tombstone whose
 *     `streamAborter` is already aborted, so a thunk in flight sees the abort
 *     through the checks it already makes and returns.
 *
 * Nothing starts a scope on its own: a thunk is scoped by `withSession`, or
 * by `scopeFor`. The scope middleware that would scope every UI thunk is
 * left to the pull request that parks a session from a user path, because
 * it changes what a late action of a replaced session does.
 */
import type { UnknownAction } from "@reduxjs/toolkit";
import { windowFieldsOf, type SessionRuntime } from "./runtime";
import { emptyRuntime } from "./runtimesSlice";
import { isSessionAction } from "./middleware";
import type { AppThunk } from "./thunkType";
import type { AppThunkDispatch, RootState, ThunkExtrasType } from "../store";

export interface SessionScope {
  readonly sessionId: string;
  /** Root state with this session's runtime in the `session` slot */
  getState(): RootState;
  /** Stamps `session/*` actions with the session id; runs thunks under it */
  dispatch: AppThunkDispatch;
  /** The extra argument a thunk under this scope receives */
  extra: ThunkExtrasType;
  /** Whether the session is shown or parked */
  isLive(): boolean;
}

/** The runtime of a session that is shown or parked, else undefined */
export const selectRuntime = (
  state: RootState,
  id: string,
): SessionRuntime | undefined =>
  state.session.id === id ? state.session : state.runtimes.parked[id];

/** Ids of the sessions alive in this window: the shown one, then parked */
export const selectLiveRuntimeIds = (state: RootState): string[] => [
  state.session.id,
  ...Object.keys(state.runtimes.parked),
];

const overlays = new WeakMap<object, Map<string, RootState>>();

function overlayOf(root: RootState, id: string): RootState {
  let byId = overlays.get(root);
  if (!byId) overlays.set(root, (byId = new Map()));
  let overlay = byId.get(id);
  if (!overlay) {
    const parked = root.runtimes.parked[id];
    const window = windowFieldsOf(root.session);
    const runtime = parked ?? tombstone(window, id);
    overlay = { ...root, session: { ...window, ...runtime } };
    byId.set(id, overlay);
  }
  return overlay;
}

/** What a closed session reads as: empty, with an aborter that has fired */
function tombstone(
  window: ReturnType<typeof windowFieldsOf>,
  id: string,
): SessionRuntime {
  const runtime = emptyRuntime(window, id);
  const aborter = new AbortController();
  aborter.abort(new Error("The session is closed"));
  return { ...runtime, streamAborter: aborter };
}

/**
 * The root state as session `id` sees it: `root` itself when the session is
 * shown, the overlay when it is parked, a tombstone when it is closed. Use
 * it for pure helpers that take a state, such as `selectActivityInput`.
 */
export function selectScopedRoot(root: RootState, id: string): RootState {
  return root.session.id === id ? root : overlayOf(root, id);
}

/** Dispatch and state of a store, as `scopeFor` needs them */
export interface ScopableStore {
  getState(): RootState;
  dispatch: (action: any) => any;
}

export function scopeFor(
  store: ScopableStore,
  sessionId: string,
  extra: ThunkExtrasType,
): SessionScope {
  const scopedExtra: ThunkExtrasType = { ...extra, sessionId };
  const getState = () => selectScopedRoot(store.getState(), sessionId);
  const dispatch = ((action: unknown) => {
    if (typeof action === "function") {
      return action(dispatch, getState, scopedExtra);
    }
    const plain = action as UnknownAction;
    if (plain && typeof plain === "object" && isSessionAction(plain)) {
      const meta = (plain as { meta?: object }).meta;
      return store.dispatch({ ...plain, meta: { ...meta, sessionId } });
    }
    return store.dispatch(action);
  }) as AppThunkDispatch;
  return {
    sessionId,
    getState,
    dispatch,
    extra: scopedExtra,
    isLive: () => selectRuntime(store.getState(), sessionId) !== undefined,
  };
}

/**
 * Runs a thunk under a session's scope, from anywhere: a row's button, a
 * router, a driver. The thunk gets the scope's `dispatch` and `getState`.
 */
export function withSession<R>(
  sessionId: string,
  thunk: AppThunk<R>,
): AppThunk<R> {
  return (dispatch, getState, extra) => {
    const scope = scopeFor({ getState, dispatch }, sessionId, extra);
    return thunk(scope.dispatch, scope.getState, scope.extra);
  };
}
