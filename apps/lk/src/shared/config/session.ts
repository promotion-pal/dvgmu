import { ROUTER } from "./path";

export function signIn() {
  window.location.assign(ROUTER.AUTH);
}
