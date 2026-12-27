import { describe, expect, it } from 'vitest';
import {
  THEME_META_COLORS,
  THEME_STORAGE_KEY,
  applyThemeToDocument,
  readStoredThemePreference,
  resolveTheme,
  saveThemePreference,
  type StorageLike,
} from './theme';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key, value) {
      map.set(key, value);
    },
  };
}

describe('theme manager', () => {
  it('defaults to system when storage is empty, corrupt, or throws', () => {
    expect(readStoredThemePreference(createMemoryStorage())).toBe('system');
    expect(
      readStoredThemePreference(createMemoryStorage({ [THEME_STORAGE_KEY]: 'neon-purple' })),
    ).toBe('system');

    const throwingStorage: StorageLike = {
      getItem() {
        throw new Error('SecurityError');
      },
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    expect(readStoredThemePreference(throwingStorage)).toBe('system');
    expect(() => saveThemePreference('light', throwingStorage)).not.toThrow();
  });

  it('persists and reads light, dark, and system preferences cleanly', () => {
    const storage = createMemoryStorage();
    saveThemePreference('light', storage);
    expect(readStoredThemePreference(storage)).toBe('light');

    saveThemePreference('dark', storage);
    expect(readStoredThemePreference(storage)).toBe('dark');

    saveThemePreference('system', storage);
    expect(readStoredThemePreference(storage)).toBe('system');
  });

  it('resolves explicit themes and tracks OS preference when set to system', () => {
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('system', 'dark')).toBe('dark');
  });

  it('applies resolved theme classes, dataset attributes, colorScheme, and theme-color meta', () => {
    const classSet = new Set<string>(['dark']);
    let metaContent = '#090D11';

    const fakeDoc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: { colorScheme: '' },
        classList: {
          toggle(token: string, force?: boolean) {
            if (force === true) {
              classSet.add(token);
            } else if (force === false) {
              classSet.delete(token);
            }
          },
        },
      },
      querySelector(selector: string) {
        if (selector === 'meta[name="theme-color"]') {
          return {
            setAttribute(name: string, value: string) {
              if (name === 'content') {
                metaContent = value;
              }
            },
          };
        }
        return null;
      },
    } as unknown as Document;

    applyThemeToDocument('light', 'light', fakeDoc);
    expect(fakeDoc.documentElement.dataset.theme).toBe('light');
    expect(fakeDoc.documentElement.dataset.themePreference).toBe('light');
    expect(fakeDoc.documentElement.style.colorScheme).toBe('light');
    expect(classSet.has('light')).toBe(true);
    expect(classSet.has('dark')).toBe(false);
    expect(metaContent).toBe(THEME_META_COLORS.light);

    applyThemeToDocument('dark', 'system', fakeDoc);
    expect(fakeDoc.documentElement.dataset.theme).toBe('dark');
    expect(fakeDoc.documentElement.dataset.themePreference).toBe('system');
    expect(fakeDoc.documentElement.style.colorScheme).toBe('dark');
    expect(classSet.has('dark')).toBe(true);
    expect(classSet.has('light')).toBe(false);
    expect(metaContent).toBe(THEME_META_COLORS.dark);
  });
});
