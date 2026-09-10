import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  InputAccessoryView,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { createSavedItem, getSavedItems } from './lib/supabase';

const editorAccessoryId = 'note-editor-accessory';

function NotePreview({ item }) {
  const text = item.payload?.text?.trim() || 'Untitled';
  const date = new Date(item.created_at).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  return (
    <View style={styles.noteCard}>
      <Text style={styles.noteText} numberOfLines={4}>
        {text}
      </Text>
      <Text style={styles.noteDate}>{date}</Text>
    </View>
  );
}

function HomeScreen({ items, loading, error, onAdd, onRefresh }) {
  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.homeHeader}>
        <Text style={styles.title}>Saved items</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Add new saved item"
          hitSlop={8}
          onPress={onAdd}
          style={({ pressed }) => [
            styles.addButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Text style={styles.addButtonText}>Add new</Text>
        </Pressable>
      </View>

      {loading && items.length === 0 ? (
        <View style={styles.centerContent}>
          <ActivityIndicator color="#171717" />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => String(item.id)}
          renderItem={({ item }) => <NotePreview item={item} />}
          contentContainerStyle={
            items.length === 0 ? styles.emptyList : styles.list
          }
          refreshing={loading}
          onRefresh={onRefresh}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>
                {error ? 'Could not load items' : 'Nothing saved yet'}
              </Text>
              <Text style={styles.emptyBody}>
                {error || 'Tap Add new and start writing.'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

function EditorScreen({ onClose, onSaved }) {
  const [text, setText] = useState('');
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [saving, setSaving] = useState(false);
  const inputRef = useRef(null);

  const insertTab = () => {
    const cursor = selection.start;
    const nextText = `${text.slice(0, cursor)}\t${text.slice(selection.end)}`;
    const nextCursor = cursor + 1;

    setText(nextText);
    setSelection({ start: nextCursor, end: nextCursor });
    inputRef.current?.focus();
  };

  const save = async () => {
    if (!text.trim() || saving) {
      return;
    }

    setSaving(true);
    try {
      const item = await createSavedItem(text);
      onSaved(item);
    } catch (saveError) {
      setSaving(false);
      Alert.alert('Could not save', saveError.message);
    }
  };

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <KeyboardAvoidingView
        style={styles.editor}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.editorHeader}>
          <Pressable
            accessibilityRole="button"
            hitSlop={10}
            onPress={onClose}
            style={({ pressed }) => [
              styles.headerButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Text style={styles.headerButtonText}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={!text.trim() || saving}
            hitSlop={10}
            onPress={save}
            style={({ pressed }) => [
              styles.headerButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Text
              style={[
                styles.saveText,
                (!text.trim() || saving) && styles.disabledText,
              ]}
            >
              {saving ? 'Saving…' : 'Save'}
            </Text>
          </Pressable>
        </View>

        <TextInput
          ref={inputRef}
          autoFocus
          multiline
          scrollEnabled
          textAlignVertical="top"
          inputAccessoryViewID={
            Platform.OS === 'ios' ? editorAccessoryId : undefined
          }
          placeholder="Start writing…"
          placeholderTextColor="#a3a3a3"
          value={text}
          onChangeText={setText}
          selection={selection}
          onSelectionChange={({ nativeEvent }) =>
            setSelection(nativeEvent.selection)
          }
          style={styles.input}
        />

        {Platform.OS === 'android' && (
          <View style={styles.keyboardToolbar}>
            <Pressable
              accessibilityRole="button"
              onPress={insertTab}
              style={styles.tabButton}
            >
              <Text style={styles.tabButtonText}>Tab</Text>
            </Pressable>
          </View>
        )}

        {Platform.OS === 'ios' && (
          <InputAccessoryView
            nativeID={editorAccessoryId}
            backgroundColor="#f5f5f4"
          >
            <View style={styles.keyboardToolbar}>
              <Pressable
                accessibilityRole="button"
                onPress={insertTab}
                style={styles.tabButton}
              >
                <Text style={styles.tabButtonText}>Tab</Text>
              </Pressable>
            </View>
          </InputAccessoryView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function App() {
  const [screen, setScreen] = useState('home');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setItems(await getSavedItems());
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    getSavedItems()
      .then((savedItems) => {
        if (active) {
          setItems(savedItems);
        }
      })
      .catch((loadError) => {
        if (active) {
          setError(loadError.message);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const handleSaved = (item) => {
    setItems((current) => [item, ...current]);
    setScreen('home');
  };

  return (
    <SafeAreaProvider>
      {screen === 'home' ? (
        <HomeScreen
          items={items}
          loading={loading}
          error={error}
          onAdd={() => setScreen('editor')}
          onRefresh={loadItems}
        />
      ) : (
        <EditorScreen onClose={() => setScreen('home')} onSaved={handleSaved} />
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#fafaf9',
  },
  homeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
  },
  title: {
    color: '#171717',
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  addButton: {
    borderRadius: 999,
    backgroundColor: '#171717',
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  addButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  buttonPressed: {
    opacity: 0.55,
  },
  centerContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    gap: 10,
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  emptyList: {
    flexGrow: 1,
  },
  noteCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#dededb',
    borderRadius: 14,
    backgroundColor: '#ffffff',
    padding: 16,
  },
  noteText: {
    color: '#262626',
    fontSize: 16,
    lineHeight: 23,
  },
  noteDate: {
    color: '#8a8a86',
    fontSize: 12,
    marginTop: 12,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 36,
    paddingBottom: 50,
  },
  emptyTitle: {
    color: '#40403d',
    fontSize: 17,
    fontWeight: '600',
  },
  emptyBody: {
    color: '#8a8a86',
    fontSize: 15,
    lineHeight: 21,
    marginTop: 6,
    textAlign: 'center',
  },
  editor: {
    flex: 1,
  },
  editorHeader: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#dededb',
    paddingHorizontal: 10,
  },
  headerButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  headerButtonText: {
    color: '#52524f',
    fontSize: 16,
  },
  saveText: {
    color: '#171717',
    fontSize: 16,
    fontWeight: '700',
  },
  disabledText: {
    color: '#b5b5b1',
  },
  input: {
    flex: 1,
    color: '#262626',
    fontSize: 18,
    lineHeight: 28,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 30,
  },
  keyboardToolbar: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#d6d6d2',
    backgroundColor: '#f5f5f4',
    paddingHorizontal: 10,
  },
  tabButton: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  tabButtonText: {
    color: '#333330',
    fontSize: 15,
    fontWeight: '600',
  },
});
