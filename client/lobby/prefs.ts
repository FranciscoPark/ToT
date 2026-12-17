import { NAME_MAX_LENGTH } from '../../shared/index.ts';

/** The last nickname used on this browser (localStorage), so a returning player doesn't retype it. */
const KEY = 'tot.name';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const ls = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

export function loadName(storage: Store | null = ls()): string {
  try {
    return [...(storage?.getItem(KEY) ?? '')].slice(0, NAME_MAX_LENGTH).join('');
  } catch {
    return '';
  }
}

export function saveName(name: string, storage: Store | null = ls()): void {
  try {
    storage?.setItem(KEY, name);
  } catch {
    /* blocked storage */
  }
}
