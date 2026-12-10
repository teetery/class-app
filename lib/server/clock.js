// All time-dependent code reads the clock through here so tests can move it.
export const clock = {
  now: () => Date.now(),
}
