/**
 * 以整段文本为键的有界缓存，按最近使用淘汰。
 *
 * 虚拟列表滚回来会重新挂载同一段内容；键用完整文本，首尾相同但中间不同的内容不会串用结果。
 * 上限按键的字符数计：值的大小与文本长度成正比。
 */
export class TextKeyedCache<T> {
  private readonly entries = new Map<string, T>();
  private chars = 0;

  constructor(private readonly maxChars: number) {}

  get size(): number {
    return this.entries.size;
  }

  get(key: string): T | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: T): void {
    if (this.entries.delete(key)) this.chars -= key.length;
    if (key.length > this.maxChars) return;
    this.entries.set(key, value);
    this.chars += key.length;
    for (const oldest of this.entries.keys()) {
      if (this.chars <= this.maxChars) break;
      this.entries.delete(oldest);
      this.chars -= oldest.length;
    }
  }
}
