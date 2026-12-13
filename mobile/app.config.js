const fs = require('node:fs');
const path = require('node:path');

module.exports = ({ config }) => {
  const version = fs.readFileSync(path.resolve(__dirname, '../VERSION'), 'utf8').trim();
  const build = Number(process.env.WMIND_BUILD_NUMBER ?? '1');
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) throw Error('Invalid VERSION');
  if (!Number.isInteger(build) || build < 1 || build > 2100000000) throw Error('Invalid WMIND_BUILD_NUMBER');
  return {
    ...config, version,
    ios: { ...config.ios, buildNumber: String(build) },
    android: { ...config.android, versionCode: build },
  };
};
