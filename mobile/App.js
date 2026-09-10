import { useCallback, useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
} from 'expo-audio';
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from 'expo-speech-recognition';
import { useIncomingShare } from 'expo-sharing';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  InputAccessoryView,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import {
  createSavedPayload,
  createSavedItem,
  getSavedItems,
  transcribeAudio,
} from './lib/supabase';
import { buildShareCapture } from './lib/share-capture';

const editorAccessoryId = 'note-editor-accessory';

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

function chooseSupportedSpeechLocale(preferredLocale, supportedLocales) {
  const normalize = (locale) => locale.replace('_', '-').toLowerCase();
  const normalizedPreferred = normalize(preferredLocale);
  const exactMatch = supportedLocales.find(
    (locale) => normalize(locale) === normalizedPreferred,
  );

  if (exactMatch) {
    return exactMatch;
  }

  const language = normalizedPreferred.split('-')[0];
  const commonFallbacks =
    language === 'en' ? ['en-US', 'en-GB'] : language === 'sv' ? ['sv-SE'] : [];

  for (const fallback of commonFallbacks) {
    const match = supportedLocales.find(
      (locale) => normalize(locale) === normalize(fallback),
    );
    if (match) {
      return match;
    }
  }

  return supportedLocales.find(
    (locale) => normalize(locale).split('-')[0] === language,
  );
}

