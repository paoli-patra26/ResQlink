/** Seed timestamps are relative to the moment the demo store is created. */
export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
export const ahead = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
