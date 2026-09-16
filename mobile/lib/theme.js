import { createContext, useContext, useMemo } from 'react';
import { DynamicColorIOS, Platform, StyleSheet } from 'react-native';

// iOS resolves these colors when the device appearance changes, including while
// the app is open. Android and web retain the existing light appearance.
const DARK_COLORS = {
  '#171717': '#f5f4f0',
  '#1d1d1f': '#f4f3ef',
  '#262626': '#eeede9',
  '#2c2c2e': '#e9e8e4',
  '#2f8f4e': '#54ad6c',
  '#333330': '#e2e1dc',
  '#3a3a38': '#dad9d4',
  '#40403d': '#d9d8d2',
  '#52524f': '#c8c7c1',
  '#555551': '#c8c7c1',
  '#555552': '#c8c7c1',
  '#656560': '#b8b7b0',
  '#686865': '#b2b1aa',
  '#646460': '#b8b7b0',
  '#6b6b67': '#b0afa8',
  '#73736f': '#a5a49d',
  '#777773': '#aeada7',
  '#8a8a86': '#999791',
  '#92928c': '#73716b',
  '#a3a3a0': '#77756f',
  '#a3a3a3': '#77756f',
  '#a63d36': '#f07770',
  '#b0b0ac': '#77756f',
  '#b5b5b1': '#66645f',
  '#cececa': '#44433f',
  '#d1d1cd': '#464540',
  '#d64545': '#ed6e6e',
  '#e5e5e1': '#383733',
  '#ecece9': '#302f2c',
  '#ebebe8': '#34332f',
  '#343432': '#dad9d4',
  '#d6d6d2': '#383733',
  '#d97706': '#eda02f',
  '#d9d9d6': '#363531',
  '#dc2626': '#ff5c56',
  '#dededb': '#373630',
  '#e7e7e4': '#302f2c',
  '#e8e8e5': '#30302c',
  '#e9e9e6': '#2f2e2a',
  '#ededeb': '#2f2e2a',
  '#eeeee9': '#292825',
  '#eeeeeb': '#292825',
  '#f0f0ee': '#252523',
  '#f4f3ef': '#1d1d1f',
  '#f7f7f5': '#111110',
  '#ffffff': '#20201e',
};

export const ThemeContext = createContext('light');
let activeScheme = 'light';

export function useThemedStyles(baseStyles) {
  const scheme = useContext(ThemeContext);
  return useMemo(() => {
    activeScheme = scheme;
    if (Platform.OS === 'ios' || scheme !== 'dark') return baseStyles;
    return StyleSheet.create(
      Object.fromEntries(
        Object.entries(baseStyles).map(([name, style]) => [
          name,
          Object.fromEntries(
            Object.entries(StyleSheet.flatten(style)).map(
              ([property, value]) => [
                property,
                /color$/i.test(property) && typeof value === 'string'
                  ? DARK_COLORS[value] || value
                  : value,
              ],
            ),
          ),
        ]),
      ),
    );
  }, [baseStyles, scheme]);
}

export function setActiveScheme(scheme) {
  activeScheme = scheme;
}

export function adaptiveColor(light) {
  return Platform.OS === 'ios'
    ? DynamicColorIOS({ light, dark: DARK_COLORS[light] })
    : activeScheme === 'dark'
      ? DARK_COLORS[light] || light
      : light;
}
