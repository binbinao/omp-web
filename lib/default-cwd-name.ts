// The names of the folders Omp Web creates under the home folder, without
// Node imports, so the page can show where each one goes.

// "Use default directory" opens a fresh folder per day, ~/omp-cwd/<YYYYMMDD>.
// The date keeps a first-time user from landing in a folder that already holds
// their own data, and doubles as a daily scratch cwd.
export const DEFAULT_CWD_PARENT = "omp-cwd";

/** The no-project page's "Starter project", ~/omp-cwd/starter (lib/starter-project.ts). */
export const STARTER_DIR = "starter";

/** Local calendar date as YYYYMMDD, so the folder matches the user's "today". */
export function localDateStamp(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}
