import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Ionicons } from '@expo/vector-icons';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  useNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Clipboard from 'expo-clipboard';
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
import { HapticPressable as Pressable } from './components/HapticPressable';
import {
  KeyboardAwareScrollView,
  KeyboardProvider,
  KeyboardStickyView,
} from 'react-native-keyboard-controller';
import {
  ActivityIndicator,
  Alert,
  Appearance,
  AppState,
  FlatList,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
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
  refreshCaptureMedia,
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
  fileUrl,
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
import {
  adaptiveColor,
  setActiveScheme,
  ThemeContext,
  useThemedStyles,
} from './lib/theme';
import {
  BUILTIN_LISTS,
  loadLists,
  createList as createCollectionList,
  deleteList as deleteCollectionList,
} from './lib/collections';
import {
  Choice,
  CollectionSheet,
  ListPicker,
  TagPicker,
  PlatformPicker,
  platformLabel,
} from './collections-ui';
import { SourceIcon } from './source-icon';
import { impactHaptic, selectionHaptic, successHaptic } from './lib/haptics';
import { noteDetailMarkdown } from './lib/note-detail-markdown.mjs';
import { matchesNoteQuery } from './lib/note-search.mjs';

const Stack = createNativeStackNavigator();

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
  const styles = useThemedStyles(baseStyles);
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

function NotePreview({ item, listName, showList, onPress, onMore }) {
  const styles = useThemedStyles(baseStyles);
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
        onLongPress={() => onMore(item)}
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
        accessibilityLabel={`Actions for ${title}`}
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
  onEditItem,
  onDeleteItem,
  onAddItemTag,
}) {
  const styles = useThemedStyles(baseStyles);
  const [listId, setListId] = useState('1');
  const [selectedTags, setSelectedTags] = useState([]);
  const [platform, setPlatform] = useState('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [picker, setPicker] = useState(null);
  const [movingItem, setMovingItem] = useState(null);
  const [feedback, setFeedback] = useState('');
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
        )) &&
      matchesNoteQuery(item, searchQuery),
  );
  const toggleTag = (tag) =>
    setSelectedTags((current) =>
      current.includes(tag)
        ? current.filter((value) => value !== tag)
        : [...current, tag],
    );

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(''), 1800);
    return () => clearTimeout(timer);
  }, [feedback]);

  const copyAction = async (value, message) => {
    try {
      await Clipboard.setStringAsync(value);
      successHaptic();
      setFeedback(message);
      setPicker(null);
    } catch {
      showEditorError('Could not copy', 'Please try again.');
    }
  };

  const confirmDeleteAction = () => {
    const remove = async () => {
      try {
        await onDeleteItem(movingItem);
        setPicker(null);
        setFeedback('Item deleted');
      } catch (cause) {
        showEditorError('Could not delete', cause.message);
      }
    };
    if (Platform.OS === 'web') {
      if (window.confirm('Delete saved item? This cannot be undone.')) remove();
      return;
    }
    Alert.alert('Delete saved item?', 'This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: remove },
    ]);
  };

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.homeHeader}>
        {searchOpen ? (
          <>
            <View style={styles.searchField}>
              <Ionicons
                color={adaptiveColor('#777773')}
                name="search-outline"
                size={18}
              />
              <TextInput
                accessibilityLabel="Search notes"
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
                onChangeText={setSearchQuery}
                onSubmitEditing={Keyboard.dismiss}
                placeholder="Search notes"
                placeholderTextColor={adaptiveColor('#8a8a86')}
                returnKeyType="search"
                selectionColor={adaptiveColor('#52524f')}
                style={styles.searchInput}
                value={searchQuery}
              />
              {searchQuery ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  hitSlop={8}
                  onPress={() => setSearchQuery('')}
                  style={styles.searchClearButton}
                >
                  <Ionicons
                    color={adaptiveColor('#777773')}
                    name="close-circle"
                    size={19}
                  />
                </Pressable>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel search"
              hitSlop={8}
              onPress={() => {
                Keyboard.dismiss();
                setSearchQuery('');
                setSearchOpen(false);
              }}
              style={styles.searchCancelButton}
            >
              <Text style={styles.searchCancelText}>Cancel</Text>
            </Pressable>
          </>
        ) : (
          <>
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
                  {selectedTags.length
                    ? `Tags · ${selectedTags.length}`
                    : 'Tags'}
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
              {hasActiveFilters ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear all filters"
                  onPress={() => {
                    setListId('1');
                    setSelectedTags([]);
                    setPlatform('all');
                    filterScrollRef.current?.scrollTo({ x: 0, animated: true });
                  }}
                  style={styles.clearFilters}
                >
                  <Text style={styles.clearFiltersText}>Clear</Text>
                </Pressable>
              ) : null}
            </ScrollView>
            <View style={styles.detailActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Search notes"
                hitSlop={8}
                onPress={() => setSearchOpen(true)}
                style={({ pressed }) => [
                  styles.detailIconButton,
                  styles.homeHeaderIconButton,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Ionicons
                  color={adaptiveColor('#333330')}
                  name="search-outline"
                  size={22}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Settings"
                hitSlop={8}
                onPress={onSettings}
                style={({ pressed }) => [
                  styles.detailIconButton,
                  styles.homeHeaderIconButton,
                  pressed && styles.buttonPressed,
                ]}
              >
                <Ionicons
                  color={adaptiveColor('#333330')}
                  name="settings-outline"
                  size={22}
                />
              </Pressable>
            </View>
          </>
        )}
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
                setPicker('actions');
              }}
            />
          )}
          contentContainerStyle={
            visibleItems.length === 0 ? styles.emptyList : styles.list
          }
          keyboardDismissMode={
            Platform.OS === 'ios' ? 'interactive' : 'on-drag'
          }
          keyboardShouldPersistTaps="handled"
          refreshing={loading}
          onRefresh={onRefresh}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>
                {error
                  ? 'Could not load items'
                  : searchQuery.trim()
                    ? 'No notes found'
                    : items.length
                      ? 'No matching items'
                      : 'Nothing saved yet'}
              </Text>
              <Text style={styles.emptyBody}>
                {error ||
                  (searchQuery.trim()
                    ? 'Try another word or clear a filter.'
                    : items.length
                      ? 'Try a different filter.'
                      : 'Tap + and start writing.')}
              </Text>
            </View>
          }
        />
      )}
      {!searchOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Create note"
          haptic="impact"
          onPress={onAdd}
          style={({ pressed }) => [
            styles.addButton,
            pressed && styles.buttonPressed,
          ]}
        >
          <Ionicons color={adaptiveColor('#ffffff')} name="add" size={30} />
        </Pressable>
      ) : null}
      {feedback ? (
        <View style={styles.homeFeedback}>
          <Text style={styles.homeFeedbackText}>{feedback}</Text>
        </View>
      ) : null}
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
      {['actions', 'move', 'itemTags'].includes(picker) && movingItem ? (
        <CollectionSheet
          title={
            picker === 'move'
              ? 'Move to list'
              : picker === 'itemTags'
                ? 'Add tags'
                : 'Item actions'
          }
          onClose={() => setPicker(null)}
        >
          {picker === 'move' ? (
            <ListPicker
              embedded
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
          ) : picker === 'itemTags' ? (
            <TagPicker
              embedded
              tags={tagOptions}
              selected={movingItem.tags || []}
              mode="add"
              onAdd={async (tag) => {
                try {
                  const updated = await onAddItemTag(movingItem, tag);
                  setMovingItem(updated);
                  setFeedback('Tag added');
                } catch (cause) {
                  showEditorError('Could not add tag', cause.message);
                }
              }}
              onClose={() => setPicker(null)}
            />
          ) : (
            <>
              <Choice
                label="Open"
                icon={
                  <Ionicons
                    name="open-outline"
                    size={20}
                    color={adaptiveColor('#52524f')}
                  />
                }
                onPress={() => {
                  setPicker(null);
                  onOpen(movingItem);
                }}
              />
              <Choice
                label="Edit"
                icon={
                  <Ionicons
                    name="create-outline"
                    size={20}
                    color={adaptiveColor('#52524f')}
                  />
                }
                onPress={() => {
                  setPicker(null);
                  onEditItem(movingItem);
                }}
              />
              <Choice
                label="Move to list"
                icon={
                  <Ionicons
                    name="folder-outline"
                    size={20}
                    color={adaptiveColor('#52524f')}
                  />
                }
                onPress={() => setPicker('move')}
              />
              <Choice
                label="Add tags"
                icon={
                  <Ionicons
                    name="pricetag-outline"
                    size={20}
                    color={adaptiveColor('#52524f')}
                  />
                }
                onPress={() => setPicker('itemTags')}
              />
              {movingItem.sourceUrl ? (
                <Choice
                  label="Copy link"
                  icon={
                    <Ionicons
                      name="link-outline"
                      size={20}
                      color={adaptiveColor('#52524f')}
                    />
                  }
                  onPress={() =>
                    copyAction(movingItem.sourceUrl, 'Link copied')
                  }
                />
              ) : null}
              <Choice
                label="Copy as Markdown"
                icon={
                  <Ionicons
                    name="document-text-outline"
                    size={20}
                    color={adaptiveColor('#52524f')}
                  />
                }
                onPress={async () => {
                  try {
                    await getApiConfig();
                    await copyAction(
                      noteDetailMarkdown(movingItem, {
                        resolveMediaUrl: fileUrl,
                      }),
                      'Markdown copied',
                    );
                  } catch {
                    showEditorError('Could not copy', 'Please try again.');
                  }
                }}
              />
              <Choice
                label="Copy item ID"
                icon={
                  <Ionicons
                    name="copy-outline"
                    size={20}
                    color={adaptiveColor('#52524f')}
                  />
                }
                onPress={() => {
                  if (movingItem.id == null) {
                    showEditorError(
                      'No item ID yet',
                      'This item must sync before it gets a database ID.',
                    );
                    return;
                  }
                  copyAction(String(movingItem.id), 'Item ID copied');
                }}
              />
              <Choice
                label="Delete"
                icon={
                  <Ionicons
                    name="trash-outline"
                    size={20}
                    color={adaptiveColor('#a63d36')}
                  />
                }
                onPress={confirmDeleteAction}
              />
            </>
          )}
        </CollectionSheet>
      ) : null}
    </SafeAreaView>
  );
}

