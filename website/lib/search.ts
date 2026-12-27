export interface Item {
  title: string;
  /** Where it is, such as "Reference". */
  page: string;
  url: string;
  text: string;
}

/** The items that have every word, best first: names that start with the search, then names with every word, then text. */
export function search(items: Item[], query: string, most = 8): Item[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  const words = wanted.split(/\s+/);
  const rank = ({ title, page, text }: Item) => {
    const name = title.toLowerCase();
    if (name.startsWith(wanted)) return 0;
    if (words.every((word) => name.includes(word))) return 1;
    const all = `${name} ${page} ${text}`.toLowerCase();
    return words.every((word) => all.includes(word)) ? 2 : 3;
  };
  return items
    .map((item) => ({ item, rank: rank(item) }))
    .filter(({ rank }) => rank < 3)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, most)
    .map(({ item }) => {
      // Start the text near the first word that was found in it.
      const at = item.text.toLowerCase().indexOf(words[0]!);
      return at > 50 ? { ...item, text: `… ${item.text.slice(item.text.indexOf(" ", at - 40) + 1)}` } : item;
    });
}
