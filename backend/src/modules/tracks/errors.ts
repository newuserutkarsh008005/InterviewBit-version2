/** Answered by the app's error handler with this status and code. */
export const problem = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code });
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const uuidParam = (value: unknown, what: string) => {
  if (typeof value === "string" && UUID.test(value)) return value;
  throw problem(404, "NOT_FOUND_ITEM", `${what} not found`);
};
