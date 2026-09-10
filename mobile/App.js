import { useEffect, useState } from 'react';
import { SafeAreaView, StyleSheet, Text, View } from 'react-native';

import { checkSupabaseConnection } from './lib/supabase';

export default function App() {
  const [connection, setConnection] = useState('checking');

  useEffect(() => {
    let isMounted = true;

    checkSupabaseConnection().then((isConnected) => {
      if (isMounted) {
        setConnection(isConnected ? 'connected' : 'disconnected');
      }
    });

    return () => {
      isMounted = false;
    };
  }, []);

  const isConnected = connection === 'connected';
  const label =
    connection === 'checking'
      ? 'Checking Supabase'
      : isConnected
        ? 'Supabase connected'
        : 'Supabase unavailable';

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.status}>
        <View
          style={[
            styles.statusDot,
            connection === 'checking' && styles.statusDotChecking,
            connection === 'disconnected' && styles.statusDotDisconnected,
          ]}
        />
        <Text style={styles.statusText}>{label}</Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f8faf9',
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#e1e7e4',
    borderRadius: 999,
    backgroundColor: '#ffffff',
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
    backgroundColor: '#2ca46f',
  },
  statusDotChecking: {
    backgroundColor: '#d3a72c',
  },
  statusDotDisconnected: {
    backgroundColor: '#cf5252',
  },
  statusText: {
    color: '#24312b',
    fontSize: 15,
    fontWeight: '500',
  },
});
