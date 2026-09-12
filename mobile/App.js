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
  getPlatforms,
  getTags,
  saveApiConfig,
  transcribeAudio,
  retryProcessing,
  uploadImage,
  webStoredImageUrl,
} from './lib/api';
import { adaptiveColor } from './lib/theme';
import {
  BUILTIN_LISTS,
  loadLists,
  createList as createCollectionList,
  deleteList as deleteCollectionList,
} from './lib/collections';
import {
  ListPicker,
  TagPicker,
  PlatformPicker,
  platformLabel,
} from './collections-ui';
import { SourceIcon } from './source-icon';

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

function mediaDescription(entry) {
  const type =
    entry.type === 'audio'
      ? 'Audio'
      : entry.type === 'video'
        ? 'Video'
        : entry.type === 'gif'
          ? 'GIF'
          : 'Image';
  const duration = Number(entry.durationSeconds);
  const minutes = Math.floor(duration / 60);
  const seconds = String(Math.floor(duration % 60)).padStart(2, '0');
  const length =
    Number.isFinite(duration) && duration > 0
      ? minutes >= 60
        ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${seconds}`
        : `${minutes}:${seconds}`
      : null;
  return [type, length, entry.altText].filter(Boolean).join(' · ');
}

function captureUrl(payload, item) {
  const value =
    payload?.resolved_url ||
    payload?.capture?.submitted_url ||
    payload?.submitted_url ||
    item?.canonicalUrl ||
    item?.sourceUrl;

  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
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

function NotePreview({ item, listName, showList, onPress, onMore }) {
  const { body, title } = notePresentation(item);
  const excerpt = body.startsWith(title)
    ? body.slice(title.length).trim()
    : body;
  const tags = item.tags || [];
  const isNote = item.itemType === 'note';
  const isLink = item.itemType === 'link';
  const sourceName = isNote
    ? 'Personal note'
    : isLink
      ? 'Web link'
      : platformLabel(item.platform);
  let sourceDetail =
    item.payload?.author?.name || item.payload?.author?.handle || '';
  if (isLink) {
    try {
      sourceDetail =
        item.payload?.content?.siteName ||
        new URL(item.sourceUrl).hostname.replace(/^www\./, '');
    } catch {
      sourceDetail = item.payload?.content?.siteName || '';
    }
  }
  const tagSummary =
    tags
      .slice(0, 2)
      .map((tag) => `#${tag}`)
      .join('  ') + (tags.length > 2 ? `  +${tags.length - 2}` : '');

  return (
    <View style={styles.noteCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${title}`}
        onPress={onPress}
        style={({ pressed }) => pressed && styles.noteCardPressed}
      >
        <View style={styles.previewSourceLine}>
          <View style={styles.previewMark}>
            <SourceIcon itemType={item.itemType} platform={item.platform} />
          </View>
          <Text style={styles.previewSource} numberOfLines={1}>
            {sourceName}
            {sourceDetail ? ` · ${sourceDetail}` : ''}
          </Text>
        </View>
        <Text style={styles.noteTitle} numberOfLines={1}>
          {title}
        </Text>
        {excerpt ? (
          <Text style={styles.noteText} numberOfLines={2}>
            {excerpt}
          </Text>
        ) : null}
        <View style={styles.previewFooter}>
          <Text style={styles.previewPlace} numberOfLines={1}>
            {formatNoteDate(item.createdAt)}
            {showList ? ` · ${listName}` : ''}
          </Text>
          {tagSummary ? (
            <Text style={styles.previewTags} numberOfLines={1}>
              {tagSummary}
            </Text>
          ) : null}
          {item._syncStatus === 'failed' ? (
            <Text style={styles.previewWarning}>Sync failed</Text>
          ) : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Organize ${title}`}
        hitSlop={8}
        onPress={() => onMore(item)}
        style={[styles.previewMore, styles.previewMoreOverlay]}
      >
        <Ionicons
          name="ellipsis-horizontal"
          size={19}
          color={adaptiveColor('#777773')}
        />
      </Pressable>
    </View>
  );
}

