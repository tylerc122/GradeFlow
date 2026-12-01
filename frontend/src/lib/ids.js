let n = 0;
/** Short unique id for list rows (categories, assignments, courses). Never sent to the server. */
export const uid = (prefix = "id") => `${prefix}-${Date.now().toString(36)}-${(n++).toString(36)}`;
