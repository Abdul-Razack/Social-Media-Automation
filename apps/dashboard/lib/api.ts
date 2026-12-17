export class ApiError extends Error {}

/** Calls the backend from the browser, and turns failures into a readable message. */
export async function api<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError("Can't reach the server. Check your connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (response.status === 429) {
    throw new ApiError("Too many tries. Wait a minute, then try again.");
  }
  if (!response.ok) {
    throw new ApiError(data?.message ?? "Something went wrong. Try again.");
  }
  return data as T;
}
