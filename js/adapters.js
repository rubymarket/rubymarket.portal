export class IdentityAdapter {
  async getTelegramRegistrationConfig() {
    const response = await fetch("/api/auth/telegram/config", { cache: "no-store" });
    if (!response.ok) throw new Error(`Identity service returned ${response.status}`);
    return response.json();
  }
  async beginTelegramVerification(employeeNumber) {
    const response = await fetch("/api/auth/telegram/challenges", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ employeeNumber }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Identity service returned ${response.status}`);
    return result;
  }
  async getTelegramVerificationStatus(token) {
    const response = await fetch(`/api/auth/telegram/challenges/${encodeURIComponent(token)}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Identity service returned ${response.status}`);
    return response.json();
  }
  async createPortalSession(token) {
    const response = await fetch(`/api/auth/telegram/challenges/${encodeURIComponent(token)}/session`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Identity service returned ${response.status}`);
    return result;
  }
  async getCurrentUser() {
    const response = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error(`Identity service returned ${response.status}`);
    return response.json();
  }
  async signOut() {
    const response = await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    return response.ok;
  }
}

export const adapters = {
  identity: new IdentityAdapter(),
};
