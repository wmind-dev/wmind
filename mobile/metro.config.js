const { getDefaultConfig } = require('expo/metro-config');
const path = require('node:path');

const config = getDefaultConfig(__dirname);
const shared = path.resolve(__dirname, '../web/src');
config.watchFolders = [...config.watchFolders, shared];
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
config.resolver.resolveRequest = (context, name, platform) => {
  if (name === "virtual:wmind-public-assets") return context.resolveRequest(context, path.join(__dirname, "src/publicAssets.ts"), platform);
  if (context.originModulePath.startsWith(shared)) context = { ...context, disableHierarchicalLookup: true };
  const target = name.startsWith('@/') ? path.join(shared, name.slice(2)) : name;
  return context.resolveRequest(context, target, platform);
};
module.exports = config;
