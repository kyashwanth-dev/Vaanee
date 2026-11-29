const API_URL = import.meta.env.VITE_API_URL ?? "https://rebate-unlock-workout-love.trycloudflare.com";
console.log("API_URL:", API_URL);
export async function api(path, { token, ...options } = {}) {
  const response = await fetch(`${API_URL}/api${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options?.headers,
    },
  });
  if (response.status === 204) return null;
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message ?? "Request failed.");
  return body;
}

export { API_URL };
