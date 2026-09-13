module.exports = ({ config }) => {
  if (process.env.APP_VARIANT !== 'dev') return config;

  return {
    ...config,
    name: 'Later Dev',
    slug: 'save-for-later-dev',
    ios: {
      ...config.ios,
      bundleIdentifier: 'com.alialfredji.saveforlater.dev',
    },
    android: {
      ...config.android,
      package: 'com.alialfredji.saveforlater.dev',
    },
  };
};
