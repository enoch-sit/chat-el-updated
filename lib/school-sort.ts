// Pinyin collation also covers Traditional Chinese characters.
const pinyinCollator = new Intl.Collator("zh-Hans-CN-u-co-pinyin", { numeric: true });

/** Returns a copy of `schools` sorted by name in pinyin order (for filter dropdowns). */
export function sortSchoolsByPinyin<T extends { name: string }>(schools: readonly T[]): T[] {
  return [...schools].sort((a, b) => pinyinCollator.compare(a.name, b.name));
}
