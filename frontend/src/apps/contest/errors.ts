import { ApiError } from "../../api.ts";
export const message = (error: unknown) => (error instanceof ApiError || error instanceof Error ? error.message : "Something went wrong");
