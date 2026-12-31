import { isRecord } from "./is-record";

/**
 * Whether two settings drafts say the same thing, so closing Settings would
 * lose nothing. Key order never matters: the panels rebuild their objects from
 * forms and files, and only the values do. A key set to `undefined` equals an
 * absent key, as in JSON. Arrays keep their order, because a list may be ordered.
 */
export function sameSettingsDraft(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => sameSettingsDraft(value, right[index]));
  }
  if (!isRecord(left) || !isRecord(right)) return false;
  const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined);
  const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined);
  return leftKeys.length === rightKeys.length
    && leftKeys.every((key) => Object.hasOwn(right, key) && sameSettingsDraft(left[key], right[key]));
}
