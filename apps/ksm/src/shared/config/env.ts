const gateway =
  process.env.NEXT_PUBLIC_GATEWAY_URL ??
  process.env.NEXT_PUBLIC_API ??
  (process.env.NODE_ENV === "development" ? "http://localhost:4052" : "");

export const ENV = {
  GATEWAY: gateway,
  AUTH: `${gateway}/api/auth`,
  CONTROL: `${gateway}/api/control`,
};
