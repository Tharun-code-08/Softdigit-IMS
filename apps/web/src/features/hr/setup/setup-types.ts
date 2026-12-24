export type SetupGroup = 'PEOPLE' | 'ATTENDANCE';
/** `MISSING` has to be done before the part starts. `LOOK` is worth a look and stops nothing. */
export type SetupState = 'DONE' | 'MISSING' | 'LOOK';
/** One line of GET /hr-setup-list, as planned. The server writes `text` and knows the page where the thing is entered. */
export type SetupLine = { key: string; group: SetupGroup; state: SetupState; count: number; text: string; to: string };