function SettingsScreen({
  initialConfig,
  onClose,
  onSaved,
  themeMode,
  onThemeChange,
}) {
  const styles = useThemedStyles(baseStyles);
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
          <Text style={styles.headerButtonText}>Close</Text>
        </Pressable>
        <Text style={styles.detailTitle}>Settings</Text>
        <Pressable
          accessibilityRole="button"
          onPress={save}
          style={styles.headerButton}
        >
          <Text style={styles.saveText}>{saving ? 'Testing…' : 'Save'}</Text>
        </Pressable>
      </View>
      <View style={styles.settingsContent}>
        <Text style={styles.contextLabel}>Appearance</Text>
        <View style={styles.appearanceChoices}>
          {[
            ['system', 'System'],
            ['light', 'Light'],
            ['dark', 'Dark'],
          ].map(([value, label]) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityState={{ selected: themeMode === value }}
              onPress={() => onThemeChange(value)}
              style={[
                styles.appearanceChoice,
                themeMode === value && styles.appearanceChoiceActive,
              ]}
            >
              <Text style={styles.appearanceChoiceText}>{label}</Text>
              {themeMode === value ? (
                <Ionicons
                  name="checkmark"
                  size={17}
                  color={adaptiveColor('#1d1d1f')}
                />
              ) : null}
            </Pressable>
          ))}
        </View>
        <Text style={styles.contextLabel}>API connection</Text>
        <Text style={styles.contextLabel}>API URL</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          onChangeText={setApiUrl}
          placeholder="https://api.example.com"
          placeholderTextColor={adaptiveColor('#8a8a86')}
          style={styles.settingsInput}
          value={apiUrl}
        />
        <Text style={styles.contextLabel}>Access token</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setToken}
          placeholder="Paste the server API token"
          placeholderTextColor={adaptiveColor('#8a8a86')}
          secureTextEntry
          style={styles.settingsInput}
          value={token}
        />
        <Text style={styles.emptyBody}>
          {Platform.OS === 'web'
            ? 'The token is stored in this browser and reused on future visits.'
            : 'The token is stored in the device keychain and is never bundled in the app.'}
        </Text>
        {error ? <Text style={styles.emptyBody}>{error}</Text> : null}
      </View>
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
  const styles = useThemedStyles(baseStyles);
  const isComment = mode === 'comment';
  const initialText = item?.annotation || '';
  const [text, setText] = useState(initialText);
  const initialTags = item?.tags || [];
  const [tags, setTags] = useState(initialTags);
  const [addingTag, setAddingTag] = useState(false);
  const [tagText, setTagText] = useState('');
  const [listId, setListId] = useState(item?.listId || '1');
  const [listPickerOpen, setListPickerOpen] = useState(false);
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
  const webRecorderRef = useRef(null);
  const webStreamRef = useRef(null);
  const webChunksRef = useRef([]);
  const cloudRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const canSave = Boolean(
    item || text.trim() || images.length || tags.length || tagText.trim(),
  );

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
      tags.length === initialTags.length &&
      tags.every((tag, index) => tag === initialTags[index]) &&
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
            listId,
            payload: isComment
              ? { ...item.payload, annotationMedia: media }
              : { ...item.payload, media },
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
                  onPress={() => addTag()}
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
              {tagOptions
                .filter(
                  (option) =>
                    option.name
                      .toLowerCase()
                      .includes(
                        tagText.replace(/^#+/, '').trim().toLowerCase(),
                      ) &&
                    !tags.some(
                      (tag) => tag.toLowerCase() === option.name.toLowerCase(),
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
                    <Text style={styles.tagSuggestionText}>#{option.name}</Text>
                    <Text style={styles.tagSuggestionCount}>
                      {option.itemCount} items
                    </Text>
                  </Pressable>
                ))}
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
          style={[styles.input, { paddingBottom: images.length ? 180 : 88 }]}
        />
      </KeyboardAvoidingView>
      <KeyboardStickyView offset={{ closed: 0, opened: 0 }}>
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
                onPickImage={images.length >= MAX_MEDIA ? null : pickImages}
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
  const styles = useThemedStyles(baseStyles);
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
  const navigationRef = useNavigationContainerRef();
  const systemScheme = useColorScheme();
  const [themeMode, setThemeMode] = useState('system');
  const effectiveScheme =
    themeMode === 'system' ? systemScheme || 'light' : themeMode;
  setActiveScheme(effectiveScheme);
  const navigationTheme = effectiveScheme === 'dark' ? DarkTheme : DefaultTheme;
  const editorRef = useRef(null);
  const [screen, setScreen] = useState('home');
  const [editorSession, setEditorSession] = useState(0);
  const [apiConfig, setApiConfig] = useState({ apiUrl: '', token: '' });
  const [configLoaded, setConfigLoaded] = useState(false);
  const [items, setItems] = useState([]);
  const [lists, setLists] = useState(BUILTIN_LISTS);
  const [remoteTags, setRemoteTags] = useState([]);
  const [remotePlatforms, setRemotePlatforms] = useState([]);
  const [selectedItemId, setSelectedItemId] = useState(null);
  const selectedItemRef = useRef(null);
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
    AsyncStorage.getItem('appearance-mode')
      .then((savedMode) => {
        if (!['system', 'light', 'dark'].includes(savedMode)) return;
        setThemeMode(savedMode);
        Appearance.setColorScheme(savedMode === 'system' ? 'auto' : savedMode);
      })
      .catch(() => {});
  }, []);

  const changeTheme = (mode) => {
    setThemeMode(mode);
    Appearance.setColorScheme(mode === 'system' ? 'auto' : mode);
    AsyncStorage.setItem('appearance-mode', mode).catch(() => {});
  };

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
        if (navigationRef.isReady() && navigationRef.canGoBack()) {
          navigationRef.goBack();
        }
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
    navigationRef,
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
  if (selectedItem) selectedItemRef.current = selectedItem;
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
    if (String(item.listId || '1') === listId) return item;
    const updated = await updateSavedItem(item, { listId });
    replaceItem(updated);
    successHaptic();
    return updated;
  };

  const addItemTag = async (item, tag) => {
    const tags = item.tags || [];
    if (tags.some((value) => value.toLowerCase() === tag.toLowerCase()))
      return item;
    const updated = await updateSavedItem(item, { tags: [...tags, tag] });
    replaceItem(updated);
    successHaptic();
    return updated;
  };

  const editItemFromHome = (item) => {
    selectedItemRef.current = item;
    setSelectedItemId(item._localId);
    setEditorSession((current) => current + 1);
    setScreen('editor');
  };

  const removeItemFromHome = async (item) => {
    await deleteSavedItem(item);
    successHaptic();
    deleteItem(item._localId);
  };

  const handleSaved = (savedItem) => {
    successHaptic();
    replaceItem(savedItem);
    setScreen('home');
  };

  const openItem = (item, navigation) => {
    impactHaptic();
    selectedItemRef.current = item;
    setSelectedItemId(item._localId);
    navigation.navigate('Detail', { itemId: item._localId });
  };

  const addItem = () => {
    impactHaptic();
    setSelectedItemId(null);
    setEditorSession((current) => current + 1);
    setScreen('editor');
  };

  const refetchPost = async (item) => {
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
    } catch (refreshError) {
      setError(`Could not refresh: ${refreshError.message}`);
      Alert.alert('Could not refresh', refreshError.message);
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

  const refreshVideoForDownload = async (item, mediaId) => {
    const options =
      Platform.OS === 'web'
        ? {
            fetch: fetchPublicCapture,
            fetchImpl: fetchPublicCapture,
            redditCapture: captureReddit,
            ...(process.env.EXPO_PUBLIC_LOCAL_QA_TOKEN
              ? { substackFetchImpl: fetchSubstackViaLocalQa }
              : {}),
          }
        : { redditCapture: captureReddit };
    const freshMedia = await refreshCaptureMedia(item, options);
    const index = (item.payload?.media || []).findIndex(
      (entry) => entry.id === mediaId,
    );
    const original = item.payload?.media?.[index];
    const fresh =
      freshMedia.find(
        (entry) => entry.id === mediaId && entry.type === 'video',
      ) ||
      freshMedia.find(
        (entry) =>
          entry.type === 'video' && entry.position === original?.position,
      );
    if (index < 0 || original?.type !== 'video' || !fresh?.sourceUrl)
      throw new Error(
        'This platform did not provide a fresh downloadable video.',
      );
    const media = item.payload.media.map((entry, entryIndex) =>
      entryIndex === index ? { ...entry, sourceUrl: fresh.sourceUrl } : entry,
    );
    const updatedItem = await updateSavedItem(item, {
      payload: { ...item.payload, media },
    });
    replaceItem(updatedItem);
    return updatedItem.payload.media[index];
  };

  const deleteItem = (id) => {
    setItems((current) => current.filter((item) => item._localId !== id));
    setSelectedItemId(null);
  };

  const closeEditor = () => {
    setScreen('home');
  };

  return (
    <KeyboardProvider>
      <SafeAreaProvider>
        <ThemeContext.Provider value={effectiveScheme}>
          <NavigationContainer ref={navigationRef} theme={navigationTheme}>
            <Stack.Navigator
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: adaptiveColor('#f7f7f5') },
              }}
            >
              <Stack.Screen name="Home">
                {({ navigation }) => (
                  <HomeScreen
                    items={items}
                    lists={lists}
                    tagOptions={tagOptions}
                    platformOptions={platformOptions}
                    loading={loading}
                    error={error}
                    onAdd={addItem}
                    onOpen={(item) => openItem(item, navigation)}
                    onRefresh={loadItems}
                    onSettings={() => setScreen('settings')}
                    onCreateList={createList}
                    onDeleteList={deleteList}
                    onMoveItem={moveItem}
                    onEditItem={editItemFromHome}
                    onDeleteItem={removeItemFromHome}
                    onAddItemTag={addItemTag}
                  />
                )}
              </Stack.Screen>
              <Stack.Screen name="Detail">
                {({ navigation, route }) => {
                  const detailItem =
                    items.find(
                      (item) => item._localId === route.params?.itemId,
                    ) || selectedItemRef.current;
                  return detailItem ? (
                    <NoteDetailScreen
                      item={detailItem}
                      items={items}
                      lists={lists}
                      tagOptions={tagOptions}
                      onAddTag={addItemTag}
                      onBack={() => navigation.goBack()}
                      onCreateList={createList}
                      onDelete={(id) => {
                        navigation.goBack();
                        deleteItem(id);
                      }}
                      onEdit={() => {
                        setSelectedItemId(detailItem._localId);
                        setEditorSession((current) => current + 1);
                        setScreen('editor');
                      }}
                      onMoveItem={moveItem}
                      onRefetch={() => refetchPost(detailItem)}
                      onRefreshVideo={(mediaId) =>
                        refreshVideoForDownload(detailItem, mediaId)
                      }
                      onRetryTranscript={() => retryTranscript(detailItem)}
                      onUpdate={replaceItem}
                    />
                  ) : null;
                }}
              </Stack.Screen>
            </Stack.Navigator>
          </NavigationContainer>
          <Modal
            allowSwipeDismissal={false}
            animationType="slide"
            onRequestClose={() => editorRef.current?.requestClose()}
            presentationStyle={
              Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'
            }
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
              lists={lists}
              items={items}
              tagOptions={tagOptions}
              onCreateList={createList}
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
            presentationStyle={
              Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'
            }
            visible={
              configLoaded && (screen === 'settings' || !apiConfig.token)
            }
          >
            <SettingsScreen
              initialConfig={apiConfig}
              themeMode={themeMode}
              onThemeChange={changeTheme}
              onClose={() => setScreen('home')}
              onSaved={(config) => {
                setApiConfig(config);
                setScreen('home');
                setLoading(true);
              }}
            />
          </Modal>
        </ThemeContext.Provider>
      </SafeAreaProvider>
    </KeyboardProvider>
  );
}

