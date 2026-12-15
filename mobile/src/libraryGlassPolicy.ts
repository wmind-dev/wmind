// Android glass must use the named-source renderer. The new platform
// backdrop cannot be selected silently, because its source is less scoped.
export function androidMaterial(api: number, namedSourceReady: boolean, platformBackdrop: boolean) {
  if (api < 31) return 'themed';
  return api >= 33 && namedSourceReady && !platformBackdrop ? 'refraction' : 'blur';
}
