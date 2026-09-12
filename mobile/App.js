import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import * as Linking from 'expo-linking';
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
import NoteDetailScreen from './components/NoteDetailScreen';
import {
  KeyboardAwareScrollView,
  KeyboardProvider,
  KeyboardStickyView,
} from 'react-native-keyboard-controller';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

import {
  createSavedPayload,
  createSavedItem,
  deleteSavedItem,
  initializeLocalFirstSync,
  refreshSavedItems,
  stopLocalFirstSync,
  subscribeSavedItems,
  updateSavedItem,
} from './lib/local-first';
import {
  buildManualCapture,
  isPendingCaptureItem,
  retryCapturePayload,
  runCaptureEnrichment,
} from './lib/capture/pipeline.mjs';
import { buildShareCapture } from './lib/share-capture';
import { MAX_MEDIA } from './lib/saved-item.mjs';
import { retryVideoTranscription } from './lib/video-transcription-state.mjs';
import {
  processVideoJobs,
  recoverVideoJobs,
  setVideoWorkerActive,
} from './lib/video-transcription-worker';
import {
  authenticatedFileSource,
  captureReddit,
  checkApiConnection,
  fetchSubstackViaLocalQa,
  fetchPublicCapture,
  getApiConfig,
  saveApiConfig,
  transcribeAudio,
  retryProcessing,
  uploadImage,
  webStoredImageUrl,
} from './lib/api';

const EMPTY_SHARE_STATE = {
  clearSharedPayloads: () => {},
  error: null,
  isResolving: false,
  refreshSharePayloads: async () => {},
  resolvedSharedPayloads: [],
  sharedPayloads: [],
};
const useIncomingShareSafe =
  Platform.OS === 'web' ? () => EMPTY_SHARE_STATE : useIncomingShare;

function showEditorError(title, message) {
  if (Platform.OS === 'web') {
    window.alert(`${title}\n${message}`);
  } else {
    Alert.alert(title, message);
  }
}

function MediaImage({
  storagePath,
  sourceUrl,
  uri,
  accessibilityLabel,
  resizeMode = 'contain',
  style,
}) {
  const [webUri, setWebUri] = useState(null);
  useEffect(() => {
    if (Platform.OS !== 'web' || !storagePath || uri) return undefined;
    let active = true;
    let objectUrl;
    webStoredImageUrl(storagePath)
      .then((url) => {
        if (active) {
          objectUrl = url;
          setWebUri(url);
        } else {
          URL.revokeObjectURL(url);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [storagePath, uri]);

  const source = uri
    ? { uri }
    : Platform.OS === 'web' && storagePath
      ? webUri
        ? { uri: webUri }
        : null
      : authenticatedFileSource(storagePath, sourceUrl);
  return source ? (
    <Image
      accessibilityLabel={accessibilityLabel}
      resizeMode={resizeMode}
      source={source}
      style={style}
    />
  ) : null;
}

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

function formatNoteDate(value) {
  return new Date(value).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function selectionHaptic() {
  Haptics.selectionAsync().catch(() => {});
}

function impactHaptic() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

function successHaptic() {
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
    () => {},
  );
}

function notePresentation(item) {
  const payload = item.payload || {};
  const sourceContent = payload.content || {};
  const fallbackText = (item.annotation || sourceContent.text || '').trim();
  const isCapture = item.itemType !== 'note';
  const sourceText = sourceContent.text?.trim() || '';
  const firstLineBreak = (isCapture ? sourceText : fallbackText).indexOf('\n');
  const mediaKind = payload.media?.find((entry) =>
    ['video', 'audio', 'image'].includes(entry.type),
  )?.type;
  const captureFallback =
    sourceContent.kind === 'chat_thread'
      ? 'Chat message'
      : payload.links?.[0]?.title && !sourceText
        ? payload.links[0].title
        : mediaKind
          ? `${mediaKind[0].toUpperCase()}${mediaKind.slice(1)} ${sourceContent.kind === 'article' ? 'article' : 'Note'}`
          : sourceContent.kind === 'note'
            ? 'Substack Note'
            : 'Saved link';
  const title = isCapture
    ? sourceContent.title?.trim() ||
      sourceText.split('\n')[0]?.trim() ||
      captureFallback
    : (firstLineBreak === -1
        ? fallbackText
        : fallbackText.slice(0, firstLineBreak).trim()) || 'Untitled';
  const body = isCapture
    ? item.itemType === 'link'
      ? sourceContent.description || sourceText
      : sourceContent.title
        ? sourceText
        : firstLineBreak === -1
          ? sourceText && sourceText !== title
            ? sourceText
            : ''
          : sourceText.slice(firstLineBreak + 1).trim()
    : firstLineBreak === -1
      ? ''
      : fallbackText.slice(firstLineBreak + 1).trim();

  return {
    body,
    isCapture,
    source: sourceContent.siteName || item.platform,
    title,
  };
}

function captureByline(item) {
  if (item.itemType === 'note') return '';
  const author = item.payload?.author?.name || item.payload?.author?.handle;
  const engagement = item.payload?.engagement || {};
  const counts = [
    ['likes', 'like'],
    ['comments', 'comment'],
    ['reposts', 'restack'],
  ]
    .filter(([key]) => Number(engagement[key]) > 0)
    .map(
      ([key, label]) =>
        `${engagement[key]} ${label}${engagement[key] === 1 ? '' : 's'}`,
    );
  return [author, ...counts].filter(Boolean).join(' · ');
}

function NativePage({ children, onBack }) {
  const { width } = useWindowDimensions();
  const [translateX] = useState(() => new Animated.Value(width));

  useEffect(() => {
    Animated.spring(translateX, {
      toValue: 0,
      damping: 25,
      stiffness: 260,
      mass: 0.9,
      useNativeDriver: true,
    }).start();
  }, [translateX]);

  const close = useCallback(() => {
    selectionHaptic();
    Animated.timing(translateX, {
      toValue: width,
      duration: 220,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        onBack();
      }
    });
  }, [onBack, translateX, width]);

  const panResponder = PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) =>
      gesture.x0 < 28 && gesture.dx > 8 && Math.abs(gesture.dy) < 18,
    onPanResponderMove: (_, gesture) => {
      translateX.setValue(Math.max(0, gesture.dx));
    },
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dx > 88 || gesture.vx > 0.55) {
        close();
        return;
      }
      Animated.spring(translateX, {
        toValue: 0,
        damping: 24,
        stiffness: 300,
        useNativeDriver: true,
      }).start();
    },
    onPanResponderTerminate: () => {
      Animated.spring(translateX, {
        toValue: 0,
        useNativeDriver: true,
      }).start();
    },
  });

  return (
    <Animated.View
      style={[styles.nativePage, { transform: [{ translateX }] }]}
      {...panResponder.panHandlers}
    >
      {children(close)}
    </Animated.View>
  );
}

