// The secret part of an invitation link, kept only until the invited person signs in.
const KEY = 'macharkach.invite';
const VALID = /^#([\w-]{43})$/;

export function rememberInvite(): void {
  const found = location.pathname === '/join' ? VALID.exec(location.hash) : null;
  if (found?.[1]) sessionStorage.setItem(KEY, found[1]);
}
export const pendingInvite = () => sessionStorage.getItem(KEY);
export const forgetInvite = () => sessionStorage.removeItem(KEY);
