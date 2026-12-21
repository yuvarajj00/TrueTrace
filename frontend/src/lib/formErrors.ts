import { ApiProblemError } from "./errors";

export interface FormFeedback {
  banner: string;
  fields: Record<string, string>;
}

export function extractProblemFeedback(
  err: unknown,
  fallbackMessage = "Unable to complete request. Please try again.",
): FormFeedback {
  if (err instanceof ApiProblemError) {
    const fields: Record<string, string> = {};
    for (const item of err.problem.errors ?? []) {
      if (item.field) {
        fields[item.field] = item.message;
      }
    }
    const firstFieldEntry = Object.entries(fields)[0];
    const banner =
      err.message && err.message !== "Request validation failed."
        ? err.message
        : firstFieldEntry
          ? `${firstFieldEntry[0]}: ${firstFieldEntry[1]}`
          : err.message || fallbackMessage;
    return {
      banner,
      fields,
    };
  }
  if (err instanceof Error && err.message) {
    return { banner: err.message, fields: {} };
  }
  return { banner: fallbackMessage, fields: {} };
}