function speechRecognitionError(error) {
  if (error.error === 'no-speech') {
    return {
      title: 'No speech found',
      message: 'Try recording again and speak clearly.',
    };
  }

  if (error.error === 'language-not-supported') {
    return {
      title: 'Language unavailable',
      message:
        'On-device transcription is unavailable for this language. Try Groq Cloud instead.',
    };
  }

  if (error.error === 'not-allowed') {
    return {
      title: 'Microphone access needed',
      message: 'Allow microphone access in Settings, then try again.',
    };
  }

  return {
    title: 'Transcription stopped',
    message:
      'On-device transcription could not continue. Try again or use Groq Cloud.',
  };
}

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
  const [recordingStatus, setRecordingStatus] = useState('idle');
  const [recordingMode, setRecordingMode] = useState(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const inputRef = useRef(null);
  const textRef = useRef('');
  const selectionRef = useRef({ start: 0, end: 0 });
  const inputFocusedRef = useRef(true);
  const recordingModeRef = useRef(null);
  const cancelingRef = useRef(false);
  const localRecognitionFailedRef = useRef(false);
  const localFinalTranscriptRef = useRef([]);
  const localInterimTranscriptRef = useRef('');
  const cloudRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const updateText = (value) => {
    textRef.current = value;
    setText(value);
  };

  const updateSelection = (nextSelection) => {
    selectionRef.current = nextSelection;
    setSelection(nextSelection);
  };

  const resetRecording = useCallback(() => {
    recordingModeRef.current = null;
    cancelingRef.current = false;
    localRecognitionFailedRef.current = false;
    localFinalTranscriptRef.current = [];
    localInterimTranscriptRef.current = '';
    setRecordingMode(null);
    setRecordingStatus('idle');
    setRecordingSeconds(0);
  }, []);

  const insertTranscript = useCallback((transcript) => {
    const cleanTranscript = transcript.trim();
    if (!cleanTranscript) {
      Alert.alert('No speech found', 'Try recording again and speak clearly.');
      return;
    }

    const currentText = textRef.current;
    const currentSelection = inputFocusedRef.current
      ? selectionRef.current
      : { start: currentText.length, end: currentText.length };
    const start = Math.min(currentSelection.start, currentText.length);
    const end = Math.min(currentSelection.end, currentText.length);
    const before = currentText.slice(0, start);
    const after = currentText.slice(end);
    const leadingSpace = before && !/\s$/.test(before) ? ' ' : '';
    const trailingSpace = after && !/^\s/.test(after) ? ' ' : '';
    const inserted = `${leadingSpace}${cleanTranscript}${trailingSpace}`;
    const nextCursor =
      before.length + leadingSpace.length + cleanTranscript.length;

    updateText(`${before}${inserted}${after}`);
    updateSelection({ start: nextCursor, end: nextCursor });
  }, []);

  useSpeechRecognitionEvent('result', (event) => {
    if (recordingModeRef.current !== 'local') {
      return;
    }

    const transcript = event.results[0]?.transcript?.trim() || '';
    if (!transcript) {
      return;
    }

    if (event.isFinal) {
      localFinalTranscriptRef.current.push(transcript);
      localInterimTranscriptRef.current = '';
    } else {
      localInterimTranscriptRef.current = transcript;
    }
  });

  useSpeechRecognitionEvent('end', () => {
    if (recordingModeRef.current !== 'local') {
      return;
    }

    if (!cancelingRef.current && !localRecognitionFailedRef.current) {
      const transcript = [
        ...localFinalTranscriptRef.current,
        localInterimTranscriptRef.current,
      ]
        .filter(Boolean)
        .join(' ');
      insertTranscript(transcript);
    }

    resetRecording();
  });

  useSpeechRecognitionEvent('error', (event) => {
    if (
      recordingModeRef.current !== 'local' ||
      cancelingRef.current ||
      event.error === 'aborted'
    ) {
      return;
    }

    localRecognitionFailedRef.current = true;
    const alert = speechRecognitionError(event);
    Alert.alert(alert.title, alert.message);
  });

  useEffect(() => {
    if (recordingStatus !== 'recording') {
      return undefined;
    }

    const timer = setInterval(() => {
      setRecordingSeconds((seconds) => seconds + 1);
    }, 1000);

    return () => clearInterval(timer);
  }, [recordingStatus]);

  useEffect(
    () => () => {
      if (recordingModeRef.current === 'local') {
        cancelingRef.current = true;
        ExpoSpeechRecognitionModule.abort();
      } else if (recordingModeRef.current === 'cloud') {
        cloudRecorder.stop().catch(() => {});
      }
    },
    [cloudRecorder],
  );

  const insertTab = () => {
    const cursor = selection.start;
    const nextText = `${text.slice(0, cursor)}\t${text.slice(selection.end)}`;
    const nextCursor = cursor + 1;

    updateText(nextText);
    updateSelection({ start: nextCursor, end: nextCursor });
    inputRef.current?.focus();
  };

  const startLocalRecording = async () => {
    setRecordingMode('local');
    setRecordingStatus('starting');

    try {
      if (!ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()) {
        throw new Error('On-device speech recognition is not available here.');
      }

      const permission =
        await ExpoSpeechRecognitionModule.requestMicrophonePermissionsAsync();
      if (!permission.granted) {
        throw new Error('Microphone access is needed to record locally.');
      }

      const preferredLocale = Intl.DateTimeFormat().resolvedOptions().locale;
      const { locales } = await ExpoSpeechRecognitionModule.getSupportedLocales(
        {},
      );
      const speechLocale = chooseSupportedSpeechLocale(
        preferredLocale,
        locales,
      );

      if (!speechLocale) {
        throw new Error(
          'On-device transcription is unavailable for your device language. Try Groq Cloud instead.',
        );
      }

      localFinalTranscriptRef.current = [];
      localInterimTranscriptRef.current = '';
      localRecognitionFailedRef.current = false;
      cancelingRef.current = false;
      recordingModeRef.current = 'local';
      setRecordingMode('local');
      setRecordingSeconds(0);

      ExpoSpeechRecognitionModule.start({
        lang: speechLocale,
        interimResults: true,
        continuous: true,
        requiresOnDeviceRecognition: true,
        addsPunctuation: true,
      });
      setRecordingStatus('recording');
    } catch (error) {
      resetRecording();
      Alert.alert('Could not start recording', error.message);
    }
  };

  const startCloudRecording = async () => {
    setRecordingMode('cloud');
    setRecordingStatus('starting');

    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        throw new Error('Microphone access is needed to record.');
      }

      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });
      await cloudRecorder.prepareToRecordAsync();
      cloudRecorder.record();

      cancelingRef.current = false;
      recordingModeRef.current = 'cloud';
      setRecordingMode('cloud');
      setRecordingSeconds(0);
      setRecordingStatus('recording');
    } catch (error) {
      resetRecording();
      Alert.alert('Could not start recording', error.message);
    }
  };

  const chooseRecordingMode = () => {
    if (recordingStatus !== 'idle') {
      return;
    }

    Alert.alert(
      'Transcribe with',
      'On-device stays on this phone. Groq Cloud uploads this recording to Groq for transcription.',
      [
        { text: 'On-device', onPress: startLocalRecording },
        { text: 'Groq Cloud', onPress: startCloudRecording },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  };

  const stopRecording = async () => {
    if (recordingStatus !== 'recording') {
      return;
    }

    setRecordingStatus('processing');

    if (recordingModeRef.current === 'local') {
      ExpoSpeechRecognitionModule.stop();
      return;
    }

    try {
      await cloudRecorder.stop();
      await setAudioModeAsync({ allowsRecording: false });
      if (!cloudRecorder.uri) {
        throw new Error('The recording could not be read.');
      }
      const transcript = await transcribeAudio(cloudRecorder.uri);
      insertTranscript(transcript);
    } catch (error) {
      Alert.alert('Could not transcribe', error.message);
    } finally {
      resetRecording();
    }
  };

  const cancelRecording = (afterCancel) => {
    Alert.alert(
      'Cancel recording?',
      'Are you sure you want to cancel this recording? It will not be transcribed.',
      [
        { text: 'Keep recording', style: 'cancel' },
        {
          text: 'Cancel recording',
          style: 'destructive',
          onPress: async () => {
            cancelingRef.current = true;

            if (recordingModeRef.current === 'local') {
              ExpoSpeechRecognitionModule.abort();
              resetRecording();
            } else {
              try {
                await cloudRecorder.stop();
                await setAudioModeAsync({ allowsRecording: false });
              } catch {
                // The recording may already have stopped.
              }
              resetRecording();
            }

            afterCancel?.();
          },
        },
      ],
    );
  };

  const closeEditor = () => {
    if (recordingStatus === 'recording') {
      cancelRecording(onClose);
      return;
    }

    if (recordingStatus === 'processing' || recordingStatus === 'starting') {
      return;
    }

    onClose();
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
            disabled={
              recordingStatus === 'starting' || recordingStatus === 'processing'
            }
            onPress={closeEditor}
            style={({ pressed }) => [
              styles.headerButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Text style={styles.headerButtonText}>Cancel</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={!text.trim() || saving || recordingStatus !== 'idle'}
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
                (!text.trim() || saving || recordingStatus !== 'idle') &&
                  styles.disabledText,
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
          onChangeText={updateText}
          selection={selection}
          onFocus={() => {
            inputFocusedRef.current = true;
          }}
          onBlur={() => {
            inputFocusedRef.current = false;
          }}
          onSelectionChange={({ nativeEvent }) =>
            updateSelection(nativeEvent.selection)
          }
          style={styles.input}
        />

        {recordingStatus !== 'idle' && (
          <View style={styles.recordingBar}>
            <View style={styles.recordingInfo}>
              {recordingStatus === 'recording' ? (
                <View style={styles.recordingDot} />
              ) : (
                <ActivityIndicator color="#52524f" size="small" />
              )}
              <View>
                <Text style={styles.recordingTitle}>
                  {recordingStatus === 'recording'
                    ? `Recording · ${formatDuration(recordingSeconds)}`
                    : recordingStatus === 'starting'
                      ? 'Starting…'
                      : 'Transcribing…'}
                </Text>
                <Text style={styles.recordingMode}>
                  {recordingMode === 'cloud' ? 'Groq Cloud' : 'On-device'}
                </Text>
              </View>
            </View>

            {recordingStatus === 'recording' && (
              <View style={styles.recordingActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Cancel recording"
                  hitSlop={8}
                  onPress={() => cancelRecording()}
                  style={({ pressed }) => [
                    styles.recordingAction,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text style={styles.cancelRecordingText}>Cancel</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Stop recording and transcribe"
                  hitSlop={8}
                  onPress={stopRecording}
                  style={({ pressed }) => [
                    styles.stopButton,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <View style={styles.stopSquare} />
                  <Text style={styles.stopButtonText}>Stop</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        {Platform.OS === 'android' && (
          <View style={styles.keyboardToolbar}>
            <EditorToolbar
              recordingDisabled={recordingStatus !== 'idle'}
              onInsertTab={insertTab}
              onRecord={chooseRecordingMode}
            />
          </View>
        )}

        {Platform.OS === 'ios' && (
          <InputAccessoryView
            nativeID={editorAccessoryId}
            backgroundColor="#f5f5f4"
          >
            <View style={styles.keyboardToolbar}>
              <EditorToolbar
                recordingDisabled={recordingStatus !== 'idle'}
                onInsertTab={insertTab}
                onRecord={chooseRecordingMode}
              />
            </View>
          </InputAccessoryView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function EditorToolbar({ recordingDisabled, onInsertTab, onRecord }) {
  return (
    <>
      <View style={styles.toolbarGroup}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Insert tab"
          onPress={onInsertTab}
          style={({ pressed }) => [
            styles.toolbarButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Text style={styles.tabButtonText}>Tab</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Start voice transcription"
          disabled={recordingDisabled}
          onPress={onRecord}
          style={({ pressed }) => [
            styles.iconButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Ionicons
            color={recordingDisabled ? '#b5b5b1' : '#333330'}
            name="mic-outline"
            size={21}
          />
        </Pressable>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Hide keyboard"
        onPress={Keyboard.dismiss}
        style={({ pressed }) => [
          styles.iconButton,
          pressed && styles.buttonPressed,
        ]}
      >
        <Ionicons color="#333330" name="chevron-down" size={22} />
      </Pressable>
    </>
  );
}

export default function App() {
  const [screen, setScreen] = useState('home');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const savingShareRef = useRef(false);
  const {
    clearSharedPayloads,
    error: incomingShareError,
    isResolving,
    resolvedSharedPayloads,
    sharedPayloads,
  } = useIncomingShare();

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

  useEffect(() => {
    if (isResolving || sharedPayloads.length === 0 || savingShareRef.current) {
      return;
    }

    savingShareRef.current = true;
    const payload = buildShareCapture({
      sharedPayloads,
      resolvedSharedPayloads,
      error: incomingShareError,
    });

    createSavedPayload(payload)
      .then((item) => {
        setItems((current) => [item, ...current]);
        clearSharedPayloads();
      })
      .catch((saveError) => {
        savingShareRef.current = false;
        setError(`Could not save shared payload: ${saveError.message}`);
      });
  }, [
    clearSharedPayloads,
    incomingShareError,
    isResolving,
    resolvedSharedPayloads,
    sharedPayloads,
  ]);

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
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#d6d6d2',
    backgroundColor: '#f5f5f4',
    paddingHorizontal: 10,
  },
  toolbarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  toolbarButton: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  iconButton: {
    width: 42,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabButtonText: {
    color: '#333330',
    fontSize: 15,
    fontWeight: '600',
  },
  recordingBar: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#dededb',
    backgroundColor: '#ffffff',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  recordingInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  recordingDot: {
    width: 9,
    height: 9,
    borderRadius: 999,
    backgroundColor: '#dc2626',
  },
  recordingTitle: {
    color: '#262626',
    fontSize: 14,
    fontWeight: '650',
  },
  recordingMode: {
    color: '#8a8a86',
    fontSize: 11,
    marginTop: 1,
  },
  recordingActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  recordingAction: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 9,
  },
  cancelRecordingText: {
    color: '#73736f',
    fontSize: 14,
    fontWeight: '600',
  },
  stopButton: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    backgroundColor: '#171717',
    paddingHorizontal: 12,
  },
  stopSquare: {
    width: 9,
    height: 9,
    borderRadius: 2,
    backgroundColor: '#ffffff',
  },
  stopButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
});
