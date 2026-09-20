import { useEffect, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  Modal,
  PanResponder,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';

import {
  authenticatedFileSource,
  fileUrl,
  getApiConfig,
  getVideoDownloadStatus,
  startVideoDownload,
  webStoredImageUrl,
} from '../lib/api';
import { deleteSavedItem, updateSavedItem } from '../lib/local-first';
import { copyNoteImage, saveNoteImages } from '../lib/note-image-actions';
import { saveNoteVideo } from '../lib/note-video-actions';
import { noteDetailModel, videoPosterSize } from '../lib/note-detail-model.mjs';
import { noteDetailMarkdown } from '../lib/note-detail-markdown.mjs';
import {
  prepareVideoDownload,
  VideoDownloadCancelledError,
} from '../lib/video-download-flow.mjs';
import { adaptiveColor, useThemedStyles } from '../lib/theme';
import { SourceIcon } from '../source-icon';
import { HapticPressable as Pressable } from './HapticPressable';
import { selectionHaptic as softHaptic, successHaptic } from '../lib/haptics';
import {
  Choice,
  CollectionSheet,
  ListPicker,
  TagPicker,
} from '../collections-ui';

const COLORS = {
  get background() {
    return adaptiveColor('#f7f7f5');
  },
  get paper() {
    return adaptiveColor('#ffffff');
  },
  get text() {
    return adaptiveColor('#1d1d1f');
  },
  get secondary() {
    return adaptiveColor('#555552');
  },
  get muted() {
    return adaptiveColor('#777773');
  },
  get line() {
    return adaptiveColor('#e5e5e1');
  },
  get error() {
    return adaptiveColor('#a63d36');
  },
};

function showError(title, message) {
  if (Platform.OS === 'web') window.alert(`${title}\n${message}`);
  else Alert.alert(title, message);
}

function formatDate(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatMetric(value) {
  if (value >= 1_000_000)
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}m`;
  if (value >= 10_000)
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return value.toLocaleString();
}

function MediaImage({
  entry,
  accessibilityLabel,
  hideUnavailable = false,
  style,
  resizeMode = 'cover',
}) {
  const styles = useThemedStyles(baseStyles);
  const [webUri, setWebUri] = useState(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const storagePath = entry?.storagePath || entry?.thumbnailStoragePath;
  const sourceUrl = entry?.sourceUrl || entry?.thumbnailSourceUrl;

  useEffect(() => {
    if (Platform.OS !== 'web' || !storagePath) return undefined;
    let active = true;
    let objectUrl;
    webStoredImageUrl(storagePath)
      .then((url) => {
        if (active) {
          objectUrl = url;
          setWebUri(url);
        } else URL.revokeObjectURL(url);
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [storagePath]);

  const source =
    Platform.OS === 'web' && storagePath
      ? webUri
        ? { uri: webUri }
        : null
      : authenticatedFileSource(storagePath, sourceUrl);
  return (
    <View style={[styles.imageSurface, style]}>
      {source && !failed ? (
        <Image
          accessibilityLabel={
            accessibilityLabel || entry?.altText || 'Saved image'
          }
          onError={() => {
            setFailed(true);
            setLoading(false);
          }}
          onLoadEnd={() => setLoading(false)}
          resizeMode={resizeMode}
          source={source}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {loading && !failed && (source || storagePath) ? (
        <ActivityIndicator color={COLORS.muted} size="small" />
      ) : null}
      {!hideUnavailable && (failed || (!source && !storagePath)) ? (
        <View style={styles.imageUnavailable}>
          <Ionicons color={COLORS.muted} name="image-outline" size={22} />
          <Text style={styles.imageUnavailableText}>Image unavailable</Text>
        </View>
      ) : null}
    </View>
  );
}

function EmptyState({ icon, title, detail }) {
  const styles = useThemedStyles(baseStyles);
  return (
    <View style={styles.emptyState}>
      <Ionicons color={adaptiveColor('#a3a3a0')} name={icon} size={31} />
      <Text style={styles.emptyTitle}>{title}</Text>
      {detail ? <Text style={styles.emptyDetail}>{detail}</Text> : null}
    </View>
  );
}

function ImageGrid({ entries, onPress }) {
  const styles = useThemedStyles(baseStyles);
  const { width } = useWindowDimensions();
  const tileWidth = Math.max(110, (Math.min(width, 760) - 50) / 2);
  return (
    <View style={styles.imageGrid}>
      {entries.map((entry, index) => (
        <Pressable
          key={`${entry.id || entry.sourceUrl || entry.storagePath}-${index}`}
          accessibilityLabel={`View image ${index + 1}`}
          accessibilityRole="button"
          onPress={() => {
            softHaptic();
            onPress(index);
          }}
          style={({ pressed }) => [pressed && styles.pressed]}
        >
          <MediaImage
            entry={entry}
            accessibilityLabel={
              entry.altText || `Image ${index + 1} of ${entries.length}`
            }
            style={{ width: tileWidth, height: tileWidth, borderRadius: 13 }}
          />
        </Pressable>
      ))}
    </View>
  );
}

function ImageStrip({ entries, onPress }) {
  const styles = useThemedStyles(baseStyles);
  const { width } = useWindowDimensions();
  const tileSize = Math.min(Math.max(width - 72, 250), 520);
  return (
    <ScrollView
      horizontal
      contentContainerStyle={styles.imageStrip}
      showsHorizontalScrollIndicator={false}
    >
      {entries.map((entry, index) => (
        <Pressable
          key={`${entry.id || entry.sourceUrl || entry.storagePath}-${index}`}
          accessibilityLabel={`View image ${index + 1}`}
          accessibilityRole="button"
          onPress={() => {
            softHaptic();
            onPress(index);
          }}
          style={({ pressed }) => pressed && styles.pressed}
        >
          <MediaImage
            entry={entry}
            accessibilityLabel={
              entry.altText || `Image ${index + 1} of ${entries.length}`
            }
            style={{ width: tileSize, height: tileSize, borderRadius: 13 }}
          />
        </Pressable>
      ))}
    </ScrollView>
  );
}

function InfoRow({ label, value, onPress }) {
  const styles = useThemedStyles(baseStyles);
  if (value === null || value === undefined || value === '') return null;
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      {onPress ? (
        <Pressable accessibilityRole="link" onPress={onPress}>
          <Text numberOfLines={2} style={[styles.infoValue, styles.infoLink]}>
            {value}
          </Text>
        </Pressable>
      ) : (
        <Text selectable style={styles.infoValue}>
          {value}
        </Text>
      )}
    </View>
  );
}

export default function NoteDetailScreen({
  item,
  items,
  lists,
  tagOptions,
  onBack,
  onAddTag,
  onCreateList,
  onDelete,
  onEdit,
  onMoveItem,
  onRefetch,
  onRefreshVideo,
  onRetryTranscript,
  onUpdate,
}) {
  const styles = useThemedStyles(baseStyles);
  const model = noteDetailModel(item);
  const currentList =
    lists.find((list) => list.id === String(item.listId || '1'))?.name ||
    'Inbox';
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const [tab, setTab] = useState(model.tabs[0]);
  const activeTab = model.tabs.includes(tab) ? tab : model.tabs[0];
  const detailKey = item._localId || item.id || item;
  const [expandedSections, setExpandedSections] = useState({});
  const expandedImages = expandedSections.images === detailKey;
  const expandedText = expandedSections.text === detailKey;
  const expandedTranscript = expandedSections.transcript === detailKey;
  const expandedComments = expandedSections.comments === detailKey;
  const toggleSection = (section) => {
    setExpandedSections((current) => ({
      ...current,
      [section]: current[section] === detailKey ? null : detailKey,
    }));
  };
  const [viewer, setViewer] = useState(null);
  const [viewerDrag] = useState(() => new Animated.Value(0));
  const closeViewer = () => {
    viewerDrag.setValue(0);
    setViewer(null);
  };
  const [viewerPan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        gesture.dy > 10 && gesture.dy > Math.abs(gesture.dx) * 1.25,
      onPanResponderMove: (_, gesture) =>
        viewerDrag.setValue(Math.max(0, gesture.dy)),
      onPanResponderRelease: (_, gesture) => {
        if (gesture.dy > 100 || (gesture.dy > 35 && gesture.vy > 1)) {
          viewerDrag.setValue(0);
          setViewer(null);
          softHaptic();
        } else {
          Animated.spring(viewerDrag, {
            toValue: 0,
            useNativeDriver: true,
          }).start();
        }
      },
      onPanResponderTerminate: () =>
        Animated.spring(viewerDrag, {
          toValue: 0,
          useNativeDriver: true,
        }).start(),
    }),
  );
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [videoDownloadState, setVideoDownloadState] = useState('idle');
  const [videoDownloadId, setVideoDownloadId] = useState(null);
  const videoDownloadRun = useRef(0);
  const [sheet, setSheet] = useState(null);
  const [savingTag, setSavingTag] = useState(false);
  const viewerEntries =
    viewer?.kind === 'own'
      ? model.ownImages
      : viewer?.kind === 'article'
        ? (model.articles[viewer.articleIndex]?.media || []).filter(
            (entry) => entry.type === 'image',
          )
        : model.images;
  const activeImage = viewerEntries[viewer?.index || 0];

  useEffect(() => {
    if (!feedback) return undefined;
    const timer = setTimeout(() => setFeedback(''), 1800);
    return () => clearTimeout(timer);
  }, [feedback]);

  useEffect(() => {
    return () => {
      videoDownloadRun.current += 1;
    };
  }, []);

  const copyText = async (value, successMessage) => {
    try {
      await Clipboard.setStringAsync(value);
      successHaptic();
      setFeedback(successMessage);
    } catch {
      showError('Could not copy', 'Please try again.');
    }
  };

  const openUrl = async (url) => {
    if (!url) return;
    try {
      const parsed = new URL(url);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Unsupported link');
      }
      if (Platform.OS === 'web') {
        window.open(parsed.toString(), '_blank', 'noopener,noreferrer');
      } else {
        await Linking.openURL(parsed.toString());
      }
      softHaptic();
    } catch {
      showError('Could not open link', 'This link could not be opened.');
    }
  };

  const copyImage = async () => {
    if (!activeImage || busy) return;
    setBusy(true);
    try {
      await copyNoteImage(activeImage);
      successHaptic();
      setFeedback('Image copied');
    } catch (error) {
      showError('Could not copy image', error.message);
    } finally {
      setBusy(false);
    }
  };

  const saveImages = async (entries) => {
    if (!entries.length || busy) return;
    setBusy(true);
    setProgress({ done: 0, total: entries.length });
    try {
      const result = await saveNoteImages(entries, (done, total) => {
        setProgress({ done, total });
      });
      if (result.saved) successHaptic();
      if (result.failed) {
        showError(
          'Some images could not be saved',
          `${result.saved} saved, ${result.failed} failed. You can try again from the gallery.`,
        );
      } else
        setFeedback(
          `${result.saved} ${result.saved === 1 ? 'image' : 'images'} saved`,
        );
    } catch (error) {
      showError('Could not save images', error.message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const downloadVideo = async (video) => {
    if (!video || busy) return;
    if (item.id == null) {
      showError(
        'Video not synced',
        'This item must sync before its video can be downloaded.',
      );
      return;
    }
    setBusy(true);
    setVideoDownloadId(video.id);
    const run = ++videoDownloadRun.current;
    try {
      const storedVideo = await prepareVideoDownload({
        savedItemId: item.id,
        video,
        start: startVideoDownload,
        status: getVideoDownloadStatus,
        refresh: onRefreshVideo,
        onState: setVideoDownloadState,
        shouldContinue: () => videoDownloadRun.current === run,
      });
      setVideoDownloadState('downloading');
      await saveNoteVideo(storedVideo, item.id);
      successHaptic();
      setFeedback('Video downloaded');
    } catch (error) {
      if (error instanceof VideoDownloadCancelledError) return;
      showError('Could not download video', error.message);
    } finally {
      if (videoDownloadRun.current === run) {
        setBusy(false);
        setVideoDownloadState('idle');
        setVideoDownloadId(null);
      }
    }
  };

  const saveTags = async (nextTags) => {
    if (savingTag) return;
    setSavingTag(true);
    try {
      const updated = await updateSavedItem(item, { tags: nextTags });
      onUpdate(updated);
      softHaptic();
    } catch (error) {
      showError('Could not update tags', error.message);
    } finally {
      setSavingTag(false);
    }
  };

  const moveToList = async (listId) => {
    setSheet(null);
    if (String(item.listId || '1') === listId) return;
    try {
      await onMoveItem(item, listId);
      const listName = lists.find((list) => list.id === listId)?.name || 'list';
      setFeedback(`Moved to ${listName}`);
    } catch (error) {
      showError('Could not move item', error.message);
    }
  };

  const addTagFromPicker = async (tag) => {
    try {
      await onAddTag(item, tag);
      setFeedback('Tag added');
    } catch (error) {
      showError('Could not add tag', error.message);
    }
  };

  const confirmDelete = () => {
    softHaptic();
    const remove = async () => {
      try {
        await deleteSavedItem(item);
        successHaptic();
        onDelete(item._localId);
      } catch (error) {
        showError('Could not delete', error.message);
      }
    };
    if (Platform.OS === 'web') {
      if (
        window.confirm(
          `Delete ${model.isPersonal ? 'note' : 'saved item'}? This cannot be undone.`,
        )
      )
        remove();
      return;
    }
    Alert.alert(
      `Delete ${model.isPersonal ? 'note' : 'saved item'}?`,
      'This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: remove,
        },
      ],
    );
  };

  const copyMarkdown = async () => {
    try {
      await getApiConfig();
      await copyText(
        noteDetailMarkdown(item, { resolveMediaUrl: fileUrl }),
        'Markdown copied',
      );
    } catch {
      showError('Could not copy', 'Please try again.');
    }
  };

  const copyItemId = () => {
    if (item.id == null) {
      showError(
        'No item ID yet',
        'This item must sync before it gets a database ID.',
      );
      return;
    }
    copyText(String(item.id), 'Item ID copied');
  };

  const posterSize = videoPosterSize(
    item,
    Math.min(screenWidth - 40, 720),
    screenHeight,
  );
  const transcript =
    model.transcript?.text ||
    (item.payload?.media || [])
      .map((entry) => entry.transcript?.text)
      .filter(Boolean)
      .join('\n\n');
  const poster =
    model.thumbnail?.type === 'video'
      ? model.thumbnail.thumbnailStoragePath ||
        model.thumbnail.thumbnailSourceUrl
        ? {
            ...model.thumbnail,
            storagePath: model.thumbnail.thumbnailStoragePath,
            sourceUrl: model.thumbnail.thumbnailSourceUrl,
          }
        : null
      : model.thumbnail;
  const textValue = [model.title, model.description, model.body]
    .filter(Boolean)
    .join('\n\n');
  const bodyValue = [model.description, model.body]
    .filter(Boolean)
    .join('\n\n');
  const textCanExpand =
    bodyValue.length > 140 || bodyValue.split('\n').length > 2;
  const transcriptCanExpand =
    transcript.length > 180 || transcript.split('\n').length > 2;
  const visibleComments = expandedComments
    ? model.comments
    : model.comments.slice(0, 1);

  return (
    <SafeAreaView
      style={styles.screen}
      edges={['top', 'right', 'bottom', 'left']}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back to saved items"
          accessibilityRole="button"
          hitSlop={10}
          onPress={onBack}
          style={styles.headerSide}
        >
          <Ionicons color={COLORS.text} name="chevron-back" size={24} />
        </Pressable>
        <View style={styles.headerIdentity}>
          <SourceIcon itemType={item.itemType} platform={item.platform} />
          <Text numberOfLines={1} style={styles.headerTitle}>
            {model.sourceName}
          </Text>
        </View>
        <View style={styles.headerSide} />
      </View>

      <View style={styles.tabLine}>
        <ScrollView
          horizontal
          contentContainerStyle={styles.tabs}
          showsHorizontalScrollIndicator={false}
        >
          {model.tabs.map((name) => (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === name }}
              onPress={() => {
                softHaptic();
                setTab(name);
              }}
              style={[styles.tab, activeTab === name && styles.tabActive]}
            >
              <Text
                style={[
                  styles.tabText,
                  activeTab === name && styles.tabTextActive,
                ]}
              >
                {name}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>

      <ScrollView
        key={`${item._localId}-${activeTab}`}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {activeTab === model.contentTab ? (
          <View>
            {model.metrics.length ? (
              <View style={styles.engagement}>
                {model.metrics.map((metric) => (
                  <View
                    key={metric.key}
                    accessible
                    accessibilityLabel={`${metric.value.toLocaleString()} ${metric.label}`}
                    accessibilityRole="text"
                    style={styles.metric}
                  >
                    <Ionicons
                      color={COLORS.muted}
                      name={metric.icon}
                      size={17}
                    />
                    <Text style={styles.metricNumber}>
                      {formatMetric(metric.value)}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        {activeTab === 'Notes' ? (
          <View>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={styles.notesMetaSurface}
              contentContainerStyle={styles.notesMeta}
            >
              <Pressable
                accessibilityLabel={`List: ${currentList}`}
                accessibilityRole="button"
                onPress={() => setSheet('move')}
                style={({ pressed }) => [
                  styles.notesListChip,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  color={COLORS.secondary}
                  name="folder-outline"
                  size={16}
                />
                <Text numberOfLines={1} style={styles.notesListName}>
                  {currentList}
                </Text>
                <Ionicons color={COLORS.muted} name="chevron-down" size={13} />
              </Pressable>
              <Pressable
                accessibilityLabel="Add tag"
                accessibilityRole="button"
                onPress={() => setSheet('tags')}
                style={({ pressed }) => [
                  styles.notesAddTag,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons color={COLORS.secondary} name="add" size={18} />
              </Pressable>
              {(item.tags || []).map((tagName) => (
                <Pressable
                  key={tagName}
                  accessibilityLabel={`Remove ${tagName} tag`}
                  accessibilityRole="button"
                  disabled={savingTag}
                  onPress={() =>
                    saveTags(
                      (item.tags || []).filter((value) => value !== tagName),
                    )
                  }
                  style={({ pressed }) => [
                    styles.notesTag,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text numberOfLines={1} style={styles.tagText}>
                    #{tagName}
                  </Text>
                  <Ionicons color={COLORS.muted} name="close" size={14} />
                </Pressable>
              ))}
            </ScrollView>
            {model.ownText ? (
              <Text selectable style={styles.noteBody}>
                {model.ownText}
              </Text>
            ) : null}
            {model.ownImages.length ? (
              <View style={model.ownText ? styles.personalImages : null}>
                {model.ownImages.length > 1 ? (
                  <View style={styles.sectionBar}>
                    <View />
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy}
                      onPress={() => saveImages(model.ownImages)}
                      style={styles.textAction}
                    >
                      <Ionicons
                        color={COLORS.secondary}
                        name="download-outline"
                        size={17}
                      />
                      <Text style={styles.textActionLabel}>Save all</Text>
                    </Pressable>
                  </View>
                ) : null}
                <ImageGrid
                  entries={model.ownImages}
                  onPress={(index) => setViewer({ kind: 'own', index })}
                />
              </View>
            ) : null}
            {!model.ownText &&
            !model.ownImages.length &&
            !(item.tags || []).length ? (
              <EmptyState
                icon="document-text-outline"
                title="No notes yet"
                detail="Add text or images from the button below."
              />
            ) : null}
          </View>
        ) : null}

        {activeTab === model.contentTab && model.images.length ? (
          <View style={styles.contentSection}>
            <View style={styles.sectionBar}>
              <Text style={styles.sectionCount}>
                {model.images.length}{' '}
                {model.images.length === 1 ? 'image' : 'images'}
              </Text>
              {model.images.length > 1 ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => saveImages(model.images)}
                  style={styles.textAction}
                >
                  <Ionicons
                    color={COLORS.secondary}
                    name="download-outline"
                    size={17}
                  />
                  <Text style={styles.textActionLabel}>Save all</Text>
                </Pressable>
              ) : null}
            </View>
            {model.images.length === 1 || expandedImages ? (
              <ImageGrid
                entries={model.images}
                onPress={(index) => setViewer({ kind: 'source', index })}
              />
            ) : (
              <ImageStrip
                entries={model.images}
                onPress={(index) => setViewer({ kind: 'source', index })}
              />
            )}
            {model.images.length > 1 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => toggleSection('images')}
                style={styles.disclosureAction}
              >
                <Text style={styles.textActionLabel}>
                  {expandedImages ? 'Show less' : 'View all'}
                </Text>
                <Ionicons
                  color={COLORS.secondary}
                  name={expandedImages ? 'chevron-up' : 'chevron-down'}
                  size={15}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {activeTab === model.contentTab && model.hasVideo ? (
          <View style={styles.contentSection}>
            {model.sourceUrl ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel="Open video on original site"
                onPress={() => openUrl(model.sourceUrl)}
                style={({ pressed }) => [
                  styles.videoThumb,
                  pressed && styles.pressed,
                ]}
              >
                {poster ? (
                  <MediaImage
                    entry={poster}
                    hideUnavailable
                    style={[styles.videoImage, posterSize]}
                  />
                ) : (
                  <View
                    style={[
                      styles.videoImage,
                      styles.videoPlaceholder,
                      posterSize,
                    ]}
                  />
                )}
              </Pressable>
            ) : null}
            {model.videos.map((video, index) => (
              <View key={video.id} style={styles.videoDownloadRow}>
                <Text style={styles.videoMeta}>
                  {model.videos.length > 1 ? `Video ${index + 1}` : 'Video'}
                  {Number(video.durationSeconds) > 0
                    ? ` · ${Math.floor(video.durationSeconds / 60)}:${String(Math.floor(video.durationSeconds % 60)).padStart(2, '0')}`
                    : ''}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => downloadVideo(video)}
                  style={({ pressed }) => [
                    styles.videoDownloadButton,
                    pressed && styles.pressed,
                    busy && styles.retryActionDisabled,
                  ]}
                >
                  {videoDownloadId === video.id &&
                  (videoDownloadState === 'preparing' ||
                    videoDownloadState === 'refreshing') ? (
                    <ActivityIndicator
                      color={adaptiveColor('#171717')}
                      size="small"
                    />
                  ) : (
                    <Ionicons
                      color={adaptiveColor('#171717')}
                      name="download-outline"
                      size={18}
                    />
                  )}
                  <Text style={styles.videoDownloadText}>
                    {videoDownloadId === video.id &&
                    videoDownloadState === 'refreshing'
                      ? 'Refreshing video link…'
                      : videoDownloadId === video.id &&
                          videoDownloadState === 'preparing'
                        ? 'Preparing video…'
                        : videoDownloadId === video.id &&
                            videoDownloadState === 'downloading'
                          ? 'Downloading…'
                          : model.videos.length > 1
                            ? `Download video ${index + 1}`
                            : 'Download video'}
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        {activeTab === model.contentTab && textValue ? (
          <View style={styles.contentSection}>
            <View style={styles.sectionBar}>
              <Text style={styles.sectionHeading}>Text</Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => copyText(textValue, 'Text copied')}
                style={styles.textAction}
              >
                <Ionicons
                  color={COLORS.secondary}
                  name="copy-outline"
                  size={16}
                />
                <Text style={styles.textActionLabel}>Copy</Text>
              </Pressable>
            </View>
            {model.title ? (
              <Text selectable style={styles.body}>
                {model.title}
              </Text>
            ) : null}
            {bodyValue ? (
              <Text
                numberOfLines={textCanExpand && !expandedText ? 2 : undefined}
                selectable
                style={styles.body}
              >
                {bodyValue}
              </Text>
            ) : null}
            {textCanExpand ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => toggleSection('text')}
                style={styles.disclosureAction}
              >
                <Text style={styles.textActionLabel}>
                  {expandedText ? 'Show less' : 'View more'}
                </Text>
                <Ionicons
                  color={COLORS.secondary}
                  name={expandedText ? 'chevron-up' : 'chevron-down'}
                  size={15}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {activeTab === model.contentTab &&
        item.processStatus === 'processing' ? (
          <View style={styles.processing}>
            <ActivityIndicator color={COLORS.muted} size="small" />
            <Text style={styles.processingText}>Adding more detail…</Text>
          </View>
        ) : null}

        {activeTab === model.contentTab && model.hasVideo ? (
          <View style={styles.contentSection}>
            {transcript ? (
              <View>
                <View style={styles.sectionBar}>
                  <Text style={styles.sectionHeading}>Transcript</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => copyText(transcript, 'Transcript copied')}
                    style={styles.textAction}
                  >
                    <Ionicons
                      color={COLORS.secondary}
                      name="copy-outline"
                      size={16}
                    />
                    <Text style={styles.textActionLabel}>Copy all</Text>
                  </Pressable>
                </View>
                <Text
                  numberOfLines={
                    transcriptCanExpand && !expandedTranscript ? 2 : undefined
                  }
                  selectable
                  style={styles.body}
                >
                  {transcript}
                </Text>
                {transcriptCanExpand ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => toggleSection('transcript')}
                    style={styles.disclosureAction}
                  >
                    <Text style={styles.textActionLabel}>
                      {expandedTranscript ? 'Show less' : 'View more'}
                    </Text>
                    <Ionicons
                      color={COLORS.secondary}
                      name={expandedTranscript ? 'chevron-up' : 'chevron-down'}
                      size={15}
                    />
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <View>
                <Text style={styles.sectionHeading}>Transcript</Text>
                <Text style={styles.videoEmptyTranscript}>
                  {model.transcript?.state === 'running' ||
                  model.transcript?.state === 'pending'
                    ? 'Transcription in progress…'
                    : 'No transcript yet'}
                </Text>
              </View>
            )}
            {['failed', 'partial', 'unavailable'].includes(
              model.transcript?.state,
            ) ? (
              <Pressable
                accessibilityRole="button"
                onPress={onRetryTranscript}
                style={styles.retryAction}
              >
                <Text style={styles.retryActionText}>Retry transcription</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {activeTab === model.contentTab && model.comments.length ? (
          <View style={styles.contentSection}>
            <View style={styles.sectionBar}>
              <Text style={styles.sectionHeading}>Comments</Text>
              <Text style={styles.sectionCount}>{model.comments.length}</Text>
            </View>
            {visibleComments.map((comment, index) => (
              <View
                key={`${comment.id || 'comment'}-${index}`}
                style={[styles.comment, index > 0 && styles.commentSeparated]}
              >
                <View style={styles.commentTop}>
                  <Text style={styles.commentAuthor}>
                    {comment.author?.name || comment.author?.handle || ''}
                  </Text>
                  <View style={styles.commentMeta}>
                    {comment.likes != null ? (
                      <Text style={styles.commentLikes}>
                        {formatMetric(comment.likes)} likes
                      </Text>
                    ) : null}
                    <Pressable
                      accessibilityLabel={`Copy comment ${index + 1}`}
                      accessibilityRole="button"
                      onPress={() => copyText(comment.text, 'Comment copied')}
                      style={styles.textAction}
                    >
                      <Ionicons
                        color={COLORS.secondary}
                        name="copy-outline"
                        size={15}
                      />
                      <Text style={styles.textActionLabel}>Copy</Text>
                    </Pressable>
                  </View>
                </View>
                <Text selectable style={styles.commentText}>
                  {comment.text}
                </Text>
              </View>
            ))}
            {model.comments.length > 1 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => toggleSection('comments')}
                style={styles.disclosureAction}
              >
                <Text style={styles.textActionLabel}>
                  {expandedComments ? 'Show less' : 'View more'}
                </Text>
                <Ionicons
                  color={COLORS.secondary}
                  name={expandedComments ? 'chevron-up' : 'chevron-down'}
                  size={15}
                />
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {activeTab === model.contentTab && model.articles.length ? (
          <View style={styles.contentSection}>
            {model.articles.map((article, index) => (
              <View
                key={`${article.url || 'article'}-${index}`}
                style={index ? styles.articleSeparated : null}
              >
                <View style={styles.sectionBar}>
                  <Text style={styles.sectionHeading}>
                    {article.title || 'Article'}
                  </Text>
                  {article.text ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => copyText(article.text, 'Article copied')}
                      style={styles.textAction}
                    >
                      <Ionicons
                        color={COLORS.secondary}
                        name="copy-outline"
                        size={16}
                      />
                      <Text style={styles.textActionLabel}>Copy all</Text>
                    </Pressable>
                  ) : null}
                </View>
                {article.text ? (
                  <Text selectable style={styles.body}>
                    {article.text}
                  </Text>
                ) : (
                  <EmptyState
                    icon="document-text-outline"
                    title="No article text"
                  />
                )}
                {(article.media || []).some(
                  (entry) => entry.type === 'image',
                ) ? (
                  <View style={styles.articleImages}>
                    <View style={styles.sectionBar}>
                      <Text style={styles.sectionCount}>Images</Text>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() =>
                          saveImages(
                            (article.media || []).filter(
                              (entry) => entry.type === 'image',
                            ),
                          )
                        }
                        style={styles.textAction}
                      >
                        <Ionicons
                          color={COLORS.secondary}
                          name="download-outline"
                          size={17}
                        />
                        <Text style={styles.textActionLabel}>Save all</Text>
                      </Pressable>
                    </View>
                    <ImageGrid
                      entries={(article.media || []).filter(
                        (entry) => entry.type === 'image',
                      )}
                      onPress={(mediaIndex) =>
                        setViewer({
                          kind: 'article',
                          articleIndex: index,
                          index: mediaIndex,
                        })
                      }
                    />
                  </View>
                ) : null}
                {article.url ? (
                  <Pressable
                    accessibilityRole="link"
                    onPress={() => openUrl(article.url)}
                    style={styles.articleOpen}
                  >
                    <Text style={styles.articleOpenText}>Open article</Text>
                    <Ionicons
                      color={COLORS.secondary}
                      name="open-outline"
                      size={16}
                    />
                  </Pressable>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {activeTab === 'Info' ? (
          <View>
            <InfoRow label="Saved" value={formatDate(item.createdAt)} />
            <InfoRow label="Updated" value={formatDate(item.updatedAt)} />
            <InfoRow
              label="Published"
              value={formatDate(item.payload?.content?.createdAt)}
            />
            {!model.isPersonal ? (
              <InfoRow label="Source" value={model.sourceName} />
            ) : null}
            {model.sourceUrl ? (
              <InfoRow
                label="Original"
                value={model.sourceUrl}
                onPress={() => openUrl(model.sourceUrl)}
              />
            ) : null}
            {item.payload?.author?.name || item.payload?.author?.handle ? (
              <InfoRow
                label="Author"
                value={item.payload.author.name || item.payload.author.handle}
                onPress={
                  item.payload.author.profileUrl
                    ? () => openUrl(item.payload.author.profileUrl)
                    : undefined
                }
              />
            ) : null}
            {typeof item.payload?.author?.followers === 'number' ? (
              <InfoRow
                label="Followers"
                value={item.payload.author.followers.toLocaleString()}
              />
            ) : null}
            {item.payload?.processing?.issues?.map((issue, index) => (
              <Text key={`${issue.code}-${index}`} style={styles.issue}>
                {issue.message}
              </Text>
            ))}
            {['social', 'link'].includes(item.itemType) ? (
              <Pressable
                accessibilityLabel="Refetch post data"
                accessibilityRole="button"
                disabled={['pending', 'processing'].includes(
                  item.processStatus,
                )}
                onPress={onRefetch}
                style={[
                  styles.retryAction,
                  ['pending', 'processing'].includes(item.processStatus) &&
                    styles.retryActionDisabled,
                ]}
              >
                {['pending', 'processing'].includes(item.processStatus) ? (
                  <ActivityIndicator
                    color={adaptiveColor('#ffffff')}
                    size="small"
                  />
                ) : (
                  <Ionicons
                    color={adaptiveColor('#ffffff')}
                    name="refresh-outline"
                    size={16}
                  />
                )}
                <Text style={styles.retryActionText}>
                  {['pending', 'processing'].includes(item.processStatus)
                    ? 'Refetching data…'
                    : 'Refetch data'}
                </Text>
              </Pressable>
            ) : null}
            {item._syncError ? (
              <Text style={styles.issue}>
                Cloud sync failed: {item._syncError}
              </Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.dock, screenWidth < 420 && styles.compactDock]}>
        <Pressable
          accessibilityLabel={model.isPersonal ? 'Edit note' : 'Add to notes'}
          accessibilityRole="button"
          onPress={() => {
            softHaptic();
            setTab('Notes');
            onEdit();
          }}
          style={({ pressed }) => [
            styles.openButton,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            color={adaptiveColor('#ffffff')}
            name={model.isPersonal ? 'create-outline' : 'add-circle-outline'}
            size={19}
          />
          <Text style={styles.openText}>
            {model.isPersonal ? 'Edit note' : 'Add note'}
          </Text>
        </Pressable>
        <Pressable
          accessibilityLabel="More actions"
          accessibilityRole="button"
          onPress={() => setSheet('actions')}
          style={({ pressed }) => [styles.dockIcon, pressed && styles.pressed]}
        >
          <Ionicons color={COLORS.text} name="ellipsis-horizontal" size={23} />
        </Pressable>
      </View>

      {sheet ? (
        <CollectionSheet
          title={
            sheet === 'move'
              ? 'Move to list'
              : sheet === 'tags'
                ? 'Add tags'
                : 'Item actions'
          }
          onClose={() => setSheet(null)}
        >
          {sheet === 'move' ? (
            <ListPicker
              embedded
              lists={lists}
              items={items}
              selectedId={String(item.listId || '1')}
              onSelect={moveToList}
              onCreate={onCreateList}
              onClose={() => setSheet(null)}
            />
          ) : sheet === 'tags' ? (
            <TagPicker
              embedded
              tags={tagOptions}
              selected={item.tags || []}
              mode="add"
              onAdd={addTagFromPicker}
              onClose={() => setSheet(null)}
            />
          ) : (
            <>
              <Choice
                label="Move to list"
                icon={
                  <Ionicons
                    color={COLORS.secondary}
                    name="folder-outline"
                    size={20}
                  />
                }
                onPress={() => setSheet('move')}
              />
              <Choice
                label="Add tags"
                icon={
                  <Ionicons
                    color={COLORS.secondary}
                    name="pricetag-outline"
                    size={20}
                  />
                }
                onPress={() => setSheet('tags')}
              />
              {model.sourceUrl ? (
                <>
                  <Choice
                    label="Open original"
                    icon={
                      <Ionicons
                        color={COLORS.secondary}
                        name="open-outline"
                        size={20}
                      />
                    }
                    onPress={() => {
                      setSheet(null);
                      openUrl(model.sourceUrl);
                    }}
                  />
                  <Choice
                    label="Copy link"
                    icon={
                      <Ionicons
                        color={COLORS.secondary}
                        name="link-outline"
                        size={20}
                      />
                    }
                    onPress={() => {
                      setSheet(null);
                      copyText(model.sourceUrl, 'Link copied');
                    }}
                  />
                </>
              ) : null}
              <Choice
                label="Copy as Markdown"
                icon={
                  <Ionicons
                    color={COLORS.secondary}
                    name="document-text-outline"
                    size={20}
                  />
                }
                onPress={() => {
                  setSheet(null);
                  copyMarkdown();
                }}
              />
              <Choice
                label="Copy item ID"
                icon={
                  <Ionicons
                    color={COLORS.secondary}
                    name="copy-outline"
                    size={20}
                  />
                }
                onPress={() => {
                  setSheet(null);
                  copyItemId();
                }}
              />
              <Choice
                destructive
                label={model.isPersonal ? 'Delete note' : 'Delete saved item'}
                icon={
                  <Ionicons
                    color={COLORS.error}
                    name="trash-outline"
                    size={20}
                  />
                }
                onPress={() => {
                  setSheet(null);
                  confirmDelete();
                }}
              />
            </>
          )}
        </CollectionSheet>
      ) : null}

      {feedback ? (
        <View style={styles.feedback}>
          <Text style={styles.feedbackText}>{feedback}</Text>
        </View>
      ) : null}
      {progress ? (
        <View style={styles.progress}>
          <ActivityIndicator color={COLORS.text} size="small" />
          <Text style={styles.progressText}>
            Saving {progress.done} of {progress.total}
          </Text>
        </View>
      ) : null}

      <Modal
        animationType="fade"
        onRequestClose={closeViewer}
        statusBarTranslucent
        visible={Boolean(viewer)}
      >
        <View
          style={[
            styles.viewer,
            {
              paddingTop: Math.max(insets.top, 16),
              paddingBottom: Math.max(insets.bottom, 12),
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
        >
          <View style={styles.viewerHeader}>
            <Pressable
              accessibilityLabel="Close image"
              accessibilityRole="button"
              onPress={closeViewer}
              style={styles.viewerIcon}
            >
              <Ionicons color="#ffffff" name="close" size={25} />
            </Pressable>
            <Text style={styles.viewerCount}>
              {(viewer?.index || 0) + 1} / {viewerEntries.length}
            </Text>
            <View style={styles.viewerIcon} />
          </View>
          <Animated.View
            {...viewerPan.panHandlers}
            style={[
              styles.viewerStage,
              { transform: [{ translateY: viewerDrag }] },
            ]}
          >
            {viewer?.index > 0 ? (
              <Pressable
                accessibilityLabel="Previous image"
                accessibilityRole="button"
                onPress={() => {
                  softHaptic();
                  setViewer({ ...viewer, index: viewer.index - 1 });
                }}
                style={styles.viewerPrevious}
              >
                <Ionicons color="#ffffff" name="chevron-back" size={27} />
              </Pressable>
            ) : null}
            {activeImage ? (
              <MediaImage
                key={`${viewer?.kind}-${viewer?.articleIndex || 0}-${viewer?.index || 0}`}
                entry={activeImage}
                accessibilityLabel={
                  activeImage.altText ||
                  `Image ${(viewer?.index || 0) + 1} of ${viewerEntries.length}`
                }
                resizeMode="contain"
                style={styles.viewerImage}
              />
            ) : null}
            {viewer?.index < viewerEntries.length - 1 ? (
              <Pressable
                accessibilityLabel="Next image"
                accessibilityRole="button"
                onPress={() => {
                  softHaptic();
                  setViewer({ ...viewer, index: viewer.index + 1 });
                }}
                style={styles.viewerNext}
              >
                <Ionicons color="#ffffff" name="chevron-forward" size={27} />
              </Pressable>
            ) : null}
          </Animated.View>
          <View style={styles.viewerActions}>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={copyImage}
              style={styles.viewerButton}
            >
              <Ionicons color="#ffffff" name="copy-outline" size={19} />
              <Text style={styles.viewerButtonText}>Copy image</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => saveImages(activeImage ? [activeImage] : [])}
              style={styles.viewerButton}
            >
              <Ionicons color="#ffffff" name="download-outline" size={19} />
              <Text style={styles.viewerButtonText}>Save image</Text>
            </Pressable>
          </View>
          {feedback ? (
            <View style={styles.viewerFeedback}>
              <Text style={styles.viewerFeedbackText}>{feedback}</Text>
            </View>
          ) : null}
          {progress ? (
            <View style={styles.viewerProgress}>
              <ActivityIndicator color="#ffffff" size="small" />
              <Text style={styles.viewerFeedbackText}>
                Saving {progress.done} of {progress.total}
              </Text>
            </View>
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const baseStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  header: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  headerSide: {
    minWidth: 52,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIdentity: {
    position: 'absolute',
    left: 72,
    right: 72,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  headerTitle: {
    color: COLORS.text,
    fontSize: 16,
    fontWeight: '600',
    textAlign: 'center',
  },
  tabLine: {
    borderBottomColor: COLORS.line,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabs: { alignItems: 'stretch', gap: 24, paddingHorizontal: 20 },
  tab: {
    minHeight: 45,
    justifyContent: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabActive: { borderBottomColor: COLORS.text },
  tabText: { color: COLORS.muted, fontSize: 14, fontWeight: '500' },
  tabTextActive: { color: COLORS.text, fontWeight: '600' },
  content: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingTop: 26,
    paddingBottom: 48,
  },
  title: {
    color: COLORS.text,
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.5,
    lineHeight: 32,
    marginBottom: 18,
  },
  description: {
    color: COLORS.secondary,
    fontSize: 16,
    lineHeight: 24,
    marginBottom: 20,
  },
  body: { color: adaptiveColor('#2c2c2e'), fontSize: 17, lineHeight: 27 },
  noteBody: { color: adaptiveColor('#2c2c2e'), fontSize: 18, lineHeight: 28 },
  personalImages: { marginTop: 24 },
  engagement: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 18,
    marginBottom: 24,
  },
  metric: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metricNumber: { color: COLORS.text, fontSize: 13, fontWeight: '600' },
  processing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 24,
  },
  processingText: { color: COLORS.muted, fontSize: 13 },
  emptyState: {
    minHeight: 245,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 25,
  },
  emptyTitle: {
    color: COLORS.secondary,
    fontSize: 16,
    fontWeight: '600',
    marginTop: 15,
  },
  emptyDetail: {
    color: COLORS.muted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginTop: 7,
  },
  imageGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  imageStrip: { gap: 10, paddingRight: 20 },
  imageSurface: {
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: adaptiveColor('#ecece9'),
  },
  imageUnavailable: { alignItems: 'center', gap: 5 },
  imageUnavailableText: { color: COLORS.muted, fontSize: 11 },
  sectionBar: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 15,
  },
  sectionCount: { color: COLORS.muted, fontSize: 13 },
  sectionHeading: {
    flex: 1,
    color: COLORS.text,
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 24,
  },
  contentSection: { marginTop: 26 },
  textAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 2,
  },
  textActionLabel: {
    color: COLORS.secondary,
    fontSize: 13,
    fontWeight: '600',
  },
  disclosureAction: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 14,
    paddingVertical: 4,
  },
  videoThumb: { marginBottom: 18, alignItems: 'center' },
  videoImage: { borderRadius: 14 },
  videoPlaceholder: { backgroundColor: adaptiveColor('#ecece9') },
  videoDownloadRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    marginBottom: 22,
  },
  videoMeta: { color: COLORS.muted, fontSize: 13 },
  videoDownloadButton: {
    minHeight: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: adaptiveColor('#f4f3ef'),
  },
  videoDownloadText: {
    color: adaptiveColor('#171717'),
    fontSize: 14,
    fontWeight: '700',
  },
  videoEmptyTranscript: { color: COLORS.muted, fontSize: 14, marginTop: 3 },
  transcriptArea: { marginTop: 5 },
  retryAction: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 20,
    paddingVertical: 11,
    paddingHorizontal: 15,
    borderRadius: 10,
    backgroundColor: COLORS.text,
  },
  retryActionDisabled: { opacity: 0.55 },
  retryActionText: {
    color: adaptiveColor('#ffffff'),
    fontSize: 13,
    fontWeight: '600',
  },
  comment: { paddingVertical: 18 },
  commentSeparated: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  commentTop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 14,
    marginBottom: 8,
  },
  commentAuthor: {
    flex: 1,
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '600',
  },
  commentMeta: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  commentLikes: { color: COLORS.muted, fontSize: 12 },
  commentText: {
    color: adaptiveColor('#343432'),
    fontSize: 15,
    lineHeight: 23,
  },
  articleSeparated: {
    marginTop: 34,
    paddingTop: 24,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
  },
  articleImages: { marginTop: 26 },
  articleOpen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 23,
  },
  articleOpenText: {
    color: COLORS.secondary,
    fontSize: 14,
    fontWeight: '600',
  },
  infoRow: {
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  infoLabel: { color: COLORS.muted, fontSize: 12, marginBottom: 5 },
  infoValue: { color: COLORS.text, fontSize: 15, lineHeight: 21 },
  infoLink: { textDecorationLine: 'underline' },
  notesMetaSurface: {
    marginBottom: 22,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: COLORS.line,
  },
  notesMeta: {
    minHeight: 50,
    alignItems: 'center',
    gap: 7,
    paddingBottom: 1,
  },
  notesListChip: {
    maxWidth: '100%',
    minHeight: 30,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: adaptiveColor('#cececa'),
    backgroundColor: adaptiveColor('#ffffff'),
    paddingHorizontal: 10,
  },
  notesListName: {
    color: adaptiveColor('#52524f'),
    fontSize: 12,
    fontWeight: '600',
  },
  notesAddTag: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: adaptiveColor('#cececa'),
    backgroundColor: adaptiveColor('#ffffff'),
  },
  notesTag: {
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
  tagText: {
    flexShrink: 1,
    color: adaptiveColor('#555551'),
    fontSize: 12,
    fontWeight: '600',
  },
  issue: { color: COLORS.error, fontSize: 12, lineHeight: 18, marginTop: 18 },
  dock: {
    minHeight: 70,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: COLORS.line,
    backgroundColor: COLORS.background,
  },
  compactDock: { gap: 6, paddingHorizontal: 12 },
  openButton: {
    flex: 1,
    minWidth: 90,
    minHeight: 45,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 12,
    backgroundColor: COLORS.text,
  },
  openText: {
    color: adaptiveColor('#ffffff'),
    fontSize: 14,
    fontWeight: '600',
  },
  dockIcon: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: COLORS.paper,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.line,
  },
  pressed: { opacity: 0.68 },
  feedback: {
    position: 'absolute',
    bottom: 84,
    alignSelf: 'center',
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: COLORS.text,
  },
  feedbackText: {
    color: adaptiveColor('#ffffff'),
    fontSize: 12,
    fontWeight: '600',
  },
  progress: {
    position: 'absolute',
    top: 95,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: COLORS.paper,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLORS.line,
  },
  progressText: { color: COLORS.text, fontSize: 12 },
  viewer: { flex: 1, backgroundColor: '#171719' },
  viewerHeader: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  viewerIcon: {
    width: 50,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerCount: { color: '#ffffff', fontSize: 14, fontWeight: '600' },
  viewerStage: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  viewerImage: { width: '100%', height: '100%', backgroundColor: '#171719' },
  viewerPrevious: { position: 'absolute', left: 5, zIndex: 2, padding: 12 },
  viewerNext: { position: 'absolute', right: 5, zIndex: 2, padding: 12 },
  viewerActions: {
    minHeight: 70,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 25,
    paddingHorizontal: 16,
  },
  viewerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 44,
  },
  viewerButtonText: { color: '#ffffff', fontSize: 13, fontWeight: '600' },
  viewerFeedback: {
    position: 'absolute',
    bottom: 84,
    alignSelf: 'center',
    borderRadius: 999,
    backgroundColor: '#353538',
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  viewerProgress: {
    position: 'absolute',
    top: 75,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 999,
    backgroundColor: '#353538',
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  viewerFeedbackText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
});
