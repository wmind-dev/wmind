// Check the OS before resolving the native view managers on old Android builds.
export function allowGlass(platform: string, version: number | string, flag?: string) {
  return flag !== '0' && (platform === 'ios' || (platform === 'android' && Number(version) >= 31));
}

export function liveMaterial(device: { supportsLiveBlur: boolean; lowRamDevice: boolean } | null, solid: boolean) {
  return !solid && !!device?.supportsLiveBlur && !device.lowRamDevice;
}
