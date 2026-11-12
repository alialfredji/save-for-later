const { withXcodeProject } = require('expo/config-plugins');

module.exports = (config) =>
  withXcodeProject(config, (config) => {
    const project = config.modResults;
    const target = Object.values(project.pbxNativeTargetSection()).find(
      (entry) =>
        entry?.isa === 'PBXNativeTarget' &&
        entry.name.replaceAll('"', '') === 'expo-sharing-extension',
    );
    if (!target) throw new Error('Expo sharing extension target is missing');

    const configurations =
      project.pbxXCConfigurationList()[target.buildConfigurationList]
        .buildConfigurations;
    const buildSettings = project.pbxXCBuildConfigurationSection();
    for (const { value } of configurations) {
      buildSettings[value].buildSettings.DEVELOPMENT_TEAM =
        config.ios.appleTeamId;
    }
    return config;
  });
