## New

- In the terminal agent, a loop can note the files each finished item left uncommitted. Set `CONTINUOUS_LOOP_CLEAN_STATE=1` before starting a loop from a plan. The next item's task list then shows "left uncommitted: ..." under the finished item (up to 20 files). It only informs: nothing is committed and nothing is blocked. It is off by default.