const baseStyles = StyleSheet.create({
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
  clearFilters: {
    minHeight: 34,
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  clearFiltersText: {
    color: adaptiveColor('#52524f'),
    fontSize: 13,
    fontWeight: '600',
  },
  homeHeaderIconButton: { width: 36 },
  searchField: {
    flex: 1,
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: adaptiveColor('#d6d6d2'),
    borderRadius: 8,
    backgroundColor: adaptiveColor('#ffffff'),
    paddingLeft: 10,
    paddingRight: 4,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 38,
    color: adaptiveColor('#333330'),
    fontSize: 15,
    paddingVertical: 0,
  },
  searchClearButton: {
    width: 32,
    minHeight: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchCancelButton: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  searchCancelText: {
    color: adaptiveColor('#52524f'),
    fontSize: 14,
    fontWeight: '600',
  },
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
    position: 'absolute',
    right: 20,
    bottom: 20,
    width: 58,
    height: 58,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 29,
    backgroundColor: adaptiveColor('#1d1d1f'),
    elevation: 4,
    shadowColor: adaptiveColor('#171717'),
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.17,
    shadowRadius: 8,
  },
  homeFeedback: {
    position: 'absolute',
    bottom: 88,
    alignSelf: 'center',
    backgroundColor: adaptiveColor('#1d1d1f'),
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  homeFeedbackText: {
    color: adaptiveColor('#ffffff'),
    fontSize: 12,
    fontWeight: '600',
  },
  settingsContent: {
    paddingHorizontal: 22,
    paddingTop: 28,
    gap: 10,
  },
  appearanceChoices: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 22,
  },
  appearanceChoice: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: adaptiveColor('#cececa'),
    borderRadius: 10,
    backgroundColor: adaptiveColor('#ffffff'),
  },
  appearanceChoiceActive: {
    borderColor: adaptiveColor('#1d1d1f'),
  },
  appearanceChoiceText: {
    color: adaptiveColor('#1d1d1f'),
    fontSize: 13,
    fontWeight: '600',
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
    paddingBottom: 110,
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
    width: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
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
  contextLabel: {
    color: adaptiveColor('#52524f'),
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
  imagePreviewRow: {
    flexGrow: 0,
    maxHeight: 90,
    paddingHorizontal: 18,
    paddingVertical: 9,
    backgroundColor: adaptiveColor('#f0f0ee'),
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
