import {apiRequest} from "./api.js";
const request=(path,options={})=>apiRequest("/admin"+path,options);
export const adminApi = {
 getActivePolicy:()=>request("/policies/active"),
 publishPolicy:definition=>request("/policies",{method:"POST",body:JSON.stringify(definition)}),
  /**
   * Fetches paginated user accounts.
   * @param {{ page?: number, pageSize?: number, role?: string }} params
   * @returns {Promise<import('@flowclaim/shared-types').Paginated<import('@flowclaim/shared-types').UserDto>>}
   */
  async getUsers(params = {}) {
    const qs = new URLSearchParams({
      page: String(params.page || 1),
      pageSize: String(params.pageSize || 20),
      ...(params.role ? { role: params.role } : {}),
      ...(params.search ? { search: params.search } : {}),
      ...(params.state && params.state !== "all" ? { state: params.state } : {}),
    });
    return request(`/users?${qs}`);
  },

  /**
   * Updates a user's role or active status.
   * @param {string} userId
   * @param {{ role?: string, active?: boolean }} updates
   * @returns {Promise<import('@flowclaim/shared-types').UserDto>}
   */
  async updateUser(userId, updates) {
    return request(`/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(updates),
    });
  },

  /**
   * Fetches real-time queue status, claims by status, and recent failure logs.
   * @returns {Promise<import('@flowclaim/shared-types').ProcessingStatsDto>}
   */
  async getProcessingStats() {
    return request('/stats/processing');
  },

  /**
   * Triggers manual re-queue for a failed claim.
   * @param {string} claimId
   * @returns {Promise<{ claimId: string, status: string }>}
   */
  async retryFailedClaim(claimId) {
    return request(`/claims/${encodeURIComponent(claimId)}/retry`, {
      method: 'POST',
    });
  },

  /**
   * Fetches system health status across all infrastructure dependencies.
   * @returns {Promise<import('@flowclaim/shared-types').HealthDto>}
   */
  async getSystemHealth() {
    return request('/health');
  },
};
