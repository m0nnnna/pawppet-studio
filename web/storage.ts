export const stored = (key: string) => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } };
export const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private window */ } };
