/** Id of the listbox the @ dropdown renders. */
export const AT_MENTION_LISTBOX_ID = "at-mention-listbox";

/** Id of one option in the @ dropdown, for aria-activedescendant. */
export function atMentionOptionId(index: number): string {
  return `${AT_MENTION_LISTBOX_ID}-option-${index}`;
}

/** What a screen reader hears when the list of results changes. */
export function atMentionCountMessage(count: number): string {
  if (count <= 0) return "No results";
  return count === 1 ? "1 result" : `${count} results`;
}

/** What a screen reader hears when the highlighted result changes. */
export function atMentionSelectionMessage(
  title: string,
  index: number,
  count: number,
): string {
  return `${title}, ${index + 1} of ${count}`;
}
