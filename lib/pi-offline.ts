/**
 * Whether pi's `PI_OFFLINE` is set, for every network request omp-web makes on
 * its own (model catalog refresh, plugin update checks, the Omp Web update check).
 *
 * pi reads the variable more than one way: its CLI and package manager take
 * only `1`, `true` or `yes`, while the SDK's `ModelRuntime`, which runs inside
 * omp-web's process, takes any value, empty included, as "never touch the
 * network". omp-web follows the runtime, so no request of omp-web's goes out
 * while the SDK in the same process stays offline.
 */
export function isPiOffline(): boolean {
  return process.env.PI_OFFLINE !== undefined;
}
