/** Typing into a field is not meant for the character. A list keeps the focus after a pick, so there the keys do work. */
export const busy = (at: EventTarget | null): boolean => at instanceof HTMLElement && at.matches("textarea, [contenteditable], input:not([type=range]):not([type=checkbox])");
