const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
const gateway = localHosts.has(window.location.hostname) ? "http://localhost:4052" : window.location.origin;

export const ENV = {
  GATEWAY: gateway,
  API: `${gateway}/api/tickets`,
  PURCHASE: `${gateway}/api/purchase`,
  SCHEDULA: `${gateway}/api/schedula`,
  TASKS: `${gateway}/api/tasks`,
  TEST: `${gateway}/api/test`,
  ANALYTICS: `${gateway}/api/analytics`,
  MDM: `${gateway}/api/mdm`,
  DORMITORY: `${gateway}/api/dormitory`,
  FILE: `${gateway}/api/file`,
  FACILITIES: `${gateway}/api/facilities`,
  AUTH: `${gateway}/api/auth`,
  NOTIFICATIONS: `${gateway}/api/notifications`,
};