function NotePreview({ item, onPress }) {
  const { body, source, title } = notePresentation(item);
  const byline = captureByline(item);
  const cover =
    item.platform === 'substack'
      ? item.payload?.media?.find(
          (entry) => entry.type === 'image' || entry.thumbnailSourceUrl,
        )
      : item.itemType === 'link'
        ? item.payload?.media?.find(
            (entry) => entry.type === 'image' && entry.storagePath,
          )
        : null;
  const coverUrl =
    cover?.type === 'image' ? cover.sourceUrl : cover?.thumbnailSourceUrl;
  const coverPath =
    cover?.type === 'image' ? cover.storagePath : cover?.thumbnailStoragePath;
  const tags = item.tags || [];
  const isSynced = item._syncStatus === 'synced';
  const syncFailed = item._syncStatus === 'failed';
  const enrichmentState = item.processStatus;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open note: ${title}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.noteCard,
        pressed && styles.noteCardPressed,
      ]}
    >
      <View style={styles.noteTopLine}>
        <View style={styles.noteCopy}>
          {Boolean(source) && <Text style={styles.noteSource}>{source}</Text>}
          <Text style={styles.noteTitle} numberOfLines={2}>
            {title}
          </Text>
          {Boolean(body) && body !== title && (
            <Text style={styles.noteText} numberOfLines={2}>
              {body}
            </Text>
          )}
          {byline ? (
            <Text style={styles.noteByline} numberOfLines={1}>
              {byline}
            </Text>
          ) : null}
        </View>
        {coverUrl || coverPath ? (
          <MediaImage
            accessibilityLabel={cover?.altText || 'Saved media preview'}
            resizeMode="cover"
            sourceUrl={coverUrl}
            storagePath={coverPath}
            uri={
              item.platform === 'substack' && Platform.OS === 'web'
                ? coverUrl
                : null
            }
            style={styles.linkPreview}
          />
        ) : null}
        <Ionicons color="#b0b0ac" name="chevron-forward" size={17} />
      </View>
      {enrichmentState && (
        <Text style={styles.enrichmentState}>
          Context: {enrichmentState.replace('_', ' ')}
        </Text>
      )}
      {tags.length > 0 && (
        <Text ellipsizeMode="tail" numberOfLines={1} style={styles.noteTags}>
          {tags.map((tag) => `#${tag}`).join('  ')}
        </Text>
      )}
      <View style={styles.noteMeta}>
        <Text style={styles.noteDate}>{formatNoteDate(item.createdAt)}</Text>
        <View
          accessibilityLabel={
            isSynced
              ? 'Synced with cloud'
              : syncFailed
                ? 'Cloud sync failed'
                : 'Waiting to sync'
          }
          accessibilityRole="text"
          style={styles.syncStatus}
        >
          <View
            style={[
              styles.syncDot,
              isSynced
                ? styles.syncDotSynced
                : syncFailed
                  ? styles.syncDotFailed
                  : styles.syncDotPending,
            ]}
          />
          {!isSynced && (
            <Text style={styles.syncText}>
              {syncFailed ? 'Sync failed' : 'Syncing'}
            </Text>
          )}
        </View>
      </View>
    </Pressable>
  );
}