function HomeScreen({
  items,
  lists,
  tagOptions,
  platformOptions,
  loading,
  error,
  onAdd,
  onOpen,
  onRefresh,
  onSettings,
  onCreateList,
  onDeleteList,
  onMoveItem,
}) {
  const [listId, setListId] = useState('1');
  const [selectedTags, setSelectedTags] = useState([]);
  const [platform, setPlatform] = useState('all');
  const [picker, setPicker] = useState(null);
  const [movingItem, setMovingItem] = useState(null);
  const filterScrollRef = useRef(null);
  const listName = lists.find((list) => list.id === listId)?.name || 'Inbox';
  const hasActiveFilters =
    listId !== '1' || selectedTags.length > 0 || platform !== 'all';
  const visibleItems = items.filter(
    (item) =>
      (listId === 'all' || String(item.listId || '1') === listId) &&
      (platform === 'all' || item.platform === platform) &&
      (selectedTags.length === 0 ||
        selectedTags.some((tag) =>
          (item.tags || []).some(
            (value) => value.toLowerCase() === tag.toLowerCase(),
          ),
        )),
  );
  const toggleTag = (tag) =>
    setSelectedTags((current) =>
      current.includes(tag)
        ? current.filter((value) => value !== tag)
        : [...current, tag],
    );

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.homeHeader}>
        <ScrollView
          ref={filterScrollRef}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.homeFilters}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`List filter: ${listId === 'all' ? 'All items' : listName}`}
            onPress={() => setPicker('list')}
            style={[styles.filterChip, styles.listFilterChip]}
          >
            <Text style={styles.filterText} numberOfLines={1}>
              {listId === 'all' ? 'All items' : listName}
            </Text>
            <Ionicons
              name="chevron-down"
              size={13}
              color={adaptiveColor('#777773')}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Filter by tags"
            onPress={() => setPicker('tags')}
            style={[
              styles.filterChip,
              selectedTags.length > 0 && styles.filterChipActive,
            ]}
          >
            <Text style={styles.filterText}>
              {selectedTags.length ? `Tags · ${selectedTags.length}` : 'Tags'}
            </Text>
            <Ionicons
              name="chevron-down"
              size={13}
              color={adaptiveColor('#777773')}
            />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Filter by platform"
            onPress={() => setPicker('platform')}
            style={[
              styles.filterChip,
              platform !== 'all' && styles.filterChipActive,
            ]}
          >
            <Text style={styles.filterText}>
              {platform === 'all' ? 'Platform' : platformLabel(platform)}
            </Text>
            <Ionicons
              name="chevron-down"
              size={13}
              color={adaptiveColor('#777773')}
            />
          </Pressable>
        </ScrollView>
        <View style={styles.detailActions}>
          {hasActiveFilters ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Reset filters to Inbox"
              accessibilityHint="Clears list, tag, and platform filters"
              hitSlop={8}
              onPress={() => {
                selectionHaptic();
                setListId('1');
                setSelectedTags([]);
                setPlatform('all');
                filterScrollRef.current?.scrollTo({ x: 0, animated: true });
              }}
              style={({ pressed }) => [
                styles.resetFiltersButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Ionicons
                color={adaptiveColor('#777773')}
                name="close-circle-outline"
                size={22}
              />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="API settings"
            hitSlop={8}
            onPress={onSettings}
            style={({ pressed }) => [
              styles.detailIconButton,
              styles.homeSettingsButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Ionicons
              color={adaptiveColor('#333330')}
              name="settings-outline"
              size={22}
            />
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
            <Ionicons color={adaptiveColor('#ffffff')} name="add" size={24} />
          </Pressable>
        </View>
      </View>

      {loading && items.length === 0 ? (
        <View style={styles.centerContent}>
          <ActivityIndicator color={adaptiveColor('#171717')} />
        </View>
      ) : (
        <FlatList
          data={visibleItems}
          keyExtractor={(item) => item._localId}
          renderItem={({ item }) => (
            <NotePreview
              item={item}
              onPress={() => onOpen(item)}
              listName={
                lists.find((list) => list.id === String(item.listId || '1'))
                  ?.name || 'Inbox'
              }
              showList={listId === 'all'}
              onMore={(value) => {
                setMovingItem(value);
                setPicker('move');
              }}
            />
          )}
          contentContainerStyle={
            visibleItems.length === 0 ? styles.emptyList : styles.list
          }
          refreshing={loading}
          onRefresh={onRefresh}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>
                {error
                  ? 'Could not load items'
                  : items.length
                    ? 'No matching items'
                    : 'Nothing saved yet'}
              </Text>
              <Text style={styles.emptyBody}>
                {error ||
                  (items.length
                    ? 'Try a different filter.'
                    : 'Tap + and start writing.')}
              </Text>
            </View>
          }
        />
      )}
      {picker === 'list' ? (
        <ListPicker
          lists={lists}
          items={items}
          selectedId={listId}
          includeAll
          allowDelete
          onSelect={(value) => {
            setListId(value);
            setPicker(null);
          }}
          onCreate={onCreateList}
          onDelete={onDeleteList}
          onClose={() => setPicker(null)}
        />
      ) : null}
      {picker === 'tags' ? (
        <TagPicker
          tags={tagOptions}
          selected={selectedTags}
          mode="filter"
          onToggle={toggleTag}
          onClose={() => setPicker(null)}
        />
      ) : null}
      {picker === 'platform' ? (
        <PlatformPicker
          platforms={platformOptions}
          selected={platform}
          onSelect={(value) => {
            setPlatform(value);
            setPicker(null);
          }}
          onClose={() => setPicker(null)}
        />
      ) : null}
      {picker === 'move' && movingItem ? (
        <ListPicker
          lists={lists}
          items={items}
          selectedId={String(movingItem.listId || '1')}
          onSelect={async (value) => {
            setPicker(null);
            try {
              await onMoveItem(movingItem, value);
            } catch (cause) {
              showEditorError('Could not move item', cause.message);
            }
          }}
          onCreate={onCreateList}
          onClose={() => setPicker(null)}
        />
      ) : null}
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

function CapturedContext({ item, onRetryTranscript }) {
  const payload = item.payload || {};

  const media = payload.media || [];
  const transcripts = media
    .map((entry, index) => ({ transcript: entry.transcript, index }))
    .filter(({ transcript }) => transcript?.text);
  const comments = payload.comments?.items || [];
  const links = payload.links || [];
  const articles = payload.articles || [];
  const engagement = Object.entries(payload.engagement || {})
    .filter(([key, value]) => key !== 'capturedAt' && value != null)
    .map(
      ([key, value]) =>
        `${key[0].toUpperCase()}${key.slice(1)}: ${value.toLocaleString()}`,
    );
  const followers = payload.author?.followers;
  const videoTranscript = payload.transcript;
  const commentDepths = new Map();

  if (
    media.length === 0 &&
    transcripts.length === 0 &&
    !payload.comments &&
    links.length === 0 &&
    articles.length === 0 &&
    engagement.length === 0 &&
    followers == null &&
    !videoTranscript
  ) {
    return null;
  }

  return (
    <View style={styles.contextArea}>
      {(engagement.length > 0 || followers != null) && (
        <View style={styles.contextSection}>
          <Text style={styles.contextLabel}>Engagement</Text>
          {engagement.map((stat) => (
            <Text key={stat} style={styles.contextText}>
              {stat}
            </Text>
          ))}
          {followers != null && (
            <Text style={styles.contextText}>
              Author followers: {followers.toLocaleString()}
            </Text>
          )}
        </View>
      )}
      {media.length > 0 && (
        <View style={styles.contextSection}>
          <Text style={styles.contextLabel}>Media</Text>
          {media.map((entry, index) => (
            <View
              key={`${entry.id || entry.sourceUrl}-${index}`}
              style={styles.mediaItem}
            >
              {(entry.type === 'video' || entry.type === 'gif'
                ? entry.thumbnailStoragePath || entry.thumbnailSourceUrl
                : entry.type === 'audio'
                  ? null
                  : entry.storagePath || entry.sourceUrl) && (
                <MediaImage
                  accessibilityLabel={entry.altText || `Media ${index + 1}`}
                  storagePath={
                    entry.type === 'video' || entry.type === 'gif'
                      ? entry.thumbnailStoragePath
                      : entry.storagePath
                  }
                  sourceUrl={
                    entry.type === 'video' || entry.type === 'gif'
                      ? entry.thumbnailSourceUrl
                      : entry.sourceUrl
                  }
                  uri={
                    item.platform === 'substack' && Platform.OS === 'web'
                      ? entry.type === 'video' || entry.type === 'gif'
                        ? entry.thumbnailSourceUrl
                        : entry.sourceUrl
                      : null
                  }
                  style={styles.contextImage}
                />
              )}
              <Text style={styles.contextMeta}>{mediaDescription(entry)}</Text>
            </View>
          ))}
        </View>
      )}

      {transcripts.map(({ transcript, index }) => (
        <View key={`transcript-${index}`} style={styles.contextSection}>
          <Text style={styles.contextLabel}>
            {media[index].type === 'video'
              ? `Video ${index + 1} transcript`
              : 'Transcript'}
          </Text>
          <Text selectable style={styles.contextText}>
            {transcript.text}
          </Text>
        </View>
      ))}

      {videoTranscript &&
        !['not_applicable', 'complete'].includes(videoTranscript.state) && (
          <View style={styles.contextSection}>
            <Text style={styles.contextLabel}>Video transcript</Text>
            {videoTranscript.state === 'pending' && (
              <Text style={styles.contextText}>
                Waiting to transcribe video
              </Text>
            )}
            {videoTranscript.state === 'running' && (
              <Text style={styles.contextText}>
                Transcribing video{' '}
                {Math.max(
                  1,
                  (videoTranscript.items?.findIndex(
                    (part) => part.state === 'running',
                  ) ?? 0) + 1,
                )}{' '}
                of {videoTranscript.items?.length || 1}
              </Text>
            )}
            {videoTranscript.state === 'unavailable' && (
              <Text style={styles.contextText}>
                This platform did not provide downloadable video
              </Text>
            )}
            {['failed', 'partial'].includes(videoTranscript.state) && (
              <Text style={styles.contextText}>
                {videoTranscript.state === 'partial'
                  ? 'Some videos could not be transcribed.'
                  : videoTranscript.items?.find((part) => part.error)?.error
                      ?.message || 'Video transcription failed.'}
              </Text>
            )}
            {['failed', 'partial', 'unavailable'].includes(
              videoTranscript.state,
            ) && (
              <Pressable
                accessibilityRole="button"
                onPress={onRetryTranscript}
                style={styles.retryButton}
              >
                <Text style={styles.retryButtonText}>
                  {videoTranscript.state === 'partial'
                    ? `Retry ${videoTranscript.items.filter((part) => part.state === 'failed').length} failed video`
                    : 'Try again'}
                </Text>
              </Pressable>
            )}
          </View>
        )}

      {payload.comments && (
        <View style={styles.contextSection}>
          <Text style={styles.contextLabel}>
            Comments ({payload.comments.capturedCount} captured
            {payload.comments?.reportedCount != null
              ? ` of ${payload.comments.reportedCount} reported`
              : ''}
            ){payload.comments.truncated ? ' · Partial' : ''}
          </Text>
          {comments.map((comment, index) => {
            const depth = comment.parentId
              ? Math.min(3, (commentDepths.get(comment.parentId) || 0) + 1)
              : 0;
            if (comment.id) commentDepths.set(comment.id, depth);
            return (
              <View
                key={`${comment.id || 'comment'}-${index}`}
                style={{ marginLeft: depth * 12 }}
              >
                {(comment.author?.name || comment.likes != null) && (
                  <Text style={styles.contextLabel}>
                    {[
                      comment.author?.name,
                      comment.likes != null ? `${comment.likes} likes` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                )}
                <Text selectable style={styles.relationText}>
                  {comment.text || ''}
                </Text>
                {(comment.media || [])
                  .filter((entry) => entry.type === 'image')
                  .map((entry, mediaIndex) => (
                    <Image
                      key={`${entry.id}-${mediaIndex}`}
                      accessibilityLabel={
                        entry.altText || `Comment image ${mediaIndex + 1}`
                      }
                      resizeMode="contain"
                      source={authenticatedFileSource(
                        entry.storagePath,
                        entry.sourceUrl,
                      )}
                      style={styles.contextImage}
                    />
                  ))}
              </View>
            );
          })}
        </View>
      )}
      {articles.map((article) => (
        <View key={article.url} style={styles.contextSection}>
          <Text style={styles.contextLabel}>Article</Text>
          {article.title && (
            <Text selectable style={styles.relationText}>
              {article.title}
            </Text>
          )}
          {article.text && (
            <Text selectable style={styles.contextText}>
              {article.text}
            </Text>
          )}
          {(article.media || [])
            .filter((entry) => entry.type === 'image')
            .map((entry, index) => (
              <Image
                key={`${entry.id}-${index}`}
                accessibilityLabel={
                  entry.altText || `Article image ${index + 1}`
                }
                resizeMode="contain"
                source={authenticatedFileSource(
                  entry.storagePath,
                  entry.sourceUrl,
                )}
                style={styles.contextImage}
              />
            ))}
          <Pressable
            onPress={() =>
              Linking.openURL(article.url).catch(() =>
                Alert.alert(
                  'Could not open article',
                  'This article could not be opened.',
                ),
              )
            }
          >
            <Text style={styles.relationText}>Open article</Text>
          </Pressable>
        </View>
      ))}
      {links.length > 0 && (
        <View style={styles.contextSection}>
          <Text style={styles.contextLabel}>Links</Text>
          {links.map((link, index) => (
            <Text
              key={`${link.url}-${index}`}
              selectable
              style={styles.relationText}
            >
              {link.title || link.description || link.url}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

function DetailScreen({
  item,
  onBack,
  onDelete,
  onEdit,
  onEditComment,
  onRetry,
  onRetryTranscript,
  onUpdate,
}) {
  const [addingTag, setAddingTag] = useState(false);
  const [tagText, setTagText] = useState('');
  const [savingTag, setSavingTag] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const tags = item.tags || [];
  const { body, isCapture, source, title } = notePresentation(item);
  const comment = item.annotation?.trim() || '';
  const url = isCapture
    ? item.sourceUrl || captureUrl(item.payload, item)
    : null;
  const sourceDescription = isCapture
    ? item.payload?.content?.description
    : null;
  const publishedAt = isCapture ? item.payload?.content?.createdAt : null;

  const saveTags = async (nextTags) => {
    setSavingTag(true);
    try {
      const updatedItem = await updateSavedItem(item, { tags: nextTags });
      onUpdate(updatedItem);
      selectionHaptic();
      return true;
    } catch (saveError) {
      Alert.alert('Could not update tags', saveError.message);
      return false;
    } finally {
      setSavingTag(false);
    }
  };

  const addTag = async () => {
    const tag = tagText.replace(/^#+/, '').trim().replace(/\s+/g, ' ');
    if (!tag || savingTag) {
      return;
    }

    if (
      tags.some((currentTag) => currentTag.toLowerCase() === tag.toLowerCase())
    ) {
      setTagText('');
      setAddingTag(false);
      return;
    }

    if (await saveTags([...tags, tag])) {
      setTagText('');
      setAddingTag(false);
    }
  };

  const removeTag = async (tag) => {
    if (savingTag) {
      return;
    }
    await saveTags(tags.filter((currentTag) => currentTag !== tag));
  };

  const openOriginal = async () => {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert(
        'Could not open link',
        'This saved link could not be opened.',
      );
    }
  };

  const copyOriginal = async () => {
    try {
      await Clipboard.setStringAsync(url);
      setLinkCopied(true);
      successHaptic();
      setTimeout(() => setLinkCopied(false), 1600);
    } catch {
      Alert.alert(
        'Could not copy link',
        'This saved link could not be copied.',
      );
    }
  };

  const confirmDelete = () => {
    Alert.alert(
      `Delete ${isCapture ? 'link' : 'note'}?`,
      `This ${isCapture ? 'link' : 'note'} will be permanently deleted.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteSavedItem(item);
              successHaptic();
              onDelete(item._localId);
            } catch (deleteError) {
              Alert.alert('Could not delete', deleteError.message);
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.detailHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to saved items"
          hitSlop={10}
          onPress={onBack}
          style={({ pressed }) => [
            styles.detailIconButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Ionicons
            color={adaptiveColor('#333330')}
            name="chevron-back"
            size={24}
          />
        </Pressable>
        <Text style={styles.detailTitle}>{isCapture ? 'Link' : 'Note'}</Text>
        <View style={styles.detailActions}>
          {!isCapture && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Edit note"
              hitSlop={8}
              onPress={onEdit}
              style={({ pressed }) => [
                styles.detailIconButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Ionicons
                color={adaptiveColor('#1d1d1f')}
                name="pencil-outline"
                size={20}
              />
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isCapture ? 'Delete link' : 'Delete note'}
            hitSlop={8}
            onPress={confirmDelete}
            style={({ pressed }) => [
              styles.detailIconButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Ionicons
              color={adaptiveColor('#a63d36')}
              name="trash-outline"
              size={21}
            />
          </Pressable>
        </View>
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
            disabled={savingTag}
            onPress={() => setAddingTag(true)}
            style={({ pressed }) => [
              styles.addTagButton,
              pressed && styles.buttonPressed,
            ]}
          >
            <Ionicons color={adaptiveColor('#52524f')} name="add" size={18} />
          </Pressable>
          {tags.map((tag) => (
            <Pressable
              key={tag}
              accessibilityRole="button"
              accessibilityLabel={`Remove ${tag} tag`}
              disabled={savingTag}
              onPress={() => removeTag(tag)}
              style={({ pressed }) => [
                styles.tagChip,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text numberOfLines={1} style={styles.tagChipText}>
                #{tag}
              </Text>
              <Ionicons
                color={adaptiveColor('#777773')}
                name="close"
                size={14}
              />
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
              placeholderTextColor={adaptiveColor('#a3a3a0')}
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
              <Ionicons
                color={adaptiveColor('#777773')}
                name="close"
                size={19}
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Save tag"
              disabled={!tagText.trim() || savingTag}
              hitSlop={8}
              onPress={addTag}
              style={({ pressed }) => [
                styles.smallIconButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Ionicons
                color={
                  !tagText.trim() || savingTag
                    ? adaptiveColor('#b5b5b1')
                    : adaptiveColor('#333330')
                }
                name="checkmark"
                size={20}
              />
            </Pressable>
          </View>
        )}
      </View>

      <KeyboardAwareScrollView
        bottomOffset={24}
        contentContainerStyle={styles.detailContent}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      >
        {url && (
          <View style={styles.externalActions}>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Open original link"
              onPress={openOriginal}
              style={({ pressed }) => [
                styles.openLinkButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Ionicons
                color={adaptiveColor('#ffffff')}
                name="open-outline"
                size={17}
              />
              <Text style={styles.openLinkButtonText}>Open original</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={linkCopied ? 'Link copied' : 'Copy link'}
              onPress={copyOriginal}
              style={({ pressed }) => [
                styles.copyLinkButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Ionicons
                color={adaptiveColor('#52524f')}
                name={linkCopied ? 'checkmark' : 'copy-outline'}
                size={18}
              />
              <Text style={styles.copyLinkButtonText}>
                {linkCopied ? 'Copied' : 'Copy'}
              </Text>
            </Pressable>
          </View>
        )}
        {source && <Text style={styles.detailSource}>{source}</Text>}
        {item.payload?.author?.name && (
          <Text style={styles.detailSource}>By {item.payload.author.name}</Text>
        )}
        {item.payload?.engagement?.score != null && (
          <Text style={styles.detailSource}>
            Score {item.payload.engagement.score}
          </Text>
        )}
        {title !== body && <Text style={styles.detailHeadline}>{title}</Text>}
        {captureByline(item) ? (
          <Text style={styles.detailByline}>{captureByline(item)}</Text>
        ) : null}
        {publishedAt ? (
          <Text style={styles.detailPublished}>
            Published {formatNoteDate(publishedAt)}
          </Text>
        ) : null}
        {sourceDescription &&
        sourceDescription !== body &&
        !body.startsWith(sourceDescription) ? (
          <Text style={styles.detailDescription}>{sourceDescription}</Text>
        ) : null}
        {body ? (
          <Text selectable style={styles.detailText}>
            {body}
          </Text>
        ) : null}
        {item.platform === 'reddit' && item.processStatus === 'processing' && (
          <Text style={styles.syncErrorText}>
            Reddit limits public feed requests. When you save several links,
            capture can take a few minutes; this note will update automatically.
          </Text>
        )}
        {item.itemType === 'link' &&
          item.payload?.content?.text &&
          item.payload.content.text !== body && (
            <Text selectable style={styles.detailText}>
              {item.payload.content.text}
            </Text>
          )}
        {item.payload?.processing?.issues?.map((issue, index) => (
          <Text key={`${issue.code}-${index}`} style={styles.syncErrorText}>
            {issue.message}
          </Text>
        ))}
        {['failed', 'partial'].includes(item.processStatus) &&
          item.payload?.processing?.issues?.some(
            (issue) => issue.retryable,
          ) && (
            <Pressable
              accessibilityRole="button"
              onPress={onRetry}
              style={({ pressed }) => [
                styles.retryButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.retryButtonText}>
                {item.processStatus === 'partial'
                  ? 'Retry missing context'
                  : 'Retry captured context'}
              </Text>
            </Pressable>
          )}
        <CapturedContext item={item} onRetryTranscript={onRetryTranscript} />
        {isCapture && (
          <View style={styles.commentSection}>
            <View style={styles.commentHeader}>
              <Text style={styles.contextLabel}>Your comment</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={comment ? 'Edit comment' : 'Add comment'}
                hitSlop={10}
                onPress={onEditComment}
                style={({ pressed }) => [
                  styles.commentAction,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Ionicons
                  color={adaptiveColor('#555552')}
                  name={comment ? 'pencil-outline' : 'add'}
                  size={17}
                />
              </Pressable>
            </View>
            {comment ? (
              <Text selectable style={styles.commentText}>
                {comment}
              </Text>
            ) : null}
          </View>
        )}
        {item._syncError && (
          <Text selectable style={styles.syncErrorText}>
            Cloud sync failed: {item._syncError}
          </Text>
        )}
        <Text style={styles.detailDate}>
          Updated {formatNoteDate(item.updatedAt || item.createdAt)}
        </Text>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const EditorScreen = forwardRef(function EditorScreen(
  {
    item,
    mode = 'note',
    lists,
    items,
    tagOptions,
    onCreateList,
    onClose,
    onSaved,
  },
  ref,
) {
  const isComment = mode === 'comment';
  const initialText = item?.annotation || '';
  const [text, setText] = useState(initialText);
  const [tags, setTags] = useState([]);
  const [addingTag, setAddingTag] = useState(false);
  const [tagText, setTagText] = useState('');
  const [listId, setListId] = useState(item?.listId || '1');
  const [listPickerOpen, setListPickerOpen] = useState(false);
  const initialImages = item?.payload?.media || [];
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
  const webRecorderRef = useRef(null);
  const webStreamRef = useRef(null);
  const webChunksRef = useRef([]);
  const cloudRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const updateText = (value) => {
    textRef.current = value;
    setText(value);
  };

  const addTag = (value = tagText) => {
    const entered = value.replace(/^#+/, '').trim().replace(/\s+/g, ' ');
    const tag =
      tagOptions.find(
        (option) => option.name.toLowerCase() === entered.toLowerCase(),
      )?.name || entered;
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
    webStreamRef.current?.getTracks().forEach((track) => track.stop());
    webStreamRef.current = null;
    webRecorderRef.current = null;
    webChunksRef.current = [];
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
      showEditorError(
        'No speech found',
        'Try recording again and speak clearly.',
      );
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

  const startWebRecording = async () => {
    setRecordingMode('cloud');
    setRecordingStatus('starting');
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
        throw new Error('Microphone recording is unavailable in this browser.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      webStreamRef.current = stream;
      const preferredType = ['audio/webm;codecs=opus', 'audio/mp4'].find(
        (type) => MediaRecorder.isTypeSupported(type),
      );
      const recorder = new MediaRecorder(
        stream,
        preferredType ? { mimeType: preferredType } : undefined,
      );
      webChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) webChunksRef.current.push(event.data);
      };
      webRecorderRef.current = recorder;
      recorder.start();
      recordingModeRef.current = 'cloud';
      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setRecordingStatus('recording');
    } catch (error) {
      resetRecording();
      showEditorError('Could not start recording', error.message);
    }
  };

  const chooseRecordingMode = () => {
    if (recordingStatus !== 'idle') {
      return;
    }

    if (Platform.OS === 'web') {
      startWebRecording();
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
      if (Platform.OS === 'web') {
        const recorder = webRecorderRef.current;
        if (!recorder) throw new Error('The recording could not be read.');
        await new Promise((resolve, reject) => {
          recorder.onstop = resolve;
          recorder.onerror = () => reject(new Error('The recording failed.'));
          recorder.stop();
        });
        const recording = new Blob(webChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        const transcript = await transcribeAudio(recording);
        insertTranscript(transcript);
        return;
      }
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
      showEditorError('Could not transcribe', error.message);
    } finally {
      resetRecording();
    }
  };

  const cancelRecording = (afterCancel) => {
    if (Platform.OS === 'web') {
      if (
        !window.confirm(
          'Cancel recording? This recording will not be transcribed.',
        )
      )
        return;
      if (webRecorderRef.current?.state === 'recording')
        webRecorderRef.current.stop();
      resetRecording();
      afterCancel?.();
      return;
    }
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
      tags.length === 0 &&
      listId === (item?.listId || '1') &&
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
    if ((!text.trim() && !images.length) || saving) {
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
            ...(!isComment ? { payload: { ...item.payload, media } } : {}),
          })
        : manualCapture
          ? await createSavedPayload(
              manualCapture,
              undefined,
              savedTags,
              listId,
            )
          : media.length
            ? await createSavedPayload(
                { schemaVersion: 1, media },
                text,
                savedTags,
                listId,
              )
            : await createSavedItem(text, savedTags, listId);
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
            disabled={
              (!text.trim() && !images.length) ||
              saving ||
              recordingStatus !== 'idle'
            }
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
                ((!text.trim() && !images.length) ||
                  saving ||
                  recordingStatus !== 'idle') &&
                  styles.disabledText,
              ]}
            >
              {saving ? 'Saving…' : 'Save'}
            </Text>
          </Pressable>
        </View>

        {!item && (
          <View style={styles.tagArea}>
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tagRow}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`List: ${lists.find((list) => list.id === listId)?.name || 'Inbox'}`}
                onPress={() => {
                  Keyboard.dismiss();
                  setListPickerOpen(true);
                }}
                style={styles.editorListChip}
              >
                <Ionicons
                  name="folder-outline"
                  size={16}
                  color={adaptiveColor('#52524f')}
                />
                <Text style={styles.editorListText}>
                  {lists.find((list) => list.id === listId)?.name || 'Inbox'}
                </Text>
                <Ionicons
                  name="chevron-down"
                  size={13}
                  color={adaptiveColor('#777773')}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add tag"
                onPress={() => setAddingTag(true)}
                style={({ pressed }) => [
                  styles.addTagButton,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Ionicons
                  color={adaptiveColor('#52524f')}
                  name="add"
                  size={18}
                />
              </Pressable>
              {tags.map((tag) => (
                <Pressable
                  key={tag}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${tag} tag`}
                  onPress={() =>
                    setTags((current) =>
                      current.filter((entry) => entry !== tag),
                    )
                  }
                  style={({ pressed }) => [
                    styles.tagChip,
                    pressed && styles.buttonPressed,
                  ]}
                >
                  <Text numberOfLines={1} style={styles.tagChipText}>
                    #{tag}
                  </Text>
                  <Ionicons
                    color={adaptiveColor('#777773')}
                    name="close"
                    size={14}
                  />
                </Pressable>
              ))}
            </ScrollView>
            {addingTag && (
              <View>
                <View style={styles.tagInputRow}>
                  <TextInput
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoFocus
                    maxLength={32}
                    onChangeText={setTagText}
                    onSubmitEditing={() => addTag()}
                    placeholder="Tag name"
                    placeholderTextColor={adaptiveColor('#a3a3a0')}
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
                    <Ionicons
                      color={adaptiveColor('#777773')}
                      name="close"
                      size={19}
                    />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Save tag"
                    disabled={!tagText.trim()}
                    hitSlop={8}
                    onPress={() => addTag()}
                    style={({ pressed }) => [
                      styles.smallIconButton,
                      pressed && styles.buttonPressed,
                    ]}
                  >
                    <Ionicons
                      color={
                        !tagText.trim()
                          ? adaptiveColor('#b5b5b1')
                          : adaptiveColor('#333330')
                      }
                      name="checkmark"
                      size={20}
                    />
                  </Pressable>
                </View>
                {tagOptions
                  .filter(
                    (option) =>
                      option.name
                        .toLowerCase()
                        .includes(
                          tagText.replace(/^#+/, '').trim().toLowerCase(),
                        ) &&
                      !tags.some(
                        (tag) =>
                          tag.toLowerCase() === option.name.toLowerCase(),
                      ),
                  )
                  .slice(0, 5)
                  .map((option) => (
                    <Pressable
                      key={option.id || option.name}
                      accessibilityRole="button"
                      accessibilityLabel={`Use ${option.name} tag`}
                      onPress={() => addTag(option.name)}
                      style={styles.tagSuggestion}
                    >
                      <Text style={styles.tagSuggestionText}>
                        #{option.name}
                      </Text>
                      <Text style={styles.tagSuggestionCount}>
                        {option.itemCount} items
                      </Text>
                    </Pressable>
                  ))}
              </View>
            )}
          </View>
        )}

        <TextInput
          ref={inputRef}
          autoFocus
          multiline
          scrollEnabled
          textAlignVertical="top"
          placeholder={isComment ? 'Add a thought…' : 'Start writing…'}
          placeholderTextColor={adaptiveColor('#a3a3a3')}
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
        {!isComment && images.length > 0 && (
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
                  <Ionicons
                    name="close"
                    size={16}
                    color={adaptiveColor('#ffffff')}
                  />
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
                  <ActivityIndicator
                    color={adaptiveColor('#52524f')}
                    size="small"
                  />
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
                onPickImage={
                  isComment || images.length >= MAX_MEDIA ? null : pickImages
                }
                onRecord={chooseRecordingMode}
              />
            </View>
          )}
        </View>
      </KeyboardStickyView>
      {listPickerOpen ? (
        <ListPicker
          lists={lists}
          items={items}
          selectedId={listId}
          title="Choose a list"
          onSelect={(value) => {
            setListId(value);
            setListPickerOpen(false);
          }}
          onCreate={onCreateList}
          onClose={() => setListPickerOpen(false)}
        />
      ) : null}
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
            <Ionicons
              color={adaptiveColor('#333330')}
              name="image-outline"
              size={21}
            />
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
            color={
              recordingDisabled
                ? adaptiveColor('#b5b5b1')
                : adaptiveColor('#333330')
            }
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
        <Ionicons
          color={adaptiveColor('#333330')}
          name="chevron-down"
          size={22}
        />
      </Pressable>
    </>
  );
}

export default function App() {
  const editorRef = useRef(null);
  const [screen, setScreen] = useState('home');
  const [apiConfig, setApiConfig] = useState({ apiUrl: '', token: '' });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [items, setItems] = useState([]);
  const [lists, setLists] = useState(BUILTIN_LISTS);
  const [remoteTags, setRemoteTags] = useState([]);
  const [remotePlatforms, setRemotePlatforms] = useState([]);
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
    loadLists()
      .then((value) => {
        if (active) setLists(value);
      })
      .catch(() => {});
    getTags()
      .then((value) => {
        if (active) setRemoteTags(value);
      })
      .catch(() => {});
    getPlatforms()
      .then((value) => {
        if (active) setRemotePlatforms(value);
      })
      .catch(() => {});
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
  const tagCounts = new Map();
  const platformCounts = new Map();
  items.forEach((item) => {
    (item.tags || []).forEach((name) => {
      const key = name.toLowerCase();
      const entry = tagCounts.get(key) || { id: key, name, itemCount: 0 };
      entry.itemCount += 1;
      tagCounts.set(key, entry);
    });
    if (item.platform)
      platformCounts.set(
        item.platform,
        (platformCounts.get(item.platform) || 0) + 1,
      );
  });
  if (loading && items.length === 0) {
    remoteTags.forEach((tag) => tagCounts.set(tag.name.toLowerCase(), tag));
    remotePlatforms.forEach((entry) =>
      platformCounts.set(entry.id, entry.itemCount),
    );
  }
  const tagOptions = [...tagCounts.values()].sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  const platformOptions = [...platformCounts.entries()].map(
    ([id, itemCount]) => ({ id, itemCount }),
  );

  const replaceItem = (updatedItem) => {
    setItems((current) =>
      current.map((item) =>
        item._localId === updatedItem._localId ? updatedItem : item,
      ),
    );
  };

  const createList = async (name) => {
    const { list, lists: updatedLists } = await createCollectionList(
      name,
      lists,
    );
    setLists(updatedLists);
    return list;
  };

  const deleteList = async (id) => {
    const updatedLists = await deleteCollectionList(id, lists);
    setLists(updatedLists);
    for (const item of items.filter((value) => String(value.listId) === id)) {
      await updateSavedItem(item, { listId: '1' });
    }
    await refreshSavedItems();
  };

  const moveItem = async (item, listId) => {
    if (String(item.listId || '1') === listId) return;
    replaceItem(await updateSavedItem(item, { listId }));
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
              <DetailScreen
                item={selectedItem}
                onBack={close}
                onDelete={deleteItem}
                onEdit={() => {
                  impactHaptic();
                  setScreen('editor');
                }}
                onEditComment={() => {
                  impactHaptic();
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
            lists={lists}
            tagOptions={tagOptions}
            platformOptions={platformOptions}
            loading={loading}
            error={error}
            onAdd={addItem}
            onOpen={openItem}
            onRefresh={loadItems}
            onSettings={() => setScreen('settings')}
            onCreateList={createList}
            onDeleteList={deleteList}
            onMoveItem={moveItem}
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
            key={`${selectedItem?._localId || 'new'}:${
              selectedItem?.payload?.kind === 'share_capture'
                ? 'comment'
                : 'note'
            }`}
            item={selectedItem}
            lists={lists}
            items={items}
            tagOptions={tagOptions}
            onCreateList={createList}
            mode={
              selectedItem?.payload?.kind === 'share_capture'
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
    backgroundColor: adaptiveColor('#f7f7f5'),
  },
  screen: {
    flex: 1,
    backgroundColor: adaptiveColor('#f7f7f5'),
  },
  homeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 10,
    paddingTop: 12,
    paddingBottom: 11,
    gap: 4,
  },
  homeFilters: { alignItems: 'center', gap: 5, paddingRight: 4 },
  resetFiltersButton: {
    width: 28,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  homeSettingsButton: { width: 36 },
  filterChip: {
    minHeight: 34,
    maxWidth: 145,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: adaptiveColor('#d6d6d2'),
    borderRadius: 8,
    backgroundColor: adaptiveColor('#ffffff'),
    paddingHorizontal: 8,
  },
  listFilterChip: { maxWidth: 95 },
  filterChipActive: {
    borderColor: adaptiveColor('#92928c'),
    backgroundColor: adaptiveColor('#eeeee9'),
  },
  filterText: {
    flexShrink: 1,
    color: adaptiveColor('#333330'),
    fontSize: 13,
    fontWeight: '600',
  },
  title: {
    color: adaptiveColor('#1d1d1f'),
    fontSize: 34,
    fontWeight: '700',
    letterSpacing: -1.1,
  },
  addButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
    backgroundColor: adaptiveColor('#1d1d1f'),
  },
  settingsContent: {
    paddingHorizontal: 22,
    paddingTop: 28,
    gap: 10,
  },
  settingsInput: {
    minHeight: 48,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: adaptiveColor('#cececa'),
    borderRadius: 10,
    backgroundColor: adaptiveColor('#ffffff'),
    color: adaptiveColor('#262626'),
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
    borderBottomColor: adaptiveColor('#d9d9d6'),
    paddingVertical: 17,
  },
  previewSourceLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
    paddingRight: 32,
  },
  previewMark: {
    width: 23,
    height: 23,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: adaptiveColor('#e9e9e6'),
  },
  previewSource: {
    flex: 1,
    color: adaptiveColor('#646460'),
    fontSize: 12,
    fontWeight: '600',
  },
  previewMore: {
    width: 29,
    height: 29,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewMoreOverlay: { position: 'absolute', right: 0, top: 14 },
  previewFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 9,
  },
  previewPlace: {
    maxWidth: '55%',
    color: adaptiveColor('#8a8a86'),
    fontSize: 11,
  },
  previewTags: {
    flex: 1,
    minWidth: 0,
    color: adaptiveColor('#6b6b67'),
    fontSize: 11,
    textAlign: 'right',
  },
  previewWarning: { color: adaptiveColor('#a63d36'), fontSize: 11 },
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
    backgroundColor: adaptiveColor('#eeeeeb'),
  },
  noteSource: {
    color: adaptiveColor('#777773'),
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.35,
    marginBottom: 5,
    textTransform: 'uppercase',
  },
  noteTitle: {
    color: adaptiveColor('#1d1d1f'),
    fontSize: 17,
    fontWeight: '600',
    letterSpacing: -0.2,
    lineHeight: 22,
  },
  noteText: {
    color: adaptiveColor('#686865'),
    fontSize: 14,
    lineHeight: 20,
    marginTop: 4,
  },
  noteByline: {
    color: adaptiveColor('#777773'),
    fontSize: 12,
    lineHeight: 17,
    marginTop: 7,
  },
  enrichmentState: {
    color: adaptiveColor('#656560'),
    fontSize: 12,
    marginTop: 8,
    textTransform: 'capitalize',
  },
  noteDate: {
    color: adaptiveColor('#8a8a86'),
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
    backgroundColor: adaptiveColor('#2f8f4e'),
  },
  syncDotPending: {
    backgroundColor: adaptiveColor('#d97706'),
  },
  syncDotFailed: {
    backgroundColor: adaptiveColor('#d64545'),
  },
  syncText: {
    color: adaptiveColor('#8a8a86'),
    fontSize: 12,
  },
  noteTags: {
    color: adaptiveColor('#656560'),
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
    color: adaptiveColor('#40403d'),
    fontSize: 17,
    fontWeight: '600',
  },
  emptyBody: {
    color: adaptiveColor('#8a8a86'),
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
    color: adaptiveColor('#333330'),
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
    borderBottomColor: adaptiveColor('#dededb'),
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: adaptiveColor('#e7e7e4'),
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
    borderColor: adaptiveColor('#cececa'),
    borderRadius: 999,
    backgroundColor: adaptiveColor('#ffffff'),
  },
  editorListChip: {
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: adaptiveColor('#cececa'),
    borderRadius: 999,
    backgroundColor: adaptiveColor('#ffffff'),
    paddingHorizontal: 10,
  },
  editorListText: {
    color: adaptiveColor('#52524f'),
    fontSize: 12,
    fontWeight: '600',
  },
  tagSuggestion: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#eeeeeb',
  },
  tagSuggestionText: { color: adaptiveColor('#333330'), fontSize: 13 },
  tagSuggestionCount: { color: adaptiveColor('#8a8a86'), fontSize: 11 },
  tagChip: {
    maxWidth: 180,
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    backgroundColor: adaptiveColor('#ededeb'),
    paddingLeft: 10,
    paddingRight: 7,
  },
  tagChipText: {
    flexShrink: 1,
    color: adaptiveColor('#555551'),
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
    borderColor: adaptiveColor('#cececa'),
    borderRadius: 10,
    backgroundColor: adaptiveColor('#ffffff'),
    color: adaptiveColor('#262626'),
    fontSize: 15,
    paddingHorizontal: 11,
  },
  smallIconButton: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailContent: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 28,
    paddingBottom: 44,
  },
  externalActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 24,
  },
  openLinkButton: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderRadius: 10,
    backgroundColor: adaptiveColor('#1d1d1f'),
    paddingHorizontal: 13,
  },
  openLinkButtonText: {
    color: adaptiveColor('#ffffff'),
    fontSize: 14,
    fontWeight: '600',
  },
  copyLinkButton: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: adaptiveColor('#cececa'),
    borderRadius: 10,
    backgroundColor: adaptiveColor('#ffffff'),
    paddingHorizontal: 12,
  },
  copyLinkButtonText: {
    color: adaptiveColor('#52524f'),
    fontSize: 14,
    fontWeight: '600',
  },
  detailSource: {
    color: adaptiveColor('#777773'),
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  detailHeadline: {
    color: adaptiveColor('#1d1d1f'),
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.6,
    lineHeight: 32,
    marginBottom: 16,
  },
  detailByline: {
    color: adaptiveColor('#686865'),
    fontSize: 13,
    lineHeight: 19,
    marginBottom: 16,
  },
  detailPublished: {
    color: adaptiveColor('#8a8a86'),
    fontSize: 12,
    marginBottom: 14,
  },
  detailDescription: {
    color: adaptiveColor('#52524f'),
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 18,
  },
  detailText: {
    color: adaptiveColor('#2c2c2e'),
    fontSize: 17,
    lineHeight: 27,
  },
  detailDate: {
    color: adaptiveColor('#8a8a86'),
    fontSize: 12,
    marginTop: 28,
  },
  retryButton: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    backgroundColor: adaptiveColor('#171717'),
    marginTop: 18,
    paddingHorizontal: 13,
    paddingVertical: 9,
  },
  retryButtonText: {
    color: adaptiveColor('#ffffff'),
    fontSize: 14,
    fontWeight: '600',
  },
  contextArea: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: adaptiveColor('#d6d6d2'),
    marginTop: 28,
    paddingTop: 4,
  },
  contextHeading: {
    color: adaptiveColor('#171717'),
    fontSize: 20,
    fontWeight: '700',
  },
  contextMeta: {
    color: adaptiveColor('#656560'),
    fontSize: 13,
    lineHeight: 19,
    marginTop: 7,
  },
  contextSection: {
    marginTop: 24,
  },
  contextLabel: {
    color: adaptiveColor('#52524f'),
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.4,
    marginBottom: 10,
    textTransform: 'uppercase',
  },
  contextText: {
    color: adaptiveColor('#262626'),
    fontSize: 15,
    lineHeight: 22,
  },
  contextCode: {
    borderRadius: 8,
    backgroundColor: adaptiveColor('#eeeeeb'),
    color: adaptiveColor('#333330'),
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 11,
    lineHeight: 16,
    padding: 12,
  },
  mediaItem: {
    marginBottom: 16,
  },
  contextImage: {
    width: '100%',
    height: 240,
    borderRadius: 14,
    backgroundColor: adaptiveColor('#eeeeeb'),
  },
  relationText: {
    borderLeftWidth: 2,
    borderLeftColor: adaptiveColor('#d1d1cd'),
    color: adaptiveColor('#3a3a38'),
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 16,
    paddingLeft: 14,
  },
  commentSection: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: adaptiveColor('#d6d6d2'),
    marginTop: 30,
    paddingTop: 18,
  },
  commentHeader: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  commentAction: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    backgroundColor: adaptiveColor('#e8e8e5'),
  },
  commentText: {
    color: adaptiveColor('#3a3a38'),
    fontSize: 16,
    lineHeight: 24,
    marginTop: 5,
  },
  contextUrl: {
    color: adaptiveColor('#656560'),
    fontSize: 11,
    lineHeight: 16,
    marginTop: 6,
  },
  syncErrorText: {
    color: adaptiveColor('#a63d36'),
    fontSize: 12,
    lineHeight: 18,
    marginTop: 18,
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
    color: adaptiveColor('#52524f'),
    fontSize: 16,
  },
  saveText: {
    color: adaptiveColor('#171717'),
    fontSize: 16,
    fontWeight: '700',
  },
  disabledText: {
    color: adaptiveColor('#b5b5b1'),
  },
  input: {
    flex: 1,
    color: adaptiveColor('#262626'),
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
    backgroundColor: adaptiveColor('#333330'),
  },
  keyboardDock: {
    backgroundColor: adaptiveColor('#f0f0ee'),
  },
  keyboardToolbar: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: adaptiveColor('#d6d6d2'),
    backgroundColor: adaptiveColor('#f0f0ee'),
    paddingHorizontal: 8,
  },
  toolbarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    backgroundColor: adaptiveColor('#ffffff'),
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
    backgroundColor: adaptiveColor('#ffffff'),
  },
  tabButtonText: {
    color: adaptiveColor('#333330'),
    fontSize: 15,
    fontWeight: '600',
  },
  recordingBar: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: adaptiveColor('#dededb'),
    backgroundColor: adaptiveColor('#ffffff'),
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
    backgroundColor: adaptiveColor('#dc2626'),
  },
  recordingTitle: {
    color: adaptiveColor('#262626'),
    fontSize: 14,
    fontWeight: '600',
  },
  recordingMode: {
    color: adaptiveColor('#8a8a86'),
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
    color: adaptiveColor('#73736f'),
    fontSize: 14,
    fontWeight: '600',
  },
  stopButton: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    backgroundColor: adaptiveColor('#171717'),
    paddingHorizontal: 12,
  },
  stopSquare: {
    width: 9,
    height: 9,
    borderRadius: 2,
    backgroundColor: adaptiveColor('#ffffff'),
  },
  stopButtonText: {
    color: adaptiveColor('#ffffff'),
    fontSize: 14,
    fontWeight: '700',
  },
});
