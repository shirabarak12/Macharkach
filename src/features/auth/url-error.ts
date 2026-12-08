/** Reads an auth error returned by the provider in the query string or hash. */
export function readAuthUrlError(loc: Location = window.location): string | null {
  const params = new URLSearchParams(loc.search);
  const hash = new URLSearchParams(loc.hash.replace(/^#/, ''));
  return params.get('error_description') ?? params.get('error') ?? hash.get('error_description') ?? hash.get('error');
}