function HomeScreen({
  items,
  loading,
  error,
  onAdd,
  onOpen,
  onRefresh,
  onScrollOffset,
  onSettings,
  scrollOffset,
}) {
  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.homeHeader}>
        <Text style={styles.title}>Saved</Text>
        <View style={styles.detailActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="API settings"
            hitSlop={8}
            onPress={onSettings}
            style={({ pressed }) => [
              styles.detailIconButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Ionicons color="#333330" name="settings-outline" size={22} />
          </Pressable>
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
            <Ionicons color="#ffffff" name="add" size={24} />
          </Pressable>
        </View>
      </View>

      {loading && items.length === 0 ? (
        <View style={styles.centerContent}>
          <ActivityIndicator color="#171717" />
        </View>
      ) : (
        <FlatList
          contentOffset={{ x: 0, y: scrollOffset }}
          data={items}
          keyExtractor={(item) => item._localId}
          renderItem={({ item }) => (
            <NotePreview item={item} onPress={() => onOpen(item)} />
          )}
          contentContainerStyle={
            items.length === 0 ? styles.emptyList : styles.list
          }
          refreshing={loading}
          onRefresh={onRefresh}
          onScroll={({ nativeEvent }) =>
            onScrollOffset(nativeEvent.contentOffset.y)
          }
          scrollEventThrottle={16}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>
                {error ? 'Could not load items' : 'Nothing saved yet'}
              </Text>
              <Text style={styles.emptyBody}>
                {error || 'Tap + and start writing.'}
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

function SettingsScreen({ initialConfig, onClose, onSaved }) {
  const [apiUrl, setApiUrl] = useState(initialConfig.apiUrl || '');
  const [token, setToken] = useState(initialConfig.token || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (!(await checkApiConnection({ apiUrl, token: token.trim() }))) {
        throw new Error('The API URL or access token was rejected.');
      }
      const config = await saveApiConfig({ apiUrl, token });
      onSaved(config);
    } catch (saveError) {
      if (Platform.OS === 'web') setError(saveError.message);
      else Alert.alert('Could not connect', saveError.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.editorHeader}>
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          style={styles.headerButton}
        >
          <Text style={styles.headerButtonText}>Cancel</Text>
        </Pressable>
        <Text style={styles.detailTitle}>API settings</Text>
        <Pressable
          accessibilityRole="button"
          onPress={save}
          style={styles.headerButton}
        >
          <Text style={styles.saveText}>{saving ? 'Testing…' : 'Save'}</Text>
        </Pressable>
      </View>
      <View style={styles.settingsContent}>
        <Text style={styles.contextLabel}>API URL</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          onChangeText={setApiUrl}
          placeholder="https://api.example.com"
          style={styles.settingsInput}
          value={apiUrl}
        />
        <Text style={styles.contextLabel}>Access token</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setToken}
          placeholder="Paste the server API token"
          secureTextEntry
          style={styles.settingsInput}
          value={token}
        />
        <Text style={styles.emptyBody}>
          {Platform.OS === 'web'
            ? 'For this web session, the token is kept only in memory and is cleared when the page reloads.'
            : 'The token is stored in the device keychain and is never bundled in the app.'}
        </Text>
        {error ? <Text style={styles.emptyBody}>{error}</Text> : null}
      </View>
    </SafeAreaView>
  );
}

const EditorScreen = forwardRef(function EditorScreen(
  { item, mode = 'note', onClose, onSaved },
  ref,
) {
  const isComment = mode === 'comment';
  const initialText = item?.annotation || '';
  const [text, setText] = useState(initialText);
  const initialTags = item?.tags || [];
  const [tags, setTags] = useState(initialTags);
  const [addingTag, setAddingTag] = useState(false);
  const [tagText, setTagText] = useState('');
  const initialImages = isComment
    ? item?.payload?.annotationMedia || []
    : item?.payload?.media || [];
  const [images, setImages] = useState(initialImages);
  const [selection, setSelection] = useState({
    start: initialText.length,
    end: initialText.length,
  });
  const [saving, setSaving] = useState(false);
  const [recordingStatus, setRecordingStatus] = useState('idle');
  const [recordingMode, setRecordingMode] = useState(null);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const safeAreaInsets = useSafeAreaInsets();
  const inputRef = useRef(null);
  const textRef = useRef(initialText);
  const selectionRef = useRef({
    start: initialText.length,
    end: initialText.length,
  });
  const inputFocusedRef = useRef(true);
  const recordingModeRef = useRef(null);
  const recordingStartedAtRef = useRef(null);
  const cancelingRef = useRef(false);
  const localRecognitionFailedRef = useRef(false);
  const localFinalTranscriptRef = useRef([]);
  const localInterimTranscriptRef = useRef('');
  const cloudRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const canSave = Boolean(
    item || text.trim() || images.length || tags.length || tagText.trim(),
  );

  const updateText = (value) => {
    textRef.current = value;
    setText(value);
  };

  const addTag = () => {
    const tag = tagText.replace(/^#+/, '').trim().replace(/\s+/g, ' ');
    if (
      tag &&
      !tags.some((current) => current.toLowerCase() === tag.toLowerCase())
    ) {
      setTags((current) => [...current, tag]);
    }
    setTagText('');
    setAddingTag(false);
  };

  const updateSelection = (nextSelection) => {
    selectionRef.current = nextSelection;
    setSelection(nextSelection);
  };

  const resetRecording = useCallback(() => {
    recordingModeRef.current = null;
    recordingStartedAtRef.current = null;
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
      if (recordingStartedAtRef.current) {
        setRecordingSeconds(
          Math.floor((Date.now() - recordingStartedAtRef.current) / 1000),
        );
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [recordingStatus]);

  useEffect(() => {
    const showSubscription = Keyboard.addListener('keyboardDidShow', () => {
      setKeyboardVisible(true);
    });
    const hideSubscription = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardVisible(false);
    });

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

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
      recordingStartedAtRef.current = Date.now();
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
        allowsBackgroundRecording: true,
      });
      await cloudRecorder.prepareToRecordAsync();
      cloudRecorder.record();

      cancelingRef.current = false;
      recordingModeRef.current = 'cloud';
      recordingStartedAtRef.current = Date.now();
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
      await setAudioModeAsync({
        allowsRecording: false,
        allowsBackgroundRecording: false,
      });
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
                await setAudioModeAsync({
                  allowsRecording: false,
                  allowsBackgroundRecording: false,
                });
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
      cancelRecording(closeWithDirtyCheck);
      return;
    }

    if (
      saving ||
      recordingStatus === 'processing' ||
      recordingStatus === 'starting'
    ) {
      return;
    }

    closeWithDirtyCheck();
  };

  function closeWithDirtyCheck() {
    if (
      textRef.current === initialText &&
      tags.length === initialTags.length &&
      tags.every((tag, index) => tag === initialTags[index]) &&
      !tagText.trim() &&
      images.length === initialImages.length &&
      images.every((entry, index) => entry.id === initialImages[index].id)
    ) {
      onClose();
      return;
    }

    Alert.alert('Discard changes?', 'Your unsaved changes will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  }

  useImperativeHandle(ref, () => ({ requestClose: closeEditor }));

  const pickImages = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: Math.max(1, MAX_MEDIA - images.length),
        quality: 0.85,
      });
      if (result.canceled) return;
      setImages((current) => [
        ...current,
        ...result.assets.slice(0, MAX_MEDIA - current.length).map((asset) => ({
          id: `image-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          type: 'image',
          asset,
        })),
      ]);
    } catch (error) {
      showEditorError('Could not open photos', error.message);
    }
  };

  const save = async () => {
    if (!canSave || saving) {
      return;
    }

    setSaving(true);
    try {
      const pendingTag = tagText.replace(/^#+/, '').trim().replace(/\s+/g, ' ');
      const savedTags =
        pendingTag &&
        !tags.some((tag) => tag.toLowerCase() === pendingTag.toLowerCase())
          ? [...tags, pendingTag]
          : tags;
      const media = [];
      for (const [index, image] of images.entries()) {
        if (image.asset) {
          const uploaded = await uploadImage(image.asset);
          media.push({
            id: image.id,
            type: 'image',
            storagePath: uploaded.storagePath,
            position: index,
          });
        } else {
          media.push({ ...image, position: index });
        }
      }
      const manualCapture =
        item || isComment || media.length ? null : buildManualCapture(text);
      const savedItem = item
        ? await updateSavedItem(item, {
            annotation: text,
            tags: savedTags,
            payload: isComment
              ? { ...item.payload, annotationMedia: media }
              : { ...item.payload, media },
          })
        : manualCapture
          ? await createSavedPayload(manualCapture, undefined, savedTags)
          : media.length
            ? await createSavedPayload(
                { schemaVersion: 1, media },
                text,
                savedTags,
              )
            : await createSavedItem(text, savedTags);
      onSaved(savedItem);
    } catch (saveError) {
      setSaving(false);
      showEditorError('Could not save', saveError.message);
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'right', 'left']}>
      <KeyboardAvoidingView
        style={styles.editor}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.editorHeader}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              text === initialText && images.length === initialImages.length
                ? 'Cancel'
                : 'Cancel with unsaved changes'
            }
            hitSlop={10}
            disabled={
              saving ||
              recordingStatus === 'starting' ||
              recordingStatus === 'processing'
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
            disabled={!canSave || saving || recordingStatus !== 'idle'}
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
                (!canSave || saving || recordingStatus !== 'idle') &&
                  styles.disabledText,
              ]}
            >
              {saving ? 'Saving…' : 'Save'}
            </Text>
          </Pressable>
        </View>

        <View style={styles.tagArea}>
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tagRow}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add tag"
              onPress={() => setAddingTag(true)}
              style={({ pressed }) => [
                styles.addTagButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Ionicons color="#52524f" name="add" size={18} />
            </Pressable>
            {tags.map((tag) => (
              <Pressable
                key={tag}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${tag} tag`}
                onPress={() =>
                  setTags((current) => current.filter((entry) => entry !== tag))
                }
                style={({ pressed }) => [
                  styles.tagChip,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Text numberOfLines={1} style={styles.tagChipText}>
                  #{tag}
                </Text>
                <Ionicons color="#777773" name="close" size={14} />
              </Pressable>
            ))}
          </ScrollView>
          {addingTag && (
            <View style={styles.tagInputRow}>
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                maxLength={32}
                onChangeText={setTagText}
                onSubmitEditing={addTag}
                placeholder="Tag name"
                placeholderTextColor="#a3a3a0"
                returnKeyType="done"
                style={styles.tagInput}
                value={tagText}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel adding tag"
                hitSlop={8}
                onPress={() => {
                  setAddingTag(false);
                  setTagText('');
                }}
                style={({ pressed }) => [
                  styles.smallIconButton,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Ionicons color="#777773" name="close" size={19} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Save tag"
                disabled={!tagText.trim()}
                hitSlop={8}
                onPress={addTag}
                style={({ pressed }) => [
                  styles.smallIconButton,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Ionicons
                  color={!tagText.trim() ? '#b5b5b1' : '#333330'}
                  name="checkmark"
                  size={20}
                />
              </Pressable>
            </View>
          )}
        </View>

        <TextInput
          ref={inputRef}
          autoFocus
          multiline
          scrollEnabled
          textAlignVertical="top"
          placeholder={isComment ? 'Add a thought…' : 'Start writing…'}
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
          style={[styles.input, styles.inputDockPadding]}
        />
        {images.length > 0 && (
          <ScrollView
            horizontal
            keyboardShouldPersistTaps="handled"
            style={styles.imagePreviewRow}
          >
            {images.map((image) => (
              <View key={image.id} style={styles.imagePreviewItem}>
                <MediaImage
                  storagePath={image.storagePath}
                  sourceUrl={image.sourceUrl}
                  uri={image.asset?.uri}
                  style={styles.imagePreview}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Remove image"
                  onPress={() =>
                    setImages((current) =>
                      current.filter((entry) => entry.id !== image.id),
                    )
                  }
                  style={styles.removeImageButton}
                >
                  <Ionicons name="close" size={16} color="#ffffff" />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
      <KeyboardStickyView offset={{ closed: 0, opened: 0 }}>
        <View
          style={[
            styles.keyboardDock,
            !keyboardVisible && { paddingBottom: safeAreaInsets.bottom },
          ]}
        >
          {recordingStatus !== 'idle' ? (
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
          ) : (
            <View style={styles.keyboardToolbar}>
              <EditorToolbar
                recordingDisabled={false}
                onInsertTab={insertTab}
                onPickImage={images.length >= MAX_MEDIA ? null : pickImages}
                onRecord={chooseRecordingMode}
              />
            </View>
          )}
        </View>
      </KeyboardStickyView>
    </SafeAreaView>
  );
});

function EditorToolbar({
  recordingDisabled,
  onInsertTab,
  onPickImage,
  onRecord,
}) {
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
        {onPickImage && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add image from library"
            onPress={onPickImage}
            style={({ pressed }) => [
              styles.iconButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Ionicons color="#333330" name="image-outline" size={21} />
          </Pressable>
        )}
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
  const editorRef = useRef(null);
  const homeScrollOffsetRef = useRef(0);
  const [screen, setScreen] = useState('home');
  const [editorSession, setEditorSession] = useState(0);
  const [apiConfig, setApiConfig] = useState({ apiUrl: '', token: '' });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [items, setItems] = useState([]);
  const [selectedItemId, setSelectedItemId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const handledShareRef = useRef(null);
  const enrichingShareRef = useRef(new Set());
  const {
    clearSharedPayloads,
    error: incomingShareError,
    isResolving,
    refreshSharePayloads,
    resolvedSharedPayloads,
    sharedPayloads,
  } = useIncomingShareSafe();

  useEffect(() => {
    getApiConfig()
      .then(setApiConfig)
      .catch((configError) => setError(configError.message))
      .finally(() => setConfigLoaded(true));
  }, []);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await refreshSavedItems();
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!configLoaded || !apiConfig.apiUrl || !apiConfig.token) {
      return undefined;
    }
    let active = true;
    const unsubscribe = subscribeSavedItems((savedItems) => {
      if (active) {
        setItems(savedItems);
      }
    });

    initializeLocalFirstSync()
      .then(async (savedItems) => {
        if (Platform.OS === 'ios')
          await recoverVideoJobs(savedItems, updateSavedItem);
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
      unsubscribe();
      stopLocalFirstSync();
    };
  }, [apiConfig, configLoaded]);

  useEffect(() => {
    if (Platform.OS !== 'ios') return undefined;
    setVideoWorkerActive(AppState.currentState === 'active');
    const subscription = AppState.addEventListener('change', (state) => {
      setVideoWorkerActive(state === 'active');
    });
    return () => {
      subscription.remove();
      setVideoWorkerActive(false);
    };
  }, []);

  useEffect(() => {
    if (sharedPayloads.length === 0) {
      handledShareRef.current = null;
      return;
    }
    if (isResolving) {
      return;
    }

    const fingerprint = JSON.stringify(
      sharedPayloads.map(({ mimeType, shareType, value }) => ({
        mimeType,
        shareType,
        value,
      })),
    );
    if (handledShareRef.current === fingerprint) {
      return;
    }
    handledShareRef.current = fingerprint;
    const payload = buildShareCapture({
      sharedPayloads,
      resolvedSharedPayloads,
      error: incomingShareError,
    });

    createSavedPayload(payload)
      .then((savedItem) => {
        setItems((current) =>
          current.some((item) => item._localId === savedItem._localId)
            ? current
            : [savedItem, ...current],
        );
        setSelectedItemId(null);
        setScreen('home');
        clearSharedPayloads();
        refreshSharePayloads().catch(() => {});
      })
      .catch((saveError) => {
        handledShareRef.current = null;
        setError(`Could not save shared payload: ${saveError.message}`);
      });
  }, [
    clearSharedPayloads,
    incomingShareError,
    isResolving,
    refreshSharePayloads,
    resolvedSharedPayloads,
    sharedPayloads,
  ]);

  useEffect(() => {
    const item = items.find(
      (candidate) =>
        isPendingCaptureItem(candidate) &&
        !enrichingShareRef.current.has(candidate._localId),
    );
    if (!item) {
      return;
    }

    enrichingShareRef.current.add(item._localId);
    runCaptureEnrichment(
      item,
      updateSavedItem,
      Platform.OS === 'web'
        ? {
            fetch: fetchPublicCapture,
            fetchImpl: fetchPublicCapture,
            redditCapture: captureReddit,
            ...(process.env.EXPO_PUBLIC_LOCAL_QA_TOKEN
              ? { substackFetchImpl: fetchSubstackViaLocalQa }
              : {}),
          }
        : { redditCapture: captureReddit },
    )
      .catch((enrichmentError) => {
        setError(`Could not add captured context: ${enrichmentError.message}`);
      })
      .finally(() => {
        enrichingShareRef.current.delete(item._localId);
      });
  }, [items]);

  useEffect(() => {
    if (
      !items.some(
        (item) =>
          item.itemType === 'link' &&
          ['pending', 'processing'].includes(item.processStatus) &&
          item._syncStatus === 'synced',
      )
    )
      return undefined;
    const timer = setInterval(() => refreshSavedItems().catch(() => {}), 5000);
    return () => clearInterval(timer);
  }, [items]);

  useEffect(() => {
    if (Platform.OS === 'ios') {
      processVideoJobs(items, updateSavedItem).catch(() => {});
    }
  }, [items]);

  const selectedItem = items.find((item) => item._localId === selectedItemId);

  const replaceItem = (updatedItem) => {
    setItems((current) =>
      current.map((item) =>
        item._localId === updatedItem._localId ? updatedItem : item,
      ),
    );
  };

  const handleSaved = (savedItem) => {
    successHaptic();
    if (selectedItemId === null) {
      setScreen('home');
      return;
    }

    replaceItem(savedItem);
    setScreen('detail');
  };

  const openItem = (item) => {
    impactHaptic();
    setSelectedItemId(item._localId);
    setScreen('detail');
  };

  const addItem = () => {
    impactHaptic();
    setSelectedItemId(null);
    setEditorSession((current) => current + 1);
    setScreen('editor');
  };

  const retryEnrichment = async (item) => {
    try {
      if (item.itemType === 'link') {
        await retryProcessing(item.id);
        await refreshSavedItems();
        return;
      }
      const identity = buildManualCapture(item.sourceUrl)?.identity;
      const updatedItem = await updateSavedItem(item, {
        processStatus: 'pending',
        payload: retryCapturePayload(item.payload),
        _capture: identity
          ? {
              ...item._capture,
              identity,
              sourceUrl: item.sourceUrl,
              state: 'pending',
            }
          : item._capture,
      });
      replaceItem(updatedItem);
    } catch (retryError) {
      setError(`Could not retry: ${retryError.message}`);
      Alert.alert('Could not retry', retryError.message);
    }
  };

  const retryTranscript = async (item) => {
    try {
      const updatedItem = await updateSavedItem(item, {
        payload: retryVideoTranscription(item.payload),
      });
      replaceItem(updatedItem);
    } catch (retryError) {
      Alert.alert('Could not retry', retryError.message);
    }
  };

  const deleteItem = (id) => {
    setItems((current) => current.filter((item) => item._localId !== id));
    setSelectedItemId(null);
    setScreen('home');
  };

  const closeItem = () => {
    setSelectedItemId(null);
    setScreen('home');
  };

  const closeEditor = () => {
    setScreen(selectedItem ? 'detail' : 'home');
  };

  return (
    <KeyboardProvider>
      <SafeAreaProvider>
        {selectedItem ? (
          <NativePage onBack={closeItem}>
            {(close) => (
              <NoteDetailScreen
                item={selectedItem}
                onBack={close}
                onDelete={deleteItem}
                onEdit={() => {
                  impactHaptic();
                  setEditorSession((current) => current + 1);
                  setScreen('editor');
                }}
                onRetry={() => retryEnrichment(selectedItem)}
                onRetryTranscript={() => retryTranscript(selectedItem)}
                onUpdate={replaceItem}
              />
            )}
          </NativePage>
        ) : (
          <HomeScreen
            items={items}
            loading={loading}
            error={error}
            onAdd={addItem}
            onOpen={openItem}
            onRefresh={loadItems}
            onScrollOffset={(offset) => {
              homeScrollOffsetRef.current = offset;
            }}
            onSettings={() => setScreen('settings')}
            scrollOffset={homeScrollOffsetRef.current}
          />
        )}
        <Modal
          allowSwipeDismissal={false}
          animationType="slide"
          onRequestClose={() => editorRef.current?.requestClose()}
          presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
          visible={screen === 'editor'}
        >
          <EditorScreen
            ref={editorRef}
            key={`${editorSession}:${selectedItem?._localId || 'new'}:${
              selectedItem && selectedItem.itemType !== 'note'
                ? 'comment'
                : 'note'
            }`}
            item={selectedItem}
            mode={
              selectedItem && selectedItem.itemType !== 'note'
                ? 'comment'
                : 'note'
            }
            onClose={closeEditor}
            onSaved={handleSaved}
          />
        </Modal>
        <Modal
          animationType="slide"
          onRequestClose={() => setScreen('home')}
          presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
          visible={configLoaded && (screen === 'settings' || !apiConfig.token)}
        >
          <SettingsScreen
            initialConfig={apiConfig}
            onClose={() => setScreen('home')}
            onSaved={(config) => {
              setApiConfig(config);
              setScreen('home');
              setLoading(true);
            }}
          />
        </Modal>
      </SafeAreaProvider>
    </KeyboardProvider>
  );
}

const styles = StyleSheet.create({
  nativePage: {
    flex: 1,
    backgroundColor: '#f7f7f5',
  },
  screen: {
    flex: 1,
    backgroundColor: '#f7f7f5',
  },
  homeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 12,
  },
  title: {
    color: '#1d1d1f',
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1.1,
  },
  addButton: {
    width: 42,
    height: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 21,
    backgroundColor: '#1d1d1f',
  },
  settingsContent: {
    paddingHorizontal: 22,
    paddingTop: 28,
    gap: 10,
  },
  settingsInput: {
    minHeight: 48,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#cececa',
    borderRadius: 10,
    backgroundColor: '#ffffff',
    color: '#262626',
    fontSize: 15,
    marginBottom: 14,
    paddingHorizontal: 12,
  },
  buttonPressed: {
    opacity: 0.62,
    transform: [{ scale: 0.97 }],
  },
  centerContent: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  list: {
    paddingHorizontal: 20,
    paddingBottom: 32,
  },
  emptyList: {
    flexGrow: 1,
  },
  noteCard: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#d9d9d6',
    paddingVertical: 17,
  },
  noteCardPressed: {
    opacity: 0.56,
  },
  noteTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  noteCopy: {
    flex: 1,
  },
  linkPreview: {
    width: 72,
    height: 72,
    borderRadius: 8,
    backgroundColor: '#eeeeeb',
  },
  noteSource: {
    color: '#777773',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.35,
    marginBottom: 5,
    textTransform: 'uppercase',
  },
  noteTitle: {
    color: '#1d1d1f',
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  noteText: {
    color: '#686865',
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
  noteByline: {
    color: '#777773',
    fontSize: 12,
    lineHeight: 17,
    marginTop: 7,
  },
  enrichmentState: {
    color: '#656560',
    fontSize: 12,
    marginTop: 8,
    textTransform: 'capitalize',
  },
  noteDate: {
    color: '#8a8a86',
    fontSize: 12,
  },
  noteMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 10,
  },
  syncStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  syncDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  syncDotSynced: {
    backgroundColor: '#2f8f4e',
  },
  syncDotPending: {
    backgroundColor: '#d97706',
  },
  syncDotFailed: {
    backgroundColor: '#d64545',
  },
  syncText: {
    color: '#8a8a86',
    fontSize: 12,
  },
  noteTags: {
    color: '#656560',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 10,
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
  detailHeader: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  detailTitle: {
    position: 'absolute',
    left: 88,
    right: 88,
    color: '#333330',
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  detailActions: {
    flexDirection: 'row',
  },
  detailIconButton: {
    width: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagArea: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#dededb',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#e7e7e4',
  },
  tagRow: {
    minHeight: 50,
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
  },
  addTagButton: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#cececa',
    borderRadius: 999,
    backgroundColor: '#ffffff',
  },
  tagChip: {
    maxWidth: 180,
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    backgroundColor: '#ededeb',
    paddingLeft: 10,
    paddingRight: 7,
  },
  tagChipText: {
    flexShrink: 1,
    color: '#555551',
    fontSize: 12,
    fontWeight: '600',
  },
  tagInputRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 8,
  },
  tagInput: {
    flex: 1,
    height: 38,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#cececa',
    borderRadius: 10,
    backgroundColor: '#ffffff',
    color: '#262626',
    fontSize: 15,
    paddingHorizontal: 11,
  },
  smallIconButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  contextLabel: {
    color: '#52524f',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    marginBottom: 10,
    textTransform: 'uppercase',
  },
  editor: {
    flex: 1,
  },
  editorHeader: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
    paddingHorizontal: 22,
    paddingTop: 24,
    paddingBottom: 30,
  },
  inputDockPadding: {
    paddingBottom: 88,
  },
  imagePreviewRow: {
    flexGrow: 0,
    paddingHorizontal: 18,
    paddingBottom: 8,
  },
  imagePreviewItem: {
    marginRight: 10,
  },
  imagePreview: {
    width: 72,
    height: 72,
    borderRadius: 8,
  },
  removeImageButton: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 11,
    backgroundColor: '#333330',
  },
  keyboardDock: {
    backgroundColor: '#f0f0ee',
  },
  keyboardToolbar: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#d6d6d2',
    backgroundColor: '#f0f0ee',
    paddingHorizontal: 8,
  },
  toolbarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    backgroundColor: '#ffffff',
    paddingHorizontal: 2,
  },
  toolbarButton: {
    minHeight: 38,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  iconButton: {
    width: 42,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#ffffff',
  },
  tabButtonText: {
    color: '#333330',
    fontSize: 15,
    fontWeight: '600',
  },
  recordingBar: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#dededb',
    backgroundColor: '#ffffff',
    paddingHorizontal: 14,
    paddingVertical: 5,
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
    fontWeight: '600',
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
