declare const __APP_VERSION__: string;

const gateway = __APP_VERSION__ === "prod" ? window.location.origin : "http://localhost:4052";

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
};
