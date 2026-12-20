import type { AppThunkDispatch, RootState, ThunkExtrasType } from "../store";

/** A thunk function, as `redux-thunk` calls it */
export type AppThunk<R = void> = (
  dispatch: AppThunkDispatch,
  getState: () => RootState,
  extra: ThunkExtrasType,
) => R;
